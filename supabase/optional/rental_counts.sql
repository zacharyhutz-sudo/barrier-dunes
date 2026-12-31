-- Optional daily rental totals. Run in the Supabase SQL Editor before enabling
-- PUBLIC_RENTAL_COUNTS. No dependency on the admin schema or owner records.
begin;

create table if not exists public.rental_counts (
  day date not null,
  slug text not null,
  action text not null,
  hits bigint not null default 1,
  primary key (day, slug, action)
);
alter table public.rental_counts enable row level security;
revoke all on public.rental_counts from public, anon, authenticated;

create or replace function public.count_rental_event(listing text, event_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if listing is null or listing not in (
    'theres-always-time-for-the-sea', 'dune-reel-good', 'on-beach-time', 'on-beach-time-2',
    'peace-out-on-the-cape',
    'these-are-the-days',
    'turtle-crawl',
    'turtle-tracks',
    'cape-me-away',
    'sea-breeze',
    'coastal-joy',
    'gulf-breeze',
    'walking-on-sunshine',
    'cape-casa',
    'flourish-on-the-cape',
    'sweetwater',
    'little-pelican',
    '4-boats-on-the-beach',
    'perla-del-mar'
  ) or event_kind is null or event_kind not in ('impression', 'details', 'map', 'availability') then
    return;
  end if;

  insert into public.rental_counts as totals (day, slug, action)
  values ((now() at time zone 'America/New_York')::date, listing, event_kind)
  on conflict (day, slug, action) do update set hits = totals.hits + 1;
end;
$$;

revoke all on function public.count_rental_event(text, text) from public, anon, authenticated;
grant execute on function public.count_rental_event(text, text) to anon;
commit;
