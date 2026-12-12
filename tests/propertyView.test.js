import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasConflict,
  healthForRecords,
  matchesCondition,
  csvEscape,
  hasLocation,
} from '../src/lib/propertyView.js';

function dueIn(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

test('a completed job can independently need attention on its next due date', () => {
  const row = { status: 'complete', due_date: dueIn(-1) };
  assert.ok(matchesCondition(row, 'complete'));
  assert.ok(matchesCondition(row, 'overdue'));
  assert.equal(healthForRecords([row]), 'attention');
  assert.equal(healthForRecords([{ ...row, status: 'not_applicable' }]), 'na');
});

test('due soon includes today and day 30, excluding day 31', () => {
  for (const days of [0, 30, 31]) {
    const row = { status: 'complete', due_date: dueIn(days) };
    assert.equal(matchesCondition(row, 'due_soon'), days <= 30);
    assert.equal(healthForRecords([row]), days <= 30 ? 'monitor' : 'good');
  }
});

test('a focused map uses the visible records only', () => {
  const paint = { status: 'complete' };
  const inspection = { status: 'open' };
  assert.equal(healthForRecords([paint, inspection]), 'attention');
  assert.equal(healthForRecords([paint]), 'good');
  assert.equal(healthForRecords([]), 'unknown');
  assert.equal(hasLocation({ lat: null, lng: -85 }), false);
  assert.equal(hasLocation({ lat: '29.75', lng: '-85.4' }), true);
});

test('only changed categories and edited property details can conflict', () => {
  const unit = { updated_at: 'a', unit_items: [{ item_type_id: 'paint', updated_at: 'a' }] };
  const latest = { updated_at: 'b', unit_items: [{ item_type_id: 'paint', updated_at: 'b' }] };
  assert.equal(hasConflict(unit, latest, false, [{ id: 'inspection' }]), false);
  assert.equal(hasConflict(unit, latest, true, []), true);
  assert.equal(hasConflict(unit, latest, false, [{ id: 'paint' }]), true);
  assert.equal(hasConflict(unit, {}, false, [{ id: 'paint' }]), true);
});

test('CSV keeps quoted notes intact and treats formulas as text', () => {
  assert.equal(csvEscape('A, "B"'), '"A, ""B"""');
  assert.equal(csvEscape(' =1+2'), '"\' =1+2"');
  assert.equal(csvEscape(null), '""');
});
