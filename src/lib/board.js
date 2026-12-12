const labels = {
  dues: ['Paid', 'Pending', 'Unpaid'],
  insurance: ['Current', 'Review', 'Action needed'],
  paperwork: ['Received', 'Pending', 'Missing'],
  inspection: ['Complete', 'Monitor', 'Required'],
  maintenance: ['Resolved', 'In progress', 'Open'],
  paint: ['Good', 'Monitor', 'Needs paint'],
};

export function statusText(type, status, fallback) {
  return labels[type?.slug]?.[['complete', 'monitor', 'open'].indexOf(status)] ?? fallback;
}

export function nextDate(date, months) {
  if (!date || !Number.isInteger(months) || months <= 0) return '';
  const start = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(start.valueOf())) return '';
  const day = start.getUTCDate();
  start.setUTCMonth(start.getUTCMonth() + months + 1, 0);
  start.setUTCDate(Math.min(day, start.getUTCDate()));
  return start.toISOString().slice(0, 10);
}

export function orderedTypes(types, order = [], hidden = []) {
  const byId = new Map(types.map((t) => [t.id, t]));
  const all = [...new Set([...order, ...byId.keys()])].map((id) => byId.get(id)).filter(Boolean);
  const shown = all.filter((t) => !hidden.includes(t.id));
  return shown.length ? shown : all;
}

export function itemFields(record = {}) {
  return {
    status: record.status || 'unknown',
    completed_date: record.completed_date || null,
    last_completed_date: record.last_completed_date || null,
    due_date: record.due_date || null,
    notes: record.notes || null,
  };
}

export function changesFor(record, { status, date, due, notes, append }) {
  const next = itemFields(record);
  if (status) next.status = status;
  if (date !== undefined && date !== (next.last_completed_date || next.completed_date || '')) {
    next.completed_date = next.last_completed_date = date || null;
  }
  if (due !== undefined) next.due_date = due || null;
  if (notes !== undefined) next.notes = notes || null;
  if (append) next.notes = [next.notes, append].filter(Boolean).join('\n');
  return next;
}

// A version predicate must be part of the write itself, including undo.
export async function writeChange(db, actor, op) {
  const details = op.table === 'units';
  const fields = details ? op.after : { ...op.after, updated_by: actor };
  const table = db.from(op.table);
  const query = op.id
    ? table.update(fields).eq('id', op.id).eq('updated_at', op.version)
    : table.insert({ ...fields, unit_id: op.unitId, item_type_id: op.typeId });
  const { data, error } = await (details ? query.eq('is_active', true) : query).select().maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Record changed or unavailable. Refresh before editing.');
  return {
    row: data,
    reverse: { ...op, id: data.id, version: data.updated_at, before: op.after, after: op.before },
  };
}
