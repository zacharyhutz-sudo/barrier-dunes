CREATE OR REPLACE FUNCTION bd_portal.staff(who uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select from public.profiles where user_id=who and active and role in ('admin','president'))
 or exists(select from bd_portal.invites where accepted=who and access in ('admin','member') and revoked is null)
$function$
;

CREATE OR REPLACE FUNCTION bd_portal.allowed(feature text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select auth.uid() is not null and case
   when feature in ('roles','appoint') then coalesce(public.current_user_role()='president',false)
   when bd_portal.board() then feature in ('units','reports','archive','elections','launch')
   else exists(select from bd_portal.group_rights g where g.group_name='manager'
       and g.rights->feature='true'::jsonb and bd_portal.has_role('manager'))
 end
$function$;

CREATE OR REPLACE FUNCTION public.bd_enrollment(op text DEFAULT 'review'::text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare who uuid:=auth.uid(); cfg bd_portal.mail_settings; addr text:=lower(trim(p->>'email'));
 codes text[]; code text; first_link jsonb; link jsonb; batch uuid:=gen_random_uuid(); prior uuid;
begin
 if who is null or not bd_portal.board() or not bd_portal.allowed('reports') then raise insufficient_privilege; end if;
 if op='switch' then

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
   'manage',bd_portal.board(),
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
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_mail(op text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare who uuid:=auth.uid(); setting bd_portal.mail_settings; item uuid; inv bd_portal.invites; n bd_portal.notices;
 manager boolean:=bd_portal.board();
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
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_group_rights(selected_group text DEFAULT NULL::text, changes jsonb DEFAULT NULL::jsonb, expected integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare prior bd_portal.group_rights;
begin
 if auth.uid() is null or public.current_user_role() is distinct from 'president' then raise insufficient_privilege; end if;
 if selected_group is not null then
   if selected_group <> 'manager' then raise insufficient_privilege; end if;
   select * into strict prior from bd_portal.group_rights where group_name=selected_group for update;
   if expected is distinct from prior.revision or changes is null or jsonb_typeof(changes)<>'object'
      or exists(select from jsonb_each(changes) where not prior.rights ? key or jsonb_typeof(value)<>'boolean')
      or exists(select from jsonb_object_keys(prior.rights) k where not changes ? k)
      then raise exception 'Invalid or stale permission set'; end if;
   update bd_portal.group_rights set rights=changes,revision=revision+1 where group_name=selected_group;
   insert into bd_portal.history(actor,action,target,detail) values(auth.uid(),'group-rights',auth.uid(),selected_group||': '||prior.rights::text||' -> '||changes::text);
 end if;
 return (select jsonb_object_agg(group_name,jsonb_build_object('rights',rights,'revision',revision)) from bd_portal.group_rights);
end $function$
;

update bd_portal.group_rights set rights='{"roles":false,"appoint":false,"units":true,"reports":true,"archive":true,"launch":true,"elections":true}'::jsonb,revision=revision+1 where group_name in ('admin','member');
