-- A portal admin is independent of public.profiles (website administration).
create table bd_portal.invites (
 id uuid primary key default gen_random_uuid(),
 digest bytea unique not null,
 email text not null,
 access text not null check(access in ('owner','admin')),
 unit text references bd_portal.units,
 contact uuid references bd_portal.roster,
 issuer uuid not null references auth.users,
 expires timestamptz not null default now()+interval '7 days',
 accepted uuid references auth.users,
 revoked timestamptz,
 check ((access='owner')=(unit is not null) and (unit is null)=(contact is null)),
 check (accepted<>issuer)
);
alter table bd_portal.invites enable row level security;
revoke all on bd_portal.invites from public,anon,authenticated;
create unique index pending_portal_invite on bd_portal.invites(email,coalesce(unit,'')) where revoked is null and accepted is null;
create unique index portal_admin on bd_portal.invites(accepted) where access='admin' and revoked is null;

create function bd_portal.staff(who uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles where user_id=who and active and role in ('admin','president'))
 or exists(select from bd_portal.invites where accepted=who and access='admin' and revoked is null)
$$;
revoke all on function bd_portal.staff(uuid) from public,anon,authenticated;
create or replace function bd_portal.board() returns boolean language sql stable security definer set search_path=''
as $$ select bd_portal.staff(auth.uid()) $$;

create function public.bd_invites(op text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 who uuid:=auth.uid(); address text:=lower(trim(p->>'email')); kind text:=p->>'access';
 code text:=nullif(p->>'unit',''); person uuid; secret text; item bd_portal.invites;
begin
 if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
 if op='create' then
   if address is null or length(address)>254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     or kind is null or kind not in ('admin','owner') or (kind='owner')<>(code is not null)
     or exists(select from auth.users where lower(email)=address and (id=who or bd_portal.staff(id)
       or exists(select from bd_portal.memberships where account=auth.users.id and unit=code and revoked_at is null)))
     then raise exception 'Check email and existing access'; end if;
   if kind='owner' then
     select id into person from bd_portal.roster where unit=code and lower(trim(email))=address
       and relationship='Owner' and ended_at is null and account is null order by id limit 1;
     if person is null then raise exception 'Owner mismatch'; end if;
   end if;
   secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   update bd_portal.invites set revoked=now() where email=address and unit is not distinct from code
     and revoked is null and accepted is null;
   insert into bd_portal.invites(digest,email,access,unit,contact,issuer)
     values(sha256(convert_to(secret,'UTF8')),address,kind,code,person,who) returning * into item;
 elsif op='revoke' then
   update bd_portal.invites set revoked=now() where id=(p->>'id')::uuid and revoked is null
     and accepted is distinct from who and (accepted is null or access='owner' or public.current_user_role()='president')
     returning * into strict item;
   if item.accepted is not null and item.access='owner' then
     update bd_portal.memberships set revoked_at=now() where account=item.accepted and unit=item.unit and revoked_at is null;
     update bd_portal.roster set account=null where id=item.contact and account=item.accepted;
   end if;
 elsif op='list' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'unit',i.unit,
     'active',i.accepted is not null,'expires',i.expires,'locked',coalesce(i.accepted=who or
     (i.accepted is not null and i.access='admin' and public.current_user_role() is distinct from 'president'),false))
     order by i.expires desc) from bd_portal.invites i where revoked is null and
     ((accepted is null and expires>now()) or (accepted is not null and (access='admin' or exists(
       select from bd_portal.memberships m where m.account=i.accepted and m.unit=i.unit and m.revoked_at is null))))),'[]');
 else raise insufficient_privilege;
 end if;
 insert into bd_portal.history(actor,action,target,detail) values(who,'invite-'||op,item.id,item.access);
 return jsonb_build_object('token',secret,'expires',item.expires);
end $$;

-- The registration service checks eligibility before creating a new Auth identity.
create function public.bd_invite_valid(token text,address text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from bd_portal.invites i where i.digest=sha256(convert_to(token,'UTF8'))
  and i.email=lower(trim(address)) and i.accepted is null and i.revoked is null and i.expires>now()
  and bd_portal.staff(i.issuer) and (i.access='admin' or exists(select from bd_portal.roster r
    where r.id=i.contact and r.ended_at is null and r.relationship='Owner' and r.account is null
      and lower(trim(r.email))=i.email and r.unit=i.unit)))
$$;

create function public.bd_accept_invite(token text) returns void
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); address text; item bd_portal.invites;
begin
 select lower(email) into strict address from auth.users where id=who and email_confirmed_at is not null for share;
 select * into strict item from bd_portal.invites where digest=sha256(convert_to(token,'UTF8')) for update;
 if not public.bd_invite_valid(token,address) or bd_portal.board() then raise insufficient_privilege; end if;
 if item.access='owner' then
   update bd_portal.roster set account=who,invitation='None' where id=item.contact and unit=item.unit
     and lower(trim(email))=address and relationship='Owner' and ended_at is null and account is null;
   if not found then raise insufficient_privilege; end if;
   insert into bd_portal.memberships(account,unit,approved_by) values(who,item.unit,item.issuer)
     on conflict(account,unit) do update set approved_by=excluded.approved_by,approved_at=now(),revoked_at=null
       where bd_portal.memberships.revoked_at is not null;
   if not found then raise insufficient_privilege; end if;
 end if;
 update bd_portal.invites set accepted=who where id=item.id;
 insert into bd_portal.history(actor,action,target,detail) values(who,'invite-accepted',item.id,item.access);
end $$;
revoke all on function public.bd_invites(text,jsonb), public.bd_accept_invite(text), public.bd_invite_valid(text,text) from public,anon,authenticated;
grant execute on function public.bd_invites(text,jsonb), public.bd_accept_invite(text) to authenticated;
grant execute on function public.bd_invite_valid(text,text) to service_role;
