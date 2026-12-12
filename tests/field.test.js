import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, layerInfo, schedule, saveWork } from '../src/lib/field.js';
const types = [
  { id: 'p', slug: 'paint', label: 'Paint' },
  { id: 'i', slug: 'insurance', label: 'Insurance' },
];
const unit = {
  unit_items: [
    { item_type_id: 'i', due_date: '2025-01-01', status: 'not_applicable' },
    { item_type_id: 'p', due_date: '2026-11-05', last_completed_date: '2021-12-12', status: 'complete' },
  ],
};
test('schedule excludes N/A and respects category selection', () => {
  assert.equal(schedule([unit], types).length, 1);
  assert.deepEqual(schedule([unit], [types[1]]), []);
  assert.equal(layerInfo(unit, types, 'due', new Date(2026, 11, 12))[0], 'attention');
});
test('paint age changes at the anniversary, with no invented dates', () => {
  assert.equal(dayKey(new Date(2026, 0, 1)), '2026-01-01');
  assert.equal(layerInfo(unit, types, 'age', new Date(2026, 11, 11))[0], 'monitor');
  assert.equal(layerInfo(unit, types, 'age', new Date(2026, 11, 12))[0], 'attention');
  assert.equal(layerInfo({}, types, 'age')[0], 'unknown');
});
test('failed work insert cleans up only its own attempted upload', async () => {
  const calls = [];
  const bucket = {
    upload: async (path) => {
      calls.push(path);
      return {};
    },
    remove: async (paths) => calls.push(paths),
  };
  const db = {
    storage: { from: () => bucket },
    from: () => ({ insert: async (row) => ({ error: new Error(row.photo_path) }) }),
  };
  await assert.rejects(saveWork(db, { unit_id: 'u', id: 'p' }, {}), /u\/p.jpg/);
  assert.deepEqual(calls, ['u/p.jpg', ['u/p.jpg']]);
});
test('failed photo upload does not create a work record', async () => {
  const db = { storage: { from: () => ({ upload: async () => ({ error: Error('upload failed') }) }) } };
  await assert.rejects(saveWork(db, { unit_id: 'u', id: 'p' }, {}), /upload failed/);
});
test('work due today stays in the upcoming layer through late evening', () => {
  const late = new Date(2026, 10, 5, 23, 59);
  assert.equal(layerInfo(unit, types, 'due', late)[0], 'monitor');
  assert.equal(layerInfo(unit, types, 'due', new Date(2026, 10, 6))[0], 'attention');
});
