-- Private workflows for the board preview. No changes to owner activation.
alter table bd_portal.entries add column category text not null default 'General'
  check (category in ('General','Governing documents','Meeting minutes','Forms','Financial reports'));
alter table bd_portal.entries add column archived boolean not null default false;
alter table bd_portal.entries add column revision integer not null default 0;
alter table bd_portal.requests add column kind text not null default 'Maintenance'
  check (kind in ('Maintenance','Architectural'));
alter table bd_portal.requests add column priority text not null default 'Normal'
  check (priority in ('Normal','Urgent'));
alter table bd_portal.requests add column assigned_to text not null default ''
  check (length(assigned_to)<=100);
alter table bd_portal.requests add column due_on date;
alter table bd_portal.requests add column decision text
  check (decision in ('Approved','Changes requested','Declined'));

create table bd_portal.request_updates (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references bd_portal.requests on delete cascade,
  actor uuid not null references auth.users,
  board boolean not null,
  body text not null check(length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default clock_timestamp()
);
create index on bd_portal.request_updates(request_id,created_at);
create table bd_portal.request_files (
  request_id uuid not null references bd_portal.requests on delete cascade,
  object_key text primary key,
  filename text not null check(length(trim(filename)) between 1 and 180),
  created_at timestamptz not null default clock_timestamp()
);
create index on bd_portal.request_files(request_id);
alter table bd_portal.request_updates enable row level security;
alter table bd_portal.request_files enable row level security;
revoke all on bd_portal.request_updates,bd_portal.request_files from public,anon,authenticated;

create function bd_portal.can_request(id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(
    select from bd_portal.requests r where r.id=can_request.id and
    (bd_portal.board() or (r.author=auth.uid() and exists(
      select from bd_portal.memberships m where m.account=r.author and m.unit=r.unit and m.revoked_at is null
    )))
  )
$$;
revoke all on function bd_portal.can_request(uuid) from public,anon;
grant execute on function bd_portal.can_request(uuid) to authenticated;

create or replace function bd_portal.can_read_file(k text) returns boolean language sql stable security definer set search_path=''
as $$ select exists(select from bd_portal.entries e where e.object_key=k and
 (bd_portal.board() or (not e.archived and e.audience='owners' and exists(select from bd_portal.memberships m
 where m.account=auth.uid() and m.revoked_at is null)))) $$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('bd-request-files','bd-request-files',false,20971520,array['application/pdf','image/jpeg','image/png','image/webp']);

create function bd_portal.request_path_allowed(k text) returns boolean
language sql stable security definer set search_path='' as $$
  select case when k ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(pdf|jpg|png|webp)$'
    then bd_portal.can_request(split_part(k,'/',1)::uuid) else false end
$$;
revoke all on function bd_portal.request_path_allowed(text) from public,anon;
grant execute on function bd_portal.request_path_allowed(text) to authenticated;
create policy bd_request_file_read on storage.objects for select to authenticated
  using(bucket_id='bd-request-files' and bd_portal.request_path_allowed(name));
create policy bd_request_file_upload on storage.objects for insert to authenticated
  with check(bucket_id='bd-request-files' and bd_portal.request_path_allowed(name));

create function public.bd_request_detail(ticket uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not bd_portal.can_request(ticket) then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'updates',coalesce((select jsonb_agg(to_jsonb(u)-'actor' order by created_at,id)
      from bd_portal.request_updates u where request_id=ticket),'[]'::jsonb),
    'files',coalesce((select jsonb_agg(to_jsonb(f) order by created_at)
      from bd_portal.request_files f where request_id=ticket),'[]'::jsonb)
  );
end $$;

create function public.bd_request_work(op text,p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  staff boolean:=bd_portal.board();
  ticket uuid:=(p->>'id')::uuid;
  current_request bd_portal.requests%rowtype;
begin
  if who is null then raise insufficient_privilege; end if;
  if op='create' then
    if not (staff or exists(select from bd_portal.memberships
      where account=who and unit=p->>'unit' and revoked_at is null)) then raise insufficient_privilege; end if;
    insert into bd_portal.requests(author,unit,kind,title,body)
      values(who,p->>'unit',p->>'kind',trim(p->>'title'),trim(p->>'body')) returning id into ticket;
  else
    if not bd_portal.can_request(ticket) then raise insufficient_privilege; end if;
    select * into strict current_request from bd_portal.requests where id=ticket for update;
    case op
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
        update bd_portal.requests set status=p->>'status',priority=p->>'priority',
          assigned_to=trim(p->>'assigned_to'),due_on=nullif(p->>'due_on','')::date,
          decision=nullif(p->>'decision','') where id=ticket;
        if length(coalesce(trim(p->>'body'),''))>0 then
          insert into bd_portal.request_updates(request_id,actor,board,body)
            values(ticket,who,true,trim(p->>'body'));
        end if;
      else raise insufficient_privilege;
    end case;
    update bd_portal.requests set updated_at=clock_timestamp() where id=ticket;
  end if;
  insert into bd_portal.history(actor,action,target,detail) values(who,'request_'||op,ticket,p->>'status');
  return ticket;
end $$;

create function bd_portal.eastern_time(value text) returns timestamptz
language plpgsql stable set search_path='' as $$
declare local_time timestamp:=value::timestamp; result timestamptz;
begin
  result:=local_time at time zone 'America/New_York';
  if local_time is null or result at time zone 'America/New_York' <> local_time
    or (result-interval '1 hour') at time zone 'America/New_York'=local_time then
    raise exception 'Choose an unambiguous time in Eastern time.';
  end if;
  return result;
end $$;

create function public.bd_resource_save(p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  item uuid:=(p->>'id')::uuid;
  resource_kind text:=p->>'kind';
  visibility text:=p->>'audience';
  event_time timestamptz;
  hidden boolean:=coalesce((p->>'archived')::boolean,false);
begin
  if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
  if resource_kind not in ('document','event') or visibility not in ('draft','board') then
    raise insufficient_privilege;
  end if;
  if resource_kind='event' then event_time:=bd_portal.eastern_time(p->>'when'); end if;
  if item is null then
    if resource_kind='document' and not exists(select from storage.objects
      where bucket_id='bd-hoa-private' and name=p->>'object_key') then raise exception 'Missing PDF.'; end if;
    insert into bd_portal.entries(kind,title,body,category,starts_at,object_key,audience,author)
      values(resource_kind,trim(p->>'title'),coalesce(trim(p->>'body'),''),coalesce(p->>'category','General'),
        event_time,p->>'object_key',visibility,who) returning id into item;
  else
    update bd_portal.entries set title=trim(p->>'title'),body=coalesce(trim(p->>'body'),''),
      starts_at=event_time,category=coalesce(p->>'category','General'),audience=visibility,
      archived=hidden,revision=revision+1
      where id=item and kind=resource_kind and audience in ('draft','board') and revision=(p->>'revision')::integer;
    if not found then raise exception 'This item changed. Refresh and try again.'; end if;
  end if;
  insert into bd_portal.history(actor,action,target,detail)
    values(who,'resource_save',item,case when hidden then 'archived' else visibility end);
  return item;
end $$;

revoke all on function public.bd_request_detail(uuid),public.bd_request_work(text,jsonb),public.bd_resource_save(jsonb) from public,anon;
grant execute on function public.bd_request_detail(uuid),public.bd_request_work(text,jsonb),public.bd_resource_save(jsonb) to authenticated;
