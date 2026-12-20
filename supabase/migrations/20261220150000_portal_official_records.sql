-- The existing, restricted library remains the source of file bytes.
alter table bd_portal.library
 add column classification text not null default 'Unreviewed'
 check(classification in ('Unreviewed','Board','Confidential','Legal','Personal','Owner')),
 add column section text,
 add column expires_on date,
 add column retain_until date,
 add column reviewed_at timestamptz,
 add column published_at timestamptz,
 add column version int not null default 1;

-- Remove the old single-click publish path, including for cached clients.
alter function public.bd_library(text,jsonb) rename to library_impl;
alter function public.library_impl(text,jsonb) set schema bd_portal;
revoke all on function bd_portal.library_impl(text,jsonb) from public,anon,authenticated;
create function public.bd_library(op text,p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if op='publish' then raise exception 'Reload and review the document in Official records.'; end if;
 if op='list' and auth.uid() is not null and bd_portal.owner() and not bd_portal.board() then
   return coalesce((select jsonb_agg(to_jsonb(l)-'pilot_title'-'pilot_id'-'inventory_id'-'retain_until'-'reviewed_at'||jsonb_build_object('pilot',pilot_id is not null) order by folder,filename)
     from bd_portal.library l where published),'[]');
 end if;
 return bd_portal.library_impl(op,p);
end $$;
revoke all on function public.bd_library(text,jsonb) from public,anon;
grant execute on function public.bd_library(text,jsonb) to authenticated;

create table bd_portal.record_meetings(
 id uuid primary key default gen_random_uuid(),
 title text not null check(length(trim(title)) between 1 and 200),
 kind text not null check(kind in ('Membership','Board posting','Board delivery','Special assessment','Parcel rules','Online voting resolution')),
 meeting timestamptz not null,
 venue text not null check(length(trim(venue)) between 1 and 500),
 agenda text not null check(length(trim(agenda)) between 1 and 15000),
 attachments uuid[] not null default '{}',
 state text not null check(state in ('Draft','Posted','Cancelled')),
 deadline timestamptz not null,
 papers_due timestamptz not null,
 posted_at timestamptz,
 revised_at timestamptz not null default now(),
 version int not null default 1
);
create table bd_portal.record_requests(
 id uuid primary key default gen_random_uuid(),
 requester uuid,
 unit text not null check(length(trim(unit)) between 1 and 200),
 channel text not null check(channel in ('Portal','Mail','Certified mail','Email','Hand delivery','Subpoena')),
 received date not null,
 due date not null,
 description text not null check(length(trim(description)) between 1 and 6000),
 assigned text not null default '' check(length(assigned)<=150),
 state text not null default 'Received' check(state in ('Received','In review','Inspection scheduled','Fulfilled','Reopened')),
 response text not null default '' check(length(response)<=6000),
 updated_at timestamptz not null default now(),
 version int not null default 1
);
create table bd_portal.record_evidence(
 id uuid primary key default gen_random_uuid(),
 target uuid not null,
 version int not null,
 kind text not null check(kind in ('Posting','Mail','Electronic delivery','Affidavit','Other','Private response','Backup verification')),
 actor uuid not null,
 stamp timestamptz not null default now(),
 detail text not null check(length(trim(detail)) between 1 and 4000),
 pdf bytea check(octet_length(pdf)<=5242880 and substring(pdf from 1 for 5)=decode('255044462d','hex'))
);
create index evidence_target on bd_portal.record_evidence(target);
create table bd_portal.record_holds(
 id uuid primary key default gen_random_uuid(),
 reason text not null check(length(trim(reason)) between 1 and 1000),
 opened timestamptz not null default now(),
 released timestamptz, release_note text check(length(release_note)<=1000)
);
create table bd_portal.record_audit(
 seq bigint generated always as identity primary key,
 stamp timestamptz not null default now(),actor uuid,
 source text not null,target text,operation text, snapshot jsonb
);
create index record_history on bd_portal.record_audit(source,target,seq);
do $$
declare t text;
begin
 foreach t in array array['record_meetings','record_requests','record_evidence','record_holds','record_audit'] loop
 execute format('alter table bd_portal.%I enable row level security',t);
 execute format('revoke all on bd_portal.%I from public,anon,authenticated',t);
 end loop;
end $$;

-- Preserve prior versions, including deleted discussion content, outside user feeds.
-- A hold freezes deletion across the covered tables. No automatic disposal.
create function bd_portal.preserve_record() returns trigger language plpgsql security definer set search_path='' as $$
declare item jsonb;
begin
 if tg_op='DELETE' and (tg_table_name like 'record_%' or tg_table_name='library'
     or exists(select from bd_portal.record_holds where released is null)) then
   raise exception 'Deletion blocked by records preservation policy.';
 end if;
 if tg_table_name='record_evidence' and tg_op='UPDATE' then raise insufficient_privilege; end if;
 if tg_table_name='record_audit' then raise insufficient_privilege; end if;
 if tg_table_name='record_evidence' then
   item=jsonb_build_object('id',new.id,'target',new.target,'kind',new.kind,'version',new.version,'detail',new.detail);
 elsif tg_op='DELETE' then item=to_jsonb(old);
 else item=to_jsonb(new); end if;
 insert into bd_portal.record_audit(actor,source,target,operation,snapshot)
 values(auth.uid(),tg_table_name,coalesce(item->>'target',item->>'id'),tg_op,
 case when tg_op='UPDATE' then jsonb_build_object('before',to_jsonb(old),'after',item) else item end);
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function bd_portal.preserve_record() from public,anon,authenticated;
do $$
declare t text;
begin
 foreach t in array array['library','record_meetings','record_requests','record_holds','record_evidence','topics','replies','notices','entries','requests','request_updates','request_files'] loop
 execute format('create trigger preserve_record before insert or update or delete on bd_portal.%I for each row execute function bd_portal.preserve_record()',t);
 end loop;
end $$;
create trigger lock_audit before update or delete on bd_portal.record_audit for each row execute function bd_portal.preserve_record();

create function bd_portal.workday(start_day date,days int) returns date language sql immutable set search_path='' as $$
 select start_day+i from generate_series(1,30) i where extract(isodow from start_day+i)<6 order by i offset (days-1) limit 1
$$;
revoke all on function bd_portal.workday(date,int) from public,anon,authenticated;

create function public.bd_records(op text,p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' set timezone='America/New_York' as $$
declare
 who uuid:=auth.uid(); staff boolean:=coalesce(bd_portal.board(),false);
 k uuid:=(p->>'id')::uuid; v int:=(p->>'version')::int;
 m bd_portal.record_meetings; r bd_portal.record_requests; f bd_portal.library;
 e bd_portal.record_evidence; a uuid[]; inv bigint; d date; t timestamptz;
 typ text:=p->>'kind'; s text:=p->>'state'; cut timestamptz;
 publish boolean:=coalesce((p->>'publish')::boolean,false);
begin
 if who is null or not (staff or coalesce(bd_portal.owner(),false)) then raise insufficient_privilege; end if;
 if op='meetings' then
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.meeting desc) from bd_portal.record_meetings x where staff or x.state<>'Draft'),'[]');
 elsif op='requests' then
  return coalesce((select jsonb_agg((to_jsonb(x)-'requester'-'assigned')||jsonb_build_object(
   'assigned',case when staff then x.assigned end,'online',x.requester is not null,
   'urgent',x.due<=bd_portal.workday(current_date,2),'late',x.due<current_date)
   order by x.state='Fulfilled',x.due) from bd_portal.record_requests x where staff or x.requester=who),'[]');
 elsif op='history' then
  if not staff and not exists(select from bd_portal.record_requests where id=k and requester=who) then raise insufficient_privilege; end if;
  return jsonb_build_object('events',case when staff then (select jsonb_agg(to_jsonb(x) order by seq) from bd_portal.record_audit x where target=k::text) end,
   'proof',(select jsonb_agg(jsonb_build_object('id',id,'kind',kind,'stamp',stamp,'detail',detail,'version',version,'file',pdf is not null) order by stamp)
    from bd_portal.record_evidence where target=k and (staff or kind='Private response')));
 elsif op='pdf' then
  select * into strict e from bd_portal.record_evidence where id=k and pdf is not null;
  if not staff and not (e.kind='Private response' and exists(select from bd_portal.record_requests where id=e.target and requester=who)) then raise insufficient_privilege; end if;
  return to_jsonb(encode(e.pdf,'base64'));
 elsif op='request' then
  if typ='Portal' then
    if not exists(select from bd_portal.memberships where account=who and unit=p->>'unit' and revoked_at is null) then raise insufficient_privilege; end if;
    d=current_date;
  elsif staff then d=(p->>'received')::date;
  else raise insufficient_privilege; end if;
  if d>current_date then raise exception 'Receipt cannot be in the future.';end if;
  insert into bd_portal.record_requests(requester,unit,channel,received,due,description)
    values(case when typ='Portal' then who end,p->>'unit',typ,d,bd_portal.workday(d,case when typ='Subpoena' then 5 else 10 end),p->>'description') returning id into k;
  return to_jsonb(k);
 end if;
 if not staff then raise insufficient_privilege; end if;
 if op='overview' then
  return jsonb_build_object('holds',(select jsonb_agg(to_jsonb(h) order by opened desc) from bd_portal.record_holds h),
    'pending',(select count(*) from bd_portal.record_requests where state<>'Fulfilled'),
    'urgent',(select count(*) from bd_portal.record_requests where state<>'Fulfilled' and due<=bd_portal.workday(current_date,2)),
    'unmatched',(select count(*) from bd_portal.archive x where category='files' and label='File Library' and not exists(select from bd_portal.library where inventory_id=x.source_id)),
    'backup',(select max(stamp) from bd_portal.record_evidence where kind='Backup verification'));
 elsif op='hold' then
  insert into bd_portal.record_holds(reason) values(p->>'detail') returning id into k;
 elsif op='release' then
  if not coalesce(public.current_user_role()='president',false) or coalesce(length(trim(p->>'detail')),0)<1 then raise insufficient_privilege; end if;
  update bd_portal.record_holds set released=now(),release_note=p->>'detail' where id=k and released is null returning id into strict k;
 elsif op='match' then
  inv=(p->>'inventory')::bigint;
  update bd_portal.library l set inventory_id=inv,version=version+1 where id=k and version=v and inventory_id is null and exists(
   select from bd_portal.archive x where x.category='files' and x.label='File Library' and x.source_id=inv
   and (lower(trim(x.title||(x.payload->>4)))=lower(trim(l.filename)) or length(trim(p->>'reason')) between 10 and 800))
   returning id into strict k;
  insert into bd_portal.record_audit(actor,source,target,operation,snapshot)
  values(who,'library',k::text,'MATCH',jsonb_build_object('inventory',inv,'reason',left(p->>'reason',800)));
 elsif op='review' then
  select * into strict f from bd_portal.library where id=k and version=v for update;
  if publish and (p->>'classification' is distinct from 'Owner' or p->>'checked' is distinct from 'yes' or
      coalesce(length(trim(p->>'section')),0) not between 1 and 90 or (p->>'expires')::date<current_date)
    then raise exception 'Confirm owner eligibility, redactions, category and expiration.'; end if;
  if not publish and exists(select from bd_portal.record_meetings where k=any(attachments) and state='Posted' and meeting>now())
    and p->>'withdraw' is distinct from 'yes' then raise exception 'This document is linked to an upcoming notice. Confirm emergency withdrawal or revise the notice first.';end if;
  if not publish and p->>'classification'='Owner' then raise exception 'Select a restricted classification before saving privately.';end if;
  update bd_portal.library set classification=p->>'classification',section=left(p->>'section',90),
   expires_on=(p->>'expires')::date,retain_until=greatest(retain_until,(p->>'retain')::date),
   reviewed_at=now(),published_at=case when publish then coalesce(published_at,now()) end,
   published=publish,version=version+1 where id=k;
 elsif op='meeting' then
  t=(p->>'meeting')::timestamp at time zone 'America/New_York';
  cut=t-case typ when 'Board posting' then interval '48 hours' when 'Board delivery' then interval '7 days' else interval '14 days' end;
  if k is not null then
   select * into strict m from bd_portal.record_meetings where id=k and version=v for update;
   if m.state='Cancelled' or (m.state='Posted' and s='Draft') then raise exception 'Cancel a published meeting explicitly.'; end if;
  end if;
  if s='Cancelled' then
    p=p||jsonb_build_object('title',m.title,'agenda',m.agenda,'venue',m.venue,'attachments',m.attachments);
    typ=m.kind; t=m.meeting; cut=m.deadline;
  end if;
  if s='Cancelled' and m.state is distinct from 'Posted' then raise insufficient_privilege;end if;
  if s='Posted' and (t<=now() or p->>'checked' is distinct from 'yes') then raise exception 'Confirm the owner-facing notice and a future meeting time.';end if;
  a=array(select distinct x::uuid from jsonb_array_elements_text(p->'attachments') x);
  perform 1 from bd_portal.library where id=any(a) order by id for update;
  if s<>'Cancelled' and (select count(*) from bd_portal.library where id=any(a) and published)<>cardinality(a) then raise exception 'Use only published attachments.';end if;
  if k is null then
   insert into bd_portal.record_meetings(title,kind,meeting,venue,agenda,attachments,state,deadline,papers_due,posted_at)
   values(p->>'title',typ,t,p->>'venue',p->>'agenda',a,s,cut,case when typ='Membership' then t-interval '7 days' else cut end,case when s='Posted' then now() end)
   returning id into k;
  else
   update bd_portal.record_meetings set title=p->>'title',kind=typ,meeting=t,venue=p->>'venue',agenda=p->>'agenda',attachments=a,state=s,
    deadline=cut,papers_due=case when typ='Membership' then t-interval '7 days' else cut end,
    posted_at=coalesce(posted_at,case when s='Posted' then now() end),revised_at=now(),version=version+1 where id=k;
  end if;
 elsif op='respond' then
  select * into strict r from bd_portal.record_requests where id=k and version=v for update;
  if s='Fulfilled' and coalesce(length(trim(p->>'response')),0)=0 then raise exception 'Document how access was provided.';end if;
  update bd_portal.record_requests set assigned=p->>'assigned',state=s,response=p->>'response',
   due=least(due,(p->>'due')::date),version=version+1,updated_at=now() where id=k;
 elsif op='proof' then
  if typ='Private response' then
   select * into strict r from bd_portal.record_requests where id=k and version=v and requester is not null for update;
   if p->>'checked' is distinct from 'yes' then raise insufficient_privilege;end if;
  elsif typ='Backup verification' then k='00000000-0000-0000-0000-000000000000';v=1;
  else
   perform 1 from bd_portal.record_meetings where id=k and version=v for update;
   if not found then raise insufficient_privilege; end if;
  end if;
  insert into bd_portal.record_evidence(target,version,kind,actor,detail,pdf)
  values(k,v,typ,who,p->>'detail',decode(p->>'pdf','base64'));
 else raise insufficient_privilege;end if;
 return to_jsonb(k);
end $$;
revoke all on function public.bd_records(text,jsonb) from public,anon;
grant execute on function public.bd_records(text,jsonb) to authenticated;

-- All new owner documents must go through the reviewed library.
create function bd_portal.block_legacy_document() returns trigger language plpgsql set search_path='' as $$
begin
 if new.kind='document' and new.audience='owners' then raise exception 'Use the reviewed Library to publish documents.'; end if;
 return new;
end $$;
create trigger reviewed_documents before insert or update on bd_portal.entries for each row execute function bd_portal.block_legacy_document();
revoke all on function bd_portal.block_legacy_document() from public,anon,authenticated;
