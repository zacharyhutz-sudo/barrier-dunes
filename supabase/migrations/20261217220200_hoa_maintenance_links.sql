create function public.bd_maintenance_links() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('code',code,'maintenance_id',maintenance_id)),'[]'::jsonb)
  from bd_portal.property where maintenance_id is not null and public.current_user_role()='president'
$$;
revoke all on function public.bd_maintenance_links() from public,anon;
grant execute on function public.bd_maintenance_links() to authenticated;
