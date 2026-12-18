-- Portal operations. No email, file transfers or automatic owner publication.
alter table bd_portal.invites drop constraint invites_access_check, drop constraint invites_check,
 add column issued_at timestamptz default now(), add column joined_at timestamptz,
 add check(access in ('admin','owner','member','manager','tech','rental')),
 add check((access in ('owner','rental'))=(unit is not null) and (unit is null)=(contact is null));
create unique index portal_job on bd_portal.invites(accepted) where unit is null and revoked is null;
create function bd_portal.has_role(wanted text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from bd_portal.invites i where i.accepted=auth.uid() and i.access=wanted and i.revoked is null)
$$;
create function bd_portal.rents(code text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from bd_portal.roster where account=auth.uid() and relationship='Manager' and ended_at is null and unit=code)
$$;
create function bd_portal.owner() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from bd_portal.memberships where account=auth.uid() and revoked_at is null)
$$;
create function bd_portal.operations() returns boolean language sql stable security definer set search_path='' as $$
 select bd_portal.board() or bd_portal.has_role('manager')
$$;
revoke all on function bd_portal.has_role(text),bd_portal.rents(text),bd_portal.owner(),bd_portal.operations() from public,anon,authenticated;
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
create or replace function public.bd_invite_valid(token text,address text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from bd_portal.invites i where i.digest=sha256(convert_to(token,'UTF8'))
  and i.email=lower(trim(address)) and i.accepted is null and i.revoked is null and i.expires>now()
  and bd_portal.staff(i.issuer) and (i.unit is null or exists(select from bd_portal.roster r
    where r.id=i.contact and r.ended_at is null and r.relationship=case when i.access='owner' then 'Owner' else 'Manager' end and r.account is null
      and lower(trim(r.email))=i.email and r.unit=i.unit)))
$$;
create or replace function public.bd_accept_invite(token text) returns void
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); address text; item bd_portal.invites;
begin
 select lower(email) into strict address from auth.users where id=who and email_confirmed_at is not null for share;
 select * into strict item from bd_portal.invites where digest=sha256(convert_to(token,'UTF8')) for update;
 if not public.bd_invite_valid(token,address) or (item.unit is null and bd_portal.board()) then raise insufficient_privilege; end if;
 if item.unit is not null then
   update bd_portal.roster set account=who,invitation='None' where id=item.contact and unit=item.unit
     and lower(trim(email))=address and relationship=case when item.access='owner' then 'Owner' else 'Manager' end and ended_at is null and account is null;
   if not found then raise insufficient_privilege; end if;
 end if;
 if item.access='owner' then
   insert into bd_portal.memberships(account,unit,approved_by) values(who,item.unit,item.issuer)
     on conflict(account,unit) do update set approved_by=excluded.approved_by,approved_at=now(),revoked_at=null
       where bd_portal.memberships.revoked_at is not null;
   if not found then raise insufficient_privilege; end if;
 end if;
 update bd_portal.invites set accepted=who,joined_at=clock_timestamp() where id=item.id;
 insert into bd_portal.history(actor,action,target,detail) values(who,'invite-accepted',item.id,item.access);
end $$;

-- No inferred claimant. Preserve the original reporter and dates in the archive.
alter table bd_portal.requests alter column author drop not null, alter column unit drop not null,
 add column legacy_no integer unique, add column original_date text,
 add column technician uuid references bd_portal.invites,
 add check(legacy_no is not null or (author is not null and unit is not null));
alter table bd_portal.request_updates add column internal boolean not null default false;
insert into bd_portal.requests(legacy_no,unit,title,body,kind,original_date)
 select source_id,unit_code,left(coalesce(nullif(trim(payload#>>'{2,8}'),''),'Request #'||source_id),120),
 left(concat_ws(E'\n',payload#>>'{3,1}',payload#>>'{3,8}'),4000),
 case when payload#>>'{3,1}' ilike '%architect%' then 'Architectural' else 'Maintenance' end,payload#>>'{1,1}'
 from bd_portal.archive where category='service' and label='Open' on conflict(legacy_no) do nothing;

create or replace function bd_portal.can_request(id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select from bd_portal.requests r where r.id=can_request.id and (
 bd_portal.operations() or exists(select from bd_portal.invites i where i.id=r.technician and i.accepted=auth.uid() and i.access='tech' and i.revoked is null)
 or (r.author=auth.uid() and (bd_portal.rents(r.unit) or exists(select from bd_portal.memberships m where m.account=auth.uid() and m.unit=r.unit and m.revoked_at is null)))))
$$;
create or replace function public.bd_request_detail(ticket uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not bd_portal.can_request(ticket) then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'updates',coalesce((select jsonb_agg(to_jsonb(u)-'actor' order by created_at,id)
      from bd_portal.request_updates u where request_id=ticket and (not internal or bd_portal.operations())),'[]'::jsonb),
    'files',coalesce((select jsonb_agg(to_jsonb(f) order by created_at)
      from bd_portal.request_files f where request_id=ticket),'[]'::jsonb)
  );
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
    update bd_portal.requests set updated_at=clock_timestamp() where id=ticket;
  end if;
  insert into bd_portal.history(actor,action,target,detail) values(who,'request_'||op,ticket,p->>'status');
  return ticket;
end $$;

alter table bd_portal.preferences add column share_email boolean not null default false,add column share_phone boolean not null default false;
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
    insert into bd_portal.preferences(account,name,email,phone,mailing,updates,listed)
    values(who,trim(changes->>'name'),contact_email,trim(changes->>'phone'),trim(changes->>'mailing'),
      (changes->>'updates')::boolean,(changes->>'listed')::boolean)
    on conflict(account) do update set name=excluded.name,email=excluded.email,phone=excluded.phone,
      mailing=excluded.mailing,updates=excluded.updates,listed=excluded.listed,share_email=excluded.share_email,share_phone=excluded.share_phone,revision=bd_portal.preferences.revision+1;
  end if;
  return jsonb_build_object('profile',(select to_jsonb(p)-'account' from bd_portal.preferences p where account=who),
    'units',mine,'directory',coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'unit',m.unit,'email',case when p.share_email then p.email end,'phone',case when p.share_phone then p.phone end) order by p.name)
      from bd_portal.preferences p join bd_portal.memberships m using(account)
      where p.listed and m.revoked_at is null),'[]'::jsonb));
end $$;

alter table bd_portal.notices drop constraint notices_check,
 add check(state<>'posted' or publish_at is not null);
alter table bd_portal.topics add column audience text not null default 'board' check(audience in ('board','owners'));
alter table bd_portal.reads drop constraint reads_item_type_check, add check(item_type in ('notice','request','topic','event'));
create function bd_portal.sees_topic(t bd_portal.topics) returns boolean language sql stable security definer set search_path='' as $$
 select bd_portal.board() or (t.status<>'Hidden' and ((t.audience='board' and bd_portal.has_role('member'))
 or (t.audience='owners' and bd_portal.owner())))
$$;
revoke all on function bd_portal.sees_topic(bd_portal.topics) from public,anon,authenticated;
create or replace function public.bd_community() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if who is null or not (bd_portal.board() or bd_portal.owner() or bd_portal.has_role('member')) then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'topics',coalesce((select jsonb_agg((to_jsonb(t)-'author')||
      jsonb_build_object('replies',(select count(*) from bd_portal.replies where topic=t.id and not hidden))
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
create or replace function public.bd_topic(topic_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(select from bd_portal.topics t where id=topic_id and bd_portal.sees_topic(t)) then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg((to_jsonb(r)-'author')||
    jsonb_build_object('mine',r.author=auth.uid()) order by created_at,id)
    from bd_portal.replies r where topic=topic_id and (not hidden or bd_portal.board())),'[]'::jsonb);
end $$;
create or replace function public.bd_community_work(op text,p jsonb) returns uuid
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
  if who is null or not (bd_portal.board() or (op in ('topic','reply') and (bd_portal.owner() or bd_portal.has_role('member')))) then raise insufficient_privilege; end if;
  case op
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
      where id=item and kind=resource_kind and (bd_portal.board() or author=who or audience='owners') and revision=(p->>'revision')::integer;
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
create or replace function bd_portal.can_read_file(k text) returns boolean language sql stable security definer set search_path=''
as $$ select exists(select from bd_portal.entries e where e.object_key=k and
 (bd_portal.board() or (bd_portal.has_role('member') and e.audience='board' and not e.archived) or (not e.archived and e.audience='owners' and exists(select from bd_portal.memberships m
 where m.account=auth.uid() and m.revoked_at is null)))) $$;
create or replace function public.bd_notice_save(p jsonb) returns uuid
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
  if who is null or not bd_portal.operations() then raise insufficient_privilege; end if;
  if not bd_portal.board() and (audience_name='board' or (wanted is not null and not exists(select from bd_portal.notices where id=wanted and author=who and audience<>'board'))) then raise insufficient_privilege; end if;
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

create function bd_portal.portal_access() returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (bd_portal.operations() or bd_portal.owner() or bd_portal.has_role('member')
 or bd_portal.has_role('tech') or exists(select from bd_portal.roster where account=auth.uid() and relationship='Manager' and ended_at is null))
$$;
revoke all on function bd_portal.portal_access() from public,anon,authenticated;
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
 union all select 'topic',t.id,t.updated_at,t.title,'Discussion updated' from bd_portal.topics t where bd_portal.sees_topic(t) and t.status<>'Hidden'
 union all select 'event',e.id,e.created_at,e.title,to_char(e.starts_at at time zone 'America/New_York','Mon DD, YYYY HH12:MI AM')||' ET'
 from bd_portal.entries e where e.kind='event' and not e.archived and e.starts_at>=now() and
 ((e.audience='owners' and (bd_portal.owner() or bd_portal.operations())) or (e.audience='board' and (bd_portal.board() or bd_portal.has_role('member'))))
$$;
create or replace function public.bd_communications() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  staff boolean:=bd_portal.operations();
begin
  if not bd_portal.portal_access() then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'groups',case when staff then bd_portal.notice_groups() end,
    'notices',case when staff then coalesce((
      select jsonb_agg((to_jsonb(n)-'author')||jsonb_build_object(
        'scheduled',n.state='posted' and n.publish_at>now(),
        'local',to_char(n.publish_at at time zone 'America/New_York','YYYY-MM-DD"T"HH24:MI')
      ) order by n.updated_at desc) from bd_portal.notices n where bd_portal.board() or (n.author=who and n.audience<>'board')
    ),'[]'::jsonb) else '[]'::jsonb end,
    'feed',coalesce((
      select jsonb_agg(to_jsonb(f)||jsonb_build_object('unread',r.seen_version is distinct from f.stamp)
        order by f.stamp desc) from bd_portal.feed() f
        left join bd_portal.reads r on r.account=who and r.item_id=f.item_id and r.item_type=f.item_type
    ),'[]'::jsonb)
  );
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
 or (bd_portal.has_role('manager') and kind='event' and (author=uid or audience='owners'))),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg((to_jsonb(r)-'author')-case when bd_portal.operations() then '_none' else 'technician' end order by updated_at desc)
 from bd_portal.requests r where bd_portal.can_request(r.id)),'[]'::jsonb));
end $$;

-- Roster, mailing and account exports stay with the president. Operational
-- reports for admins never return sign-in secrets or invitation URLs.
create function public.bd_report(report text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
 if not bd_portal.board() or (report in ('contacts','mailing','exclusions','voting','activity','registrations','history')
 and public.current_user_role() is distinct from 'president') then raise insufficient_privilege; end if;
 case report
 when 'contacts' then select jsonb_agg(to_jsonb(x)) into rows from (select unit,name,relationship,email,phone,voter,account is not null registered from bd_portal.roster where ended_at is null order by unit,name)x;
 when 'mailing' then select jsonb_agg(to_jsonb(x)) into rows from (select payload->>0 unit,payload->>1 resident,payload->>4 mailing_address from bd_portal.archive where category='directory' order by source_id)x;
 when 'exclusions' then select jsonb_agg(to_jsonb(x)) into rows from (select payload->>0 units,payload->>2 email,payload->>3 recorded,payload->>4 status,payload->>5 reason from bd_portal.archive where category='suppression')x;
 when 'voting' then select jsonb_agg(to_jsonb(x)) into rows from (select u.code unit,count(r.id) voters,string_agg(r.name,', ') designated,count(r.id)<>1 review from bd_portal.units u left join bd_portal.roster r on r.unit=u.code and r.ended_at is null and r.voter group by u.code order by u.code)x;
 when 'activity' then select jsonb_agg(to_jsonb(x)) into rows from (select h.happened_at,u.email actor,h.action,h.target,h.detail from bd_portal.history h join auth.users u on u.id=h.actor union all select p.created_at,u.email,p.action,p.actor,p.unit||' '||p.detail from bd_portal.property_log p join auth.users u on u.id=p.actor order by 1 desc)x;
 when 'registrations' then select jsonb_agg(to_jsonb(x)) into rows from (select i.email,i.access,i.unit,i.issued_at,i.expires,i.joined_at,i.revoked,u.last_sign_in_at,
 case when i.revoked is not null then 'Revoked' when i.accepted is not null and i.unit is not null and not exists(select from bd_portal.roster where id=i.contact and account=i.accepted and ended_at is null) then 'Ended'
 when i.accepted is not null then 'Active' when i.expires<=now() then 'Expired' else 'Pending' end status from bd_portal.invites i left join auth.users u on i.accepted=u.id order by issued_at desc)x;
 when 'history' then select jsonb_agg(to_jsonb(x)) into rows from (select source_id ticket,unit_code unit,label original_status,payload#>>'{1,1}' opened,payload#>>'{2,8}' title,payload#>>'{3,1}' category,payload#>>'{3,8}' details from bd_portal.archive where category='service' order by source_id desc)x;
 when 'posts' then select jsonb_agg(to_jsonb(x)) into rows from (select n.title,n.audience,n.scope,n.state,n.publish_at,(select count(*) from bd_portal.reads r where item_type='notice' and item_id=n.id and seen_version=n.publish_at) marked_read from bd_portal.notices n)x;
 when 'surveys' then select jsonb_agg(to_jsonb(x)) into rows from (select p.title,p.state,p.choices[k] choice,(select count(*) from bd_portal.poll_answers where poll=p.id and choice=k) responses from bd_portal.polls p cross join lateral generate_subscripts(p.choices,1) k)x;
 when 'storage' then select jsonb_agg(to_jsonb(x)) into rows from (select bucket_id bucket,count(*) files,sum((metadata->>'size')::bigint) bytes from storage.objects where bucket_id in ('bd-hoa-private','bd-request-files') group by bucket_id)x;
 else raise insufficient_privilege;
 end case;
 return coalesce(rows,'[]');
end $$;
revoke all on function public.bd_report(text) from public,anon;
grant execute on function public.bd_report(text) to authenticated;
