begin;
do $$
declare t bd_portal.record_reviews; f bd_portal.library; admin uuid;
begin
 select user_id into strict admin from public.profiles where active and role='president' limit 1;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.bd_board_reviews('list');
  raise exception 'Non-board access';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',admin::text,true);
 insert into bd_portal.library(folder,filename,digest,bytes)
 values('Statement extracts','Test.pdf',replace(gen_random_uuid()::text,'-','')||repeat('0',32),1) returning * into f;
 select * into strict t from bd_portal.record_reviews where document=f.id;
 begin
  update bd_portal.library set published=true,section='Monthly statements' where id=f.id;
  raise exception 'Unexpected release';
 exception when raise_exception then if sqlerrm not like 'Obtain board%' then raise;end if; end;
 perform public.bd_board_reviews('decide',jsonb_build_object('id',t.id,'version',t.version,'file_version',f.version,'state','Approved','checked','yes','note','Test only'));
 if (select published from bd_portal.library where id=f.id) then raise exception 'Auto-published';end if;
 begin
  perform public.bd_board_reviews('decide',jsonb_build_object('id',t.id,'version',t.version,'file_version',f.version,'state','Open','note','stale'));
  raise exception 'Stale edit accepted';
 exception when raise_exception then if sqlerrm not like 'Review changed%' then raise;end if;end;
 update bd_portal.library set published=true,section='Monthly statements',version=version+1 where id=f.id;
 insert into bd_portal.library(folder,filename,digest,bytes)
 values('Financial packets','Full.pdf',replace(gen_random_uuid()::text,'-','')||repeat('0',32),1) returning * into f;
 begin
  update bd_portal.library set published=true,folder='Other',section='Other' where id=f.id;
  raise exception 'Packet released';
 exception when raise_exception then if sqlerrm not like 'Full financial%' then raise;end if;end;
end $$;
rollback;
