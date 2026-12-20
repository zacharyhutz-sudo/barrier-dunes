begin;
do $test$
declare a uuid; b uuid; staff uuid; tid uuid; j jsonb;
begin
select user_id into strict staff from public.profiles where active and role in ('admin','president') limit 1;
insert into auth.users(id) values(gen_random_uuid()) returning id into a;
insert into auth.users(id) values(gen_random_uuid()) returning id into b;
insert into bd_portal.memberships(account,unit,approved_by) select id,code,staff from (values(a),(b)) v(id) cross join (select code from bd_portal.units limit 1) u;
perform set_config('request.jwt.claim.sub',a::text,true);
tid:=public.bd_community_work('topic','{"title":"Test","body":"Example","audience":"owners"}');
perform set_config('request.jwt.claim.sub',b::text,true);
begin perform public.bd_community_work('delete_topic',jsonb_build_object('id',tid));raise exception 'bad delete';exception when insufficient_privilege then null;end;
begin perform public.bd_community_work('pin_topic',jsonb_build_object('id',tid,'pin',true));raise exception 'bad pin';exception when insufficient_privilege then null;end;
perform public.bd_community_work('reply',jsonb_build_object('id',tid,'body','Comment'));
perform public.bd_community_work('vote',jsonb_build_object('id',tid,'vote',1));
perform public.bd_community_work('vote',jsonb_build_object('id',tid,'vote',-1));
select value into strict j from jsonb_array_elements(public.bd_community()->'topics') where value->>'id'=tid::text;
if not (j @> '{"likes":0,"dislikes":1,"vote":-1,"mine":false,"replies":1}') or jsonb_array_length(public.bd_topic(tid))<>1 then raise exception 'counts';end if;
perform set_config('request.jwt.claim.sub',staff::text,true);
perform public.bd_community_work('pin_topic',jsonb_build_object('id',tid,'pin',true));
if public.bd_community()->'topics'->0->>'pinned_at' is null then raise exception 'pin';end if;
perform public.bd_community_work('delete_topic',jsonb_build_object('id',tid));
if exists(select from bd_portal.topic_votes where topic=tid) then raise exception 'votes';end if;
perform set_config('request.jwt.claim.sub',a::text,true);
tid:=public.bd_community_work('topic','{"title":"Test","body":"Example","audience":"owners"}');
perform public.bd_community_work('delete_topic',jsonb_build_object('id',tid));
end $test$;
rollback;
