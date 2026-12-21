-- No existing owner is opted in. Address changes and renewed memberships invalidate old grants.
create table bd_portal.choices(
 id bigint generated always as identity primary key, actor uuid not null,
 purpose text not null check(purpose in ('Notice','Voting')), enabled boolean not null,
 signature text not null check(length(trim(signature)) between 1 and 160),
 wording text not null, address_hash text, units text[] not null, stamp timestamptz not null default clock_timestamp()
);
create index choices_latest on bd_portal.choices(actor,purpose,id desc);
create table bd_portal.duties(
 id uuid primary key default gen_random_uuid(), kind text not null check(kind in ('Director','Financial report','Annual task')),
 label text not null check(length(trim(label)) between 1 and 160), base date not null,
 year_end date, prepared date, completed date, delivered date, hours numeric check(hours between 0 and 500),
 notes text not null check(length(notes)<=1500), actor uuid not null, updated timestamptz not null default now(),
 version integer not null default 1
);
create table bd_portal.vote_receipts(
 id uuid primary key default gen_random_uuid(), actor uuid not null, form uuid not null,unit text not null,
 recorded timestamptz not null default now(), unique(form,unit)
);
create table bd_portal.device_checks(actor uuid primary key, stamp timestamptz not null);
create table bd_portal.postal(
 id uuid primary key references bd_portal.roster(id), address text not null check(length(address)<=500),
 checked_by uuid not null, checked_at timestamptz not null default now(), owner_name text not null, parcel text not null
);
create table bd_portal.dispatch(
 id uuid primary key, meeting uuid not null, revision int not null, recipient uuid not null,
 consent bigint not null, state text not null, feedback text, reason text, updated timestamptz not null default now(),
 unique(meeting,revision,recipient)
);
do $$
declare t text;
begin
 foreach t in array array['postal','choices','duties','vote_receipts','device_checks','dispatch'] loop
  execute format('alter table bd_portal.%I enable row level security',t);
  execute format('revoke all on bd_portal.%I from public,anon,authenticated',t);
 end loop;
 foreach t in array array['postal','duties','dispatch','choices'] loop
  execute format('create trigger preserve_record before insert or update or delete on bd_portal.%I for each row execute function bd_portal.preserve_record()',t);
 end loop;
end $$;

create view bd_portal.current_choices as
 select c.*,u.email from (select distinct on(actor,purpose) * from bd_portal.choices order by actor,purpose,id desc)c
 join auth.users u on u.id=c.actor
 where c.enabled and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 and (c.purpose='Voting' or (u.email_confirmed_at is not null and c.address_hash=encode(sha256(convert_to(lower(u.email),'UTF8')),'hex')))
 and c.units=array(select unit from bd_portal.memberships where account=c.actor and revoked_at is null order by unit)
 and not exists(select from bd_portal.memberships where account=c.actor and revoked_at is null and approved_at>c.stamp);
revoke all on bd_portal.current_choices from public,anon,authenticated;

create view bd_portal.routing as
 select r.id,r.unit,r.name,r.account,r.voter,coalesce(a1.address,'') mailing,coalesce(p.mailing,'') proposed,a1.checked_at,c.id consent,
 case when c.id is null then 'Mail'
 when not bd_portal.mail_eligible(c.email) or exists(select from bd_portal.dispatch d where d.recipient=r.account and d.consent=c.id
 and (d.feedback in ('Bounce','Complaint','Reject') or d.state in ('unknown','failed'))) then 'Follow up'
 else 'Email' end channel,
 case when c.id is not null then lower(c.email) end address,
 v.id is not null voting, a.stamp device_checked, m.account is not null registered
 from bd_portal.roster r
 left join bd_portal.postal a1 on a1.id=r.id and a1.parcel=r.unit and a1.owner_name=r.name
 left join bd_portal.memberships m on m.account=r.account and m.unit=r.unit and m.revoked_at is null
 left join bd_portal.preferences p on p.account=m.account
 left join bd_portal.current_choices c on c.actor=m.account and c.purpose='Notice'
 left join bd_portal.current_choices v on v.actor=m.account and v.purpose='Voting'
 left join bd_portal.device_checks a on a.actor=m.account
 where r.ended_at is null and r.relationship='Owner';
revoke all on bd_portal.routing from public,anon,authenticated;

create function bd_portal.vote_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='forms' then
   if new.meeting is not null and old.published is null and new.published is not null and new.closes<now()+interval '14 days'
    then raise exception 'Allow at least 14 days for device checks.';end if;
 else
   if new.actor is distinct from auth.uid() or not exists(select from bd_portal.current_choices where actor=new.actor and purpose='Voting')
    then raise exception 'Confirm online voting consent in Delivery & voting before casting a ballot.';end if;
   insert into bd_portal.vote_receipts(actor,form,unit) values(new.actor,new.form,new.unit);
 end if;
 return new;
end $$;
revoke all on function bd_portal.vote_guard() from public,anon,authenticated;
create trigger ensure_test_window before update of published on bd_portal.forms for each row execute function bd_portal.vote_guard();
create trigger require_voting_consent before insert on bd_portal.participation for each row execute function bd_portal.vote_guard();

alter table bd_portal.mail_jobs drop constraint mail_jobs_kind_check,
 add constraint mail_jobs_kind_check check(kind in ('official','preview','notice','invite','request','reply','survey','event','reminder','success','bounce','complaint'));
create function bd_portal.track_dispatch() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='official' then
 update bd_portal.dispatch set state=new.state,feedback=new.feedback,reason=new.reason,updated=clock_timestamp() where id=new.id;
 end if;
 return new;
end $$;
revoke all on function bd_portal.track_dispatch() from public,anon,authenticated;
create trigger official_delivery after update on bd_portal.mail_jobs for each row execute function bd_portal.track_dispatch();

create function public.bd_governance(op text,p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' set timezone='America/New_York' as $$
declare
 who uuid:=auth.uid(); mine text[]; addr text; typ text:=p->>'purpose'; enabled boolean:=(p->>'enabled')::boolean;
 terms jsonb:=jsonb_build_object('Notice','I consent to receive official HOA meeting notices electronically at my verified sign-in email for the parcels shown. I may withdraw in Delivery & voting and return to paper delivery.',
 'Voting','I consent to online voting for eligible association votes under the board resolution and election procedures. I may opt out in Delivery & voting subject to applicable deadlines.');
 k uuid:=(p->>'id')::uuid; m bd_portal.record_meetings; amount int;
begin
 if who is null then raise insufficient_privilege; end if;
 if op in ('mine','choose','check') then
  select array_agg(unit order by unit) into mine from bd_portal.memberships where account=who and revoked_at is null;
  if mine is null then raise insufficient_privilege; end if;
  select lower(email) into addr from auth.users where id=who and email_confirmed_at is not null and deleted_at is null;
  if op='choose' then
   perform pg_advisory_xact_lock(hashtextextended(who::text,0));
   if typ not in ('Notice','Voting') or enabled is null or p->>'signature' is null or p->>'agree' is distinct from 'yes'
   or p->'units' is distinct from to_jsonb(mine) or p->>'wording' is distinct from terms->>typ
   then raise exception 'Review the current terms, units and signature.'; end if;
   if enabled and not exists(select from bd_portal.preferences where account=who and confirmed_units=mine)
   then raise exception 'Confirm your current parcels under Account first.';end if;
   if enabled and typ='Notice' and (addr is null or addr is distinct from p->>'email' or not bd_portal.mail_eligible(addr))
   then raise exception 'Verify your sign-in email and refresh before consenting.';end if;
   insert into bd_portal.choices(actor,purpose,enabled,signature,wording,address_hash,units)
   values(who,typ,enabled,trim(p->>'signature'),case when enabled then terms->>typ else 'I withdraw my '||typ||' consent.' end,
   case when enabled and typ='Notice' then encode(sha256(convert_to(addr,'UTF8')),'hex') end,mine);
  elsif op='check' then
   insert into bd_portal.device_checks values(who,clock_timestamp()) on conflict(actor) do update set stamp=excluded.stamp;
   return jsonb_build_object('echo',left(p->>'challenge',64),'checked',clock_timestamp());
  end if;
  return jsonb_build_object('units',mine,'email',addr,'terms',terms,
   'enabled',coalesce((select jsonb_agg(purpose) from bd_portal.current_choices where actor=who),'[]'),
   'history',(select jsonb_agg(to_jsonb(c)-'address_hash'-'actor' order by id desc) from bd_portal.choices c where actor=who),
   'receipts',(select jsonb_agg(jsonb_build_object('receipt',r.id,'form',r.form,'meeting',f.title,'unit',r.unit,'recorded',r.recorded) order by r.recorded desc)
    from bd_portal.vote_receipts r join bd_portal.forms f on f.id=r.form where r.actor=who));
 end if;
 if bd_portal.board() is not true then raise insufficient_privilege;end if;
 if op='overview' then
  return jsonb_build_object('routes',(select jsonb_agg(to_jsonb(r)-'consent' order by unit,name) from bd_portal.routing r),
   'mode',(select mode from bd_portal.mail_settings),
   'duties',(select jsonb_agg(to_jsonb(d) order by base) from bd_portal.duties d),
   'mail',(select jsonb_agg(to_jsonb(d) order by updated desc) from bd_portal.dispatch d),
   'meetings',(select jsonb_agg(jsonb_build_object('id',id,'title',title,'version',version,'meeting',meeting,'deadline',deadline,'state',state) order by meeting) from bd_portal.record_meetings where meeting>=now()),
   'elections',(select jsonb_agg(jsonb_build_object('title',title,'closes',closes,'cleared',exists(select from bd_portal.election_clearance where form=f.id))) from bd_portal.forms f where meeting is not null and closed is null));
 elsif op='audit' then
  return coalesce((select jsonb_agg(to_jsonb(x) order by seq desc) from bd_portal.record_audit x where source in ('duties','choices','dispatch','directory')),'[]');
 elsif op='postal' then
  insert into bd_portal.postal(id,address,checked_by,owner_name,parcel)
    select id,trim(p->>'address'),who,name,unit from bd_portal.roster where id=k and ended_at is null and relationship='Owner'
     and name=p->>'name' and unit=p->>'unit'
    on conflict(id) do update set address=excluded.address,checked_by=who,checked_at=now(),owner_name=excluded.owner_name,parcel=excluded.parcel;
  if not found then raise exception 'Refresh the owner roster.';end if;
  return to_jsonb(k);
 elsif op='duty' then
  if p->>'kind'='Director' and p->>'year_end' is null then raise exception 'Choose an education period end.';end if;
  if k is null then
   insert into bd_portal.duties(kind,label,base,year_end,prepared,completed,delivered,hours,notes,actor)
    values(p->>'kind',p->>'label',(p->>'base')::date,(p->>'year_end')::date,(p->>'prepared')::date,(p->>'completed')::date,(p->>'delivered')::date,(p->>'hours')::numeric,coalesce(p->>'notes',''),who) returning id into k;
  else
   update bd_portal.duties set label=p->>'label',base=(p->>'base')::date,year_end=(p->>'year_end')::date,prepared=(p->>'prepared')::date,completed=(p->>'completed')::date,
    delivered=(p->>'delivered')::date,hours=(p->>'hours')::numeric,notes=coalesce(p->>'notes',''),actor=who,updated=now(),version=version+1
    where id=k and version=(p->>'version')::int returning id into strict k;
  end if;
  return to_jsonb(k);
 elsif op='queue' then
  if (select mode from bd_portal.mail_settings for share) is distinct from 'live' or p->>'confirm' is distinct from 'send' then raise insufficient_privilege; end if;
  select * into strict m from bd_portal.record_meetings where id=k and version=(p->>'version')::int and state='Posted' and meeting>now() for share;
  with d as (
   insert into bd_portal.dispatch(id,meeting,revision,recipient,consent,state)
    select gen_random_uuid(),k,m.version,r.account,r.consent,'queued' from (select distinct account,consent from bd_portal.routing where channel='Email')r
    on conflict do nothing returning *)
   insert into bd_portal.mail_jobs(id,kind,source,version,recipient,due) select id,'official',meeting,revision::text,recipient,now() from d;
  get diagnostics amount=row_count;
  return to_jsonb(amount);
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.bd_governance(text,jsonb) from public,anon;
grant execute on function public.bd_governance(text,jsonb) to authenticated;

create function bd_portal.directory_log() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' or (new.listed,new.share_phone,new.share_email) is distinct from (old.listed,old.share_phone,old.share_email) then
 insert into bd_portal.record_audit(actor,source,target,operation,snapshot) values(auth.uid(),'directory',new.account::text,tg_op,
 jsonb_build_object('listed',new.listed,'phone',new.listed and new.share_phone,'email',new.listed and new.share_email));
 end if;
 return new;
end $$;
revoke all on function bd_portal.directory_log() from public,anon,authenticated;
create trigger directory_history after insert or update on bd_portal.preferences for each row execute function bd_portal.directory_log();

create or replace function public.bd_mail_worker(op text,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare setting bd_portal.mail_settings; j bd_portal.mail_jobs; address_to text; secret text; test boolean;
begin
 if op='start' then
  update bd_portal.mail_settings set challenge=null,last_check=now(),health='Checking SES'
  where challenge=sha256(convert_to(p->>'ticket','UTF8')) and expires>now() returning * into setting;
  if not found then raise insufficient_privilege; end if;
  return to_jsonb(case when setting.mode='off' then 'preview' else setting.mode end);
 elsif op='health' then
  update bd_portal.mail_settings set health=left(p->>'message',100),last_check=now() where singleton=true;
 elsif op='finish' then
  update bd_portal.mail_jobs set state=p->>'state',message_id=p->>'message',reason=left(p->>'reason',80),touched=now()
  where id=(p->>'id')::uuid and state='sending' and p->>'state' in ('accepted','failed','unknown','skipped');
 elsif op='claim' then
  select * into setting from bd_portal.mail_settings for share;
  if (case when setting.mode='off' then 'preview' else setting.mode end) is distinct from p->>'mode' then return null; end if;
  select * into j from bd_portal.mail_jobs where state='queued' and due<=now() and ((kind='preview')=(setting.mode='off')) order by due limit 1 for update skip locked;
  if not found then return null; end if;
  test:=j.kind in ('success','bounce','complaint');
  if setting.mode='off' and j.kind='preview' and j.created>now()-interval '10 minutes' then
    select lower(email) into address_to from auth.users where id=j.recipient and bd_portal.staff(id)
    and deleted_at is null and (banned_until is null or banned_until<now()) and email_confirmed_at is not null
    and j.version=encode(sha256(convert_to(lower(email),'UTF8')),'hex') and bd_portal.mail_eligible(email);
  elsif test and setting.mode='simulator' then address_to:=j.kind||'@simulator.amazonses.com';
  elsif setting.mode='live' and j.kind='invite' and setting.invitations_enabled then
    select i.email,extensions.pgp_sym_decrypt(j.sealed,(select decrypted_secret from vault.decrypted_secrets where name='bd_mail_invite_key'))
      into address_to,secret from bd_portal.invites i where i.id=j.source and i.accepted is null and i.revoked is null
      and i.expires>now() and bd_portal.staff(i.issuer) and bd_portal.mail_eligible(i.email);
    if address_to is not null and not public.bd_invite_valid(secret,address_to) then address_to:=null; end if;
  elsif setting.mode='live' and j.kind='official' then
    select r.address into address_to from bd_portal.routing r join bd_portal.dispatch d on d.recipient=r.account and d.consent=r.consent
      join bd_portal.record_meetings m on m.id=d.meeting and m.version=d.revision
      where d.id=j.id and m.state='Posted' and m.meeting>now() and r.channel='Email' limit 1;
  elsif setting.mode='live' and not test and j.kind<>'invite' then
    select s.address into address_to from bd_portal.mail_subscribers s where s.id=j.recipient
      and bd_portal.mail_visible(j.kind,j.source,j.version,s.id);
  end if;
  if address_to is null then
    update bd_portal.mail_jobs set state='skipped',reason='No longer eligible',sealed=null,touched=now() where id=j.id;
    return '{"skip":true}';
  end if;
  update bd_portal.mail_jobs set state='sending',sealed=null,touched=now() where id=j.id;
  return jsonb_build_object('id',j.id,'kind',j.kind,'address',address_to,'token',secret,'meeting',case when j.kind='official' then
  (select jsonb_build_object('title',title,'time',to_char(meeting at time zone 'America/New_York','YYYY-MM-DD HH24:MI')||' ET','venue',venue,'agenda',agenda)
   from bd_portal.record_meetings where id=j.source and version::text=j.version and state='Posted') end);
 end if;
 return '{}'::jsonb;
end $$;
