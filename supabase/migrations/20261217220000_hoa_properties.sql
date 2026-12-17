-- Current relationships are independent of the immutable source archive.
create table bd_portal.property (
  code text primary key references bd_portal.units,
  maintenance_id uuid unique references public.units(id) on delete set null,
  revision integer not null default 0
);
insert into bd_portal.property(code) select code from bd_portal.units;

create table bd_portal.roster (
  id uuid primary key default gen_random_uuid(),
  unit text not null references bd_portal.property,
  source_row integer unique,
  name text not null check(length(btrim(name)) between 1 and 160),
  email text not null default '' check(length(email)<=320),
  phone text not null default '' check(length(phone)<=300),
  relationship text not null check(relationship in ('Owner','Manager','Tenant','Resident','Other')),
  voter boolean not null default false check(not voter or relationship='Owner'),
  invitation text not null default 'None' check(invitation in ('None','Held')),
  account uuid references auth.users on delete set null,
  ended_at timestamptz,
  check(invitation='None' or (ended_at is null and relationship='Owner' and email<>'' and account is null))
);
create index on bd_portal.roster(unit,ended_at);
create unique index roster_account on bd_portal.roster(unit,account) where ended_at is null;
insert into bd_portal.roster(unit,source_row,name,email,phone,relationship,voter)
select unit_code,source_id,title,coalesce(payload->>4,''),coalesce(payload->>5,''),
  case when 'Owners'=any(tags) then 'Owner'
       when 'Rental Managers'=any(tags) then 'Manager'
       when 'Renters'=any(tags) then 'Tenant'
       when 'Residents'=any(tags) then 'Resident' else 'Other' end,
  'Voting Owner'=any(tags) and 'Owners'=any(tags)
from (select *,string_to_array(label,', ') tags from bd_portal.archive where category='contacts') a;

create table bd_portal.property_log (
  id uuid primary key default gen_random_uuid(),
  unit text not null references bd_portal.property,
  actor uuid not null references auth.users,
  action text not null,
  detail text not null check(length(detail)<=4000),
  created_at timestamptz not null default now()
);
create index on bd_portal.property_log(unit,created_at);
create table bd_portal.preferences (
  account uuid primary key references auth.users on delete cascade,
  name text not null check(length(trim(name)) between 1 and 160),
  email text not null default '' check(length(email)<=320),
  phone text not null default '' check(length(phone)<=60),
  mailing text not null default '' check(length(mailing)<=500),
  updates boolean not null default false,
  listed boolean not null default false,
  revision integer not null default 1
);
alter table bd_portal.property enable row level security;
alter table bd_portal.roster enable row level security;
alter table bd_portal.property_log enable row level security;
alter table bd_portal.preferences enable row level security;
revoke all on bd_portal.property,bd_portal.roster,bd_portal.property_log,bd_portal.preferences from public,anon,authenticated;

create function public.bd_properties() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'president' then
    raise insufficient_privilege;
  end if;
  return jsonb_build_object(
    'properties',(select jsonb_agg(to_jsonb(p) order by p.code) from bd_portal.property p),
    'people',coalesce((select jsonb_agg((to_jsonb(r)-'account') || jsonb_build_object('linked',r.account is not null) order by name,id)
      from bd_portal.roster r),'[]'::jsonb),
    'maintenance',coalesce((select jsonb_agg(jsonb_build_object('id',id,'number',unit_number,'name',display_name,'lat',lat,'lng',lng))
      from public.units where is_active),'[]'::jsonb),
    'log',coalesce((select jsonb_agg(jsonb_build_object('unit',unit,'action',action,'detail',detail,'date',created_at) order by created_at desc)
      from bd_portal.property_log),'[]'::jsonb)
  );
end $$;

create function public.bd_property_change(op text,p jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid:=auth.uid();
  code_arg text:=p->>'unit';
  current_rev integer;
  old_row bd_portal.roster%rowtype;
  note text;
  person text:=btrim(p->>'name');
  address text:=lower(btrim(coalesce(p->>'email','')));
  phone_number text:=btrim(coalesce(p->>'phone',''));
  relation text:=p->>'relationship';
  target uuid;
begin
  if actor_id is null or public.current_user_role() is distinct from 'president' then
    raise insufficient_privilege;
  end if;
  select revision into strict current_rev from bd_portal.property where code=code_arg for update;
  if current_rev is distinct from (p->>'revision')::int then
    raise exception 'This property changed. Refresh and try again.';
  end if;
  if op in ('add','edit','transfer') and address<>'' and address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Enter a valid email.';
  end if;
  if op in ('edit','end','transfer','vote','hold','cancel','restore') then
    select * into strict old_row from bd_portal.roster where id=(p->>'id')::uuid and unit=code_arg for update;
    if (old_row.ended_at is not null)<>(op='restore') then raise exception 'Inactive relationship'; end if;
    note:=old_row.name;
  end if;
  if op in ('end','transfer') then
    if op='transfer' and old_row.relationship<>'Owner' then raise exception 'Owner required'; end if;
    update bd_portal.roster set ended_at=now(),invitation='None',voter=false where id=old_row.id;
    update bd_portal.memberships set revoked_at=now()
      where unit=code_arg and account=old_row.account and revoked_at is null;
  end if;
  if op in ('add','transfer') then
    if op='transfer' then relation:='Owner'; end if;
    if exists(select from bd_portal.roster where unit=code_arg and ended_at is null
      and lower(name)=lower(person) and lower(email)=address and relationship=relation) then
      raise exception 'This contact is already on the property.';
    end if;
    insert into bd_portal.roster(unit,name,email,phone,relationship)
      values(code_arg,person,address,phone_number,relation);
    note:=concat_ws(' → ',note,person||' ('||relation||')');
  elsif op='edit' then
    if old_row.account is not null and relation<>old_row.relationship then raise exception 'End the linked role first.'; end if;
    update bd_portal.roster set name=person,email=address,phone=phone_number,relationship=relation,
      voter=(voter and relation='Owner'),invitation='None' where id=old_row.id;
    note:=note||' → '||person||' ('||relation||')';
  elsif op='restore' then
    update bd_portal.roster set ended_at=null,account=null where id=old_row.id;
  elsif op='vote' then
    if old_row.relationship<>'Owner' then raise exception 'Owner required'; end if;
    update bd_portal.roster set voter=false where unit=code_arg and voter;
    update bd_portal.roster set voter=true where id=old_row.id;
  elsif op='clear_vote' then
    update bd_portal.roster set voter=false where unit=code_arg and voter;
    note:='Designation cleared';
  elsif op in ('hold','cancel') then
    if op='hold' and (old_row.relationship<>'Owner' or old_row.email='' or old_row.account is not null
      or exists(select from bd_portal.archive where category='suppression' and lower(trim(title))=lower(trim(old_row.email)))) then
      raise exception 'This address is missing, linked or excluded from email.';
    end if;
    update bd_portal.roster set invitation=case when op='hold' then 'Held' else 'None' end where id=old_row.id;
  elsif op='note' then
    note:=nullif(btrim(p->>'detail'),'');
  elsif op='link' then
    target:=nullif(p->>'maintenance_id','')::uuid;
    if target is not null and not exists(select from public.units where id=target and is_active) then raise exception 'Unknown tracking record'; end if;
    update bd_portal.property set maintenance_id=target where code=code_arg;
    note:=coalesce((select unit_number from public.units where id=target),'Unlinked');
  elsif op<>'end' or op is null then raise insufficient_privilege;
  end if;
  insert into bd_portal.property_log(unit,actor,action,detail) values(code_arg,actor_id,op,note);
  update bd_portal.property set revision=revision+1 where code=code_arg;
end $$;

create function public.bd_owner_profile(changes jsonb default null) returns jsonb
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
    insert into bd_portal.preferences(account,name,email,phone,mailing,updates,listed)
    values(who,trim(changes->>'name'),contact_email,trim(changes->>'phone'),trim(changes->>'mailing'),
      (changes->>'updates')::boolean,(changes->>'listed')::boolean)
    on conflict(account) do update set name=excluded.name,email=excluded.email,phone=excluded.phone,
      mailing=excluded.mailing,updates=excluded.updates,listed=excluded.listed,revision=bd_portal.preferences.revision+1;
  end if;
  return jsonb_build_object('profile',(select to_jsonb(p)-'account' from bd_portal.preferences p where account=who),
    'units',mine,'directory',coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'unit',m.unit) order by p.name)
      from bd_portal.preferences p join bd_portal.memberships m using(account)
      where p.listed and m.revoked_at is null),'[]'::jsonb));
end $$;
revoke all on function public.bd_properties(),public.bd_property_change(text,jsonb),public.bd_owner_profile(jsonb) from public,anon;
grant execute on function public.bd_properties(),public.bd_property_change(text,jsonb),public.bd_owner_profile(jsonb) to authenticated;
