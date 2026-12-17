-- Portal-only communication. The database allows publication only to the board.
create table bd_portal.notices (
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(btrim(title)) between 1 and 120),
  body text not null check(length(btrim(body)) between 1 and 6000),
  audience text not null check(audience in ('board','owners','voters','managers','street','unit')),
  scope text not null default '',
  state text not null check(state in ('draft','held','posted','archived')),
  publish_at timestamptz,
  author uuid not null references auth.users,
  updated_at timestamptz not null default clock_timestamp(),
  revision int not null default 1,
  check (state <> 'posted' or (audience='board' and publish_at is not null)),
  check (state <> 'held' or audience<>'board'),
  check ((audience in ('street','unit')) = (scope<>''))
);
create table bd_portal.reads (
  account uuid references auth.users on delete cascade,
  item_type text check(item_type in ('notice','request')),
  item_id uuid,
  seen_version timestamptz not null,
  primary key(account,item_type,item_id)
);
alter table bd_portal.notices enable row level security;
alter table bd_portal.reads enable row level security;
revoke all on bd_portal.notices,bd_portal.reads from public,anon,authenticated;

insert into bd_portal.notices(id,title,body,audience,state,publish_at,author,updated_at)
select id,title,body,'board',case when audience='board' then 'posted' else 'draft' end,
       case when audience='board' then created_at end,author,created_at
from bd_portal.entries where kind='notice' and audience in ('board','draft') and length(trim(body))>0;

create function public.bd_notice_save(p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  wanted uuid:=(p->>'id')::uuid;
  version integer:=(p->>'revision')::integer;
  audience_name text:=p->>'audience';
  selection text:=coalesce(p->>'scope','');
  destination text:=p->>'state';
  scheduled timestamptz;
  local_time timestamp;
  result uuid;
begin
  if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
  if destination='archived' then
    update bd_portal.notices set state='archived',revision=revision+1,updated_at=clock_timestamp()
      where id=wanted and revision=version and state<>'archived' returning id into result;
  else
    if audience_name='unit' and not exists(select from bd_portal.units where code=selection)
      or audience_name='street' and not exists(select from bd_portal.units where left(code,2)=selection)
    then raise exception 'Choose a valid street or unit.'; end if;
    if nullif(p->>'when','') is not null then
      local_time:=(p->>'when')::timestamp;
      scheduled:=local_time at time zone 'America/New_York';
      if (scheduled at time zone 'America/New_York')<>local_time
         or ((scheduled-interval '1 hour') at time zone 'America/New_York')=local_time then
        raise exception 'Choose a time outside the daylight saving transition.';
      end if;
      if destination in ('posted','held') and scheduled<=clock_timestamp() then
        raise exception 'Choose a future time or clear the schedule.';
      end if;
    elsif destination='posted' then
      scheduled:=now();
    end if;
    if wanted is null then
      insert into bd_portal.notices(title,body,audience,scope,state,publish_at,author)
      values(trim(p->>'title'),trim(p->>'body'),audience_name,selection,destination,scheduled,who)
      returning id into result;
    else
      update bd_portal.notices set title=trim(p->>'title'),body=trim(p->>'body'),
        audience=audience_name,scope=selection,state=destination,publish_at=scheduled,
        updated_at=clock_timestamp(),revision=revision+1
      where id=wanted and revision=version and state<>'archived' returning id into result;
    end if;
  end if;
  if result is null then raise exception 'This announcement changed. Refresh before editing.'; end if;
  insert into bd_portal.history(actor,action,target,detail) values(who,'announcement',result,destination);
  return result;
end $$;

create function bd_portal.notice_groups() returns jsonb
language sql stable security definer set search_path='' as $$
  with groups as (
    select r.unit,g.group_key from bd_portal.roster r
    cross join lateral unnest(array[
      case when r.relationship='Owner' then 'owners' end,
      case when r.relationship='Manager' then 'managers' end,
      case when r.voter then 'voters' end,
      case when r.relationship='Owner' then 'street:'||left(r.unit,2) end,
      case when r.relationship='Owner' then 'unit:'||r.unit end
    ]) as g(group_key)
    where r.ended_at is null and g.group_key is not null
  ), totals as (
    select group_key,count(distinct unit) units,count(*) contacts from groups group by group_key
    union all select 'board',0,count(*) from public.profiles where active and role in ('president','admin')
  )
  select jsonb_object_agg(group_key,jsonb_build_object('units',units,'contacts',contacts)) from totals
$$;
revoke all on function bd_portal.notice_groups() from public,anon,authenticated;

create function bd_portal.feed() returns table(item_type text,item_id uuid,stamp timestamptz,title text,body text)
language sql stable security definer set search_path='' as $$
  select 'notice',n.id,n.publish_at,n.title,n.body from bd_portal.notices n
    where bd_portal.board() and n.state='posted' and n.audience='board' and n.publish_at<=now()
  union all
  select 'request',r.id,r.updated_at,r.title,r.unit||' · '||r.status from bd_portal.requests r
    where bd_portal.board() or
      (r.author=auth.uid() and exists(select from bd_portal.memberships m
       where m.account=auth.uid() and m.unit=r.unit and m.revoked_at is null))
$$;
revoke all on function bd_portal.feed() from public,anon,authenticated;

create function public.bd_communications() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  staff boolean:=bd_portal.board();
begin
  if who is null or (not staff and not exists(select from bd_portal.memberships
      where account=who and revoked_at is null)) then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'groups',case when staff then bd_portal.notice_groups() end,
    'notices',case when staff then coalesce((
      select jsonb_agg((to_jsonb(n)-'author')||jsonb_build_object(
        'scheduled',n.state='posted' and n.publish_at>now(),
        'local',to_char(n.publish_at at time zone 'America/New_York','YYYY-MM-DD"T"HH24:MI')
      ) order by n.updated_at desc) from bd_portal.notices n
    ),'[]'::jsonb) else '[]'::jsonb end,
    'feed',coalesce((
      select jsonb_agg(to_jsonb(f)||jsonb_build_object('unread',r.seen_version is distinct from f.stamp)
        order by f.stamp desc) from bd_portal.feed() f
        left join bd_portal.reads r on r.account=who and r.item_id=f.item_id and r.item_type=f.item_type
    ),'[]'::jsonb)
  );
end $$;

create function public.bd_read_updates(items jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  insert into bd_portal.reads(account,item_type,item_id,seen_version)
    select auth.uid(),f.item_type,f.item_id,f.stamp from bd_portal.feed() f
    where exists(select from jsonb_to_recordset(items) x(item_type text,item_id uuid,stamp timestamptz)
      where x.item_type=f.item_type and x.item_id=f.item_id and x.stamp=f.stamp)
  on conflict(account,item_type,item_id) do update set seen_version=excluded.seen_version;
  get diagnostics changed = row_count;
  return changed;
end $$;
revoke all on function public.bd_notice_save(jsonb),public.bd_communications(),public.bd_read_updates(jsonb) from public,anon;
grant execute on function public.bd_notice_save(jsonb),public.bd_communications(),public.bd_read_updates(jsonb) to authenticated;

