-- Additive portal pilot. No email, account creation, broadcasts or legacy unit changes.
create schema bd_portal;
revoke all on schema bd_portal from public, anon, authenticated;
create table bd_portal.units(
 code text primary key check(code ~ '^[A-Z]{2}[0-9]{3}$'),
 voting_labels int not null check(voting_labels>=0),
 owner_rows int not null check(owner_rows>=0),
 manager_rows int not null check(manager_rows>=0)
);
create table bd_portal.memberships(
 account uuid references auth.users on delete cascade,
 unit text references bd_portal.units, approved_by uuid not null references auth.users,
 approved_at timestamptz not null default now(), revoked_at timestamptz,
 primary key(account,unit), check(account<>approved_by)
);
create table bd_portal.entries(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('notice','event','document','survey')),
 title text not null check(length(trim(title)) between 1 and 120),
 body text not null check(length(body)<=6000),
 starts_at timestamptz, object_key text unique,
 audience text not null default 'draft' check(audience in ('draft','board','owners')),
 author uuid not null references auth.users, created_at timestamptz not null default now(),
 check((kind='event')=(starts_at is not null)),check((kind='document')=(object_key is not null)),
 check(kind<>'survey' or audience='draft')
);
create table bd_portal.requests(
 id uuid primary key default gen_random_uuid(), author uuid not null references auth.users,
 unit text not null references bd_portal.units, title text not null check(length(trim(title)) between 1 and 120),
 body text not null check(length(trim(body)) between 1 and 4000),
 status text not null default 'Open' check(status in ('Open','In progress','Resolved')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table bd_portal.history(
 id bigint generated always as identity primary key, actor uuid not null references auth.users,
 action text not null, target uuid not null, detail text, happened_at timestamptz not null default now()
);
create index on bd_portal.requests(author,unit);
create index on bd_portal.entries(audience,created_at);
alter table bd_portal.units enable row level security;
alter table bd_portal.memberships enable row level security;
alter table bd_portal.entries enable row level security;
alter table bd_portal.requests enable row level security;
alter table bd_portal.history enable row level security;
revoke all on all tables in schema bd_portal from public,anon,authenticated;

create function bd_portal.board() returns boolean language sql stable security definer set search_path=''
as $$ select coalesce(public.current_user_role() in ('admin','president'),false) $$;
create function bd_portal.can_read_file(k text) returns boolean language sql stable security definer set search_path=''
as $$ select exists(select from bd_portal.entries e where e.object_key=k and
 (bd_portal.board() or (e.audience='owners' and exists(select from bd_portal.memberships m
 where m.account=auth.uid() and m.revoked_at is null)))) $$;
revoke all on function bd_portal.board(),bd_portal.can_read_file(text) from public,anon;
grant execute on function bd_portal.board(),bd_portal.can_read_file(text) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('bd-hoa-private','bd-hoa-private',false,20971520,array['application/pdf']);
create policy bd_hoa_read on storage.objects for select to authenticated
 using(bucket_id='bd-hoa-private' and bd_portal.can_read_file(name));
create policy bd_hoa_upload on storage.objects for insert to authenticated
 with check(bucket_id='bd-hoa-private' and bd_portal.board() and name ~ '^[0-9a-f-]{36}\.pdf$');

create function public.bd_workspace() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); staff boolean:=bd_portal.board(); codes text[];
begin
 select array_agg(unit order by unit) into codes from bd_portal.memberships where account=uid and revoked_at is null;
 if uid is null or (not staff and codes is null) then raise insufficient_privilege; end if;
 return jsonb_build_object('board',staff,'units',coalesce(codes,'{}'::text[]),
 'review',case when staff then (select jsonb_agg(to_jsonb(u) order by code) from bd_portal.units u) end,
 'entries',coalesce((select jsonb_agg(to_jsonb(e)-'author' order by created_at desc)
 from bd_portal.entries e where staff or audience='owners'),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg(to_jsonb(r)-'author' order by updated_at desc)
 from bd_portal.requests r where staff or (author=uid and unit=any(codes))),'[]'::jsonb));
end $$;
create function public.bd_action(op text,p jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); staff boolean:=bd_portal.board(); target uuid; detail text;
begin
 if uid is null then raise insufficient_privilege; end if;
 if op='request' and exists(select from bd_portal.memberships where account=uid and unit=p->>'unit' and revoked_at is null) then
  insert into bd_portal.requests(author,unit,title,body) values(uid,p->>'unit',trim(p->>'title'),trim(p->>'body')) returning id into target;
 elsif staff and op='draft' then
  if p->>'kind'='document' and not exists(select from storage.objects where bucket_id='bd-hoa-private' and name=p->>'object_key') then raise exception 'Missing file'; end if;
  insert into bd_portal.entries(kind,title,body,starts_at,object_key,author)
  values(p->>'kind',trim(p->>'title'),coalesce(trim(p->>'body'),''),(p->>'starts_at')::timestamptz,p->>'object_key',uid) returning id into target;
 elsif staff and op='status' then
  detail:=p->>'status';
  update bd_portal.requests set status=detail,updated_at=clock_timestamp()
  where id=(p->>'id')::uuid and status=p->>'previous' returning id into target;
 elsif staff and op='visibility' and p->>'audience' in ('board','draft') then
  detail:=p->>'audience';
  update bd_portal.entries set audience=detail where id=(p->>'id')::uuid and audience in ('board','draft') and kind<>'survey' returning id into target;
 else raise insufficient_privilege; end if;
 if target is null then raise exception 'Refresh and try again'; end if;
 insert into bd_portal.history(actor,action,target,detail) values(uid,op,target,detail);
 return target;
end $$;
revoke all on function public.bd_workspace(),public.bd_action(text,jsonb) from public,anon;
grant execute on function public.bd_workspace(),public.bd_action(text,jsonb) to authenticated;
