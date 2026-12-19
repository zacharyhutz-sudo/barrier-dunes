-- Portal authority is separate from verified unit relationships and website profiles.
create or replace function public.bd_invites(op text,p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $fn$

declare
 pres boolean:=coalesce(public.current_user_role()='president',false);
 oldgrant bd_portal.invites;
 who uuid:=auth.uid(); address text:=lower(trim(p->>'email')); kind text:=p->>'access';
 code text:=nullif(p->>'unit',''); person uuid; secret text; item bd_portal.invites;
begin
 if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
 if op='change_role' then
   if not pres or kind is null or kind not in ('admin','member','manager','tech') then raise insufficient_privilege; end if;
   select * into strict oldgrant from bd_portal.invites i where i.id=(p->>'id')::uuid
     and i.revoked is null and i.accepted is not null and i.accepted<>who
     and i.access=p->>'previous' and i.access<>kind for update;
   if exists(select from public.profiles where user_id=oldgrant.accepted and active and role in ('admin','president'))
     or (oldgrant.unit is not null and (not exists(select from bd_portal.roster where id=oldgrant.contact and account=oldgrant.accepted and ended_at is null)
       or exists(select from bd_portal.invites where accepted=oldgrant.accepted and unit is null and revoked is null)))
     then raise insufficient_privilege; end if;
   select lower(email) into strict address from auth.users where id=oldgrant.accepted and email_confirmed_at is not null;
   if address is distinct from oldgrant.email then raise exception 'Account email changed'; end if;
   if oldgrant.unit is null then
     perform public.bd_invites('revoke',jsonb_build_object('id',oldgrant.id));
   end if;
   update bd_portal.invites set revoked=now() where email=address and accepted is null and unit is null and revoked is null;
   insert into bd_portal.invites(digest,email,access,issuer,accepted,joined_at)
     values(sha256(convert_to(gen_random_uuid()::text,'UTF8')),address,kind,who,oldgrant.accepted,now()) returning * into item;
   insert into bd_portal.history(actor,action,target,detail) values(who,'role-change',item.id,oldgrant.access||' -> '||kind);
   return jsonb_build_object('id',item.id);
 elsif op='create' then
   if kind='admin' and not pres then raise insufficient_privilege; end if;
   if address is null or length(address)>254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     or kind is null or kind not in ('admin','owner','member','manager','tech','rental') or (kind in ('owner','rental'))<>(code is not null)
     or exists(select from auth.users where lower(email)=address and (id=who or (code is null and (bd_portal.staff(id) or exists(select from bd_portal.invites i where i.accepted=auth.users.id and i.unit is null and i.revoked is null)))
       or exists(select from bd_portal.memberships where account=auth.users.id and unit=code and revoked_at is null)))
     then raise exception 'Check email and existing access'; end if;
   if kind in ('owner','rental') then
     select id into person from bd_portal.roster where unit=code and lower(trim(email))=address
       and relationship=case when kind='owner' then 'Owner' else 'Manager' end and ended_at is null and account is null order by id limit 1;
     if person is null then raise exception 'Owner mismatch'; end if;
   end if;
   secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   update bd_portal.invites set revoked=now() where email=address and unit is not distinct from code
     and revoked is null and accepted is null;
   insert into bd_portal.invites(digest,email,access,unit,contact,issuer)
     values(sha256(convert_to(secret,'UTF8')),address,kind,code,person,who) returning * into item;
 elsif op='revoke' then
   update bd_portal.invites set revoked=now() where id=(p->>'id')::uuid and revoked is null
     and accepted is distinct from who and (accepted is null or access<>'admin' or public.current_user_role()='president')
     returning * into strict item;
   if item.access='tech' then
     update bd_portal.requests set technician=null,updated_at=clock_timestamp() where technician=item.id and status<>'Resolved';
   end if;
   if item.accepted is not null and item.unit is not null then
     update bd_portal.memberships set revoked_at=now() where item.access='owner' and account=item.accepted and unit=item.unit and revoked_at is null;
     update bd_portal.roster set account=null where id=item.contact and account=item.accepted;
   end if;
 elsif op='list' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'unit',i.unit,
     'editable',pres and i.accepted is not null and i.accepted<>who
       and not exists(select from public.profiles where user_id=i.accepted and active and role in ('admin','president'))
       and (i.unit is null or not exists(select from bd_portal.invites j where j.accepted=i.accepted and j.revoked is null and j.unit is null)),
     'access',i.access,'active',i.accepted is not null,'expires',i.expires,'locked',coalesce(i.accepted=who or
     (i.accepted is not null and i.access='admin' and public.current_user_role() is distinct from 'president'),false))
     order by i.expires desc) from bd_portal.invites i where revoked is null and
     ((accepted is null and expires>now()) or (accepted is not null and (i.unit is null or exists(select from bd_portal.roster r where r.id=i.contact and r.account=i.accepted and ended_at is null))))),'[]');
 else raise insufficient_privilege;
 end if;
 insert into bd_portal.history(actor,action,target,detail) values(who,'invite-'||op,item.id,item.access);
 return jsonb_build_object('token',secret,'expires',item.expires);
end ;
$fn$;
