-- Surveys use account participation. Elections have a separate unit ledger.
create table bd_portal.forms(
 id uuid primary key default gen_random_uuid(), creator uuid not null references auth.users,
 title text not null check(length(trim(title)) between 1 and 120),
 description text not null default '' check(length(description)<=4000),
 questions jsonb not null, audience text not null check(audience in ('owners','voters','board','managers','unit','street')),
 scope text not null default '', minutes integer not null check(minutes between 1 and 180),
 thanks text not null check(length(thanks)<=600), shared boolean not null, delayed boolean not null,
 meeting uuid references bd_portal.entries, quorum integer check(quorum>0),
 terms text not null check(length(terms)<=4000), closes timestamptz not null,
 published timestamptz, closed timestamptz, created timestamptz not null default now(),
 check(meeting is null or (quorum is not null and audience='voters' and length(trim(terms))>0))
);
create unique index one_election on bd_portal.forms(meeting) where published is not null;
-- No client role or portal RPC can create this clearance.
create table bd_portal.election_clearance(
 form uuid primary key references bd_portal.forms, reviewed_by text not null check(length(trim(reviewed_by))>0),
 reference text not null check(length(trim(reference))>0), reviewed_at timestamptz not null default now()
);
create table bd_portal.responses(
 form uuid references bd_portal.forms, account uuid references auth.users,
 answers jsonb not null, primary key(form,account)
);
create table bd_portal.electorate(
 form uuid references bd_portal.forms, unit text references bd_portal.units,
 contact uuid not null references bd_portal.roster, primary key(form,unit)
);
create table bd_portal.delegations(
 id uuid primary key default gen_random_uuid(), form uuid not null, unit text not null,
 owner_id uuid not null references auth.users, holder uuid not null references auth.users,
 signature text not null check(length(trim(signature)) between 1 and 160),
 state text not null default 'Pending' check(state in ('Pending','Approved','Rejected','Withdrawn','Replaced')),
 submitted timestamptz not null default clock_timestamp(), reviewer uuid references auth.users,
 reason text check(length(reason)<=400), reviewed timestamptz, check(owner_id<>holder),
 foreign key(form,unit) references bd_portal.electorate
);
create unique index active_delegation on bd_portal.delegations(form,unit) where state in ('Pending','Approved');
create table bd_portal.participation(
 form uuid, unit text, actor uuid not null references auth.users, delegated boolean not null,
 signature text not null check(length(trim(signature)) between 1 and 160),
 recorded timestamptz not null default clock_timestamp(), primary key(form,unit),
 foreign key(form,unit) references bd_portal.electorate
);
-- No unit, user, receipt, timestamp or sequential identifier on ballot rows.
create table bd_portal.ballots(
 id uuid primary key default gen_random_uuid(), form uuid not null references bd_portal.forms, answers jsonb not null
);
do $$
declare tbl text;
begin
 foreach tbl in array array['forms','election_clearance','responses','electorate','delegations','participation','ballots'] loop
  execute format('alter table bd_portal.%I enable row level security',tbl);
  execute format('revoke all on bd_portal.%I from public,anon,authenticated',tbl);
 end loop;
end $$;

create function bd_portal.form_recipient(f bd_portal.forms) returns boolean
language sql stable security definer set search_path='' as $$
 select case
 when f.audience='board' then bd_portal.board() or bd_portal.has_role('member')
 when f.audience='managers' then exists(select from bd_portal.roster where relationship='Manager' and account=auth.uid() and ended_at is null)
 else exists(select from bd_portal.memberships m where account=auth.uid() and revoked_at is null and
 (f.audience='owners' or (f.audience='unit' and m.unit=f.scope) or (f.audience='street' and left(m.unit,2)=f.scope)
 or (f.audience='voters' and exists(select from bd_portal.roster r where r.unit=m.unit and r.account=m.account and r.voter and r.ended_at is null)))) end
$$;
create function bd_portal.electors() returns table(code text,contact uuid,person uuid) language sql stable security definer set search_path='' as $$
 select r.unit,r.id,r.account from bd_portal.roster r where r.ended_at is null and r.voter and r.relationship='Owner'
 and not exists(select from bd_portal.roster b where b.unit=r.unit and b.voter and b.ended_at is null and b.id<>r.id)
$$;
create function bd_portal.form_units(fid uuid) returns table(code text,delegated boolean,voted boolean)
language sql stable security definer set search_path='' as $$
 select e.unit, v.person<>auth.uid(), exists(select from bd_portal.participation p where p.form=fid and p.unit=e.unit)
 from bd_portal.electorate e join bd_portal.electors() v on v.contact=e.contact and v.code=e.unit
 join bd_portal.memberships m on m.account=v.person and m.unit=e.unit and m.revoked_at is null
 where e.form=fid and (v.person=auth.uid() or (bd_portal.owner() and exists(select from bd_portal.delegations d where d.form=fid
 and d.unit=e.unit and d.state='Approved' and d.owner_id=v.person and d.holder=auth.uid())))
$$;

create function bd_portal.check_form(qs jsonb,answers jsonb,formal boolean) returns void
language plpgsql set search_path='' as $$
declare q jsonb; a jsonb; i integer:=0; cap integer;
begin
 if jsonb_typeof(qs) is distinct from 'array' or jsonb_array_length(qs) not between 1 and 30 or length(qs::text)>60000 then raise exception 'Use 1 to 30 questions.'; end if;
 if answers is not null and (jsonb_typeof(answers)<>'array' or jsonb_array_length(answers)<>jsonb_array_length(qs)) then raise exception 'Answer every question.'; end if;
 for q in select value from jsonb_array_elements(qs) loop
  a:=answers->i;i:=i+1;
  if length(trim(coalesce(q->>'prompt',''))) not between 1 and 500 then raise exception 'Enter a question.';end if;
  if q->>'type'='comment' and not formal then
   if answers is not null and (jsonb_typeof(a)<>'string' or length(trim(a#>>'{}')) not between 1 and 2000) then raise exception 'Enter your comment.';end if;
  elsif q->>'type'='choice' then
   cap:=coalesce((q->>'limit')::integer,1);
   if jsonb_typeof(q->'choices') is distinct from 'array' or jsonb_array_length(q->'choices') not between 2 and 40
   or cap not between 1 and jsonb_array_length(q->'choices') or (not formal and cap<>1)
   or exists(select from jsonb_array_elements(q->'choices') c where jsonb_typeof(c)<>'string' or length(trim(c#>>'{}')) not between 1 and 200)
   or (select count(distinct lower(trim(value))) from jsonb_array_elements_text(q->'choices'))<>jsonb_array_length(q->'choices')
   then raise exception 'Check distinct choices and the selection limit.'; end if;
   if answers is not null and (jsonb_typeof(a)<>'array' or jsonb_array_length(a) not between 1 and cap
    or (select count(distinct value) from jsonb_array_elements(a))<>jsonb_array_length(a)
    or exists(select from jsonb_array_elements(a) x where not (q->'choices' @> jsonb_build_array(x))))
    then raise exception 'Check your selections.'; end if;
  else raise exception 'Unsupported question type.'; end if;
 end loop;
end $$;

-- Keep the pre-existing paper register separate from electronic meetings.
create function bd_portal.paper_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform 1 from bd_portal.entries where id=new.meeting for update;
 if exists(select from bd_portal.forms where meeting=new.meeting and published is not null) then raise exception 'Electronic meeting already registered.';end if;
 return new;
end $$;
create trigger paper_guard before insert on bd_portal.proxies for each row execute function bd_portal.paper_guard();

create function public.bd_participate(op text,p jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); admin boolean:=bd_portal.board(); pres boolean:=coalesce(public.current_user_role()='president',false);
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
end $$;

create function public.bd_review_proxy(appointment uuid,approve boolean,note text) returns void language plpgsql security definer set search_path='' as $$
declare f bd_portal.forms; d bd_portal.delegations;
begin
 if public.current_user_role() is distinct from 'president' or approve is null then raise insufficient_privilege;end if;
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
end $$;

create function public.bd_participation_list(formal boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admin boolean:=bd_portal.board(); pres boolean:=coalesce(public.current_user_role()='president',false);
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
end $$;
revoke all on function bd_portal.form_recipient(bd_portal.forms),bd_portal.electors(),bd_portal.form_units(uuid),bd_portal.check_form(jsonb,jsonb,boolean),bd_portal.paper_guard() from public,anon,authenticated;
revoke all on function public.bd_participate(text,jsonb), public.bd_participation_list(boolean),public.bd_review_proxy(uuid,boolean,text) from public,anon;
grant execute on function public.bd_participate(text,jsonb), public.bd_participation_list(boolean),public.bd_review_proxy(uuid,boolean,text) to authenticated;
