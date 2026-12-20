begin;
do $$
declare admin_id uuid; owner_id uuid; f jsonb; h text:=repeat('a',64); x uuid;
begin
 select user_id into strict admin_id from public.profiles where active and role='president' limit 1;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 if jsonb_array_length(public.bd_library('inventory'))<>1108 then raise exception 'inventory';end if;
 perform public.bd_workspace();perform public.bd_launch_review();perform public.bd_report('storage');
 f:=public.bd_library('list')->0;
 if f is null or public.bd_library('chunk',f) is null then raise exception 'missing pilot';end if;
 insert into storage.objects(bucket_id,name,metadata) values('bd-library',h,'{"size":12}');
 x:=(public.bd_library('register',jsonb_build_object('folder','Demo','filename','sample.docx','bytes',12,'digest',h))#>>'{}')::uuid;
 insert into auth.users(id) values(gen_random_uuid()) returning id into owner_id;
 insert into bd_portal.memberships(account,unit,approved_by) select owner_id,code,admin_id from bd_portal.units limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 if public.bd_library('list')<>'[]'::jsonb or bd_portal.library_read(h) then raise exception 'private';end if;
 begin perform public.bd_library('chunk',f);raise exception 'restricted';exception when no_data_found then null;end;
 begin perform public.bd_library('publish',f);raise exception 'publish';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform public.bd_library('publish',jsonb_build_object('id',x,'published',true,'previous',false));
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 if not bd_portal.library_read(h) or jsonb_array_length(public.bd_library('list'))<>1 then raise exception 'missing owner access';end if;
end $$;
rollback;
