-- Staff permissions supplement the existing unit and job assignments.
create table bd_portal.group_rights (
  group_name text primary key check(group_name in ('admin','manager','member')),
  rights jsonb not null, revision integer not null default 1
);
alter table bd_portal.group_rights enable row level security;
revoke all on bd_portal.group_rights from public,anon,authenticated;
insert into bd_portal.group_rights values
 ('admin','{"units":true,"reports":true,"roles":true,"launch":true,"archive":false,"elections":false,"appoint":false}',1),
 ('manager','{"units":false,"archive":false}',1),
 ('member','{"units":false,"archive":false}',1);

create function bd_portal.allowed(feature text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (coalesce(public.current_user_role()='president',false) or exists(
   select from bd_portal.group_rights g where g.rights->feature='true'::jsonb and
   case when g.group_name='admin' then bd_portal.board() else bd_portal.has_role(g.group_name) end))
$$;
revoke all on function bd_portal.allowed(text) from public,authenticated,anon;

create function public.bd_group_rights(selected_group text default null, changes jsonb default null, expected integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior bd_portal.group_rights;
begin
 if auth.uid() is null or public.current_user_role() is distinct from 'president' then raise insufficient_privilege; end if;
 if selected_group is not null then
   select * into strict prior from bd_portal.group_rights where group_name=selected_group for update;
   if expected is distinct from prior.revision or changes is null or jsonb_typeof(changes)<>'object'
      or exists(select from jsonb_each(changes) where not prior.rights ? key or jsonb_typeof(value)<>'boolean')
      or exists(select from jsonb_object_keys(prior.rights) k where not changes ? k)
      then raise exception 'Invalid or stale permission set'; end if;
   update bd_portal.group_rights set rights=changes,revision=revision+1 where group_name=selected_group;
   if selected_group='admin' and changes->>'appoint'='false' and prior.rights->>'appoint'='true' then
     update bd_portal.invites i set revoked=now() where i.access='admin' and i.accepted is null and i.revoked is null
       and not exists(select from public.profiles where user_id=i.issuer and active and role='president');
   end if;
   insert into bd_portal.history(actor,action,target,detail) values(auth.uid(),'group-rights',auth.uid(),selected_group||': '||prior.rights::text||' -> '||changes::text);
 end if;
 return (select jsonb_object_agg(group_name,jsonb_build_object('rights',rights,'revision',revision)) from bd_portal.group_rights);
end $$;
revoke all on function public.bd_group_rights(text,jsonb,integer) from public,anon;
grant execute on function public.bd_group_rights(text,jsonb,integer) to authenticated;

CREATE OR REPLACE FUNCTION public.bd_properties()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not bd_portal.allowed('units') then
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
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_property_change(op text, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if actor_id is null or not bd_portal.allowed('units') then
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
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_archive(section text, query_text text DEFAULT ''::text, filter_label text DEFAULT ''::text, page_number integer DEFAULT 0, record_id integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  if auth.uid() is null or not bd_portal.allowed('archive') then
    raise insufficient_privilege;
  end if;
  if record_id is not null then
    select jsonb_build_object('rows',payload) into result
    from bd_portal.archive where category=section and source_id=record_id;
    if result is not null and section in ('files','service') then
      result := result || jsonb_build_object('verified_originals',coalesce((
        select jsonb_agg(jsonb_build_object(
          'title',f.title,'extension',f.ext,'bytes',octet_length(f.content)
        ) order by f.title)
        from bd_portal.file_pilot f
        where (section='files' and f.inventory_id=record_id)
           or (section='service' and f.request_no=record_id)
      ),'[]'::jsonb));
    end if;
    return result;
  end if;
  with matches as materialized (
    select source_id, unit_code, label, title,
      case
        when section='announcements' then
          case when payload->>3='true' then 'Full text' else 'Preview only' end
        when section='discussions' then
          case when jsonb_array_length(payload->2)=0 then 'Index only'
               else jsonb_array_length(payload->2)::text || ' of ' || (payload->>1) || ' messages' end
      end as coverage
    from bd_portal.archive
    where category=section and (filter_label='' or label=filter_label)
      and (query_text='' or strpos(lower(concat_ws(' ',source_id,unit_code,title,label,
        case when section='announcements' then concat_ws(' ',payload->>1,payload->>2)
             when section='discussions' then (
               select string_agg(concat_ws(' ',post->>0,post->>2),' ')
               from jsonb_array_elements(payload->2) as post
             ) end)),lower(left(query_text,150)))>0)
  ), page as (
    select * from matches order by source_id desc limit 25 offset greatest(0,least(page_number,10000))*25
  )
  select jsonb_build_object(
    'total',(select count(*) from matches),
    'items',coalesce((select jsonb_agg(to_jsonb(p) order by source_id desc) from page p),'[]'::jsonb),
    'labels',(select jsonb_agg(distinct label order by label) from bd_portal.archive where category=section)
  ) into result;
  return result;
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_launch_review()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not bd_portal.allowed('launch') then raise insufficient_privilege; end if;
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

CREATE OR REPLACE FUNCTION public.bd_review_proxy(appointment uuid, approve boolean, note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f bd_portal.forms; d bd_portal.delegations;
begin
 if not bd_portal.allowed('elections') or approve is null then raise insufficient_privilege;end if;
 select * into strict f from bd_portal.forms where id=(select form from bd_portal.delegations where id=appointment) for update;
 select * into strict d from bd_portal.delegations where id=appointment and state='Pending';
 if auth.uid() in (d.owner_id,d.holder) or f.closes<=clock_timestamp() or f.closed is not null or not exists(select from bd_portal.election_clearance where form=f.id)
 then raise insufficient_privilege;end if;
 if not approve and coalesce(length(trim(note)),0)=0 then raise exception 'Enter a reason.';end if;
 if approve and (not exists(select from bd_portal.memberships where account=d.holder and revoked_at is null)
   or not exists(select from bd_portal.electors() v join bd_portal.electorate e on e.contact=v.contact and e.unit=v.code where e.form=f.id and e.unit=d.unit and v.person=d.owner_id))
 then raise exception 'Review eligibility again.';end if;
 update bd_portal.delegations set state=case when approve then 'Approved' else 'Rejected' end,reviewer=auth.uid(),reason=note,reviewed=clock_timestamp() where id=d.id;
 insert into bd_portal.history(actor,action,target,detail) values(auth.uid(),case when approve then 'proxy_approve' else 'proxy_reject' end,f.id,d.unit);
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_report(report text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rows jsonb;
begin
 if not bd_portal.board() or (report in ('contacts','mailing','exclusions','voting','activity','registrations','history')
 and not bd_portal.allowed('reports')) then raise insufficient_privilege; end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_participate(op text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare who uuid:=auth.uid(); admin boolean:=bd_portal.board(); pres boolean:=coalesce(bd_portal.allowed('elections'),false);
 f bd_portal.forms; formal boolean; u text:=p->>'unit'; holder_id uuid; appointment bd_portal.delegations;
 acting boolean; target uuid; deadline timestamptz; signature_text text:=trim(p->>'signature');
begin
 if who is null or not bd_portal.portal_access() then raise insufficient_privilege; end if;
 if op='draft' then
  formal:=nullif(p->>'meeting','') is not null;
  if not admin or (formal and not pres) then raise insufficient_privilege;end if;
  perform bd_portal.check_form(p->'questions',null,formal);
  deadline:=bd_portal.eastern_time(p->>'closes');
  if deadline<=clock_timestamp() then raise exception 'Choose a future deadline.';end if;
  if formal and not exists(select from bd_portal.entries where id=(p->>'meeting')::uuid and kind='event' and not archived and audience='owners' and starts_at>=deadline)
   then raise exception 'Choose an owner meeting with a start time at or after the deadline.';end if;
  if p->>'audience' in ('unit','street') and not exists(select from bd_portal.units where case when p->>'audience'='unit' then code else left(code,2) end=p->>'scope')
   then raise exception 'Choose an existing unit or street.';end if;
  insert into bd_portal.forms(creator,title,description,questions,audience,scope,minutes,thanks,shared,delayed,meeting,quorum,terms,closes)
   values(who,trim(p->>'title'),coalesce(p->>'description',''),p->'questions',case when formal then 'voters' else p->>'audience' end,
    coalesce(p->>'scope',''),coalesce((p->>'minutes')::int,5),coalesce(p->>'thanks','Thank you. Your response was recorded.'),
    not formal and coalesce((p->>'shared')::boolean,false),formal or coalesce((p->>'delayed')::boolean,true),
    nullif(p->>'meeting','')::uuid,nullif(p->>'quorum','')::int,coalesce(p->>'terms',''),deadline) returning id into target;
 else
  select * into strict f from bd_portal.forms where id=(p->>'id')::uuid for update;
  target:=f.id; formal:=f.meeting is not null;
  if op in ('publish','discard','close') then
   if not admin or (formal and not pres) then raise insufficient_privilege;end if;
   if op='discard' and f.published is null and f.closed is null then
    update bd_portal.forms set closed=clock_timestamp() where id=f.id;
   elsif op='publish' and f.published is null and f.closed is null and f.closes>clock_timestamp() then
    if formal then
     if not exists(select from bd_portal.election_clearance where form=f.id) then raise exception 'Formal voting is locked pending review.';end if;
     perform 1 from bd_portal.entries where id=f.meeting and not archived and audience='owners' and starts_at>=f.closes for update;
     if not found or exists(select from bd_portal.proxies where meeting=f.meeting and voided_at is null) then raise exception 'Review the meeting and paper proxies.';end if;
     insert into bd_portal.electorate select f.id,code,contact from bd_portal.electors();
     if (select count(*) from bd_portal.electorate where form=f.id)<>(select count(*) from bd_portal.units)
      or f.quorum>(select count(*) from bd_portal.units) then raise exception 'Resolve voter designations and quorum first.';end if;
    end if;
    update bd_portal.forms set published=clock_timestamp() where id=f.id;
   elsif op='close' and not formal and f.published is not null and f.closed is null then
    update bd_portal.forms set closed=clock_timestamp() where id=f.id;
   else raise exception 'Check the status and deadline.';end if;
  else
   if f.published is null or f.closed is not null or f.closes<=clock_timestamp() then raise exception 'This form is not open.';end if;
   if not formal then
    if op is distinct from 'respond' or not bd_portal.form_recipient(f) then raise insufficient_privilege;end if;
    perform bd_portal.check_form(f.questions,coalesce(p->'answers','null'),false);
    insert into bd_portal.responses values(f.id,who,p->'answers');
   else
    if not exists(select from bd_portal.election_clearance where form=f.id) then raise insufficient_privilege;end if;
    select delegated into acting from bd_portal.form_units(f.id) where code=u and not voted;
    if not found then raise insufficient_privilege;end if;
    select * into appointment from bd_portal.delegations where form=f.id and unit=u and state in ('Pending','Approved');
    if op='cast' then
     if appointment.id is not null and not acting then raise exception 'Withdraw the proxy before voting directly.';end if;
     if (p->>'agree') is distinct from 'true' then raise exception 'Accept the terms first.';end if;
     perform bd_portal.check_form(f.questions,coalesce(p->'answers','null'),true);
     insert into bd_portal.participation values(f.id,u,who,acting,signature_text,clock_timestamp());
     insert into bd_portal.ballots(form,answers) values(f.id,p->'answers');
    elsif op='appoint' and not acting then
     if (p->>'agree') is distinct from 'true' then raise exception 'Accept the terms first.';end if;
     select a.id into holder_id from auth.users a where lower(a.email)=lower(trim(p->>'email')) and a.id<>who and a.email_confirmed_at is not null
      and exists(select from bd_portal.memberships where account=a.id and revoked_at is null);
     if holder_id is null then raise exception 'Choose another registered owner.';end if;
     update bd_portal.delegations set state='Replaced' where id=appointment.id;
     insert into bd_portal.delegations(form,unit,owner_id,holder,signature) values(f.id,u,who,holder_id,signature_text);
    elsif op='withdraw' and not acting and appointment.owner_id=who and appointment.id=(p->>'appointment')::uuid then
     update bd_portal.delegations set state='Withdrawn' where id=appointment.id;
    else raise insufficient_privilege;end if;
   end if;
  end if;
 end if;
 insert into bd_portal.history(actor,action,target,detail) values(who,'form_'||op,target,case when formal then u end);
 return target;
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_participation_list(formal boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare admin boolean:=bd_portal.board(); pres boolean:=coalesce(bd_portal.allowed('elections'),false);
 f bd_portal.forms; mine jsonb; rows jsonb:='[]'; ended boolean; eligible boolean; totals jsonb; n integer; pending jsonb; issues jsonb;
begin
 if not bd_portal.portal_access() then raise insufficient_privilege;end if;
 if formal and pres then
  select coalesce(jsonb_agg(u.code order by u.code),'[]') into issues from bd_portal.units u where not exists(select from bd_portal.electors() v where v.code=u.code);
 end if;
 for f in select * from bd_portal.forms where (meeting is not null)=formal and (published is not null or closed is null) order by created desc loop
  ended:=f.closed is not null or f.closes<=now();
  totals:=null; pending:='[]'; mine:='[]';
  if formal then
   select coalesce(jsonb_agg(to_jsonb(x) order by x.code),'[]') into mine from bd_portal.form_units(f.id) x;
   eligible:=jsonb_array_length(mine)>0;
   if not pres and (not eligible or f.published is null) then continue;end if;
   select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'unit',d.unit,'holder',a.email,'signature',d.signature,
     'state',d.state,'reason',d.reason,'submitted',d.submitted,'reviewed',d.reviewed,'own',d.owner_id=auth.uid(),
     'reviewable',pres and auth.uid() not in (d.owner_id,d.holder)) order by submitted desc),'[]') into pending
    from bd_portal.delegations d join auth.users a on a.id=d.holder where d.form=f.id and (pres or d.owner_id=auth.uid());
   select count(*) into n from bd_portal.participation where form=f.id;
  else
   eligible:=bd_portal.form_recipient(f);
   if not admin and (not eligible or f.published is null) then continue;end if;
   select count(*) into n from bd_portal.responses where form=f.id;
  end if;
  if f.published is not null and ((formal and pres and ended) or (not formal and (admin or f.shared) and (ended or not f.delayed))) then
   -- Aggregate in the database. Never send raw ballots or linked answers.
   with answers as (
    select answers as vals from bd_portal.responses where form=f.id
    union all select answers from bd_portal.ballots where form=f.id
   )
   select jsonb_agg(case when q->>'type'='comment' then
     case when admin then coalesce((select jsonb_agg(vals->>((idx-1)::int) order by vals->>((idx-1)::int)) from answers),'[]') else 'null'::jsonb end
     else (select jsonb_agg((select count(*) from answers where vals->((idx-1)::int) @> jsonb_build_array(c)) order by pos)
      from jsonb_array_elements(q->'choices') with ordinality choices(c,pos)) end order by idx) into totals
    from jsonb_array_elements(f.questions) with ordinality questions(q,idx);
  end if;
  rows:=rows||jsonb_build_array((to_jsonb(f)-'creator')||jsonb_build_object('eligible',eligible,'units',mine,'proxies',pending,'results',totals,
   'status',case when f.published is null then 'Draft' when ended then 'Closed' else 'Published' end,
   'cleared',exists(select from bd_portal.election_clearance where form=f.id),
   'responded',exists(select from bd_portal.responses where form=f.id and account=auth.uid()),
   'count',case when admin or totals is not null then n end,
   'represented',case when formal and pres then (select count(*) from (select unit from bd_portal.participation where form=f.id union
      select d.unit from bd_portal.delegations d where d.form=f.id and d.state='Approved') represented) end,
   'attendance',case when formal and pres then coalesce((select jsonb_agg(jsonb_build_object('unit',unit,'proxy',delegated,'recorded',recorded) order by unit)
      from bd_portal.participation where form=f.id),'[]') end));
 end loop;
 return jsonb_build_object('forms',rows,'issues',issues,'manage',case when formal then pres else admin end);
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_archive_enabled()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select auth.uid() is not null and coalesce(bd_portal.allowed('archive'),false) $function$
;

CREATE OR REPLACE FUNCTION public.bd_maintenance_links()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('code',code,'maintenance_id',maintenance_id)),'[]'::jsonb)
  from bd_portal.property where maintenance_id is not null and bd_portal.allowed('units')
$function$
;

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
      jsonb_build_object('muted',exists(select from bd_portal.muted_topics where account=who and topic=t.id),'replies',(select count(*) from bd_portal.replies where topic=t.id and not hidden))
      order by updated_at desc) from bd_portal.topics t where bd_portal.sees_topic(t)),'[]'::jsonb),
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

CREATE OR REPLACE FUNCTION public.bd_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); staff boolean:=bd_portal.board(); codes text[];
begin
 select array_agg(unit order by unit) into codes from bd_portal.memberships where account=uid and revoked_at is null;
 if not bd_portal.portal_access() then raise insufficient_privilege; end if;
 return jsonb_build_object('permissions',(select jsonb_object_agg(k,bd_portal.allowed(k)) from unnest(array['units','archive','reports','launch','elections','roles','appoint']) k),'board',staff,'ops',bd_portal.operations(),'member',bd_portal.has_role('member'),'tech',bd_portal.has_role('tech'),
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
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_invites(op text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$

declare
 pres boolean:=coalesce(public.current_user_role()='president',false);
 oldgrant bd_portal.invites;
 who uuid:=auth.uid(); address text:=lower(trim(p->>'email')); kind text:=p->>'access';
 code text:=nullif(p->>'unit',''); person uuid; secret text; item bd_portal.invites;
begin
 if who is null or not bd_portal.board() then raise insufficient_privilege; end if;
 if op in ('create','change_role') and not pres then
   perform 1 from bd_portal.group_rights where group_name='admin' for share;
   if exists(select from bd_portal.invites where email=address and access='admin' and revoked is null and accepted is null and code is null) then raise insufficient_privilege;end if;
 end if;
 if op='change_role' then
   if not bd_portal.allowed('roles') or (kind='admin' and not bd_portal.allowed('appoint')) or kind is null or kind not in ('admin','member','manager','tech') then raise insufficient_privilege; end if;
   select * into strict oldgrant from bd_portal.invites i where i.id=(p->>'id')::uuid
     and i.revoked is null and i.accepted is not null and i.accepted<>who
     and i.access=p->>'previous' and i.access<>kind for update;
   if (oldgrant.access='admin' and not pres) or exists(select from public.profiles where user_id=oldgrant.accepted and active and role in ('admin','president'))
     or (oldgrant.unit is not null and (not exists(select from bd_portal.roster where id=oldgrant.contact and account=oldgrant.accepted and ended_at is null)
       or exists(select from bd_portal.invites where accepted=oldgrant.accepted and unit is null and revoked is null)))
     then raise insufficient_privilege; end if;
   select lower(email) into strict address from auth.users where id=oldgrant.accepted and email_confirmed_at is not null;
   if not pres and exists(select from bd_portal.invites where email=address and access='admin' and revoked is null and accepted is null) then raise insufficient_privilege;end if;
   if address is distinct from oldgrant.email then raise exception 'Account email changed'; end if;
   if oldgrant.unit is null then
     perform public.bd_invites('revoke',jsonb_build_object('id',oldgrant.id));
   end if;
   update bd_portal.invites set revoked=now() where email=address and accepted is null and unit is null and revoked is null;
   insert into bd_portal.invites(digest,email,access,issuer,accepted,joined_at)
     values(sha256(convert_to(gen_random_uuid()::text,'UTF8')),address,kind,who,oldgrant.accepted,now()) returning * into item;
   insert into bd_portal.history(actor,action,target,detail) values(who,'role-change',item.id,oldgrant.access||' -> '||kind);
   return jsonb_build_object('id',item.id);
 elsif op='create' then
   if kind in ('member','tech','manager') and not bd_portal.allowed('roles') then raise insufficient_privilege; end if;
   if kind='admin' and not bd_portal.allowed('appoint') then raise insufficient_privilege; end if;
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
     and accepted is distinct from who and (access<>'admin' or pres) and (unit is not null or bd_portal.allowed('roles'))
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
     'editable',bd_portal.allowed('roles') and (pres or i.access<>'admin') and i.accepted is not null and i.accepted<>who
       and not exists(select from public.profiles where user_id=i.accepted and active and role in ('admin','president'))
       and (i.unit is null or not exists(select from bd_portal.invites j where j.accepted=i.accepted and j.revoked is null and j.unit is null)),
     'access',i.access,'active',i.accepted is not null,'expires',i.expires,'locked',coalesce((i.unit is null and not bd_portal.allowed('roles')) or i.accepted=who or
     (i.access='admin' and public.current_user_role() is distinct from 'president'),false))
     order by i.expires desc) from bd_portal.invites i where revoked is null and
     ((accepted is null and expires>now()) or (accepted is not null and (i.unit is null or exists(select from bd_portal.roster r where r.id=i.contact and r.account=i.accepted and ended_at is null))))),'[]');
 else raise insufficient_privilege;
 end if;
 insert into bd_portal.history(actor,action,target,detail) values(who,'invite-'||op,item.id,item.access);
 return jsonb_build_object('token',secret,'expires',item.expires);
end ;
$function$
;
