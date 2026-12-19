-- Scope writes to the single settings row under PostgREST safe updates.
do $$
declare fn regprocedure; definition text; patched text;
begin
 foreach fn in array array['public.bd_mail(text,jsonb)'::regprocedure,'public.bd_mail_worker(text,jsonb)'::regprocedure,'bd_portal.mail_tick()'::regprocedure] loop
  definition:=pg_get_functiondef(fn);
  patched:=replace(definition,'challenge=null,health=null returning','challenge=null,health=null where singleton=true returning');
  patched:=replace(patched,'100),last_check=now();','100),last_check=now() where singleton=true;');
  patched:=replace(patched,'interval ''55 seconds'';','interval ''55 seconds'' where singleton=true;');
  if patched=definition then raise exception 'Unexpected settings update in %',fn; end if;
  execute patched;
 end loop;
end $$;
