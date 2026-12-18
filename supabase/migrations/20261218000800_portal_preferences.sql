create or replace function public.bd_owner_profile(changes jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  current_rev integer;
  mine text[];
  contact_email text;
begin
  perform 1 from bd_portal.memberships where account=who and revoked_at is null for share;
  select array_agg(unit order by unit) into mine from bd_portal.memberships where account=who and revoked_at is null;
  if who is null or mine is null then raise insufficient_privilege; end if;
  if changes is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(who::text,0));
    select revision into current_rev from bd_portal.preferences where account=who;
    if coalesce(current_rev,0) is distinct from (changes->>'revision')::int then raise exception 'Refresh your account.'; end if;
    contact_email:=lower(trim(changes->>'email'));
    if contact_email<>'' and contact_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception 'Invalid email'; end if;
    insert into bd_portal.preferences(account,name,email,phone,mailing,updates,listed,share_email,share_phone)
    values(who,trim(changes->>'name'),contact_email,trim(changes->>'phone'),trim(changes->>'mailing'),
      (changes->>'updates')::boolean,(changes->>'listed')::boolean,coalesce((changes->>'share_email')::boolean,false),coalesce((changes->>'share_phone')::boolean,false))
    on conflict(account) do update set name=excluded.name,email=excluded.email,phone=excluded.phone,
      mailing=excluded.mailing,updates=excluded.updates,listed=excluded.listed,share_email=excluded.share_email,share_phone=excluded.share_phone,revision=bd_portal.preferences.revision+1;
  end if;
  return jsonb_build_object('profile',(select to_jsonb(p)-'account' from bd_portal.preferences p where account=who),
    'units',mine,'directory',coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'unit',m.unit,'email',case when p.share_email then p.email end,'phone',case when p.share_phone then p.phone end) order by p.name)
      from bd_portal.preferences p join bd_portal.memberships m using(account)
      where p.listed and m.revoked_at is null),'[]'::jsonb));
end $$;
create or replace function public.bd_invites(op text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 who uuid:=auth.uid(); address text:=lower(trim(p->>'email')); kind text:=p->>'access';
 code text:=nullif(p->>'unit',''); person uuid; secret text; item bd_portal.invites;
begin
 if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
 if op='create' then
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
     'access',i.access,'active',i.accepted is not null,'expires',i.expires,'locked',coalesce(i.accepted=who or
     (i.accepted is not null and i.access='admin' and public.current_user_role() is distinct from 'president'),false))
     order by i.expires desc) from bd_portal.invites i where revoked is null and
     ((accepted is null and expires>now()) or (accepted is not null and (i.unit is null or exists(select from bd_portal.roster r where r.id=i.contact and r.account=i.accepted and ended_at is null))))),'[]');
 else raise insufficient_privilege;
 end if;
 insert into bd_portal.history(actor,action,target,detail) values(who,'invite-'||op,item.id,item.access);
 return jsonb_build_object('token',secret,'expires',item.expires);
end $$;
create or replace function public.bd_request_work(op text,p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  staff boolean:=bd_portal.operations();
  ticket uuid:=(p->>'id')::uuid;
  current_request bd_portal.requests%rowtype;
begin
  if who is null then raise insufficient_privilege; end if;
  if op='create' then
    if not (staff or bd_portal.rents(p->>'unit') or exists(select from bd_portal.memberships
      where account=who and unit=p->>'unit' and revoked_at is null)) then raise insufficient_privilege; end if;
    insert into bd_portal.requests(author,unit,kind,title,body)
      values(who,p->>'unit',p->>'kind',trim(p->>'title'),trim(p->>'body')) returning id into ticket;
  else
    if not bd_portal.can_request(ticket) then raise insufficient_privilege; end if;
    select * into strict current_request from bd_portal.requests where id=ticket for update;
    case op
      when 'internal' then
        if not staff then raise insufficient_privilege; end if;
        insert into bd_portal.request_updates(request_id,actor,board,body,internal) values(ticket,who,true,trim(p->>'body'),true);
      when 'comment' then
        insert into bd_portal.request_updates(request_id,actor,board,body)
          values(ticket,who,staff,trim(p->>'body'));
      when 'attach' then
        if split_part(p->>'key','/',1) is distinct from ticket::text
          or not bd_portal.request_path_allowed(p->>'key') or not exists(
          select from storage.objects where bucket_id='bd-request-files' and name=p->>'key'
        ) then raise exception 'The file was not uploaded.'; end if;
        insert into bd_portal.request_files(request_id,object_key,filename)
          values(ticket,p->>'key',trim(p->>'filename')) on conflict(object_key) do nothing;
        if not found then return ticket; end if;
      when 'manage' then
        if not staff then raise insufficient_privilege; end if;
        if current_request.updated_at is distinct from (p->>'version')::timestamptz then
          raise exception 'This request changed. Refresh and try again.';
        end if;
        if current_request.kind='Maintenance' and nullif(p->>'decision','') is not null then
          raise exception 'Decisions apply to architectural requests.';
        end if;
        if current_request.decision is distinct from nullif(p->>'decision','')
          and length(coalesce(trim(p->>'body'),''))=0 then
          raise exception 'Add a note explaining the decision.';
        end if;
        if nullif(p->>'technician','') is not null and not exists(select from bd_portal.invites
          where id=(p->>'technician')::uuid and accepted is not null and revoked is null and access='tech')
          then raise exception 'Choose an active technician.'; end if;
        update bd_portal.requests set technician=nullif(p->>'technician','')::uuid,
          unit=coalesce(unit,nullif(p->>'unit','')),status=p->>'status',priority=p->>'priority',
          assigned_to=trim(p->>'assigned_to'),due_on=nullif(p->>'due_on','')::date,
          decision=nullif(p->>'decision','') where id=ticket;
        if length(coalesce(trim(p->>'body'),''))>0 then
          insert into bd_portal.request_updates(request_id,actor,board,body)
            values(ticket,who,true,trim(p->>'body'));
        end if;
      else raise insufficient_privilege;
    end case;
    if op<>'internal' then
      update bd_portal.requests set updated_at=clock_timestamp() where id=ticket;
    end if;
  end if;
  insert into bd_portal.history(actor,action,target,detail) values(who,'request_'||op,ticket,p->>'status');
  return ticket;
end $$;
