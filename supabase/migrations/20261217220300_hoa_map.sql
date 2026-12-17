alter table bd_portal.property add column lat numeric,add column lng numeric,
  add column location_source text, add column vote_review boolean not null default false,
  add constraint hoa_position check ((lat is null and lng is null) or
    (lat is not null and lng is not null and lat between 29.72 and 29.78 and lng between -85.43 and -85.35));
-- Approximate reference points from the published rental listings.
update bd_portal.property set lat=29.74788,lng=-85.39801,location_source='Listing estimate' where code='SP135';
update bd_portal.property set lat=29.74793,lng=-85.39823,location_source='Shared listing estimate' where code in ('SC118','SC120');
update bd_portal.property set vote_review=true where code in (
 select r.unit from bd_portal.roster r join bd_portal.archive a on a.source_id=r.source_row and a.category='contacts'
 where r.relationship='Other' and a.label like '%Voting Owner%');
create or replace function public.bd_property_change(op text,p jsonb) returns void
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
  elsif op='pin' then
    update bd_portal.property set lat=(p->>'lat')::numeric,lng=(p->>'lng')::numeric,
      location_source=case when p->>'lat' is not null then 'Board pin' end where code=code_arg;
    note:=coalesce((p->>'lat')||', '||(p->>'lng'),'Pin removed');
  elsif op='link' then
    target:=nullif(p->>'maintenance_id','')::uuid;
    if target is not null and not exists(select from public.units where id=target and is_active) then raise exception 'Unknown tracking record'; end if;
    update bd_portal.property set maintenance_id=target where code=code_arg;
    note:=coalesce((select unit_number from public.units where id=target),'Unlinked');
  elsif op<>'end' or op is null then raise insufficient_privilege;
  end if;
  insert into bd_portal.property_log(unit,actor,action,detail) values(code_arg,actor_id,op,note);
  update bd_portal.property set revision=revision+1, vote_review=vote_review and op not in ('vote','clear_vote') where code=code_arg;
end $$;


