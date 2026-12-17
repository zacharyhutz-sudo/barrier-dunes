create table bd_portal.file_pilot(
source_id bigint not null, request_no integer, title text not null, ext text not null,
source_folder text not null, digest text not null, content bytea not null,
imported_at timestamptz not null default now(),
primary key(source_id,title),check(digest=encode(sha256(content),'hex')),
check((request_no is null and source_folder='Board Meeting Minutes/2026' and ext in ('docx','pdf')) or (request_no is not null and source_folder='Service Requests' and ext='jpg')));
alter table bd_portal.file_pilot enable row level security;
revoke all on bd_portal.file_pilot from public,anon,authenticated;
