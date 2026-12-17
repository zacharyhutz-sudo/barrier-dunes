-- Historical source snapshot. Unit associations are informational only.
create table bd_portal.archive (
  category text not null check(category in ('service','files','contacts','directory','suppression')),
  source_id integer not null,
  unit_code text,
  label text not null,
  title text not null,
  payload jsonb not null,
  primary key(category,source_id)
);
alter table bd_portal.archive enable row level security;
revoke all on bd_portal.archive from public,anon,authenticated;
create index archive_filters on bd_portal.archive(category,label,source_id desc);

create function public.bd_archive(section text, query_text text default '', filter_label text default '',
  page_number integer default 0, record_id integer default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'president' then
    raise insufficient_privilege;
  end if;
  if record_id is not null then
    select jsonb_build_object('rows',payload) into result
    from bd_portal.archive where category=section and source_id=record_id;
    return result;
  end if;
  with matches as materialized (
    select source_id,unit_code,label,title from bd_portal.archive
    where category=section and (filter_label='' or label=filter_label)
      and (query_text='' or strpos(lower(concat_ws(' ',source_id,unit_code,title,label)),lower(left(query_text,150)))>0)
  ), page as (
    select * from matches order by source_id desc limit 25 offset greatest(0,least(page_number,10000))*25
  )
  select jsonb_build_object(
    'total',(select count(*) from matches),
    'items',coalesce((select jsonb_agg(to_jsonb(p) order by source_id desc) from page p),'[]'::jsonb),
    'labels',(select jsonb_agg(distinct label order by label) from bd_portal.archive where category=section)
  ) into result;
  return result;
end $$;
revoke all on function public.bd_archive(text,text,text,integer,integer) from public,anon;
grant execute on function public.bd_archive(text,text,text,integer,integer) to authenticated;
create function public.bd_archive_enabled() returns boolean language sql stable security definer set search_path=''
as $$ select auth.uid() is not null and coalesce(public.current_user_role()='president',false) $$;
revoke all on function public.bd_archive_enabled() from public,anon;
grant execute on function public.bd_archive_enabled() to authenticated;
