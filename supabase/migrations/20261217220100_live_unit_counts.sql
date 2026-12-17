create or replace function public.bd_workspace() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); staff boolean:=bd_portal.board(); codes text[];
begin
 select array_agg(unit order by unit) into codes from bd_portal.memberships where account=uid and revoked_at is null;
 if uid is null or (not staff and codes is null) then raise insufficient_privilege; end if;
 return jsonb_build_object('board',staff,'units',coalesce(codes,'{}'::text[]),
 'review',case when staff then (select jsonb_agg(to_jsonb(u) order by code) from (
   select p.code, count(r.id) filter(where r.relationship='Owner') as owner_rows,
      count(r.id) filter(where r.relationship='Manager') as manager_rows,
      count(r.id) filter(where r.voter) as voting_labels
   from bd_portal.property p left join bd_portal.roster r on p.code=r.unit and r.ended_at is null
   group by p.code
 ) u) end,
 'entries',coalesce((select jsonb_agg(to_jsonb(e)-'author' order by created_at desc)
 from bd_portal.entries e where staff or audience='owners'),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg(to_jsonb(r)-'author' order by updated_at desc)
 from bd_portal.requests r where staff or (author=uid and unit=any(codes))),'[]'::jsonb));
end $$;

