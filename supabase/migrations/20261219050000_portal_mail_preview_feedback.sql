-- A separate, staff-only path. Off still blocks every community job.
alter table bd_portal.mail_jobs drop constraint mail_jobs_kind_check,
 add constraint mail_jobs_kind_check check(kind in ('preview','notice','invite','request','reply','survey','event','reminder','success','bounce','complaint')),
 add column feedback text check(feedback in ('Delivery','Bounce','Complaint','Reject')),
 add column feedback_at timestamptz;
alter table bd_portal.mail_settings add column feedback_at timestamptz;
create index mail_feedback_lookup on bd_portal.mail_jobs(message_id) where message_id is not null;

create function bd_portal.queue_self_test(who uuid) returns void
language plpgsql set search_path='' as $$
declare fingerprint text;
begin
 if not bd_portal.staff(who) or (select mode from bd_portal.mail_settings for share)<>'off' then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtext('bd_mail_preview'),hashtext(who::text));
 if exists(select from bd_portal.mail_jobs where kind='preview' and recipient=who and created>now()-interval '2 minutes') then
  raise exception 'Wait two minutes between tests.';
 end if;
 select encode(sha256(convert_to(lower(email),'UTF8')),'hex') into fingerprint from auth.users where id=who
  and email_confirmed_at is not null and deleted_at is null and (banned_until is null or banned_until<now())
  and bd_portal.mail_eligible(email);
 if fingerprint is null then raise exception 'A verified, eligible sign-in email is required.'; end if;
 insert into bd_portal.mail_jobs(kind,source,version,recipient,due) values('preview',gen_random_uuid(),fingerprint,who,now());
end $$;
revoke all on function bd_portal.queue_self_test(uuid) from public,anon,authenticated;

create function public.bd_mail_feedback(event_name text, ses_id text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if event_name='Confirmed' then
  update bd_portal.mail_settings set feedback_at=now() where singleton=true;
  return true;
 end if;
 if event_name not in ('Delivery','Bounce','Complaint','Reject') or ses_id is null then return false; end if;
 update bd_portal.mail_jobs set feedback=event_name,feedback_at=now()
 where message_id=ses_id and state='accepted' and
 (feedback is null or (feedback='Delivery' and event_name<>'Delivery') or (feedback<>'Complaint' and event_name='Complaint'));
 if found then
  update bd_portal.mail_settings set feedback_at=now() where singleton=true;
  return true;
 end if;
 return exists(select from bd_portal.mail_jobs where message_id=ses_id);
end $$;
revoke all on function public.bd_mail_feedback(text,text) from public,anon,authenticated;
grant execute on function public.bd_mail_feedback(text,text) to service_role;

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
 elsif op='mode' and manager then
  update bd_portal.mail_settings set mode=p->>'mode',changed_by=who,changed_at=now(),challenge=null,health=null where singleton=true returning * into setting;
  update bd_portal.mail_jobs set state='skipped',sealed=null,reason='mode changed',touched=now() where state='queued';
 elsif op='test' and manager and setting.mode='simulator' and p->>'scenario' in ('success','bounce','complaint') then
  insert into bd_portal.mail_jobs(kind,source,version,due) values(p->>'scenario',gen_random_uuid(),'1',now());
 elsif op='count' and bd_portal.board() then
  return to_jsonb((select count(*) from bd_portal.mail_subscribers s where bd_portal.mail_target(s.id,p->>'audience',p->>'scope')));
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
   'subscribed',coalesce((select updates from bd_portal.preferences where account=who),false),
   'feedback_connected',case when bd_portal.board() then setting.feedback_at end,
   'health',case when manager then setting.health end,
   'history',case when bd_portal.board() then (select jsonb_agg(x) from (select kind,state,due,reason,feedback,count(*) total from bd_portal.mail_jobs group by kind,state,due,reason,feedback order by due desc limit 20)x) end);
end $$;

create or replace function bd_portal.mail_tick() returns void language plpgsql security definer set search_path='' as $$
declare token text:=encode(extensions.gen_random_bytes(32),'hex');
begin
 update bd_portal.mail_jobs set state='unknown',reason='Check SES before repeating',touched=now(),sealed=null
 where state='sending' and touched<now()-interval '10 minutes';
 update bd_portal.mail_jobs set state='skipped',reason='Expired',sealed=null,touched=now()
 where state='queued' and due<now()-interval '24 hours';
 delete from bd_portal.mail_jobs where touched<now()-interval '90 days' and state<>'queued';
 if not exists(select from bd_portal.mail_jobs j cross join bd_portal.mail_settings s where j.state='queued' and j.due<=now()
   and ((s.mode='off' and j.kind='preview') or (s.mode<>'off' and j.kind<>'preview'))) then return; end if;
 update bd_portal.mail_settings set challenge=sha256(convert_to(token,'UTF8')),expires=now()+interval '55 seconds' where singleton=true;
 perform net.http_post(url:='https://cgdpzrkjtfquyxuuzapm.supabase.co/functions/v1/portal-mail',
 body:=jsonb_build_object('ticket',token),timeout_milliseconds:=50000);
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
  elsif setting.mode='live' and j.kind='invite' then
    select i.email,extensions.pgp_sym_decrypt(j.sealed,(select decrypted_secret from vault.decrypted_secrets where name='bd_mail_invite_key'))
      into address_to,secret from bd_portal.invites i where i.id=j.source and i.accepted is null and i.revoked is null
      and i.expires>now() and bd_portal.staff(i.issuer) and bd_portal.mail_eligible(i.email);
  elsif setting.mode='live' and not test then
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
