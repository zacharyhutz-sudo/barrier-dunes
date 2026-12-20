-- Originals stay private until a board reviewer publishes an individual document.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('bd-library','bd-library',false,52428800,array['application/octet-stream']);
create table bd_portal.library (
 id uuid primary key default gen_random_uuid(),
 folder text not null check(length(folder) between 1 and 700),
 filename text not null check(length(filename) between 1 and 350),
 digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 bytes bigint not null check(bytes>0),
 original_date text,
 inventory_id bigint unique,
 pilot_id bigint,
 pilot_title text,
 published boolean not null default false,
 added timestamptz not null default now(),
 unique(folder,filename,digest)
);
alter table bd_portal.library enable row level security;
revoke all on bd_portal.library from public,anon,authenticated;
create index library_digest on bd_portal.library(digest);
insert into bd_portal.library(folder,filename,digest,bytes,original_date,inventory_id,pilot_id,pilot_title)
select p.source_folder,p.title||'.'||p.ext,p.digest,octet_length(p.content),a.payload->>6,a.source_id,p.source_id,p.title
from bd_portal.file_pilot p left join bd_portal.archive a on a.category='files' and a.label='File Library' and a.source_id=p.inventory_id
where p.request_no is null;

create function bd_portal.library_read(k text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (bd_portal.board() or (bd_portal.owner() and exists(
 select from bd_portal.library where digest=k and published and pilot_id is null)))
$$;
revoke all on function bd_portal.library_read(text) from public,anon;
grant execute on function bd_portal.library_read(text) to authenticated;
create policy library_get on storage.objects for select to authenticated using(bucket_id='bd-library' and bd_portal.library_read(name));
create policy library_put on storage.objects for insert to authenticated with check(bucket_id='bd-library' and bd_portal.board() and name ~ '^[0-9a-f]{64}$');

create function public.bd_library(op text,p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare
 staff boolean:=bd_portal.board();
 rec bd_portal.library;
 h text:=p->>'digest';
 n bigint:=(p->>'bytes')::bigint;
 inv bigint:=(p->>'inventory_id')::bigint;
 dt text;
 pos int:=coalesce((p->>'offset')::int,0);
begin
 if auth.uid() is null or not (staff or bd_portal.owner()) then raise insufficient_privilege;end if;
 if op='list' then
   return coalesce((select jsonb_agg(to_jsonb(l)-'pilot_title'-'pilot_id'||jsonb_build_object('pilot',pilot_id is not null) order by folder,filename,added desc)
     from bd_portal.library l where staff or published),'[]'::jsonb);
 elsif op='chunk' then
   select * into strict rec from bd_portal.library where id=(p->>'id')::uuid and (staff or published) and pilot_id is not null;
   if pos<0 or pos>=rec.bytes then raise exception 'Invalid offset';end if;
   return (select to_jsonb(encode(substring(content from pos+1 for 393216),'base64')) from bd_portal.file_pilot
     where source_id=rec.pilot_id and title=rec.pilot_title and digest=rec.digest and request_no is null);
 end if;
 if not staff then raise insufficient_privilege;end if;
 if op='inventory' then
   return (select jsonb_agg(jsonb_build_object('id',a.source_id,'name',a.title||(a.payload->>4),'mb',a.payload->>1,'date',a.payload->>6,'digest',l.digest))
     from bd_portal.archive a left join bd_portal.library l on l.inventory_id=a.source_id where a.category='files' and a.label='File Library');
 elsif op='register' then
   if not exists(select from storage.objects where bucket_id='bd-library' and name=h and (metadata->>'size')::bigint=n)
     or lower(p->>'filename') !~ '\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|heic|rtf|numbers|mov|mp4|txt|csv|webp)$'
     then raise exception 'Check file type and upload.';end if;
   if inv is not null then
     select payload->>6 into strict dt from bd_portal.archive where category='files' and label='File Library' and source_id=inv
       and lower(title||(payload->>4))=lower(p->>'filename');
   end if;
   insert into bd_portal.library(folder,filename,digest,bytes,inventory_id,original_date)
     values(p->>'folder',p->>'filename',h,n,inv,coalesce(dt,left(p->>'date',60)))
     on conflict do nothing returning * into rec;
   if rec.id is null then
     select * into strict rec from bd_portal.library where digest=h and folder=p->>'folder' and filename=p->>'filename'
       and (inv is null or inventory_id=inv);
   else
     insert into bd_portal.history(actor,action,target) values(auth.uid(),'library-add',rec.id);
   end if;
   return to_jsonb(rec.id);
 elsif op='publish' then
   update bd_portal.library set published=(p->>'published')::boolean where id=(p->>'id')::uuid and published=(p->>'previous')::boolean returning * into strict rec;
   insert into bd_portal.history(actor,action,target,detail) values(auth.uid(),'library-publish',rec.id,rec.published::text);
   return to_jsonb(rec.published);
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.bd_library(text,jsonb) from public,anon;
grant execute on function public.bd_library(text,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.bd_launch_review()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not bd_portal.allowed('launch') then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'archive',coalesce((select jsonb_object_agg(category,total) from (
      select category,count(*) total from bd_portal.archive group by category
    ) counts),'{}'::jsonb),
    'units',(select count(*) from bd_portal.units),
    'voting_review',(select count(*) from bd_portal.property u where (select count(*) from bd_portal.roster r
      where r.unit=u.code and r.ended_at is null and r.voter)<>1),
    'owner_accounts',(select count(distinct account) from bd_portal.memberships where revoked_at is null),
    'library_files',(select count(*) from bd_portal.entries where kind='document' and not archived)+(select count(*) from bd_portal.library),
    'request_files',(select count(*) from bd_portal.request_files),
    'unassigned_files',(select count(*) from storage.objects o where
      (o.bucket_id='bd-library' and not exists(select from bd_portal.library where digest=o.name and pilot_id is null)) or
      (o.bucket_id='bd-hoa-private' and not exists(select from bd_portal.entries where object_key=o.name)) or
      (o.bucket_id='bd-request-files' and not exists(select from bd_portal.request_files where object_key=o.name)))
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.bd_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); staff boolean:=bd_portal.board(); codes text[];
begin
 select array_agg(unit order by unit) into codes from bd_portal.memberships where account=uid and revoked_at is null;
 if not bd_portal.portal_access() then raise insufficient_privilege; end if;
 return jsonb_build_object('permissions',(select jsonb_object_agg(k,bd_portal.allowed(k)) from unnest(array['units','archive','reports','launch','elections','roles','appoint']) k),'board',staff,'ops',bd_portal.operations(),'member',bd_portal.has_role('member'),'tech',bd_portal.has_role('tech'),
 'rentals',coalesce((select jsonb_agg(unit order by unit) from bd_portal.roster where account=uid and ended_at is null and relationship='Manager'),'[]'),
 'technicians',case when bd_portal.operations() then coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',email)) from bd_portal.invites where access='tech' and accepted is not null and revoked is null),'[]') end,
 'summary',case when staff then jsonb_build_object('pending',(select count(*) from bd_portal.invites where accepted is null and revoked is null and expires>now()),
 'owners',(select count(distinct account) from bd_portal.memberships where revoked_at is null),
 'listed',(select count(*) from bd_portal.entries where kind='document' and not archived)+(select count(*) from bd_portal.library),
 'bytes',(select coalesce(sum((metadata->>'size')::bigint),0) from storage.objects where bucket_id in ('bd-request-files','bd-hoa-private','bd-library')),
 'activity',(select jsonb_agg(to_jsonb(a)) from (select action,happened_at from bd_portal.history order by id desc limit 6)a)) end,
 'units',coalesce(codes,'{}'::text[]),
 'review',case when bd_portal.operations() then (select jsonb_agg(to_jsonb(u) order by code) from (
   select p.code, count(r.id) filter(where r.relationship='Owner') as owner_rows,
      count(r.id) filter(where r.relationship='Manager') as manager_rows,
      count(r.id) filter(where r.voter) as voting_labels
   from bd_portal.property p left join bd_portal.roster r on p.code=r.unit and r.ended_at is null
   group by p.code
 ) u) end,
 'entries',coalesce((select jsonb_agg(to_jsonb(e)-'author' order by created_at desc)
 from bd_portal.entries e where staff or (not archived and ((audience='owners' and codes is not null) or (audience='board' and bd_portal.has_role('member'))))
 or (bd_portal.has_role('manager') and kind='event' and ((author=uid and audience='draft') or audience='owners'))),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg((to_jsonb(r)-'author')-case when bd_portal.operations() then '_none' else 'technician' end order by updated_at desc)
 from bd_portal.requests r where bd_portal.can_request(r.id)),'[]'::jsonb));
end $function$
;
CREATE OR REPLACE FUNCTION public.bd_report(report text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rows jsonb;
begin
 if not bd_portal.board() or (report in ('contacts','mailing','exclusions','voting','activity','registrations','history')
 and not bd_portal.allowed('reports')) then raise insufficient_privilege; end if;
 case report
 when 'contacts' then select jsonb_agg(to_jsonb(x)) into rows from (select unit,name,relationship,email,phone,voter,account is not null registered from bd_portal.roster where ended_at is null order by unit,name)x;
 when 'mailing' then select jsonb_agg(to_jsonb(x)) into rows from (select payload->>0 unit,payload->>1 resident,payload->>4 mailing_address from bd_portal.archive where category='directory' order by source_id)x;
 when 'exclusions' then select jsonb_agg(to_jsonb(x)) into rows from (select payload->>0 units,payload->>2 email,payload->>3 recorded,payload->>4 status,payload->>5 reason from bd_portal.archive where category='suppression')x;
 when 'voting' then select jsonb_agg(to_jsonb(x)) into rows from (select u.code unit,count(r.id) voters,string_agg(r.name,', ') designated,count(r.id)<>1 review from bd_portal.units u left join bd_portal.roster r on r.unit=u.code and r.ended_at is null and r.voter group by u.code order by u.code)x;
 when 'activity' then select jsonb_agg(to_jsonb(x)) into rows from (select h.happened_at,u.email actor,h.action,h.target,h.detail from bd_portal.history h join auth.users u on u.id=h.actor union all select p.created_at,u.email,p.action,p.actor,p.unit||' '||p.detail from bd_portal.property_log p join auth.users u on u.id=p.actor order by 1 desc)x;
 when 'registrations' then select jsonb_agg(to_jsonb(x)) into rows from (select i.email,i.access,i.unit,i.issued_at,i.expires,i.joined_at,i.revoked,u.last_sign_in_at,
 case when i.revoked is not null then 'Revoked' when i.accepted is not null and i.unit is not null and not exists(select from bd_portal.roster where id=i.contact and account=i.accepted and ended_at is null) then 'Ended'
 when i.accepted is not null then 'Active' when i.expires<=now() then 'Expired' else 'Pending' end status from bd_portal.invites i left join auth.users u on i.accepted=u.id order by issued_at desc)x;
 when 'history' then select jsonb_agg(to_jsonb(x)) into rows from (select source_id ticket,unit_code unit,label original_status,payload#>>'{1,1}' opened,payload#>>'{2,8}' title,payload#>>'{3,1}' category,payload#>>'{3,8}' details from bd_portal.archive where category='service' order by source_id desc)x;
 when 'posts' then select jsonb_agg(to_jsonb(x)) into rows from (select n.title,n.audience,n.scope,n.state,n.publish_at,(select count(*) from bd_portal.reads r where item_type='notice' and item_id=n.id and seen_version=n.publish_at) marked_read from bd_portal.notices n)x;
 when 'surveys' then select jsonb_agg(to_jsonb(x)) into rows from (select p.title,p.state,p.choices[k] choice,(select count(*) from bd_portal.poll_answers where poll=p.id and choice=k) responses from bd_portal.polls p cross join lateral generate_subscripts(p.choices,1) k)x;
 when 'storage' then select jsonb_agg(to_jsonb(x)) into rows from (select bucket_id bucket,count(*) files,sum((metadata->>'size')::bigint) bytes from storage.objects where bucket_id in ('bd-hoa-private','bd-request-files','bd-library') group by bucket_id)x;
 else raise insufficient_privilege;
 end case;
 return coalesce(rows,'[]');
end $function$
;
