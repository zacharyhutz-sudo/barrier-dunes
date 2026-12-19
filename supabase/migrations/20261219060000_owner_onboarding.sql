-- Reviewing the roster never creates invitations or schedules messages.
alter table bd_portal.mail_settings add column invitations_enabled boolean not null default false;
alter table bd_portal.invites add column bundle uuid;
create index invite_bundles on bd_portal.invites(bundle) where bundle is not null;
alter table bd_portal.preferences
 add column categories text[] not null default array['notice','request','reply','event','survey']::text[]
 check(categories <@ array['notice','request','reply','event','survey']::text[] and cardinality(categories)>0),
 add column confirmed_units text[] not null default '{}';

create function bd_portal.wants(who uuid,k text) returns boolean language sql stable set search_path='' as $$
 select exists(select from bd_portal.preferences where account=who and updates
  and (case when k='reminder' then 'event' else k end)=any(categories))
$$;
revoke all on function bd_portal.wants(uuid,text) from public,anon,authenticated;

-- Keep each unit independently revocable after enrollment. Before acceptance
-- a cancelled or superseded link invalidates all its companion records.
create function bd_portal.cancel_bundle() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update bd_portal.invites set revoked=new.revoked where bundle=new.bundle and revoked is null and accepted is null;
 return new;
end $$;
revoke all on function bd_portal.cancel_bundle() from public,anon,authenticated;
create trigger cancel_bundle after update of revoked on bd_portal.invites for each row
 when (new.bundle is not null and new.accepted is null and old.revoked is null and new.revoked is not null)
 execute function bd_portal.cancel_bundle();

create or replace function public.bd_invite_valid(token text,address text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from bd_portal.invites i where i.digest=sha256(convert_to(token,'UTF8'))
 and i.email=lower(trim(address)) and bd_portal.staff(i.issuer)
 and not exists(select from bd_portal.invites j where (j.id=i.id or j.bundle=i.bundle) and
 (j.revoked is not null or j.accepted is not null or j.expires<=now() or j.issuer<>i.issuer or j.email<>i.email
 or (j.bundle is not null and j.access<>'owner')
 or (j.unit is not null and not exists(select from bd_portal.roster r where r.id=j.contact and r.ended_at is null
 and r.relationship=case when j.access='owner' then 'Owner' else 'Manager' end and r.account is null
 and lower(trim(r.email))=j.email and r.unit=j.unit)))))
$$;

create function bd_portal.guard_invite_email() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from bd_portal.mail_settings where mode='live' and invitations_enabled for share) then
   raise exception 'Invitation emails are paused.';
 end if;
 if exists(select from bd_portal.invites target join bd_portal.invites i on i.email=target.email
   join bd_portal.mail_jobs j on j.source=i.id and j.kind='invite'
   where target.id=new.source and (j.feedback in ('Bounce','Complaint','Reject') or j.state in ('queued','sending','unknown')
     or (j.state='accepted' and j.created>now()-interval '3 days'))) then
   raise exception 'Review delivery history.';
 end if;
 return new;
end $$;
revoke all on function bd_portal.guard_invite_email() from public,anon,authenticated;
create trigger guard_invite_email before insert on bd_portal.mail_jobs for each row
 when (new.kind='invite') execute function bd_portal.guard_invite_email();

-- A single delivery per selected address. No roster access for owners or managers.
create function public.bd_enrollment(op text default 'review',p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); cfg bd_portal.mail_settings; addr text:=lower(trim(p->>'email'));
 codes text[]; code text; first_link jsonb; link jsonb; batch uuid:=gen_random_uuid(); prior uuid;
begin
 if who is null or not bd_portal.board() or not bd_portal.allowed('reports') then raise insufficient_privilege; end if;
 if op='switch' then
  if public.current_user_role() is distinct from 'president' then raise insufficient_privilege; end if;
  update bd_portal.mail_settings set invitations_enabled=(p->>'enabled')::boolean,changed_by=who,changed_at=now()
    where singleton=true and (mode='live' or p->>'enabled'='false');
  if not found then raise exception 'Live mail is off.'; end if;
  if p->>'enabled'='false' then
    update bd_portal.mail_jobs set state='skipped',sealed=null,touched=now(),reason='Invitations paused'
     where kind='invite' and state='queued';
  end if;
  return '{}'::jsonb;
 end if;
 select * into strict cfg from bd_portal.mail_settings;
 if op='review' then
  return jsonb_build_object('enabled',cfg.invitations_enabled and cfg.mode='live','live',cfg.mode='live',
   'manage',coalesce(public.current_user_role()='president',false),
   'subscribers',(select count(*) from bd_portal.mail_subscribers s where bd_portal.mail_target(s.id,'owners','')),
   'rows',(select coalesce(jsonb_agg(x order by x.unit,x.email),'[]') from (
    select r.unit,lower(trim(r.email)) email,
     case when r.account is not null and exists(select from bd_portal.memberships m where m.account=r.account and m.unit=r.unit and m.revoked_at is null) then 'Registered'
     when coalesce(trim(r.email),'')='' then 'Missing email'
     when not bd_portal.mail_eligible(lower(trim(r.email))) then 'Excluded'
     when r.account is not null or exists(select from auth.users u where lower(u.email)=lower(trim(r.email)) and
      (u.id=who or exists(select from bd_portal.memberships m where m.account=u.id and m.unit=r.unit and m.revoked_at is null))) then 'Review'
     when i.id is null then 'Ready'
     when j.state in ('unknown','failed','skipped') or j.feedback in ('Reject','Complaint','Bounce') then 'Delivery issue'
     when i.expires<=now() then 'Expired'
     when j.state='accepted' and j.touched<now()-interval '3 days' then 'Reminder due'
     else 'Pending' end as status,
     i.expires,coalesce(j.feedback,j.state) delivery,
     exists(select from bd_portal.mail_subscribers s where s.id=r.account) subscribed
    from bd_portal.roster r
    left join bd_portal.invites i on i.contact=r.id and i.email=lower(trim(r.email)) and i.revoked is null and i.accepted is null and i.access='owner'
    left join bd_portal.invites anchor on anchor.id=coalesce(i.bundle,i.id)
    left join bd_portal.mail_jobs j on j.source=anchor.id and j.kind='invite'
    where r.ended_at is null and r.relationship='Owner') x));
 end if;
 if op is null or op not in ('link','send','remind') or not coalesce(bd_portal.mail_eligible(addr),false) then raise exception 'Check address or exclusions.'; end if;
 if op<>'link' and not (cfg.mode='live' and cfg.invitations_enabled) then raise exception 'Invitation emails are paused.'; end if;
 select array_agg(distinct upper(trim(c)) order by upper(trim(c))) into codes from jsonb_array_elements_text(p->'units') c;
 if coalesce(cardinality(codes),0)=0 then raise exception 'Select units.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(addr,0));
 if op='remind' then
   select i.id into strict prior from bd_portal.invites i join bd_portal.mail_jobs j on j.source=i.id and j.kind='invite'
   where i.email=addr and i.access='owner' and i.revoked is null and i.accepted is null and i.expires>now()
    and j.state='accepted' and coalesce(j.feedback,'') not in ('Reject','Complaint','Bounce') and j.touched<now()-interval '3 days'
    and (select array_agg(z.unit order by z.unit) from bd_portal.invites z where z.id=i.id or z.bundle=i.id)=codes for update of i;
 end if;
 if exists(select from bd_portal.invites i where i.email=addr and i.unit=any(codes) and i.revoked is null and i.accepted is null
   and i.expires>now() and coalesce(i.bundle,i.id) is distinct from prior) then raise exception 'Already pending.'; end if;
 if op<>'link' and exists(select from bd_portal.invites i join bd_portal.mail_jobs j on j.source=i.id
   where i.email=addr and j.kind='invite' and (j.feedback in ('Bounce','Complaint','Reject') or j.state in ('queued','sending','unknown')
    or (j.state='accepted' and j.created>now()-interval '3 days'))) then raise exception 'Review delivery history.'; end if;
 foreach code in array codes loop
   link:=public.bd_invites('create',jsonb_build_object('access','owner','unit',code,'email',addr));
   if first_link is null then
    first_link:=link;
    select id into strict batch from bd_portal.invites where digest=sha256(convert_to(link->>'token','UTF8'));
   end if;
   update bd_portal.invites set bundle=batch where digest=sha256(convert_to(link->>'token','UTF8'));
 end loop;
 if op='link' then return first_link; end if;
 perform public.bd_mail('invite',first_link);
 return jsonb_build_object('queued',true);
end $$;
revoke all on function public.bd_enrollment(text,jsonb) from public,anon;
grant execute on function public.bd_enrollment(text,jsonb) to authenticated;
create or replace function public.bd_accept_invite(token text) returns void
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); address text; item bd_portal.invites; anchor bd_portal.invites;
begin
 select lower(email) into strict address from auth.users where id=who and email_confirmed_at is not null for share;
 select * into strict item from bd_portal.invites where digest=sha256(convert_to(token,'UTF8')) for update;
 if not public.bd_invite_valid(token,address) or (item.unit is null and bd_portal.board()) then raise insufficient_privilege; end if;
 anchor:=item;
 for item in select * from bd_portal.invites i where i.id=anchor.id or i.bundle=anchor.bundle order by i.unit for update loop
 if item.accepted is not null or item.revoked is not null or item.expires<=now() then raise insufficient_privilege; end if;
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
 end loop;
end $$;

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
    insert into bd_portal.preferences(account,name,email,phone,mailing,updates,listed,share_email,share_phone)
    values(who,trim(changes->>'name'),contact_email,trim(changes->>'phone'),trim(changes->>'mailing'),
      (changes->>'updates')::boolean,(changes->>'listed')::boolean,coalesce((changes->>'share_email')::boolean,false),coalesce((changes->>'share_phone')::boolean,false))
    on conflict(account) do update set name=excluded.name,email=excluded.email,phone=excluded.phone,
      mailing=excluded.mailing,updates=excluded.updates,listed=excluded.listed,share_email=excluded.share_email,share_phone=excluded.share_phone,revision=bd_portal.preferences.revision+1;
    if changes ? 'categories' then
      update bd_portal.preferences set categories=array(select distinct jsonb_array_elements_text(changes->'categories')) where account=who;
    end if;
    if changes->'confirmed_units' is not null then
      if changes->'confirmed_units' is distinct from to_jsonb(mine) then raise exception 'Your units changed. Refresh to review.'; end if;
      update bd_portal.preferences set confirmed_units=mine where account=who;
    end if;
  end if;
  return jsonb_build_object('profile',(select to_jsonb(p)-'account' from bd_portal.preferences p where account=who),
    'units',mine,'directory',coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'unit',m.unit,'email',case when p.share_email then p.email end,'phone',case when p.share_phone then p.phone end) order by p.name)
      from bd_portal.preferences p join bd_portal.memberships m using(account)
      where p.listed and m.revoked_at is null),'[]'::jsonb));
end $$;

create or replace function bd_portal.mail_visible(k text, item uuid, ver text, who uuid)
returns boolean language sql stable set search_path='' as $$
 select bd_portal.wants(who,k) and case
 when k='notice' then exists(select from bd_portal.notices n where n.id=item and n.revision::text=ver and n.state='posted'
 and bd_portal.mail_target(who,n.audience,n.scope))
 when k='survey' then exists(select from bd_portal.forms f where f.id=item and f.meeting is null and f.published is not null
 and f.closed is null and f.closes>now() and bd_portal.mail_target(who,f.audience,f.scope)
 and not exists(select from bd_portal.responses where form=item and account=who))
 when k in ('event','reminder') then exists(select from bd_portal.entries e where e.id=item and e.kind='event' and not e.archived
 and e.starts_at>now() and e.revision::text=ver and e.audience in ('owners','board') and bd_portal.mail_target(who,e.audience,''))
 when k='reply' then exists(select from bd_portal.replies r join bd_portal.topics t on t.id=r.topic
 where r.id=item and not r.hidden and r.author<>who and t.status<>'Hidden'
 and (bd_portal.staff(who) or bd_portal.mail_target(who,t.audience,''))
 and (t.author=who or exists(select from bd_portal.replies other where other.topic=t.id and other.author=who and not other.hidden))
 and not exists(select from bd_portal.muted_topics where topic=t.id and account=who))
 when k='request' then exists(select from bd_portal.requests r where r.id=item and (
 (r.author=who and (exists(select from bd_portal.memberships where account=who and unit=r.unit and revoked_at is null)
 or exists(select from bd_portal.roster where account=who and relationship='Manager' and unit=r.unit and ended_at is null) or bd_portal.staff(who)))
 or exists(select from bd_portal.invites where id=r.technician and accepted=who and revoked is null and access='tech')))
 else false end
$$;

create or replace function public.bd_mail(op text,p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); setting bd_portal.mail_settings; item uuid; inv bd_portal.invites; n bd_portal.notices;
 manager boolean:=coalesce(public.current_user_role()='president',false);
begin
 if who is null or not bd_portal.portal_access() then raise insufficient_privilege; end if;
 select * into setting from bd_portal.mail_settings;
 if op='preview' and bd_portal.board() then
  perform bd_portal.queue_self_test(who);
 elsif op='subscribe' then
  insert into bd_portal.preferences(account,name,updates) values(who,'Portal member',(p->>'enabled')::boolean)
  on conflict(account) do update set updates=excluded.updates,revision=bd_portal.preferences.revision+1;
 elsif op='categories' then
  insert into bd_portal.preferences(account,name,updates,categories)
   values(who,'Portal member',(p->>'enabled')::boolean,array(select distinct jsonb_array_elements_text(p->'categories')))
   on conflict(account) do update set updates=excluded.updates,categories=excluded.categories,revision=bd_portal.preferences.revision+1;
 elsif op='mode' and manager then
  update bd_portal.mail_settings set mode=p->>'mode',invitations_enabled=false,changed_by=who,changed_at=now(),challenge=null,health=null where singleton=true returning * into setting;
  update bd_portal.mail_jobs set state='skipped',sealed=null,reason='mode changed',touched=now() where state='queued';
 elsif op='test' and manager and setting.mode='simulator' and p->>'scenario' in ('success','bounce','complaint') then
  insert into bd_portal.mail_jobs(kind,source,version,due) values(p->>'scenario',gen_random_uuid(),'1',now());
 elsif op='count' and bd_portal.board() then
  return to_jsonb((select count(*) from bd_portal.mail_subscribers s where bd_portal.wants(s.id,'notice') and bd_portal.mail_target(s.id,p->>'audience',p->>'scope')));
 elsif op='publish' and bd_portal.board() and setting.mode='live' then
  item:=public.bd_notice_save(p);
  select * into strict n from bd_portal.notices where id=item and state='posted';
  perform bd_portal.mail_queue('notice',item,n.revision::text,n.publish_at,null);
  return to_jsonb(item);
 elsif op='invite' and bd_portal.board() and setting.mode='live' then
  select * into strict inv from bd_portal.invites where issuer=who and digest=sha256(convert_to(p->>'token','UTF8'))
    and revoked is null and accepted is null and expires>now() and bd_portal.mail_eligible(email);
  insert into bd_portal.mail_jobs(kind,source,version,due,sealed)
  values('invite',inv.id,'1',now(),extensions.pgp_sym_encrypt(p->>'token',(select decrypted_secret from vault.decrypted_secrets where name='bd_mail_invite_key')));
 elsif op is distinct from 'status' then raise insufficient_privilege;
 end if;
 return jsonb_build_object('mode',setting.mode,'manage',manager,
   'invitations',setting.invitations_enabled and setting.mode='live' and bd_portal.board(),
   'categories',(select categories from bd_portal.preferences where account=who),
   'subscribed',coalesce((select updates from bd_portal.preferences where account=who),false),
   'feedback_connected',case when bd_portal.board() then setting.feedback_at end,
   'health',case when manager then setting.health end,
   'history',case when bd_portal.board() then (select jsonb_agg(x) from (select kind,state,due,reason,feedback,count(*) total from bd_portal.mail_jobs group by kind,state,due,reason,feedback order by due desc limit 20)x) end);
end $$;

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
  elsif setting.mode='live' and not test and j.kind<>'invite' then
    select s.address into address_to from bd_portal.mail_subscribers s where s.id=j.recipient
      and bd_portal.mail_visible(j.kind,j.source,j.version,s.id);
  end if;
  if address_to is null then
    update bd_portal.mail_jobs set state='skipped',reason='No longer eligible',sealed=null,touched=now() where id=j.id;
    return '{"skip":true}';
  end if;
  update bd_portal.mail_jobs set state='sending',sealed=null,touched=now() where id=j.id;
  return jsonb_build_object('id',j.id,'kind',j.kind,'address',address_to,'token',secret);
 end if;
 return '{}'::jsonb;
end $$;

create function public.bd_enrollment_needed() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from bd_portal.memberships m where m.account=auth.uid() and m.revoked_at is null
  and not exists(select from bd_portal.preferences p where p.account=m.account and m.unit=any(p.confirmed_units)))
$$;
revoke all on function public.bd_enrollment_needed() from public,anon;
grant execute on function public.bd_enrollment_needed() to authenticated;
