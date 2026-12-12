import { dayKey, schedule, saveWork } from '../lib/field.js';
import { formatDisplayDate } from '../lib/adminStatus.js';

async function preparePhoto(file) {
  if (!file?.size) return null;
  if (file.size > 25 * 1024 * 1024 || !file.type.startsWith('image/'))
    throw Error('Choose an image smaller than 25 MB.');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error('Cannot read this image. Try a JPEG or PNG.');
  });
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
    if (!blob || blob.size > 5242880) throw Error('Choose a smaller image.');
    return blob;
  } finally {
    bitmap.close();
  }
}

export function setupField({
  db,
  state,
  visibleUnits,
  columns,
  openDrawer,
  closeDrawer,
  selectedUnit,
  setView,
  renderPanel,
  canEditItems,
  canEditUnits,
  hasLocation,
  unitHealth,
  healthLabels,
  escapeHtml: e,
  refreshRecords,
}) {
  const q = (selector) => document.querySelector(selector);
  const dialog = q('[data-field-dialog]');
  const form = dialog.querySelector('form');
  const body = q('[data-field-body]');
  const feedback = q('[data-feedback]');
  const submit = q('[data-field-submit]');
  let request = 0,
    logRequest = 0,
    imageURL,
    dirty = false;
  const visited = new Set();

  let month = new Date(),
    selectedDay = '';
  const stages = ['Inspection', 'Before', 'After', 'Service'];
  function dismiss() {
    if (state.saving || (dirty && !confirm('Discard this unsaved entry?'))) return;
    dialog.close();
  }
  q('[data-field-close]').onclick = dismiss;
  dialog.oncancel = (ev) => {
    ev.preventDefault();
    dismiss();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    request++;
    if (imageURL) URL.revokeObjectURL(imageURL);
    body.replaceChildren();
    form.onsubmit = null;
    dirty = false;
    if (state.refreshPending) refreshRecords();
  };
  form.oninput = () => {
    dirty = true;
  };
  window.addEventListener('beforeunload', (ev) => {
    if (dirty) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });
  function modal(title, html, save) {
    const ticket = ++request;
    dirty = false;
    q('#field-heading').textContent = title;
    body.innerHTML = html;
    feedback.textContent = '';
    submit.hidden = !save;
    submit.textContent = 'Save';
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!save || state.saving) return;
      state.saving = true;
      form.inert = true;
      feedback.textContent = 'Saving…';
      try {
        await save();
        dirty = false;
        dialog.close();
      } catch (err) {
        feedback.textContent = err.message || 'Could not save. Try again.';
      } finally {
        state.saving = false;
        form.inert = false;
      }
    };
    if (!dialog.open) dialog.showModal();
    body.scrollTop = 0;
    return ticket;
  }

  function calendar() {
    const year = month.getFullYear(),
      m = month.getMonth();
    const start = new Date(year, m, 1);
    const prefix = dayKey(start).slice(0, 7);
    const entries = schedule(visibleUnits(), columns()).filter((row) => row.date.startsWith(prefix));
    q('[data-month-title]').textContent = start.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
    const days = q('[data-days]');
    days.innerHTML =
      ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<span>${d}</span>`).join('') +
      '<i></i>'.repeat(start.getDay());
    const today = dayKey();
    for (let i = 1; i <= new Date(year, m + 1, 0).getDate(); i++) {
      const date = dayKey(new Date(year, m, i));
      const count = entries.filter((row) => row.date === date).length;
      days.insertAdjacentHTML(
        'beforeend',
        `<button type="button" data-day="${date}" aria-label="${date}, ${count} due" aria-pressed="${selectedDay === date}" class="${date === today ? 'today' : ''}">${i}${count ? `<strong class="${date < today ? 'late' : ''}">${count}</strong>` : ''}</button>`,
      );
    }
    const rows = entries.filter((row) => !selectedDay || row.date === selectedDay);
    const agenda = q('[data-agenda]');
    agenda.innerHTML =
      `<header><h3>${selectedDay ? formatDisplayDate(selectedDay) : 'This month'} · ${rows.length} due</h3>${selectedDay ? '<button type="button" data-all-days>Full month</button>' : ''}</header>` +
      (rows
        .map(
          ({ unit, type, date }, i) =>
            `<button type="button" class="agenda-row" data-event="${i}"><span>${formatDisplayDate(date)}</span><b>Condo ${e(unit.unit_number)}</b><span>${e(type.label)}</span>${date < today ? '<em>Overdue</em>' : ''}</button>`,
        )
        .join('') || '<p>No deadlines match the current filters.</p>');
    agenda.onclick = (ev) => {
      if (ev.target.closest('[data-all-days]')) {
        selectedDay = '';
        calendar();
        return;
      }
      const button = ev.target.closest('[data-event]');
      if (button) {
        const row = rows[button.dataset.event];
        openDrawer(row.unit.id, row.type.id, button);
      }
    };
  }
  q('[data-days]').onclick = (ev) => {
    const date = ev.target.closest('[data-day]')?.dataset.day;
    if (date) {
      selectedDay = date === selectedDay ? '' : date;
      calendar();
      q('[data-day="' + date + '"]').focus({ preventScroll: true });
    }
  };
  document.querySelectorAll('[data-month]').forEach(
    (b) =>
      (b.onclick = () => {
        const diff = Number(b.dataset.month);
        month = diff ? new Date(month.getFullYear(), month.getMonth() + diff, 1) : new Date();
        selectedDay = '';
        calendar();
      }),
  );

  function stops() {
    const units = visibleUnits();
    q('[data-progress]').textContent =
      units.filter((u) => visited.has(u.id)).length + ' of ' + units.length + ' checked';
    q('[data-stops]').innerHTML =
      units
        .map(
          (u) => `<div>
      <label><input type="checkbox" data-stop="${e(u.id)}" aria-label="Check off condo ${e(u.unit_number)}" ${visited.has(u.id) ? 'checked' : ''}/></label>
      <button type="button" data-inspect="${e(u.id)}"><strong>Condo ${e(u.unit_number)}</strong><small>${e(u.building)}</small><span class="condition-${unitHealth(u)}">${healthLabels[unitHealth(u)]}</span> ›</button></div>`,
        )
        .join('') || '<p>No matching properties.</p>';
  }
  q('[data-stops]').onchange = (ev) => {
    const id = ev.target.dataset.stop;
    if (ev.target.checked) visited.add(id);
    else visited.delete(id);
    stops();
  };
  q('[data-stops]').onclick = (ev) => {
    const button = ev.target.closest('[data-inspect]');
    if (!button) return;
    openDrawer(button.dataset.inspect, '', button);
    state.panel = 'maintenance';
    renderPanel();
  };
  q('[data-reset-route]').onclick = () => {
    if (!visited.size || confirm('Clear this walkthrough checklist?')) {
      visited.clear();
      stops();
    }
  };
  q('[data-locate]').onclick = () => {
    const unit = selectedUnit();
    if (!unit || !window.L || !closeDrawer()) return;
    setView('map');
    state.map.setView([Number(unit.lat), Number(unit.lng)], 19);
    state.markers.get(unit.id)?.openTooltip();
  };

  async function workLog(unit, offset = 0) {
    const version = ++logRequest;
    const list = q('[data-work-list]');
    const more = q('[data-work-more]');
    more.hidden = true;
    if (!offset) {
      q('[data-new-work]').hidden = true;
      list.textContent = 'Loading work log…';
    }
    const { data, error } = await db
      .from('field_records')
      .select('id,unit_id,item_type_id,work_date,stage,contractor,notes,photo_path,item_types(label)')
      .eq('unit_id', unit.id)
      .order('work_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id')
      .range(offset, offset + 15);
    if (version !== logRequest || unit.id !== state.selectedUnitId) return;
    if (error) {
      list.textContent = ['PGRST205', '42P01'].includes(error.code)
        ? 'Work log setup pending. Ask the site administrator to run the field records migration.'
        : 'Work log unavailable. Reopen this tab to retry.';
      return;
    }
    q('[data-new-work]').hidden = !canEditItems() || !state.itemTypes.length;
    if (!offset) list.textContent = data.length ? '' : 'No work entries yet.';
    for (const row of data.slice(0, 15)) {
      const article = document.createElement('article');
      article.innerHTML = `<strong>${e(row.item_types?.label)} · ${e(row.stage)}</strong>
        <p>${formatDisplayDate(row.work_date)}${row.contractor ? ' · ' + e(row.contractor) : ''}</p><p>${e(row.notes)}</p>`;
      if (row.photo_path) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'View photo';
        button.onclick = async () => {
          const ticket = modal(row.stage + ' · Condo ' + unit.unit_number, 'Loading photo…');
          const { data: blob, error } = await db.storage.from('bd-field-photos').download(row.photo_path);
          if (ticket !== request || !dialog.open) return;
          if (error) {
            body.textContent = 'Unable to load photo.';
            return;
          }
          imageURL = URL.createObjectURL(blob);
          const image = document.createElement('img');
          image.src = imageURL;
          image.alt = row.stage + ' · ' + row.item_types?.label;
          body.replaceChildren(image);
        };
        article.append(button);
      }
      list.append(article);
    }
    more.hidden = data.length <= 15;
    more.onclick = () => workLog(unit, offset + 15);
  }
  q('[data-new-work]').onclick = () => {
    if (!canEditItems()) return;
    const unit = selectedUnit();
    modal(
      'Condo ' + unit.unit_number + ' · New entry',
      `
      <label>Category<select name="category">${state.itemTypes.map((t) => `<option value="${e(t.id)}" ${t.id === q('[data-category-filter]').value ? 'selected' : ''}>${e(t.label)}</option>`).join('')}</select></label>
      <label>Visit date<input type="date" name="visit" required value="${dayKey()}"></label>
      <label>Stage<select name="stage">${stages.map((stage) => `<option>${stage}</option>`).join('')}</select></label>
      <label>Contractor<input name="contractor" maxlength="120"></label>
      <label>Work notes<textarea name="notes" rows="3" maxlength="3000"></textarea></label>
      <label>Photo<input type="file" name="photo" accept="image/*"></label>
      <p>One image per entry. All active board accounts can see this record. Entries cannot be edited after saving.</p>`,
      async () => {
        const values = new FormData(form);
        const photo = await preparePhoto(values.get('photo'));
        const entry = {
          id: crypto.randomUUID(),
          unit_id: unit.id,
          item_type_id: values.get('category'),
          stage: values.get('stage'),
          work_date: values.get('visit'),
          contractor: values.get('contractor').trim() || null,
          notes: values.get('notes').trim() || null,
        };
        if (!photo && !entry.notes && !entry.contractor) throw Error('Add a photo, contractor or note.');
        await saveWork(db, entry, photo);
        workLog(unit);
      },
    );
  };

  q('[data-categories]').hidden = !canEditUnits();
  q('[data-categories]').onclick = async () => {
    if (!canEditUnits()) return;
    const ticket = modal('Shared categories', 'Loading categories…');
    const { data, error } = await db
      .from('item_types')
      .select('id,label,slug,is_active,default_interval_months,updated_at')
      .order('severity_rank');
    if (ticket !== request || !dialog.open) return;
    if (error) {
      body.textContent = 'Unable to load categories.';
      return;
    }
    modal(
      'Shared categories',
      `
      <p>Changes affect all board members. Archived categories keep their history and can be restored here.</p>
      <label>Category<select name="category"><option value="">Create category</option>${data.map((t, i) => `<option value="${i}">${e(t.label)}${t.is_active ? '' : ' (archived)'}</option>`).join('')}</select></label>
      <label>Name<input name="categoryName" maxlength="60" required></label>
      <label>Default interval in months<input name="months" type="number" min="1" max="600" placeholder="Optional"></label>
      <p>Personal intervals in Views &amp; columns override this suggestion. Existing due dates stay unchanged.</p>
      <label>Visibility<select name="visibility"><option value="active">Active</option><option value="archive">Archived</option></select></label>`,
      async () => {
        const f = form.elements;
        const current = data[f.category.value];
        const values = {
          label: f.categoryName.value.trim(),
          default_interval_months: Number(f.months.value) || null,
          is_active: f.visibility.value === 'active',
        };
        if (!values.label) throw Error('Enter a name.');
        if (data.some((t) => t.id !== current?.id && t.label.toLowerCase() === values.label.toLowerCase()))
          throw Error('This name is already in use.');
        if (!values.is_active && !current) throw Error('Create the category as active first.');
        if (current?.is_active && !values.is_active && data.filter((t) => t.is_active).length < 2)
          throw Error('Keep at least one active category.');
        if (!confirm('Save these changes for the entire board?')) throw Error('No changes saved.');
        if (current?.is_active === values.is_active) delete values.is_active;
        const query = current
          ? db.from('item_types').update(values).eq('id', current.id).eq('updated_at', current.updated_at)
          : db.from('item_types').insert({ ...values, slug: 'custom-' + crypto.randomUUID() });
        const result = await query.select('id').single();
        if (result.error) throw result.error;
        state.undo = [];
        q('[data-undo]').hidden = true;
        state.columnSort = null;
        state.selection.clear();
        state.refreshPending = true;
      },
    );
    const f = form.elements;
    f.category.onchange = () => {
      const t = data[f.category.value];
      f.categoryName.value = t?.label || '';
      f.months.value = t?.default_interval_months || '';
      f.visibility.value = t?.is_active === false ? 'archive' : 'active';
    };
  };

  q('[data-activity]').onclick = () => {
    const ticket = modal(
      'Board activity',
      '<p>Changes across all properties, newest first.</p><div data-log></div><button type="button" data-older>Older activity</button>',
    );
    const older = q('[data-older]');
    const list = q('[data-log]');
    let offset = 0;
    older.onclick = async () => {
      older.disabled = true;
      const { data, error } = await db
        .from('activity_log')
        .select('id,action,unit_id,actor_name,created_at,table_name,new_value,old_value')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + 30);
      if (request !== ticket || !dialog.open) return;
      older.disabled = false;
      if (error) {
        feedback.textContent = 'Activity unavailable. Try again.';
        return;
      }
      feedback.textContent = '';
      if (!offset && !data.length) list.textContent = 'No activity yet.';
      for (const row of data.slice(0, 30)) {
        const record = row.new_value || row.old_value || {};
        const unit = state.units.find((u) => u.id === (row.unit_id || record.unit_id));
        const type = state.itemTypes.find((t) => t.id === record.item_type_id);
        const title = [
          unit ? 'Condo ' + unit.unit_number : record.unit_number,
          type?.label || record.label,
          record.stage,
        ]
          .filter(Boolean)
          .join(' · ');
        const verb =
          { insert: 'Added', update: 'Updated', delete: 'Removed' }[row.action.split('.').pop()] || 'Changed';
        const changes = [
          'status',
          'due_date',
          'last_completed_date',
          'notes',
          'owner_name',
          'owner_email',
          'owner_phone',
          'lat',
          'lng',
          'label',
          'is_active',
        ]
          .filter((key) => row.old_value?.[key] !== row.new_value?.[key])
          .map((key) => key.replaceAll('_', ' '));
        const details =
          row.table_name === 'field_records'
            ? 'Work entry'
            : row.old_value && row.new_value
              ? changes.join(', ')
              : '';
        list.insertAdjacentHTML(
          'beforeend',
          `<article><strong>${verb} · ${e(title || row.table_name)}</strong><p>${e(details)}</p><small>${e(row.actor_name || 'System')} · ${e(new Date(row.created_at).toLocaleString())}</small></article>`,
        );
      }
      offset += 30;
      older.hidden = data.length <= 30;
    };
    older.click();
  };

  return {
    refresh() {
      if (state.activeView === 'calendar') calendar();
      if (state.activeView === 'inspect') stops();
    },
    panel(unit) {
      const open = state.panel === 'work' && !state.quickItem;
      q('[data-work]').hidden = !open;
      q('[data-locate]').hidden =
        !window.L || !hasLocation(unit) || !visibleUnits().some((u) => u.id === unit.id);
      if (open) workLog(unit);
    },
  };
}
