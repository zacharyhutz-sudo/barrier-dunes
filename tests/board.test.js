import assert from 'node:assert/strict';
import test from 'node:test';
import { changesFor, itemFields, nextDate, orderedTypes, statusText, writeChange } from '../src/lib/board.js';

test('calendar suggestions clamp month ends and leap days', () => {
  assert.equal(nextDate('2024-02-29', 12), '2025-02-28');
  assert.equal(nextDate('2026-01-31', 1), '2026-02-28');
  assert.equal(nextDate('2026-12-31', 1), '2027-01-31');
  assert.equal(nextDate('', 6), '');
  assert.equal(nextDate('2026-01-15', 0), '');
});

test('a status or appended note preserves work and due dates', () => {
  const record = itemFields({
    status: 'complete',
    notes: 'Original',
    last_completed_date: '2020-01-01',
    due_date: '2030-01-01',
  });
  assert.deepEqual(changesFor(record, { status: 'open', append: 'Check' }), {
    ...record,
    status: 'open',
    notes: 'Original\nCheck',
  });
  const change = changesFor(record, { date: '2025-01-01', due: '' });
  assert.equal(change.last_completed_date, change.completed_date);
  assert.equal(change.due_date, null);
  assert.equal(record.due_date, '2030-01-01');
});

test('saved layouts retain new categories and ignore obsolete IDs', () => {
  const types = ['a', 'b', 'c'].map((id) => ({ id }));
  assert.deepEqual(orderedTypes(types, ['old', 'b', 'a'], ['a']), [types[1], types[2]]);
  assert.equal(orderedTypes(types, [], ['a', 'b', 'c']).length, 3);
  assert.equal(statusText({ slug: 'dues' }, 'complete', 'Good'), 'Paid');
  assert.equal(statusText({ slug: 'custom' }, 'complete', 'Good'), 'Good');
});

test('bulk edits skip a stale record and undo only matching successful versions', async () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    updated_at: i === 1 ? 'changed' : 'initial',
    status: 'open',
  }));
  const db = {
    from() {
      const filters = {};
      return {
        update(fields) {
          this.fields = fields;
          return this;
        },
        eq(k, v) {
          filters[k] = v;
          return this;
        },
        select() {
          return this;
        },
        maybeSingle() {
          const row = rows.find((r) => r.id === filters.id && r.updated_at === filters.updated_at);
          if (!row) return { data: null };
          return { data: Object.assign(row, this.fields, { updated_at: row.updated_at + '!' }) };
        },
      };
    },
  };
  const ops = rows.map((row) => ({
    table: 'unit_items',
    id: row.id,
    version: 'initial',
    after: { status: 'complete' },
    before: { status: 'open' },
  }));
  const result = await Promise.allSettled(ops.map((op) => writeChange(db, 'actor', op)));
  const undo = result.filter((r) => r.status === 'fulfilled').map((r) => r.value.reverse);
  assert.equal(undo.length, 4);
  assert.equal(rows[1].status, 'open');
  assert.equal(rows[0].updated_by, 'actor');
  rows[0].updated_at = 'changed again';
  await assert.rejects(writeChange(db, 'actor', undo[0]), /changed/);
  for (const op of undo.slice(1)) await writeChange(db, 'actor', op);
  assert.equal(rows.filter((r) => r.status === 'open').length, 4);
});
