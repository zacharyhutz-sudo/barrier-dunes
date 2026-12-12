import { getItemState } from './adminStatus.js';

export function recordForType(unit, itemTypeId) {
  return (
    (unit?.unit_items || []).find(
      (record) => (record.item_types?.id || record.item_type_id) === itemTypeId,
    ) || null
  );
}

export function matchesCondition(record, key) {
  return (
    key === 'all' ||
    record.status === key ||
    (['overdue', 'due_soon'].includes(key) && getItemState(record).key === key)
  );
}

export function hasLocation(unit) {
  return [unit.lat, unit.lng].every(
    (value) => value != null && String(value).trim() && Number.isFinite(Number(value)),
  );
}

export function csvEscape(value) {
  const text = String(value ?? '');
  const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function healthForRecords(records) {
  if (records.some((r) => r.status === 'open' || getItemState(r).key === 'overdue')) return 'attention';
  if (records.some((r) => r.status === 'monitor' || getItemState(r).key === 'due_soon')) return 'monitor';
  if (!records.length || records.some((r) => r.status === 'unknown')) return 'unknown';
  return records.every((r) => r.status === 'not_applicable') ? 'na' : 'good';
}

export function hasConflict(unit, latest, details, changes) {
  return (
    (details && latest.updated_at !== unit.updated_at) ||
    changes.some(
      (item) => recordForType(latest, item.id)?.updated_at !== recordForType(unit, item.id)?.updated_at,
    )
  );
}
