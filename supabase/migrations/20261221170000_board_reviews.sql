-- Private decisions remain separate from the existing publication RPC.
create table bd_portal.record_reviews (
 id uuid primary key default gen_random_uuid(),
 title text not null,
 instructions text not null,
 section text not null,
 document uuid unique references bd_portal.library(id),
 source_digest text,
 pages int[],
 state text not null default 'Open' check(state in ('Open','Pending','Changes requested','Approved')),
 note text not null default '' check(length(note)<=1500),
 actor uuid,
 stamp timestamptz default now(),
 version int not null default 1,
 file_version int
);
alter table bd_portal.record_reviews enable row level security;
revoke all on bd_portal.record_reviews from public,anon,authenticated;
create trigger preserve_record before insert or update or delete on bd_portal.record_reviews
 for each row execute function bd_portal.preserve_record();

insert into bd_portal.record_reviews(section,title,instructions) values
 ('Bylaws & amendments','Recorded bylaws','Verify the recorded text and instrument number for all three 2026 amendments. Keep the proposal separate.'),
 ('Covenants & amendments','Governing documents','Reconcile articles, declaration and five amendments against county records.'),
 ('Current rules','Rules and gate charges','Resolve the two 2026 rules versions against the minutes, gate policy and collections policy.'),
 ('Annual budget','Budget adoption','Confirm the approved 2026 budget and minutes.'),
 ('Proposed budget','Proposed budget','Identify the 2027 proposal for member consideration or document why none applies.'),
 ('Annual financial report','Annual audit','Verify the signed 2025 audit and record delivery evidence.'),
 ('Insurance policies','Insurance schedule','Reconcile all six files with the broker, including the two-pool endorsement.'),
 ('Contracts register','Active obligations','Verify current contracts, renewals and cancellations against vendor records.'),
 ('Bid register','Closed bids','List bids from the past year after bidding closed or document that none apply.'),
 ('Director certificates','Director certifications','Check each current director and record the location of training evidence.'),
 ('Records retention policy','Retention rules','Verify the adopted retention method, periods and owner access.'),
 ('Conflicts of interest','Conflict disclosures','Check disclosures and related-party transactions. Document any determination that none apply.'),
 ('Meeting materials','Meeting notices','Check agenda, notice and supporting document dates and posting evidence.'),
 ('Other','Owner access','Test owner access and signed-out restrictions before switching platforms.');

-- A source digest stays blocked even if the folder, name or classification changes.
create table bd_portal.packet_sources(digest text primary key);
alter table bd_portal.packet_sources enable row level security;
revoke all on bd_portal.packet_sources from public,anon,authenticated;
insert into bd_portal.packet_sources select distinct digest from bd_portal.library
 where section='Monthly statements' and not published;

create function bd_portal.guard_packet() returns trigger language plpgsql security definer set search_path='' as $$
declare r bd_portal.record_reviews;
begin
 if new.published then
  if new.folder='Financial packets' then raise exception 'Full financial packets must stay private.'; end if;
  if exists(select from bd_portal.packet_sources where digest=new.digest) then
   raise exception 'Full financial packets must stay private.';
  end if;
  select * into r from bd_portal.record_reviews where document=new.id for update;
  if r.id is null and exists(select from bd_portal.record_reviews x join bd_portal.library l on x.document=l.id where l.digest=new.digest) then
   raise exception 'Use the original review entry for this extract.';
  end if;
  if r.id is not null or new.section='Monthly statements' or new.folder='Statement extracts' then
   if r.state is distinct from 'Approved' or r.file_version is distinct from old.version
      or new.section is distinct from r.section or new.digest is distinct from old.digest then
    raise exception 'Obtain board approval for this file version and category first.';
   end if;
  end if;
 end if;
 return new;
end $$;
revoke all on function bd_portal.guard_packet() from public,anon,authenticated;
create trigger guard_packet before insert or update on bd_portal.library for each row execute function bd_portal.guard_packet();

create function public.bd_board_reviews(op text,p jsonb default '{}') returns jsonb
 language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); r bd_portal.record_reviews; f bd_portal.library;
 decision text:=p->>'state'; reason text:=trim(p->>'note');
begin
 if who is null or bd_portal.board() is not true then raise insufficient_privilege; end if;
 if op='list' then
  return jsonb_build_object('blocked',(select jsonb_agg(digest) from bd_portal.packet_sources),
   'items',(select jsonb_agg(to_jsonb(x) order by x.source_digest is not null,x.title) from bd_portal.record_reviews x));
 end if;
 if op='history' then
  return (select jsonb_agg(snapshot->'after' order by seq desc) from bd_portal.record_audit
   where source='record_reviews' and target=p->>'id' and operation='UPDATE');
 end if;
 if op is distinct from 'decide' or coalesce(length(reason),0) not between 1 and 1500
    or decision is null or decision not in ('Pending','Changes requested','Approved','Open') then
  raise exception 'Choose an action and include evidence or a review note.';
 end if;
 select * into strict r from bd_portal.record_reviews where id=(p->>'id')::uuid;
 if r.document is not null then
  select * into strict f from bd_portal.library where id=r.document for update;
  if f.published or f.version is distinct from (p->>'file_version')::int then
   raise exception 'Refresh the file or withdraw it before further review.';
  end if;
 end if;
 select * into strict r from bd_portal.record_reviews where id=r.id for update;
 if r.version is distinct from (p->>'version')::int then raise exception 'Review changed. Refresh and retry.'; end if;
 if (decision='Approved' and (r.state<>'Pending' or p->>'checked' is distinct from 'yes'
     or r.file_version is distinct from f.version))
    or (decision='Changes requested' and r.state<>'Pending')
    or (decision='Pending' and r.state not in ('Open','Changes requested')) then
   raise exception 'Refresh, submit for review and confirm the current evidence before approval.';
 end if;
 update bd_portal.record_reviews set state=decision,note=reason,actor=who,stamp=now(),
  version=version+1,file_version=f.version where id=r.id;
 return 'true'::jsonb;
end $$;
revoke all on function public.bd_board_reviews(text,jsonb) from public,anon;
grant execute on function public.bd_board_reviews(text,jsonb) to authenticated;

-- Future batches use the same private library uploader.
create function bd_portal.queue_statement() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.folder='Financial packets' or (new.section='Monthly statements' and new.folder<>'Statement extracts') then
  if exists(select from bd_portal.library where digest=new.digest and published) then
   raise exception 'Withdraw the published copy before tagging this packet.';
  end if;
  insert into bd_portal.packet_sources values(new.digest) on conflict do nothing;
 elsif new.folder='Statement extracts' and tg_op='INSERT' then
  insert into bd_portal.record_reviews(title,instructions,section,document,state,file_version)
   values(new.filename,'Compare every page to the original and verify period, totals, completeness and privacy.',
   'Monthly statements',new.id,'Pending',new.version);
 end if;
 return new;
end $$;
revoke all on function bd_portal.queue_statement() from public,anon,authenticated;
create trigger queue_statement after insert or update of section on bd_portal.library
 for each row execute function bd_portal.queue_statement();
