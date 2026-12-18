-- Count actual recipients separately from source roster rows.
create or replace function bd_portal.notice_groups() returns jsonb
language sql stable security definer set search_path='' as $$
 with targets as (
   select r.unit,r.account,g.key from bd_portal.roster r
   cross join lateral unnest(array[
    case when r.relationship='Owner' then 'owners' end,
    case when r.relationship='Manager' then 'managers' end,
    case when r.voter then 'voters' end,
    case when r.relationship='Owner' then 'street:'||left(r.unit,2) end,
    case when r.relationship='Owner' then 'unit:'||r.unit end
   ]) g(key) where r.ended_at is null and g.key is not null
 ), totals as (
   select key,count(distinct unit) units,count(*) contacts,count(distinct account) accounts from targets group by key
   union all select 'board',0,count(*),count(*) from (
    select user_id from public.profiles where active and role in ('president','admin')
    union select accepted from bd_portal.invites where accepted is not null and revoked is null and access in ('member','admin')
   ) people
 )
 select jsonb_object_agg(key,jsonb_build_object('units',units,'contacts',contacts,'accounts',accounts)) from totals
$$;

create table bd_portal.muted_topics(
 account uuid references auth.users on delete cascade,
 topic uuid references bd_portal.topics on delete cascade,primary key(account,topic)
);
alter table bd_portal.muted_topics enable row level security;
revoke all on bd_portal.muted_topics from public,anon,authenticated;
create function public.bd_topic_notifications(topic_id uuid,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from bd_portal.topics t where id=topic_id and bd_portal.sees_topic(t)) then raise insufficient_privilege; end if;
 if enabled then delete from bd_portal.muted_topics where account=auth.uid() and topic=topic_id;
 else insert into bd_portal.muted_topics values(auth.uid(),topic_id) on conflict do nothing; end if;
end $$;
revoke all on function public.bd_topic_notifications(uuid,boolean) from public,anon;
grant execute on function public.bd_topic_notifications(uuid,boolean) to authenticated;
create or replace function bd_portal.feed() returns table(item_type text,item_id uuid,stamp timestamptz,title text,body text)
language sql stable security definer set search_path='' as $$
 select 'notice',n.id,n.publish_at,n.title,n.body from bd_portal.notices n
 where n.state='posted' and n.publish_at<=now() and (bd_portal.board()
 or (n.audience='board' and bd_portal.has_role('member'))
 or (n.audience<>'board' and bd_portal.has_role('manager') and n.author=auth.uid())
 or (n.audience='managers' and exists(select from bd_portal.roster where account=auth.uid() and relationship='Manager' and ended_at is null))
 or exists(select from bd_portal.memberships m where m.account=auth.uid() and m.revoked_at is null and
 (n.audience='owners' or (n.audience='street' and left(m.unit,2)=n.scope) or (n.audience='unit' and m.unit=n.scope)
 or (n.audience='voters' and exists(select from bd_portal.roster r where r.account=m.account and r.unit=m.unit and r.ended_at is null and r.voter)))))
 union all select 'request',r.id,r.updated_at,r.title,coalesce(r.unit,'Unit pending')||' · '||r.status from bd_portal.requests r where bd_portal.can_request(r.id)
 union all select 'topic',t.id,t.updated_at,t.title,'Discussion updated' from bd_portal.topics t where bd_portal.sees_topic(t) and t.status<>'Hidden' and not exists(select from bd_portal.muted_topics where account=auth.uid() and topic=t.id)
 union all select 'event',e.id,e.created_at,e.title,to_char(e.starts_at at time zone 'America/New_York','Mon DD, YYYY HH12:MI AM')||' ET'
 from bd_portal.entries e where e.kind='event' and not e.archived and e.starts_at>=now() and
 ((e.audience='owners' and (bd_portal.owner() or bd_portal.operations())) or (e.audience='board' and (bd_portal.board() or bd_portal.has_role('member'))))
$$;
create or replace function public.bd_community() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if who is null or not (bd_portal.board() or bd_portal.owner() or bd_portal.has_role('member')) then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'topics',coalesce((select jsonb_agg((to_jsonb(t)-'author')||
      jsonb_build_object('muted',exists(select from bd_portal.muted_topics where account=who and topic=t.id),'replies',(select count(*) from bd_portal.replies where topic=t.id and not hidden))
      order by updated_at desc) from bd_portal.topics t where bd_portal.sees_topic(t)),'[]'::jsonb),
    'polls',coalesce((select jsonb_agg((to_jsonb(p)-'author')||jsonb_build_object(
      'selection',(select choice from bd_portal.poll_answers where poll=p.id and account=who),
      'counts',(select jsonb_agg((select count(*) from bd_portal.poll_answers a where a.poll=p.id and a.choice=n) order by n)
        from generate_subscripts(p.choices,1) n)) order by created_at desc) from bd_portal.polls p where bd_portal.board()),'[]'::jsonb),
    'president',coalesce(public.current_user_role()='president',false),
    'proxies',case when public.current_user_role()='president' then coalesce((
      select jsonb_agg(to_jsonb(p)-'checked_by' order by checked_at desc) from bd_portal.proxies p
    ),'[]'::jsonb) else '[]'::jsonb end
  );
end $$;
create or replace function public.bd_resource_save(p jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  item uuid:=(p->>'id')::uuid;
  resource_kind text:=p->>'kind';
  visibility text:=p->>'audience';
  event_time timestamptz;
  hidden boolean:=coalesce((p->>'archived')::boolean,false);
begin
  if who is null or not (bd_portal.board() or (bd_portal.has_role('manager') and resource_kind='event' and visibility in ('draft','owners'))) then raise insufficient_privilege; end if;
  if resource_kind not in ('document','event') or (visibility not in ('draft','board') and not (resource_kind='event' and visibility='owners')) then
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
      where id=item and kind=resource_kind and (bd_portal.board() or (author=who and audience='draft') or audience='owners') and revision=(p->>'revision')::integer;
    if not found then raise exception 'This item changed. Refresh and try again.'; end if;
  end if;
  insert into bd_portal.history(actor,action,target,detail)
    values(who,'resource_save',item,case when hidden then 'archived' else visibility end);
  if p->>'id' is null and resource_kind='event' then
    for k in 1..least(12,coalesce((p->>'repeat')::int,1))-1 loop
      insert into bd_portal.entries(kind,title,body,starts_at,audience,author)
      values('event',trim(p->>'title'),coalesce(trim(p->>'body'),''),
        bd_portal.eastern_time(((p->>'when')::timestamp+case when p->>'frequency'='monthly' then make_interval(months=>k) else make_interval(weeks=>k) end)::text),visibility,who);
    end loop;
  end if;
  return item;
end $$;
create or replace function public.bd_workspace() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); staff boolean:=bd_portal.board(); codes text[];
begin
 select array_agg(unit order by unit) into codes from bd_portal.memberships where account=uid and revoked_at is null;
 if not bd_portal.portal_access() then raise insufficient_privilege; end if;
 return jsonb_build_object('board',staff,'ops',bd_portal.operations(),'member',bd_portal.has_role('member'),'tech',bd_portal.has_role('tech'),
 'rentals',coalesce((select jsonb_agg(unit order by unit) from bd_portal.roster where account=uid and ended_at is null and relationship='Manager'),'[]'),
 'technicians',case when bd_portal.operations() then coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',email)) from bd_portal.invites where access='tech' and accepted is not null and revoked is null),'[]') end,
 'summary',case when staff then jsonb_build_object('pending',(select count(*) from bd_portal.invites where accepted is null and revoked is null and expires>now()),
 'owners',(select count(distinct account) from bd_portal.memberships where revoked_at is null),
 'listed',(select count(*) from bd_portal.entries where kind='document' and not archived),
 'bytes',(select coalesce(sum((metadata->>'size')::bigint),0) from storage.objects where bucket_id in ('bd-request-files','bd-hoa-private')),
 'activity',(select jsonb_agg(to_jsonb(a)) from (select action,happened_at from bd_portal.history order by id desc limit 6)a)) end,
 'units',coalesce(codes,'{}'::text[]),
 'review',case when bd_portal.operations() then (select jsonb_agg(to_jsonb(u) order by code) from (
   select p.code, count(r.id) filter(where r.relationship='Owner') as owner_rows,
      count(r.id) filter(where r.relationship='Manager') as manager_rows,
      count(r.id) filter(where r.voter) as voting_labels
   from bd_portal.property p left join bd_portal.roster r on p.code=r.unit and r.ended_at is null
   group by p.code
 ) u) end,
 'entries',coalesce((select jsonb_agg(to_jsonb(e)-'author' order by created_at desc)
 from bd_portal.entries e where staff or (not archived and ((audience='owners' and codes is not null) or (audience='board' and bd_portal.has_role('member'))))
 or (bd_portal.has_role('manager') and kind='event' and ((author=uid and audience='draft') or audience='owners'))),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg((to_jsonb(r)-'author')-case when bd_portal.operations() then '_none' else 'technician' end order by updated_at desc)
 from bd_portal.requests r where bd_portal.can_request(r.id)),'[]'::jsonb));
end $$;
