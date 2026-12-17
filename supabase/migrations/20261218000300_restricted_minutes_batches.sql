alter table bd_portal.file_pilot drop constraint file_pilot_check1,
  add constraint file_pilot_source_format check (
    (request_no is null and source_folder ~ '^Board Meeting Minutes/20[0-9]{2}$' and ext in ('docx','pdf'))
    or (request_no is not null and source_folder='Service Requests' and ext='jpg')
  );
create table bd_portal.import_parts (
  digest text not null check(digest ~ '^[0-9a-f]{64}$'),
  part_number integer not null check(part_number >= 0),
  content bytea not null,
  primary key(digest,part_number)
);
alter table bd_portal.import_parts enable row level security;
revoke all on bd_portal.import_parts from public,anon,authenticated;
