-- Only future events. The database switch and Edge environment must both allow dispatch.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create table bd_portal.mail_settings(
 singleton boolean primary key default true check(singleton),
 mode text not null default 'off' check(mode in ('off','simulator','live')),
 changed_by uuid, changed_at timestamptz default now(),
 challenge bytea, expires timestamptz, last_check timestamptz, health text
);
insert into bd_portal.mail_settings default values;
create table bd_portal.mail_jobs(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('notice','invite','request','reply','survey','event','reminder','success','bounce','complaint')),
 source uuid not null, version text not null, recipient uuid, sealed bytea,
 due timestamptz not null, created timestamptz default now(), touched timestamptz default now(),
 state text not null default 'queued' check(state in ('queued','sending','accepted','failed','unknown','skipped')),
 message_id text, reason text,
 unique(kind,source,version,recipient)
);
create unique index mail_invite_once on bd_portal.mail_jobs(source) where kind='invite';
create index mail_pending on bd_portal.mail_jobs(due) where state='queued';
alter table bd_portal.mail_settings enable row level security;
alter table bd_portal.mail_jobs enable row level security;
revoke all on bd_portal.mail_jobs,bd_portal.mail_settings from public,anon,authenticated;
select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'bd_mail_invite_key');

create function bd_portal.mail_target(who uuid, audience_key text,scope_key text)
returns boolean language sql stable set search_path='' as $$
 select case audience_key
 when 'board' then bd_portal.staff(who) or exists(select from bd_portal.invites where accepted=who and access='member' and revoked is null)
 when 'managers' then exists(select from bd_portal.roster where account=who and relationship='Manager' and ended_at is null)
 else exists(select from bd_portal.memberships m where m.account=who and m.revoked_at is null and
 (audience_key='owners' or (audience_key='street' and left(m.unit,2)=scope_key) or (audience_key='unit' and m.unit=scope_key)
 or (audience_key='voters' and exists(select from bd_portal.roster r where r.account=who and r.unit=m.unit and r.ended_at is null and r.voter)))) end
$$;
create function bd_portal.mail_eligible(address text) returns boolean language sql stable set search_path='' as $$
 select address is not null and address ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$'
 and not exists(select from bd_portal.archive where category='suppression' and lower(trim(payload->>2))=lower(address))
$$;
create view bd_portal.mail_subscribers as
 select u.id,lower(u.email) address from auth.users u join bd_portal.preferences p on p.account=u.id
 where p.updates and u.email_confirmed_at is not null and u.deleted_at is null
 and (u.banned_until is null or u.banned_until<=now()) and bd_portal.mail_eligible(u.email);
revoke all on bd_portal.mail_subscribers from public,anon,authenticated;

-- Re-evaluate both membership and the source item before dispatch.
create function bd_portal.mail_visible(k text, item uuid, ver text, who uuid)
returns boolean language sql stable set search_path='' as $$
 select case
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
create function bd_portal.mail_queue(k text,item uuid,ver text,scheduled timestamptz,actor uuid)
returns void language sql set search_path='' as $$
 insert into bd_portal.mail_jobs(kind,source,version,due,recipient)
 select k,item,ver,scheduled,s.id from bd_portal.mail_subscribers s
 where s.id is distinct from actor and bd_portal.mail_visible(k,item,ver,s.id)
 and (select mode='live' from bd_portal.mail_settings)
 on conflict do nothing
$$;
create function bd_portal.mail_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (select mode from bd_portal.mail_settings)<>'live' then return new; end if;
 case tg_table_name
 when 'forms' then
   if new.published is not null and new.meeting is null and (tg_op='INSERT' or old.published is null) then
    perform bd_portal.mail_queue('survey',new.id,'1',greatest(new.published,now()),null);
   end if;
 when 'entries' then
   if new.kind='event' and new.starts_at>now() and not new.archived then
    perform bd_portal.mail_queue('event',new.id,new.revision::text,now(),null);
    if new.starts_at>now()+interval '24 hours' then
     perform bd_portal.mail_queue('reminder',new.id,new.revision::text,new.starts_at-interval '24 hours',null);
    end if;
   end if;
 when 'replies' then perform bd_portal.mail_queue('reply',new.id,'1',now(),new.author);
 when 'requests' then
   if new.legacy_no is null and (tg_op='INSERT' or new.status is distinct from old.status or new.technician is distinct from old.technician) then
    perform bd_portal.mail_queue('request',new.id,txid_current()::text,now(),auth.uid());
   end if;
 when 'request_updates' then
   if not new.internal then perform bd_portal.mail_queue('request',new.request_id,txid_current()::text,now(),new.actor); end if;
 end case;
 return new;
end $$;
create trigger mail_survey after insert or update of published on bd_portal.forms for each row execute function bd_portal.mail_event();
create trigger mail_event after insert or update on bd_portal.entries for each row execute function bd_portal.mail_event();
create trigger mail_reply after insert on bd_portal.replies for each row execute function bd_portal.mail_event();
create trigger mail_request after insert or update of status,technician on bd_portal.requests for each row execute function bd_portal.mail_event();
create trigger mail_comment after insert on bd_portal.request_updates for each row execute function bd_portal.mail_event();

create function public.bd_mail(op text,p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); setting bd_portal.mail_settings; item uuid; inv bd_portal.invites; n bd_portal.notices;
 manager boolean:=coalesce(public.current_user_role()='president',false);
begin
 if who is null or not bd_portal.portal_access() then raise insufficient_privilege; end if;
 select * into setting from bd_portal.mail_settings;
 if op='subscribe' then
  insert into bd_portal.preferences(account,name,updates) values(who,'Portal member',(p->>'enabled')::boolean)
  on conflict(account) do update set updates=excluded.updates,revision=bd_portal.preferences.revision+1;
 elsif op='mode' and manager then
  update bd_portal.mail_settings set mode=p->>'mode',changed_by=who,changed_at=now(),challenge=null,health=null returning * into setting;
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
   'health',case when manager then setting.health end,
   'history',case when bd_portal.board() then (select jsonb_agg(x) from (select kind,state,due,reason,count(*) total from bd_portal.mail_jobs group by kind,state,due,reason order by due desc limit 20)x) end);
end $$;

-- One-time cron challenge. No service key in pg_net or cron job text.
create function bd_portal.mail_tick() returns void language plpgsql security definer set search_path='' as $$
declare token text:=encode(extensions.gen_random_bytes(32),'hex');
begin
 update bd_portal.mail_jobs set state='unknown',reason='Check SES before repeating',touched=now(),sealed=null
 where state='sending' and touched<now()-interval '10 minutes';
 update bd_portal.mail_jobs set state='skipped',reason='Expired',sealed=null,touched=now()
 where state='queued' and due<now()-interval '24 hours';
 delete from bd_portal.mail_jobs where touched<now()-interval '90 days' and state<>'queued';
 if (select mode from bd_portal.mail_settings)='off' or not exists(select from bd_portal.mail_jobs where state='queued' and due<=now()) then return; end if;
 update bd_portal.mail_settings set challenge=sha256(convert_to(token,'UTF8')),expires=now()+interval '55 seconds';
 perform net.http_post(url:='https://cgdpzrkjtfquyxuuzapm.supabase.co/functions/v1/portal-mail',
 body:=jsonb_build_object('ticket',token),timeout_milliseconds:=50000);
end $$;

create function public.bd_mail_worker(op text,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare setting bd_portal.mail_settings; j bd_portal.mail_jobs; address_to text; secret text; test boolean;
begin
 if op='start' then
  update bd_portal.mail_settings set challenge=null,last_check=now(),health='Checking SES'
  where challenge=sha256(convert_to(p->>'ticket','UTF8')) and expires>now() and mode<>'off' returning * into setting;
  if not found then raise insufficient_privilege; end if;
  return to_jsonb(setting.mode);
 elsif op='health' then
  update bd_portal.mail_settings set health=left(p->>'message',100),last_check=now();
 elsif op='finish' then
  update bd_portal.mail_jobs set state=p->>'state',message_id=p->>'message',reason=left(p->>'reason',80),touched=now()
  where id=(p->>'id')::uuid and state='sending' and p->>'state' in ('accepted','failed','unknown','skipped');
 elsif op='claim' then
  select * into setting from bd_portal.mail_settings for share;
  if setting.mode='off' or setting.mode is distinct from p->>'mode' then return null; end if;
  select * into j from bd_portal.mail_jobs where state='queued' and due<=now() order by due limit 1 for update skip locked;
  if not found then return null; end if;
  test:=j.kind in ('success','bounce','complaint');
  if test and setting.mode='simulator' then address_to:=j.kind||'@simulator.amazonses.com';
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

revoke all on function bd_portal.mail_target(uuid,text,text),bd_portal.mail_eligible(text),bd_portal.mail_visible(text,uuid,text,uuid),
 bd_portal.mail_queue(text,uuid,text,timestamptz,uuid),bd_portal.mail_event(),bd_portal.mail_tick(),
 public.bd_mail(text,jsonb),public.bd_mail_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.bd_mail(text,jsonb) to authenticated;
grant execute on function public.bd_mail_worker(text,jsonb) to service_role;
select cron.schedule('bd-portal-mail','* * * * *','select bd_portal.mail_tick()');
