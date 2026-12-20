// Run locally with @electric-sql/pglite installed outside production dependencies.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const uid = (n) => '00000000-0000-0000-0000-00000000000' + n;
await db.exec(`
create role anon;create role authenticated;create schema bd_portal;create schema auth;
create function auth.uid() returns uuid language sql as $$select current_setting('test.uid')::uuid$$;
create function bd_portal.board() returns boolean language sql as $$select auth.uid()='${uid(1)}'$$;
create function public.current_user_role() returns text language sql as $$select 'president'::text$$;
create table bd_portal.memberships(account uuid,unit text,revoked_at timestamptz);
insert into bd_portal.memberships values ('${uid(2)}','101',null),('${uid(3)}','102',null);
create function bd_portal.owner() returns boolean language sql as $$select exists(select from bd_portal.memberships where account=auth.uid())$$;
create table bd_portal.library(id uuid primary key,published boolean,filename text,inventory_id bigint,folder text,pilot_id int);
insert into bd_portal.library values ('${uid(5)}',false,'A.pdf',null);
create table bd_portal.archive(category text,label text,title text,payload jsonb,source_id bigint);
insert into bd_portal.archive values ('files','File Library','A','[0,0,0,0,".pdf"]',8);
create function public.bd_library(op text,p jsonb default '{}') returns jsonb language sql as $$select '{}'::jsonb$$;
create table bd_portal.entries(id uuid,kind text,audience text);
create table bd_portal.topics(id uuid);create table bd_portal.replies(id uuid);
create table bd_portal.notices(id uuid);create table bd_portal.requests(id uuid);
create table bd_portal.request_updates(id uuid);create table bd_portal.request_files(id uuid);
`);
await db.exec(
  readFileSync(
    'supabase/migrations/20261220150000_portal_official_records.sql',
    'utf8',
  ),
);
const role = (n) =>
  db.exec("set test.uid='" + uid(n) + "';set role authenticated");
const rpc = async (op, p = {}) =>
  (
    await db.query('select public.bd_records($1,$2) val', [
      op,
      JSON.stringify(p),
    ])
  ).rows[0].val;
await role(4);
await assert.rejects(rpc('meetings'));
await role(2);
await assert.rejects(rpc('overview'));
await assert.rejects(
  rpc('request', { unit: '102', kind: 'Portal', description: 'test' }),
);
const id = await rpc('request', {
  unit: '101',
  kind: 'Portal',
  description: 'test',
});
await role(3);
assert.deepEqual(await rpc('requests'), []);
await assert.rejects(rpc('history', { id }));
await role(1);
await assert.rejects(db.query("select public.bd_library('publish')"));
const doc = {
  id: uid(5),
  version: 1,
  classification: 'Owner',
  section: 'Budget',
  publish: true,
};
await assert.rejects(rpc('review', doc));
await rpc('review', { ...doc, checked: 'yes' });
await rpc('match', { id: doc.id, version: 2, inventory: 8 });
const meeting = {
  kind: 'Membership',
  meeting: '2099-01-20T17:00',
  title: 'Test',
  venue: 'Hall',
  agenda: 'Vote',
  state: 'Draft',
  attachments: [doc.id],
};
const mid = await rpc('meeting', meeting);
await role(2);
assert.deepEqual(await rpc('meetings'), []);
await assert.rejects(rpc('review', doc));
await role(1);
await rpc('meeting', {
  ...meeting,
  id: mid,
  version: 1,
  state: 'Posted',
  checked: 'yes',
});
await assert.rejects(rpc('review', { ...doc, version: 3, publish: false }));
await rpc('proof', { id: mid, version: 2, kind: 'Posting', detail: 'Test' });
await rpc('proof', {
  id,
  version: 1,
  kind: 'Private response',
  checked: 'yes',
  detail: 'Private',
  pdf: 'JVBERi0=',
});
await rpc('respond', {
  id,
  version: 1,
  state: 'Fulfilled',
  assigned: 'Secretary',
  response: 'Delivered',
});
await assert.rejects(
  rpc('respond', {
    id,
    version: 1,
    state: 'Received',
    assigned: '',
    response: '',
  }),
);
await role(2);
const notices = await rpc('meetings');
assert.equal(notices.length, 1);
assert.equal(notices[0].deadline.slice(0, 10), '2099-01-06');
assert.equal(notices[0].papers_due.slice(0, 10), '2099-01-13');
const file = (await rpc('history', { id })).proof[0].id;
assert.equal(await rpc('pdf', { id: file }), 'JVBERi0=');
await role(3);
await assert.rejects(rpc('pdf', { id: file }));
await role(1);
const hold = await rpc('hold', { detail: 'Litigation' });
await db.exec(
  'reset role;insert into bd_portal.topics values(gen_random_uuid())',
);
await assert.rejects(db.exec('delete from bd_portal.topics'));
await rpc('release', { id: hold, detail: 'Closed' });
await db.exec('delete from bd_portal.topics');
assert.equal(
  (
    await db.query(
      "select count(*) n from bd_portal.record_audit where operation='DELETE'",
    )
  ).rows[0].n,
  1,
);
assert.equal(
  (await db.query("select bd_portal.workday('2026-12-04',10)::text d")).rows[0]
    .d,
  '2026-12-18',
);
console.log(
  'Official record permissions, publication, dates, delivery, histories and holds passed',
);
await db.close();
