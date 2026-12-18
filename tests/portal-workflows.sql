-- Run after both workflow migrations. The signed-in identities and records roll back.
begin;
do $$
declare
  staff uuid; member uuid:=gen_random_uuid(); neighbor uuid:=gen_random_uuid();
  unit_code text; request uuid; other_request uuid; event uuid; topic_id uuid; poll_id uuid;
  revision timestamptz; proxy_unit text; proxy_id uuid;
begin
  select user_id into strict staff from public.profiles where active and role='president' limit 1;
  select min(code) into unit_code from bd_portal.units;
  insert into auth.users(id,email,raw_user_meta_data) values
    (member,member||'@example.invalid','{}'),(neighbor,neighbor||'@example.invalid','{}');
  insert into bd_portal.memberships(account,unit,approved_by) values (member,unit_code,staff),(neighbor,unit_code,staff);
  if has_function_privilege('anon','public.bd_request_work(text,jsonb)','execute')
     or has_function_privilege('anon','public.bd_community()','execute')
     or has_table_privilege('authenticated','bd_portal.topics','select') then raise exception 'Grants'; end if;

  perform set_config('request.jwt.claim.sub',member::text,true);
  request:=public.bd_request_work('create',jsonb_build_object('unit',unit_code,'kind','Architectural','title','Fixture','body','Porch repair'));
  if not bd_portal.request_path_allowed(request||'/'||gen_random_uuid()||'.jpg')
    or bd_portal.request_path_allowed(request||'/../unknown.jpg')
    then raise exception 'Attachment path rule'; end if;
  perform public.bd_request_work('comment',jsonb_build_object('id',request,'body','Fixture update'));
  if exists(select from jsonb_array_elements(public.bd_community()->'topics') t where t->>'audience'='board') then raise exception 'Owner read board topics'; end if;
  begin perform public.bd_request_work('manage',jsonb_build_object('id',request)); raise exception 'Owner managed request'; exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',neighbor::text,true);
  other_request:=public.bd_request_work('create',jsonb_build_object('unit',unit_code,'kind','Maintenance','title','Fixture 2','body','Drain'));
  begin perform public.bd_request_detail(request); raise exception 'Same-unit request leaked'; exception when insufficient_privilege then null; end;
  if bd_portal.request_path_allowed(request||'/'||gen_random_uuid()||'.pdf') then raise exception 'Same-unit attachment leaked'; end if;

  perform set_config('request.jwt.claim.sub',staff::text,true);
  select updated_at into revision from bd_portal.requests where id=request;
  perform public.bd_request_work('manage',jsonb_build_object('id',request,'version',revision,'status','Resolved',
    'priority','Normal','assigned_to','Board','decision','Approved','body','Approved fixture'));
  if jsonb_array_length(public.bd_request_detail(request)->'updates')<>2 then raise exception 'Update history'; end if;
  if (select decision from bd_portal.requests where id=request) is distinct from 'Approved' then raise exception 'Decision'; end if;
  begin
    perform public.bd_request_work('manage',jsonb_build_object('id',request,'version',revision));
    raise exception 'Stale edit accepted' using errcode='P0002';
  exception when sqlstate 'P0001' then null; end;
  event:=public.bd_resource_save('{"kind":"event","title":"Fixture meeting","audience":"board","when":"2031-07-03T14:30"}');
  if (select starts_at from bd_portal.entries where id=event) is distinct from '2031-07-03 18:30Z'::timestamptz then raise exception 'Eastern time conversion'; end if;
  perform public.bd_resource_save('{"kind":"event","title":"Community test","audience":"owners","when":"2031-07-03T14:30","repeat":3,"frequency":"monthly"}');
  if (select count(*) from bd_portal.entries where title='Community test' and author=staff)<>3 then raise exception 'Recurrence'; end if;
  begin perform public.bd_resource_save('{"kind":"document","title":"No","audience":"board","object_key":"missing.pdf"}');
    raise exception 'Missing upload accepted' using errcode='P0002'; exception when sqlstate 'P0001' then null; end;

  topic_id:=public.bd_community_work('topic','{"title":"Fixture discussion","body":"Fixture"}');
  perform public.bd_community_work('reply',jsonb_build_object('id',topic_id,'body','Fixture reply'));
  perform public.bd_community_work('topic_status',jsonb_build_object('id',topic_id,'status','Locked','previous','Open'));
  begin perform public.bd_community_work('reply',jsonb_build_object('id',topic_id,'body','Late reply'));
    raise exception 'Reply accepted after locking' using errcode='P0002'; exception when sqlstate 'P0001' then null; end;
  poll_id:=public.bd_community_work('poll','{"title":"Fixture board survey","choices":["A","B"]}');
  perform public.bd_community_work('poll_state',jsonb_build_object('id',poll_id,'state','Open'));
  perform public.bd_community_work('answer',jsonb_build_object('id',poll_id,'choice',1));
  perform public.bd_community_work('answer',jsonb_build_object('id',poll_id,'choice',2));
  if (select count(*) from bd_portal.poll_answers where poll=poll_id)<>1 then raise exception 'Duplicate survey response'; end if;
  perform public.bd_community_work('poll_state',jsonb_build_object('id',poll_id,'state','Closed'));
  select min(unit) into proxy_unit from (
    select r.unit from bd_portal.roster r join bd_portal.units u on u.code=r.unit
    where r.ended_at is null and r.voter group by r.unit having count(*)=1
  ) verified;
  if proxy_unit is not null then
    proxy_id:=public.bd_community_work('proxy',jsonb_build_object('meeting',event,'unit',proxy_unit,'holder','Fixture holder','reference','Fixture form'));
    begin
      perform public.bd_community_work('proxy',jsonb_build_object('meeting',event,'unit',proxy_unit,'holder','Duplicate','reference','Fixture form'));
      raise exception 'Duplicate proxy accepted';
    exception when unique_violation then null; end;
    perform public.bd_community_work('void_proxy',jsonb_build_object('id',proxy_id,'reason','Fixture void reason'));
    if not exists(select from bd_portal.proxies where id=proxy_id and voided_at is not null) then raise exception 'Proxy void history'; end if;
  end if;
  if not (public.bd_launch_review() ? 'archive') then raise exception 'Launch review'; end if;

  perform set_config('request.jwt.claim.sub',member::text,true);
  if jsonb_array_length(public.bd_request_detail(request)->'updates')<>2 then raise exception 'Requester update history'; end if;
  if exists(select from jsonb_array_elements(public.bd_workspace()->'entries') e where e->>'id'=event::text) then raise exception 'Board event leaked'; end if;
  begin perform public.bd_launch_review(); raise exception 'Owner read launch review'; exception when insufficient_privilege then null; end;
  update bd_portal.memberships set revoked_at=clock_timestamp() where account=member;
  begin perform public.bd_request_detail(request); raise exception 'Revoked account retained access'; exception when insufficient_privilege then null; end;
end $$;
select json_build_object('workflows_verified',true) result;
rollback;
