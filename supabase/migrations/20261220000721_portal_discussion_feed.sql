alter table bd_portal.topics add column pinned_at timestamptz;
create table bd_portal.topic_votes (
 topic uuid references bd_portal.topics on delete cascade,
 account uuid references auth.users on delete cascade,
 vote smallint not null check(vote in (-1,1)),
 primary key(topic,account)
);
create index topic_votes_account_idx on bd_portal.topic_votes(account);
alter table bd_portal.topic_votes enable row level security;
revoke all on bd_portal.topic_votes from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.bd_community()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare who uuid:=auth.uid();
begin
  if who is null or not (bd_portal.board() or bd_portal.owner() or bd_portal.has_role('member')) then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'topics',coalesce((select jsonb_agg((to_jsonb(t)-'author')||
      jsonb_build_object('mine',t.author=who,'display_name',(select nullif(trim(pref.name),'') from bd_portal.preferences pref where pref.account=t.author and pref.listed),
      'likes',(select count(*) from bd_portal.topic_votes v where v.topic=t.id and vote=1),
      'dislikes',(select count(*) from bd_portal.topic_votes v where v.topic=t.id and vote=-1),
      'vote',coalesce((select vote from bd_portal.topic_votes v where v.topic=t.id and account=who),0),
      'muted',exists(select from bd_portal.muted_topics where account=who and topic=t.id),'replies',(select count(*) from bd_portal.replies where topic=t.id and not hidden))
      order by pinned_at desc nulls last, updated_at desc) from bd_portal.topics t where bd_portal.sees_topic(t)),'[]'::jsonb),
    'polls',coalesce((select jsonb_agg((to_jsonb(p)-'author')||jsonb_build_object(
      'selection',(select choice from bd_portal.poll_answers where poll=p.id and account=who),
      'counts',(select jsonb_agg((select count(*) from bd_portal.poll_answers a where a.poll=p.id and a.choice=n) order by n)
        from generate_subscripts(p.choices,1) n)) order by created_at desc) from bd_portal.polls p where bd_portal.board()),'[]'::jsonb),
    'president',coalesce(public.current_user_role()='president',false),
    'proxies',case when bd_portal.allowed('elections') then coalesce((
      select jsonb_agg(to_jsonb(p)-'checked_by' order by checked_at desc) from bd_portal.proxies p
    ),'[]'::jsonb) else '[]'::jsonb end
  );
end $function$
;
CREATE OR REPLACE FUNCTION public.bd_topic(topic_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not exists(select from bd_portal.topics t where id=topic_id and bd_portal.sees_topic(t)) then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg((to_jsonb(r)-'author')||
    jsonb_build_object('display_name',(select nullif(trim(pref.name),'') from bd_portal.preferences pref where pref.account=r.author and pref.listed),'mine',r.author=auth.uid()) order by created_at,id)
    from bd_portal.replies r where topic=topic_id and (not hidden or bd_portal.board())),'[]'::jsonb);
end $function$
;
CREATE OR REPLACE FUNCTION public.bd_community_work(op text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if who is null or not (bd_portal.board() or (op in ('topic','reply','vote','delete_topic') and (bd_portal.owner() or bd_portal.has_role('member')))) then raise insufficient_privilege; end if;
  case op
    when 'vote','delete_topic','pin_topic' then
      perform 1 from bd_portal.topics t where t.id=item and bd_portal.sees_topic(t) for update;
      if not found then raise exception 'Discussion unavailable.'; end if;
      if op='vote' then
        if p->>'vote'='0' then
          delete from bd_portal.topic_votes where topic=item and account=who;
        else
          insert into bd_portal.topic_votes values(item,who,(p->>'vote')::smallint)
            on conflict(topic,account) do update set vote=excluded.vote;
        end if;
        return item;
      elsif op='pin_topic' then
        if not bd_portal.board() then raise insufficient_privilege; end if;
        update bd_portal.topics set pinned_at=case when (p->>'pin')::boolean then clock_timestamp() end where id=item;
      else
        delete from bd_portal.topics where id=item and (author=who or bd_portal.board());
        if not found then raise insufficient_privilege; end if;
      end if;
    when 'topic' then
      if not bd_portal.board() and not (case when p->>'audience'='owners' then bd_portal.owner() else bd_portal.has_role('member') end) then raise insufficient_privilege; end if;
      insert into bd_portal.topics(audience,title,body,author) values(coalesce(p->>'audience','board'),trim(p->>'title'),trim(p->>'body'),who) returning id into item;
    when 'reply' then
      select status into strict topic_state from bd_portal.topics t where id=item and bd_portal.sees_topic(t) for update;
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
      if not bd_portal.allowed('elections') then raise insufficient_privilege; end if;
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
      if not bd_portal.allowed('elections') then raise insufficient_privilege; end if;
      if length(coalesce(trim(p->>'reason'),''))=0 then raise exception 'Enter a reason.'; end if;
      update bd_portal.proxies set voided_at=clock_timestamp(),void_reason=trim(p->>'reason')
        where id=item and voided_at is null;
      if not found then raise exception 'Proxy already voided.'; end if;
    else raise insufficient_privilege;
  end case;
  insert into bd_portal.history(actor,action,target) values(who,op,item);
  return item;
end $function$
;
