-- Reconcile originals by source provenance while keeping file bytes private.
alter table bd_portal.file_pilot add column inventory_id integer;
create unique index file_pilot_inventory_id on bd_portal.file_pilot(inventory_id);
create index file_pilot_request_no on bd_portal.file_pilot(request_no);

create or replace function public.bd_archive(section text, query_text text default '', filter_label text default '',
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
    if result is not null and section in ('files','service') then
      result := result || jsonb_build_object('verified_originals',coalesce((
        select jsonb_agg(jsonb_build_object(
          'title',f.title,'extension',f.ext,'bytes',octet_length(f.content)
        ) order by f.title)
        from bd_portal.file_pilot f
        where (section='files' and f.inventory_id=record_id)
           or (section='service' and f.request_no=record_id)
      ),'[]'::jsonb));
    end if;
    return result;
  end if;
  with matches as materialized (
    select source_id, unit_code, label, title,
      case
        when section='announcements' then
          case when payload->>3='true' then 'Full text' else 'Preview only' end
        when section='discussions' then
          case when jsonb_array_length(payload->2)=0 then 'Index only'
               else jsonb_array_length(payload->2)::text || ' of ' || (payload->>1) || ' messages' end
      end as coverage
    from bd_portal.archive
    where category=section and (filter_label='' or label=filter_label)
      and (query_text='' or strpos(lower(concat_ws(' ',source_id,unit_code,title,label,
        case when section='announcements' then concat_ws(' ',payload->>1,payload->>2)
             when section='discussions' then (
               select string_agg(concat_ws(' ',post->>0,post->>2),' ')
               from jsonb_array_elements(payload->2) as post
             ) end)),lower(left(query_text,150)))>0)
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
