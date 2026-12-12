-- Run once after schema.sql. This migration can be rerun.
begin;

create table if not exists public.field_records (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id),
  item_type_id uuid not null references public.item_types(id),
  work_date date not null,
  stage text not null check(stage in ('Inspection','Before','After','Service')),
  contractor text check(char_length(contractor) <= 120),
  notes text check(char_length(notes) <= 3000),
  photo_path text unique,
  author uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  check(photo_path is null or photo_path = unit_id::text || '/' || id::text || '.jpg'),
  check(coalesce(trim(contractor),'') <> '' or coalesce(trim(notes),'') <> '' or photo_path is not null)
);
create index if not exists field_records_unit_date on public.field_records(unit_id,work_date desc,created_at desc);
alter table public.field_records enable row level security;
revoke all on public.field_records from public, anon, authenticated;
grant select on public.field_records to authenticated;
grant insert(id,unit_id,item_type_id,work_date,stage,contractor,notes,photo_path) on public.field_records to authenticated;
drop policy if exists field_read on public.field_records;
create policy field_read on public.field_records for select to authenticated
  using(public.current_user_is_active());
drop policy if exists field_add on public.field_records;
create policy field_add on public.field_records for insert to authenticated with check(
  public.current_user_role() in ('admin','president','editor') and author=auth.uid()
  and exists(select 1 from public.units u where u.id=unit_id and u.is_active)
  and exists(select 1 from public.item_types t where t.id=item_type_id and t.is_active)
);
drop trigger if exists field_activity on public.field_records;
create trigger field_activity after insert on public.field_records
  for each row execute function public.audit_row_change();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('bd-field-photos','bd-field-photos',false,5242880,array['image/jpeg'])
  on conflict(id) do nothing;
do $$
begin
  if not exists(select 1 from storage.buckets where id='bd-field-photos' and public=false
    and file_size_limit=5242880 and allowed_mime_types=array['image/jpeg'])
  then raise exception 'Unexpected configuration for the field photos bucket'; end if;
end $$;
drop policy if exists bd_photo_read on storage.objects;
create policy bd_photo_read on storage.objects for select to authenticated using (
  bucket_id='bd-field-photos' and public.current_user_is_active()
  and (owner_id=auth.uid()::text or exists(select 1 from public.field_records f where f.photo_path=objects.name))
);
drop policy if exists bd_photo_upload on storage.objects;
create policy bd_photo_upload on storage.objects for insert to authenticated with check (
  bucket_id='bd-field-photos' and public.current_user_role() in ('admin','president','editor')
  and name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}[.]jpg$'
  and exists(select 1 from public.units u where u.id::text=split_part(objects.name,'/',1) and u.is_active)
);
-- An interrupted submission may remove only its own unlinked upload.
drop policy if exists bd_photo_cleanup on storage.objects;
create policy bd_photo_cleanup on storage.objects for delete to authenticated using (
  bucket_id='bd-field-photos' and owner_id=auth.uid()::text
  and public.current_user_role() in ('admin','president','editor')
  and not exists(select 1 from public.field_records f where f.photo_path=objects.name)
);
commit;
