import { recordForType } from './propertyView.js';
import { getItemState } from './adminStatus.js';

export function dayKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

export function schedule(units, types) {
  return units
    .flatMap((unit) =>
      types.flatMap((type) => {
        const record = recordForType(unit, type.id);
        if (!record?.due_date || record.status === 'not_applicable') return [];
        return [{ unit, type, record, date: record.due_date }];
      }),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function layerInfo(unit, types, layer, today = new Date()) {
  if (layer === 'age') {
    const paint = types.find((t) => t.slug === 'paint');
    const row = paint && recordForType(unit, paint.id);
    const date = row?.last_completed_date || row?.completed_date;
    if (!date || row.status === 'not_applicable') return ['unknown', 'No paint date'];
    const years =
      Number(dayKey(today).slice(0, 4)) -
      Number(date.slice(0, 4)) -
      Number(dayKey(today).slice(5) < date.slice(5));
    if (years < 0) return ['unknown', 'Future date'];
    return [years >= 5 ? 'attention' : years >= 3 ? 'monitor' : 'good', 'Painted ' + date];
  }
  const first = schedule([unit], types)[0];
  if (!first) return ['unknown', 'No due date'];
  const status = getItemState(
    first.record,
    new Date(today.getFullYear(), today.getMonth(), today.getDate()),
  ).key;
  return [
    status === 'overdue' ? 'attention' : status === 'due_soon' ? 'monitor' : 'good',
    first.type.label + ' · ' + first.date,
  ];
}

export function workPath(unit, id) {
  return unit + '/' + id + '.jpg';
}

export async function saveWork(db, entry, photo) {
  const bucket = db.storage.from('bd-field-photos');
  const path = photo ? workPath(entry.unit_id, entry.id) : null;
  if (photo) {
    const { error } = await bucket.upload(path, photo, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
  }
  try {
    const { error } = await db.from('field_records').insert({ ...entry, photo_path: path });
    if (error) throw error;
  } catch (error) {
    if (path) await bucket.remove([path]).catch(() => {});
    throw error;
  }
}
