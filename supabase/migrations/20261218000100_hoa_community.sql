create table bd_portal.topics (
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(trim(title)) between 1 and 120),
  body text not null check(length(trim(body)) between 1 and 6000),
  author uuid not null references auth.users,
  status text not null default 'Open' check(status in ('Open','Locked','Hidden')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create table bd_portal.replies (
  id uuid primary key default gen_random_uuid(),
  topic uuid not null references bd_portal.topics on delete cascade,
  body text not null check(length(trim(body)) between 1 and 4000),
  author uuid not null references auth.users,
  hidden boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index on bd_portal.replies(topic,created_at);
create table bd_portal.polls (
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(trim(title)) between 1 and 120),
  body text not null check(length(body)<=4000),
  choices text[] not null check(cardinality(choices) between 2 and 8),
  state text not null default 'Draft' check(state in ('Draft','Open','Closed')),
  author uuid not null references auth.users,
  created_at timestamptz not null default clock_timestamp()
);
create table bd_portal.poll_answers (
  poll uuid not null references bd_portal.polls on delete cascade,
  account uuid not null references auth.users on delete cascade,
  choice integer not null,
  primary key(poll,account)
);
create table bd_portal.proxies (
  id uuid primary key default gen_random_uuid(),
  meeting uuid not null references bd_portal.entries,
  unit text not null references bd_portal.units,
  holder text not null check(length(trim(holder)) between 1 and 120),
  reference text not null check(length(trim(reference)) between 1 and 300),
  checked_by uuid not null references auth.users,
  checked_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  void_reason text check(length(trim(void_reason)) between 1 and 300)
);
create unique index on bd_portal.proxies(meeting,unit) where voided_at is null;
alter table bd_portal.topics enable row level security;
alter table bd_portal.replies enable row level security;
alter table bd_portal.polls enable row level security;
alter table bd_portal.poll_answers enable row level security;
alter table bd_portal.proxies enable row level security;
revoke all on bd_portal.topics,bd_portal.replies,bd_portal.polls,bd_portal.poll_answers,bd_portal.proxies from public,anon,authenticated;

create function public.bd_community() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'topics',coalesce((select jsonb_agg((to_jsonb(t)-'author')||
      jsonb_build_object('replies',(select count(*) from bd_portal.replies where topic=t.id and not hidden))
      order by updated_at desc) from bd_portal.topics t),'[]'::jsonb),
    'polls',coalesce((select jsonb_agg((to_jsonb(p)-'author')||jsonb_build_object(
      'selection',(select choice from bd_portal.poll_answers where poll=p.id and account=who),
      'counts',(select jsonb_agg((select count(*) from bd_portal.poll_answers a where a.poll=p.id and a.choice=n) order by n)
        from generate_subscripts(p.choices,1) n)) order by created_at desc) from bd_portal.polls p),'[]'::jsonb),
    'president',coalesce(public.current_user_role()='president',false),
    'proxies',case when public.current_user_role()='president' then coalesce((
      select jsonb_agg(to_jsonb(p)-'checked_by' order by checked_at desc) from bd_portal.proxies p
    ),'[]'::jsonb) else '[]'::jsonb end
  );
end $$;

create function public.bd_topic(topic_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not bd_portal.board() then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg((to_jsonb(r)-'author')||
    jsonb_build_object('mine',r.author=auth.uid()) order by created_at,id)
    from bd_portal.replies r where topic=topic_id),'[]'::jsonb);
end $$;

create function public.bd_community_work(op text,p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  item uuid:=(p->>'id')::uuid;
  topic_id uuid;
  topic_state text;
  current_poll bd_portal.polls%rowtype;
  poll_choices text[];
  selection integer;
  meeting_id uuid;
begin
  if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
  case op
    when 'topic' then
      insert into bd_portal.topics(title,body,author) values(trim(p->>'title'),trim(p->>'body'),who) returning id into item;
    when 'reply' then
      select status into strict topic_state from bd_portal.topics where id=item for update;
      if topic_state<>'Open' then raise exception 'This discussion is closed to replies.'; end if;
      insert into bd_portal.replies(topic,body,author) values(item,trim(p->>'body'),who);
      update bd_portal.topics set updated_at=clock_timestamp() where id=item;
    when 'topic_status' then
      update bd_portal.topics set status=p->>'status',updated_at=clock_timestamp()
        where id=item and status=p->>'previous';
      if not found then raise exception 'This discussion changed. Refresh and try again.'; end if;
    when 'reply_visibility' then
      update bd_portal.replies set hidden=(p->>'hidden')::boolean where id=item returning topic into topic_id;
      if topic_id is null then raise exception 'Reply unavailable.'; end if;
    when 'poll' then
      poll_choices:=array(select trim(value) from jsonb_array_elements_text(p->'choices') with ordinality as c(value,n) order by n);
      if exists(select from unnest(poll_choices) x where x is null or length(x) not between 1 and 120)
        or cardinality(poll_choices)<>(select count(distinct lower(x)) from unnest(poll_choices) x)
      then raise exception 'Enter distinct choices of up to 120 characters.'; end if;
      insert into bd_portal.polls(title,body,choices,author)
        values(trim(p->>'title'),coalesce(trim(p->>'body'),''),poll_choices,who) returning id into item;
    when 'poll_state' then
      update bd_portal.polls set state=p->>'state' where id=item and
        ((state='Draft' and p->>'state'='Open') or (state='Open' and p->>'state'='Closed'));
      if not found then raise exception 'This survey changed. Refresh and try again.'; end if;
    when 'answer' then
      select * into strict current_poll from bd_portal.polls where id=item for update;
      selection:=(p->>'choice')::integer;
      if current_poll.state<>'Open' or selection is null
        or selection not between 1 and cardinality(current_poll.choices) then raise exception 'This choice is unavailable.'; end if;
      insert into bd_portal.poll_answers(poll,account,choice) values(item,who,selection)
        on conflict(poll,account) do update set choice=excluded.choice;
    when 'proxy' then
      if public.current_user_role() is distinct from 'president' then raise insufficient_privilege; end if;
      meeting_id:=(p->>'meeting')::uuid;
      if not exists(select from bd_portal.entries where id=meeting_id and kind='event' and not archived) then
        raise exception 'Choose an active calendar event.';
      end if;
      if (select count(*) from bd_portal.roster where unit=p->>'unit' and ended_at is null and voter)<>1 then
        raise exception 'Resolve the voting designation for this unit first.';
      end if;
      insert into bd_portal.proxies(meeting,unit,holder,reference,checked_by)
        values(meeting_id,p->>'unit',trim(p->>'holder'),trim(p->>'reference'),who) returning id into item;
    when 'void_proxy' then
      if public.current_user_role() is distinct from 'president' then raise insufficient_privilege; end if;
      if length(coalesce(trim(p->>'reason'),''))=0 then raise exception 'Enter a reason.'; end if;
      update bd_portal.proxies set voided_at=clock_timestamp(),void_reason=trim(p->>'reason')
        where id=item and voided_at is null;
      if not found then raise exception 'Proxy already voided.'; end if;
    else raise insufficient_privilege;
  end case;
  insert into bd_portal.history(actor,action,target) values(who,op,item);
  return item;
end $$;

create function public.bd_launch_review() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'president' then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'archive',coalesce((select jsonb_object_agg(category,total) from (
      select category,count(*) total from bd_portal.archive group by category
    ) counts),'{}'::jsonb),
    'units',(select count(*) from bd_portal.units),
    'voting_review',(select count(*) from bd_portal.property u where (select count(*) from bd_portal.roster r
      where r.unit=u.code and r.ended_at is null and r.voter)<>1),
    'owner_accounts',(select count(distinct account) from bd_portal.memberships where revoked_at is null),
    'library_files',(select count(*) from bd_portal.entries where kind='document' and not archived),
    'request_files',(select count(*) from bd_portal.request_files),
    'unassigned_files',(select count(*) from storage.objects o where
      (o.bucket_id='bd-hoa-private' and not exists(select from bd_portal.entries where object_key=o.name)) or
      (o.bucket_id='bd-request-files' and not exists(select from bd_portal.request_files where object_key=o.name)))
  );
end $$;
revoke all on function public.bd_community(),public.bd_topic(uuid),public.bd_community_work(text,jsonb),
  public.bd_launch_review() from public,anon;
grant execute on function public.bd_community(),public.bd_topic(uuid),public.bd_community_work(text,jsonb),
  public.bd_launch_review() to authenticated;
