-- Use only in a disposable project with a synthetic active president and 199 fixture units.
-- Keep the rollback. All test records are temporary.
begin;
do $$
declare b uuid; a uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); u text; v text; data jsonb; ticket uuid; draft uuid;
begin
select user_id into strict b from public.profiles where active and role='president' limit 1;
select min(code),max(code) into u,v from bd_portal.units;
if has_function_privilege('anon','public.bd_workspace()','execute') or has_table_privilege('authenticated','bd_portal.units','select') then raise exception 'grants'; end if;
perform set_config('request.jwt.claim.sub',a::text,true);
begin perform public.bd_workspace(); raise exception 'unknown admitted'; exception when insufficient_privilege then null; end;
insert into auth.users(id,email,raw_user_meta_data) values(a,a||'@example.invalid','{}'),(other,other||'@example.invalid','{}');
insert into bd_portal.memberships(account,unit,approved_by) values(a,u,b),(other,u,b);
ticket:=public.bd_action('request',jsonb_build_object('unit',u,'title','Test','body','Test'));
begin perform public.bd_action('request',jsonb_build_object('unit',v,'title','Test','body','Test')); raise exception 'wrong unit'; exception when insufficient_privilege then null; end;
begin perform public.bd_action('draft','{}'); raise exception 'owner write'; exception when insufficient_privilege then null; end;
perform set_config('request.jwt.claim.sub',other::text,true);
if jsonb_array_length(public.bd_workspace()->'requests')<>0 then raise exception 'request leaked'; end if;
perform set_config('request.jwt.claim.sub',b::text,true);
draft:=public.bd_action('draft','{"kind":"notice","title":"Test"}');
perform public.bd_action('status',jsonb_build_object('id',ticket,'status','Resolved','previous','Open'));
perform public.bd_action('visibility',jsonb_build_object('id',draft,'audience','board'));
begin perform public.bd_action('visibility',jsonb_build_object('id',draft,'audience','owners')); raise exception 'publication enabled'; exception when insufficient_privilege then null; end;
if jsonb_array_length(public.bd_workspace()->'review')<>199 then raise exception 'board units'; end if;
perform set_config('request.jwt.claim.sub',a::text,true);
data:=public.bd_workspace();
if data->>'review' is not null or data->'requests'->0->>'status' is distinct from 'Resolved' or jsonb_array_length(data->'entries')<>0 then raise exception 'isolation'; end if;
update bd_portal.memberships set revoked_at=now() where account=a;
begin perform public.bd_workspace(); raise exception 'revoked'; exception when insufficient_privilege then null; end;
end $$;
rollback;
