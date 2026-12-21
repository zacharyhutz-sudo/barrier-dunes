import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const owner = '11111111-1111-1111-1111-111111111111';
const board = '22222222-2222-2222-2222-222222222222';
await db.exec(`
create role authenticated;create role anon;create schema auth;create schema bd_portal;
create function auth.uid() returns uuid language sql as $$select current_setting('test.id')::uuid$$;
create function bd_portal.board() returns boolean language sql as $$select auth.uid()='${board}'$$;
create function bd_portal.mail_eligible(text) returns boolean language sql as $$select true$$;
create function bd_portal.preserve_record() returns trigger language plpgsql as $$begin return new;end$$;
create table auth.users(id uuid,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
create table bd_portal.memberships(account uuid,unit text,approved_at timestamptz default now(),revoked_at timestamptz);
create table bd_portal.roster(id uuid primary key default gen_random_uuid(),account uuid,unit text,name text,relationship text default 'Owner',voter boolean default true,ended_at timestamptz);
create table bd_portal.preferences(account uuid,mailing text,confirmed_units text[],listed boolean,share_email boolean,share_phone boolean);
create table bd_portal.record_audit(actor uuid,source text,target text,operation text,snapshot jsonb,seq int);
create table bd_portal.forms(id uuid,title text,published timestamptz,closes timestamptz,closed timestamptz,meeting uuid);
create table bd_portal.participation(actor uuid,form uuid,unit text);
create table bd_portal.election_clearance(form uuid);
create table bd_portal.record_meetings(id uuid,title text,version int,state text,meeting timestamptz,deadline timestamptz,venue text,agenda text);
create table bd_portal.mail_settings(mode text,invitations_enabled boolean default false);
create table bd_portal.mail_jobs(id uuid,kind text constraint mail_jobs_kind_check check(kind<>'official'),source uuid,version text,recipient uuid,due timestamptz,state text default 'queued',feedback text,reason text,sealed bytea,touched timestamptz,created timestamptz default now());
insert into auth.users values ('${owner}','test@example.invalid',now(),null,null);
insert into bd_portal.memberships(account,unit)values ('${owner}','AA111');
insert into bd_portal.preferences values ('${owner}','Address','{AA111}',false,false,false);
insert into bd_portal.roster(account,unit,name)values ('${owner}','AA111','Sample');
insert into bd_portal.record_meetings values ('${board}','Test',1,'Posted',now()+interval '2 months',now(),'Hall','Agenda');
insert into bd_portal.mail_settings values ('off');
insert into bd_portal.forms values ('${board}','Election',null,now()+interval '7 days',null,'${board}');
`);
await db.exec(
  readFileSync(
    'supabase/migrations/20261221160000_portal_governance.sql',
    'utf8',
  ),
);
const set = (user) =>
  db.exec("set test.id='" + user + "';set role authenticated");
const api = async (op, p = {}) =>
  (
    await db.query('select public.bd_governance($1,$2) r', [
      op,
      JSON.stringify(p),
    ])
  ).rows[0].r;
await set(owner);
await assert.rejects(api('overview'));
const me = await api('mine');
const choice = (purpose, enabled) =>
  api('choose', {
    purpose,
    enabled,
    units: me.units,
    email: me.email,
    wording: me.terms[purpose],
    agree: 'yes',
    signature: 'Sample',
  });
await assert.rejects(api('choose', { purpose: 'Notice', enabled: true }));
await choice('Notice', true);
assert.deepEqual((await api('mine')).enabled, ['Notice']);
await set(board);
assert.equal((await api('overview')).routes[0].channel, 'Email');
const route = (await api('overview')).routes[0];
assert.equal(route.mailing, '');
await api('postal', { ...route, address: 'Verified' });
assert.equal((await api('overview')).routes[0].mailing, 'Verified');
const queue = () => api('queue', { id: board, version: 1, confirm: 'send' });
await assert.rejects(queue());
await api('duty', {
  label: 'FY26',
  kind: 'Financial report',
  base: '2026-12-31',
});
await db.exec("reset role;update bd_portal.mail_settings set mode='live'");
assert.equal(await queue(), 1);
assert.equal(await queue(), 0);
await set(owner);
await choice('Notice', false);
await db.exec('reset role');
const claim = async () =>
  (
    await db.query(
      'select public.bd_mail_worker(\'claim\',\'{"mode":"live"}\') r',
    )
  ).rows[0].r;
assert.deepEqual(await claim(), { skip: true });
await choice('Notice', true);
await db.exec('update bd_portal.record_meetings set version=2');
await set(board);
assert.equal(await api('queue', { id: board, version: 2, confirm: 'send' }), 1);
await db.exec('reset role');
assert.equal((await claim()).meeting.agenda, 'Agenda');
await db.exec(
  "update bd_portal.mail_jobs set state='accepted',feedback='Bounce' where version='2'",
);
assert.equal((await api('overview')).routes[0].channel, 'Follow up');
await set(owner);
await db.exec('reset role');
const cast = () =>
  db.exec(
    "insert into bd_portal.participation values ('" +
      owner +
      "','" +
      board +
      "','AA111')",
  );
await assert.rejects(cast());
await assert.rejects(db.exec('update bd_portal.forms set published=now()'));
await choice('Voting', true);
await cast();
assert.equal((await api('mine')).receipts.length, 1);
await db.close();
console.log(
  'Routing, mail lock, withdrawal, feedback, vote guard and receipts passed',
);
