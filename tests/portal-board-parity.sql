begin;
do $test$
declare pres uuid; actor uuid; target uuid; grant_id uuid; kind text; w jsonb; role_name text;
begin
 select user_id into strict pres from public.profiles where role='president' and active limit 1;
 perform set_config('request.jwt.claim.sub',pres::text,true);
 if not bd_portal.allowed('roles') or not bd_portal.allowed('appoint') then raise exception 'president';end if;
 insert into auth.users(id,email,email_confirmed_at) values(gen_random_uuid(),gen_random_uuid()||'@example.invalid',now()) returning id into target;
 insert into bd_portal.invites(digest,email,access,issuer,accepted,joined_at) select sha256(convert_to(id::text,'UTF8')),email,'tech',pres,id,now() from auth.users where id=target returning id into grant_id;
 foreach kind in array array['admin','member','manager','tech'] loop
   insert into auth.users(id,email,email_confirmed_at) values(gen_random_uuid(),gen_random_uuid()||'@example.invalid',now()) returning id into actor;
   insert into bd_portal.invites(digest,email,access,issuer,accepted,joined_at) select sha256(convert_to(id::text,'UTF8')),email,kind,pres,id,now() from auth.users where id=actor;
   perform set_config('request.jwt.claim.sub',actor::text,true);
   w:=public.bd_workspace();
   if kind in ('manager','tech') then
     if bd_portal.board() or bd_portal.allowed('roles') or bd_portal.allowed('elections') then raise exception 'unexpected staff access';end if;
     continue;
   end if;
   if not (w @> '{"board":true,"ops":true,"permissions":{"units":true,"archive":true,"reports":true,"launch":true,"elections":true,"roles":false,"appoint":false}}')
     or not (public.bd_mail('status') @> '{"manage":true}') or not (public.bd_enrollment('review') @> '{"manage":true}') then raise exception 'missing access %',kind;end if;
   perform public.bd_launch_review();
   perform public.bd_report('contacts');
   perform public.bd_invites('list');
   foreach role_name in array array['admin','member','manager','tech'] loop
     begin perform public.bd_invites('create',jsonb_build_object('email','fixture@example.invalid','access',role_name));raise exception 'staff invite';exception when insufficient_privilege then null;end;
   end loop;
   begin perform public.bd_invites('change_role',jsonb_build_object('id',grant_id,'previous','tech','access','member'));raise exception 'promotion';exception when insufficient_privilege then null;end;
   begin perform public.bd_invites('revoke',jsonb_build_object('id',grant_id));raise exception 'demotion';exception when insufficient_privilege or no_data_found then null;end;
   begin perform public.bd_group_rights();raise exception 'group settings';exception when insufficient_privilege then null;end;
 end loop;
 perform set_config('request.jwt.claim.sub',pres::text,true);
 perform public.bd_invites('change_role',jsonb_build_object('id',grant_id,'previous','tech','access','member'));
 if not bd_portal.staff(target) then raise exception 'promotion failed';end if;
 perform public.bd_invites('revoke',jsonb_build_object('id',(select id from bd_portal.invites where accepted=target and revoked is null)));
 if bd_portal.staff(target) then raise exception 'demotion failed';end if;
end $test$;
rollback;
