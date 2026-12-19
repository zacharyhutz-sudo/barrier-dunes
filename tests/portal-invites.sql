-- Synthetic identities and roster entry, always rolled back.
begin;
do $$
declare boss uuid; a uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); u text; v text;
  link text; old text; payload jsonb; grant_id uuid;
begin
 select user_id into strict boss from public.profiles where active and role='president' limit 1;
 select min(code),max(code) into u,v from bd_portal.units;
 if has_function_privilege('anon','public.bd_invites(text,jsonb)','execute')
 or has_function_privilege('authenticated','public.bd_invite_valid(text,text)','execute')
 or has_table_privilege('authenticated','bd_portal.invites','select') then raise exception 'grants'; end if;
 insert into auth.users(id,email,email_confirmed_at) values(a,a||'@example.invalid',now()),(o,o||'@example.invalid',now());
 insert into bd_portal.roster(unit,name,email,relationship) values(u,'Invite fixture',o||'@example.invalid','Owner');
 perform set_config('request.jwt.claim.sub',boss::text,true);
 link:=public.bd_invites('create',jsonb_build_object('access','admin','email',a||'@example.invalid'))->>'token';
 perform set_config('request.jwt.claim.sub',o::text,true);
 begin perform public.bd_accept_invite(link); raise exception 'wrong identity'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.bd_accept_invite(link);
 if not bd_portal.board() or public.current_user_role() is not null or public.bd_archive_enabled() then raise exception 'admin scope'; end if;
 payload:=jsonb_build_object('access','owner','unit',u,'email',o||'@example.invalid');
 old:=public.bd_invites('create',payload)->>'token';
 link:=public.bd_invites('create',payload)->>'token';
 grant_id:=(public.bd_invites('list')->0->>'id')::uuid;
 select id into strict grant_id from bd_portal.invites where issuer=a and revoked is null;
 if public.bd_invite_valid(old,o||'@example.invalid') then raise exception 'old link'; end if;
 perform set_config('request.jwt.claim.sub',o::text,true);
 perform public.bd_accept_invite(link);
 if bd_portal.board() or public.bd_workspace()->'units'<>jsonb_build_array(u) or public.bd_workspace()->>'review' is not null then raise exception 'owner scope'; end if;
 begin perform public.bd_invites('list'); raise exception 'owner list'; exception when insufficient_privilege then null; end;
 begin perform public.bd_accept_invite(link); raise exception 'replay'; exception when insufficient_privilege then null; end;
 begin perform public.bd_action('request',jsonb_build_object('unit',v,'title','Test','body','Test')); raise exception 'wrong unit'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin perform public.bd_invites('change_role',jsonb_build_object('id',grant_id,'previous','owner','access','admin')); raise exception 'admin promoted'; exception when insufficient_privilege then null;end;
 begin perform public.bd_invites('create',jsonb_build_object('email','test@example.invalid','access','admin')); raise exception 'admin invited admin'; exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',boss::text,true);
 begin perform public.bd_invites('change_role',jsonb_build_object('id',grant_id,'previous','owner','access','president')); raise exception 'president grant'; exception when insufficient_privilege then null;end;
 payload:=public.bd_invites('change_role',jsonb_build_object('id',grant_id,'previous','owner','access','admin'));
 if not bd_portal.staff(o) then raise exception 'promotion';end if;
 payload:=public.bd_invites('change_role',jsonb_build_object('id',payload->>'id','previous','admin','access','member'));
 if bd_portal.staff(o) or not exists(select from bd_portal.memberships where account=o and revoked_at is null) then raise exception 'demotion'; end if;
 perform public.bd_invites('revoke',payload);
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.bd_invites('revoke',jsonb_build_object('id',grant_id));
 perform set_config('request.jwt.claim.sub',o::text,true);
 begin perform public.bd_workspace(); raise exception 'owner still active'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',boss::text,true);
 perform public.bd_invites('revoke',jsonb_build_object('id',(select id from bd_portal.invites where accepted=a)));
 if bd_portal.staff(a) then raise exception 'admin still active'; end if;
end $$;
rollback;
