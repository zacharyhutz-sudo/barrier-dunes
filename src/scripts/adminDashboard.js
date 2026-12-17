import { setupField } from './fieldWorkspace.js';
import { layerInfo } from '../lib/field.js';
import { changesFor, itemFields, nextDate, orderedTypes, statusText, writeChange } from '../lib/board.js';
import { recordForType, matchesCondition, hasLocation, csvEscape, healthForRecords, hasConflict } from '../lib/propertyView.js';
import { isSupabaseConfigured, supabase } from '../lib/supabaseClient.js';
import { formatDisplayDate, getItemState } from '../lib/adminStatus.js';
import { routes } from '../lib/routes.js';

let field;
const linkedProperties=new Map();
async function loadPropertyLinks(){
  const {data,error}=await supabase.rpc('bd_maintenance_links');
  if(error || !data)return;
  linkedProperties.clear();
  for(const link of data)linkedProperties.set(link.maintenance_id,link.code);
  if(state.selectedUnitId)showPropertyLink(state.selectedUnitId);
}
function showPropertyLink(id){
  const link=q('[data-owner-profile]');
  const code=linkedProperties.get(id);
  link.hidden=!code;
  if(code)link.href=routes.portal+'?property='+encodeURIComponent(code);
}
const desktop = window.matchMedia('(min-width: 768px)');
const state = {
  prefs: { order: [], hidden: [], compact: false, views: [], months: {} },
  selection: new Set(),
  undo: [],
  panel: 'overview',
  originalUnit: null,
  opener: null,
  quickItem: '',
  refreshPending: false,
  historyRequest: 0,
  loadRequest: 0,
  user: null,
  profile: null,
  units: [],
  itemTypes: [],
  quickFilter: 'all',
  selectedUnitId: '',
  drawerOriginal: '',
  drawerDirty: false,
  selectedEvents: [],
  activeView: 'properties',
  columnSort: null,
  map: null,
  markers: new Map(),
  tempMarker: null,
  pendingLatLng: null,
  mapMode: null,
  realtimeChannel: null,
  saving: false,
};

const q = (selector) => document.querySelector(selector);
const qa = (selector) => [...document.querySelectorAll(selector)];
const show = (element, visible) => element?.classList.toggle('hidden', !visible);

const els = {
  loading: q('[data-admin-loading]'),
  denied: q('[data-access-denied]'),
  dashboard: q('[data-admin-dashboard]'),
  profileName: q('[data-profile-name]'),
  profileRole: q('[data-profile-role]'),
  signOut: q('[data-sign-out]'),
  export: q('[data-export]'),
  message: q('[data-admin-message]'),

  paintSummary: q('[data-paint-summary]'),

  search: q('[data-search]'),
  categoryFilter: q('[data-category-filter]'),
  conditionFilter: q('[data-condition-filter]'),
  sort: q('[data-sort]'),
  clearFilters: q('[data-clear-filters]'),
  resultCount: q('[data-result-count]'),
  tableHead: q('[data-table-head]'),
  tableBody: q('[data-table-body]'),
  mobileList: q('[data-mobile-list]'),
  emptyState: q('[data-empty-state]'),
  emptyClear: q('[data-empty-clear]'),
  addCondo: q('[data-add-condo]'),

  quick: q('[data-edit-mode]'),
  exportOptions: q('[data-export-options]'),
  mapInstruction: q('[data-map-instruction]'),
  mapInstructionText: q('[data-map-instruction-text]'),
  cancelMapMode: q('[data-cancel-map-mode]'),
  saveMapLocation: q('[data-save-map-location]'),
  mapElement: q('#admin-map'),
  addCard: q('[data-add-condo-card]'),
  addNumber: q('[data-add-number]'),
  addOwner: q('[data-add-owner]'),
  addBuilding: q('[data-add-building]'),
  addError: q('[data-add-error]'),
  cancelAddCard: q('[data-cancel-add-card]'),
  saveAddCondo: q('[data-save-add-condo]'),

  drawerBackdrop: q('[data-drawer-backdrop]'),
  drawer: q('[data-condo-drawer]'),
  drawerForm: q('[data-condo-form]'),
  drawerClose: q('[data-drawer-close]'),
  drawerTitle: q('[data-drawer-title]'),
  drawerSubtitle: q('[data-drawer-subtitle]'),
  drawerItems: q('[data-drawer-items]'),
  drawerSaveStatus: q('[data-drawer-save-status]'),
  saveCondo: q('[data-save-condo]'),
  movePin: q('[data-move-pin]'),
  editNumber: q('[data-edit-number]'),
  editBuilding: q('[data-edit-building]'),
  editOwner: q('[data-edit-owner]'),
  editOwnerEmail: q('[data-edit-owner-email]'),
  editOwnerPhone: q('[data-edit-owner-phone]'),
  editNotes: q('[data-edit-notes]'),
  historyDetails: q('[data-history-details]'),
  historyList: q('[data-history-list]'),
};

const CONDITION_META = {
  complete: { label: 'Good', className: 'condition-good', rank: 4 },
  monitor: { label: 'Monitor', className: 'condition-monitor', rank: 2 },
  open: { label: 'Needs attention', className: 'condition-attention', rank: 1 },
  unknown: { label: 'Not reviewed', className: 'condition-unknown', rank: 3 },
  not_applicable: { label: 'N/A', className: 'condition-na', rank: 5 },
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function setMessage(text, type = 'info') {
  if (!els.message) return;
  els.message.textContent = text;
  els.message.dataset.type = type;
  show(els.message, Boolean(text));
  clearTimeout(setMessage.timer);
  if (text) setMessage.timer = setTimeout(() => show(els.message, false), 5000);
}

function canEditItems() {
  return ['president', 'admin', 'editor'].includes(state.profile?.role);
}

function canEditUnits() {
  return ['president', 'admin'].includes(state.profile?.role);
}

function selectedUnit() {
  return state.units.find((unit) => unit.id === state.selectedUnitId) || null;
}

function paintType() {
  return state.itemTypes.find((type) => type.slug === 'paint') || null;
}

function conditionForRecord(record, type = record?.item_types) {
  const raw = record?.status || 'unknown';
  const meta = CONDITION_META[raw] || CONDITION_META.unknown;
  return {key:raw, ...meta, label:statusText(type,raw,meta.label)};

}

function materializedRecord(unit, type) {
  return recordForType(unit, type.id) || {
    id: null,
    item_type_id: type.id,
    status: 'unknown',
    due_date: null,
    completed_date: null,
    last_completed_date: null,
    notes: null,
    updated_at: unit?.updated_at || null,
    item_types: type,
  };
}

function columns() {
  const type = state.itemTypes.find((item) => item.id === els.categoryFilter.value);
  return type ? [type] : orderedTypes(state.itemTypes,state.prefs.order,state.prefs.hidden);
}

function scheduleLabel(record) {
  const due = getItemState(record);
  if (!record.due_date || record.status === 'not_applicable') return '';
  if (!['overdue', 'due_soon'].includes(due.key)) return '<span class="future-date">Due ' + escapeHtml(formatDisplayDate(record.due_date)) + '</span>';
  return `<span class="schedule ${due.key}">${due.label} · ${escapeHtml(formatDisplayDate(record.due_date))}</span>`;
}

function unitHealth(unit) {
  const records = columns().map((type) => materializedRecord(unit, type));
  return healthForRecords(records);
}

const healthLabels = {
  attention: 'Needs attention', monitor: 'Monitor', unknown: 'Not reviewed', good: 'Good', na: 'N/A',
};

function healthPill(unit) {
  const health = unitHealth(unit);
  return conditionPill({ label: healthLabels[health], className: 'condition-' + health });
}

function latestUpdatedAt(unit) {
  const values = [unit.updated_at, ...(unit.unit_items || []).map((record) => record.updated_at)].filter(Boolean);
  if (!values.length) return null;
  return values.sort((a, b) => new Date(b) - new Date(a))[0];
}

function completionDate(record) {
  return record?.last_completed_date || record?.completed_date || '';
}

function shortDateLabel(type) {
  const value = type?.completion_date_label || 'Last completed';
  return value.replace(/\s+on$/i, '');
}

function conditionPill(condition) {
  return `<span class="condition-pill ${condition.className}"><span class="condition-dot"></span>${escapeHtml(condition.label)}</span>`;
}

function naturalUnitSort(a, b) {
  return String(a.unit_number || '').localeCompare(String(b.unit_number || ''), undefined, { numeric: true, sensitivity: 'base' });
}

async function requireSession() {
  if (!isSupabaseConfigured) {
    show(els.loading, false);
    show(els.denied, true);
    els.denied.innerHTML = '<p class="font-semibold">Supabase is not configured for this deployment.</p>';
    return false;
  }

  // Resolve/refresh the persisted session first, then validate the user with
  // Supabase. A stale cached session must be cleared before redirecting or the
  // login page can immediately send the browser back here again.
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !sessionData.session) {
    location.replace(routes.adminLogin);
    return false;
  }

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    await supabase.auth.signOut({ scope: 'local' });
    location.replace(routes.adminLogin);
    return false;
  }
  state.user = data.user;

  const profileResult = await supabase
    .from('profiles')
    .select('id,user_id,full_name,email,role,active')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (profileResult.error || !profileResult.data?.active) {
    show(els.loading, false);
    show(els.denied, true);
    return false;
  }

  state.profile = profileResult.data;
  return true;
}

async function loadData() {
  const request = ++state.loadRequest;
  const [unitsResult, itemTypesResult] = await Promise.all([
    supabase
      .from('units')
      .select(`
        id,unit_number,display_name,building,lat,lng,notes,is_active,
        owner_name,owner_email,owner_phone,created_at,updated_at,
        unit_items(
          id,item_type_id,status,due_date,completed_date,last_completed_date,period_label,notes,
          updated_by,updated_by_name,created_at,updated_at,
          item_types(
            id,slug,label,description,color,severity_rank,is_active,
            completion_action_label,completion_date_label,due_date_label,
            supports_due_date,default_interval_months
          )
        )
      `)
      .eq('is_active', true)
      .order('unit_number'),
    supabase
      .from('item_types')
      .select(`
        id,slug,label,description,color,severity_rank,is_active,
        completion_action_label,completion_date_label,due_date_label,
        supports_due_date,default_interval_months,created_at,updated_at
      `)
      .eq('is_active', true)
      .order('severity_rank'),
  ]);

  if (request !== state.loadRequest) return;
  if (unitsResult.error) throw unitsResult.error;
  if (itemTypesResult.error) throw itemTypesResult.error;

  state.units = unitsResult.data || [];
  state.itemTypes = itemTypesResult.data || [];
  els.export.disabled = false;

  renderCategoryOptions();
  renderAll();

  // Leave the open form intact. Its original timestamps are checked at save time.
}

function renderCategoryOptions() {
  const current = els.categoryFilter.value || 'all';
  els.categoryFilter.innerHTML = [
    '<option value="all">All categories</option>',
    ...state.itemTypes.map((type) => `<option value="${escapeHtml(type.id)}">${escapeHtml(type.label)}</option>`),
  ].join('');
  if ([...els.categoryFilter.options].some((option) => option.value === current)) els.categoryFilter.value = current;

  const paint = paintType();
  if (!paint && state.quickFilter === 'paint') state.quickFilter = 'all';
  show(els.paintSummary, Boolean(paint));
}

function matchesQuickFilter(unit, filter = state.quickFilter) {
  if (filter === 'all') return true;
  const types = filter === 'paint' ? [paintType()].filter(Boolean) : columns();
  const key = ['attention', 'paint'].includes(filter) ? 'open' : filter;
  return types.some((type) => matchesCondition(materializedRecord(unit, type), key));
}

function visibleUnits() {
  const search = els.search.value.trim().toLowerCase();
  const types = columns();
  const condition = els.conditionFilter.value;

  const filtered = state.units.filter((unit) => {
    if (!matchesQuickFilter(unit)) return false;

    if (search) {
      const haystack = [
        unit.unit_number,
        unit.display_name,
        unit.building,
        unit.owner_name,
        unit.owner_email,
        unit.owner_phone, unit.notes,
        ...state.itemTypes.map(t => recordForType(unit,t.id)?.notes),
      ].filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(search)) return false;
    }

    return condition === 'all' || types.some((type) =>
      matchesCondition(materializedRecord(unit, type), condition));
  });

  return filtered.sort(compareUnits);
}

function compareUnits(a, b) {
  if (state.columnSort?.kind === 'unit') {
    return naturalUnitSort(a, b) * state.columnSort.direction;
  }
  if (state.columnSort?.kind === 'owner') {
    const result = String(a.owner_name || '').localeCompare(String(b.owner_name || ''), undefined, { sensitivity: 'base' }) || naturalUnitSort(a, b);
    return result * state.columnSort.direction;
  }
  if (state.columnSort?.kind === 'item') {
    const type = state.itemTypes.find((item) => item.id === state.columnSort.itemTypeId);
    if (type) {
      const left = getItemState(materializedRecord(a, type));
      const right = getItemState(materializedRecord(b, type));
      const rank = (left.rank - right.rank) || naturalUnitSort(a, b);
      return rank * state.columnSort.direction;
    }
  }

  if (els.sort.value === 'attention') {
    const severity = (unit) => {
      const conditions = columns().map((type) => getItemState(materializedRecord(unit, type)));
      return Math.min(...conditions.map((item) => item.rank), 99);
    };
    return severity(a) - severity(b) || naturalUnitSort(a, b);
  }
  if (els.sort.value === 'recent') {
    return new Date(latestUpdatedAt(b) || 0) - new Date(latestUpdatedAt(a) || 0) || naturalUnitSort(a, b);
  }
  return naturalUnitSort(a, b);
}

function renderSummary() {
  const units = state.units;
  for (const button of qa('[data-quick-filter]')) {
    const filter = button.dataset.quickFilter;
    button.querySelector('.admin-summary-number').textContent =
      units.filter((unit) => matchesQuickFilter(unit, filter)).length;
    button.classList.toggle('is-active', state.quickFilter === filter);
    button.setAttribute('aria-pressed', String(state.quickFilter === filter));
  }
}

function sortIndicator(kind, itemTypeId = '') {
  const sort = state.columnSort;
  const match = sort?.kind === kind && (kind !== 'item' || sort.itemTypeId === itemTypeId);
  if (!match) return '';
  return `<span class="admin-sort-indicator ${sort.direction === 1 ? 'up' : 'down'}"><span class="sr-only">${sort.direction === 1 ? 'Ascending' : 'Descending'}</span></span>`;
}

function renderTableHead() {
  els.tableHead.innerHTML = `<tr>
    <th><button type="button" class="admin-sort-header" data-sort-column="unit"><span>Condo</span>${sortIndicator('unit')}</button></th>
    <th><button type="button" class="admin-sort-header" data-sort-column="owner"><span>Owner</span>${sortIndicator('owner')}</button></th>
    ${columns().map((type) => `<th><button type="button" class="admin-sort-header" data-sort-column="item" data-item-type-id="${escapeHtml(type.id)}"><span>${escapeHtml(type.label)}</span>${sortIndicator('item', type.id)}</button></th>`).join('')}
    <th>Last updated</th>
  </tr>`;
}

function renderConditionCell(unit, type) {
  const record = materializedRecord(unit, type);
  const condition = conditionForRecord(record);
  const date = completionDate(record);
  return `<button type="button" class="condition-cell-button" data-open-unit="${escapeHtml(unit.id)}" aria-label="Condo ${escapeHtml(unit.unit_number)}, ${escapeHtml(type.label)}, ${condition.label}" data-focus-item="${escapeHtml(type.id)}">
    ${conditionPill(condition)}${scheduleLabel(record)}
    ${date ? `<div class="condition-date">${escapeHtml(shortDateLabel(type))} ${escapeHtml(formatDisplayDate(date))}</div>` : '<div class="condition-date">—</div>'}
  </button>`;
}

function renderTable() {
  const units = visibleUnits();
  const focused = columns();
  const customFilters = els.categoryFilter.value !== 'all' || els.conditionFilter.value !== 'all' || els.sort.value !== 'unit-asc';
  q('[data-toggle-filters]').textContent = customFilters ? 'Filters •' : 'Filters';
  const visible = new Set(units.map(unit => unit.id));
  for (const id of state.selection) if (!visible.has(id)) state.selection.delete(id);
  q('.workspace').classList.toggle('compact',state.prefs.compact);
  if (desktop.matches) renderTableHead();
  els.resultCount.textContent = `${units.length} ${units.length === 1 ? 'condo' : 'condos'} shown`;
  if (focused.length < state.itemTypes.length) {
    els.resultCount.textContent += ' · ' + (focused.length === 1 ? focused[0].label : focused.length + ' visible categories');
  }
  show(els.emptyState, units.length === 0);

  els.tableBody.innerHTML = !desktop.matches ? '' : units.map((unit) => `<tr>
    <td>${selectionBox(unit)}
      <button type="button" class="admin-unit-link" data-open-unit="${escapeHtml(unit.id)}">
        <span class="admin-unit-number">${escapeHtml(unit.unit_number)}</span>
        <span class="admin-unit-meta">${escapeHtml(unit.building || 'Barrier Dunes')}</span>
      </button>
    </td>
    <td>
      <button type="button" class="admin-unit-link" data-open-unit="${escapeHtml(unit.id)}">
        <span class="font-semibold">${escapeHtml(unit.owner_name || '—')}</span>
        <span class="admin-unit-meta">${escapeHtml(unit.owner_email || unit.owner_phone || '')}</span>
      </button>
    </td>
    ${columns().map((type) => `<td>${renderConditionCell(unit, type)}</td>`).join('')}
    <td class="whitespace-nowrap text-xs text-beach-slate/55">${escapeHtml(formatDisplayDate(latestUpdatedAt(unit)))}</td>
  </tr>`).join('');

  els.mobileList.innerHTML = desktop.matches ? '' : units.map((unit) => `<article class="admin-mobile-card">
    ${selectionBox(unit)}
    <button type="button" class="flex w-full items-start justify-between gap-3 text-left" data-open-unit="${escapeHtml(unit.id)}">
      <div><div class="font-serif text-2xl text-beach-slate">Condo ${escapeHtml(unit.unit_number)}</div><div class="mt-1 text-sm text-beach-slate/60">${escapeHtml(unit.owner_name || unit.building || 'Barrier Dunes')}</div></div>
      ${healthPill(unit)}
    </button>
    <div class="admin-mobile-grid">
      ${columns().map((type) => {
        const record = materializedRecord(unit, type);
        const condition = conditionForRecord(record);
        const date = completionDate(record);
        return `<button type="button" class="admin-mobile-condition" data-open-unit="${escapeHtml(unit.id)}" aria-label="Condo ${escapeHtml(unit.unit_number)}, ${escapeHtml(type.label)}, ${condition.label}" data-focus-item="${escapeHtml(type.id)}">
          <div class="admin-mobile-condition-label">${escapeHtml(type.label)}</div>
          ${conditionPill(condition)}${scheduleLabel(record)}
          ${date ? `<div class="condition-date">${escapeHtml(shortDateLabel(type))} ${escapeHtml(formatDisplayDate(date))}</div>` : ''}
        </button>`;
      }).join('')}
    </div>
  </article>`).join('');
  syncSelection(units);
}

function renderAll() {
  renderSummary();
  renderTable();
  if (state.map && state.activeView === 'map') renderMapMarkers();
  field?.refresh();
}

function setQuickFilter(filter) {
  els.conditionFilter.value = 'all';
  if (filter === 'all') return clearFilters();
  if (filter === 'paint') {
    els.categoryFilter.value = paintType()?.id || 'all';
    state.columnSort = null;
  }
  state.quickFilter = filter;
  renderAll();
}

function clearFilters() {
  state.quickFilter = 'all';
  els.search.value = '';
  els.categoryFilter.value = 'all';
  els.conditionFilter.value = 'all';
  els.sort.value = 'unit-asc';
  state.columnSort = null;
  renderAll();
}

function toggleColumnSort(kind, itemTypeId = '') {
  const same = state.columnSort?.kind === kind && (kind !== 'item' || state.columnSort.itemTypeId === itemTypeId);
  state.columnSort = {
    kind,
    itemTypeId,
    direction: same ? state.columnSort.direction * -1 : 1,
  };
  renderTable();
}

function setView(view) {
  if (view === 'map' && !window.L) {
    setMessage('Map unavailable. Reload to try again.', 'error');
    return;
  }
  if (view !== 'properties') state.selection.clear();
  if (state.mapMode && view !== 'map') {
    if (state.pendingLatLng && !confirm('Discard this unsaved map location?')) return;
    cancelMapMode({ keepView: false });
  }
  state.activeView = view;
  field?.refresh();
  syncSelection();
  qa('[data-view-tab]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.viewTab === view)));
  qa('[data-view-tab]').forEach((button) => button.classList.toggle('is-active', button.dataset.viewTab === view));
  qa('[data-view-panel]').forEach((panel) => show(panel, panel.dataset.viewPanel === view));

  if (view === 'map') {
    ensureMap();
    renderMapMarkers();
    setTimeout(() => {
      state.map?.invalidateSize();
    }, 30);
  }
}

function drawerSnapshot() {
  if (!state.selectedUnitId) return '';
  const payload = {
    unit: {
      unit_number: els.editNumber.value.trim(),
      building: els.editBuilding.value.trim(),
      owner_name: els.editOwner.value.trim(),
      owner_email: els.editOwnerEmail.value.trim(),
      owner_phone: els.editOwnerPhone.value.trim(),
      notes: els.editNotes.value.trim(),
    },
    items: qa('[data-condition-editor]').map((row) => ({
      id: row.dataset.itemTypeId,
      status: row.querySelector('[data-condition-status]').value,
      date: row.querySelector('[data-condition-date]').value,
      due: row.querySelector('[data-due]')?.value,
      notes: row.querySelector('[data-condition-notes]').value.trim(),
    })),
  };
  return JSON.stringify(payload);
}

function updateDrawerDirty() {
  for (const row of qa('[data-condition-editor]')) {
    const status = row.querySelector('[data-condition-status]').value;
    const type = state.itemTypes.find(t => t.id === row.dataset.itemTypeId);
    row.querySelector('.condition-pill').outerHTML = conditionPill(conditionForRecord({status}, type));
    const due = row.querySelector('[data-due]');
    if (due) {
      row.querySelector('[data-schedule]').innerHTML = scheduleLabel({status, due_date:due.value});
      const next = nextDate(row.querySelector('[data-condition-date]').value,interval(type));
      const suggest = row.querySelector('[data-suggest]');
      suggest.hidden = !next || next === due.value || status === 'not_applicable';
      suggest.textContent = 'Use ' + formatDisplayDate(next);
      suggest.dataset.suggest = next;
    }
  }
  state.drawerDirty = Boolean(state.drawerOriginal) && drawerSnapshot() !== state.drawerOriginal;
  els.drawerSaveStatus.textContent = state.drawerDirty ? 'Unsaved changes' : '';
}

function renderConditionEditors(unit) {
  const types = state.itemTypes.filter((type) => !state.quickItem || state.quickItem === type.id);
  els.drawerItems.innerHTML = types.map((type) => {
    const record = materializedRecord(unit, type);
    const currentDate = completionDate(record);
    const disabled = canEditItems() ? '' : 'disabled';
    return `<article class="admin-condition-editor" data-condition-editor data-group="${groupFor(type)}" data-item-type-id="${escapeHtml(type.id)}">
      <div class="admin-condition-editor-head">
        <div>
          <h4 class="admin-condition-title">${escapeHtml(type.label)}</h4>
          ${type.description ? `<p class="admin-condition-description">${escapeHtml(type.description)}</p>` : ''}
        </div>
        ${conditionPill(conditionForRecord(record))}
      </div>
      <div class="admin-condition-fields">
        <label>
          <span class="admin-label">Current condition</span>
          <span data-schedule>${scheduleLabel(record)}</span>
          <select data-condition-status class="admin-input" ${disabled}>
            ${statusOptions(type,record.status)}
          </select>
        </label>
        <label>
          <span class="admin-label">${escapeHtml(type.completion_date_label || 'Last completed')}</span>
          <input data-condition-date type="date" value="${escapeHtml(currentDate)}" class="admin-input" ${disabled} />
        </label>
        ${type.supports_due_date || record.due_date ? `<label>
          <span class="admin-label">${escapeHtml(type.due_date_label || 'Next due')}</span>
          <input data-due type="date" class="admin-input" value="${escapeHtml(record.due_date)}" ${disabled}/>
          <button type="button" class="suggest" data-suggest hidden ${disabled}></button>
        </label>` : ''}
        <label>
          <span class="admin-label">Notes</span>
          <textarea data-condition-notes rows="2" class="admin-input" placeholder="Optional" ${disabled}>${escapeHtml(record.notes || '')}</textarea>
        </label>
      </div>
    </article>`;
  }).join('');
}

async function loadHistory(unitId, offset = 0) {
  const request = ++state.historyRequest;
  const more = q('[data-more-history]');
  more.disabled = true;
  if (!offset) els.historyList.innerHTML = '<p class="text-sm text-beach-slate/60">Loading history…</p>';
  const { data, error } = await supabase
    .from('unit_item_events')
    .select(`
      id,event_type,event_date,previous_status,new_status,completed_date,last_completed_date,
      due_date,period_label,notes,actor_name,created_at,
      item_types(id,label,completion_date_label)
    `)
    .eq('unit_id', unitId)
    .neq('event_type', 'initialized')
    .order('event_date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + 30);

  if (request !== state.historyRequest || state.selectedUnitId !== unitId) return;
  more.disabled = false;
  show(more, Boolean(data?.length > 30));

  if (error) {
    els.historyList.innerHTML = `<p class="text-sm text-red-700">${escapeHtml(error.message)}</p>`;
    return;
  }
  state.selectedEvents = [...(offset ? state.selectedEvents : []), ...data.slice(0, 30)];
  renderHistory();
}

function historyTitle(event) {
  const label = event.item_types?.label || 'Condition';
  if (event.event_type === 'work_recorded') return `${label} — work date recorded`;
  if (event.event_type === 'resolved') return `${label} marked Good`;
  if (event.event_type === 'opened') return `${label} needs attention`;
  if (event.event_type === 'reopened') return `${label} changed from Good`;
  if (event.event_type === 'note_added') return `${label} note updated`;
  if (event.event_type === 'initialized') return `${label} tracking started`;
  return `${label} updated`;
}

function renderHistory() {
  const useful = state.selectedEvents.filter((event) => event.event_type !== 'initialized');
  if (!useful.length) {
    els.historyList.innerHTML = '<p class="text-sm text-beach-slate/60">No maintenance history has been recorded yet.</p>';
    return;
  }

  els.historyList.innerHTML = useful.map((event) => {
    const workDate = event.last_completed_date || event.completed_date;
    return `<article class="admin-history-entry">
      <div class="admin-history-title">${escapeHtml(historyTitle(event))}</div>
      <div class="admin-history-meta">
        ${escapeHtml(formatDisplayDate(event.event_date))}${event.actor_name ? ` · ${escapeHtml(event.actor_name)}` : ''}
        ${workDate && event.event_type !== 'work_recorded' ? ` · ${escapeHtml(shortDateLabel(event.item_types))} ${escapeHtml(formatDisplayDate(workDate))}` : ''}
      </div>
      ${workDate && event.event_type === 'work_recorded' ? `<div class="admin-history-notes"><strong>${escapeHtml(event.item_types?.completion_date_label || 'Completed on')}:</strong> ${escapeHtml(formatDisplayDate(workDate))}</div>` : ''}
      ${event.notes ? `<div class="admin-history-notes">${escapeHtml(event.notes)}</div>` : ''}
    </article>`;
  }).join('');
}

function populateDrawer(unitId, { reloadHistory = true } = {}) {
  const unit = state.units.find((entry) => entry.id === unitId);
  if (!unit) return;
  state.selectedUnitId = unitId;
  showPropertyLink(unitId);
  state.drawerDirty = false;

  els.drawerTitle.textContent = `Condo ${unit.unit_number}`;
  els.drawerSubtitle.textContent = [unit.owner_name, unit.building].filter(Boolean).join(' · ') || 'Barrier Dunes';
  els.editNumber.value = unit.unit_number || '';
  els.editBuilding.value = unit.building || '';
  els.editOwner.value = unit.owner_name || '';
  els.editOwnerEmail.value = unit.owner_email || '';
  els.editOwnerPhone.value = unit.owner_phone || '';
  els.editNotes.value = unit.notes || '';

  [els.editNumber, els.editBuilding, els.editOwner, els.editOwnerEmail, els.editOwnerPhone, els.editNotes].forEach((input) => {
    input.disabled = !canEditUnits();
  });
  show(els.movePin, canEditUnits());
  els.saveCondo.disabled = !canEditItems() && !canEditUnits();
  els.saveCondo.textContent = (canEditItems() || canEditUnits()) ? 'Save Changes' : 'Read Only';

  renderConditionEditors(unit);
  if (reloadHistory && !state.quickItem) {
    els.historyDetails.open = false;
    els.historyList.innerHTML = '';
    show(q('[data-more-history]'), false);
    loadHistory(unitId);
  }
  els.drawerSaveStatus.textContent = '';
  state.drawerOriginal = drawerSnapshot();
  state.originalUnit = structuredClone(unit);
  updateDrawerDirty();
  renderPanel();
}

function placeQuickEditor() {
  const rect = state.opener.getBoundingClientRect();
  const x = rect.right + 392 <= innerWidth ? rect.right + 8 : rect.left - 388;
  const y = Math.min(rect.top - 20, innerHeight - els.drawer.offsetHeight - 12);
  els.drawer.style.setProperty('--edit-x', Math.max(12, x) + 'px');
  els.drawer.style.setProperty('--edit-y', Math.max(12, y) + 'px');
}

function openDrawer(unitId, focusItemId = '', opener = document.activeElement) {
  if (!state.units.some((unit) => unit.id === unitId)) return;
  setMessage('');
  const type = state.itemTypes.find((item) => item.id === focusItemId);
  state.panel = 'overview';
  state.opener = opener;
  state.quickItem = type?.id || '';
  els.drawer.classList.toggle('quick', !!type);
  els.quick.textContent = type ? (canEditItems() ? 'Quick edit' : 'Condition') : 'Condo record';
  populateDrawer(unitId);
  if (type) {
    q('[data-details]').querySelectorAll('input,textarea').forEach((field) => field.disabled = true);
    els.drawerTitle.textContent += ' · ' + type.label;
  }
  q('.workspace').inert = true;
  q('[data-record-scroll]').scrollTop = 0;
  els.drawer.classList.add('is-open');
  els.drawer.setAttribute('aria-hidden', 'false');
  show(els.drawerBackdrop, true);
  document.body.style.overflow = 'hidden';
  if (type) placeQuickEditor();
  const first = type && canEditItems() ? q('[data-condition-status]') : els.drawerClose;
  first.focus({ preventScroll: true });
}

function closeDrawer({ force = false } = {}) {
  if (state.saving && !force) return false;
  if (!force && state.drawerDirty && !confirm('Discard your unsaved changes?')) return false;
  els.drawer.classList.remove('is-open');
  els.drawer.setAttribute('aria-hidden', 'true');
  show(els.drawerBackdrop, false);
  document.body.style.overflow = '';
  state.drawerDirty = false;
  state.drawerOriginal = '';
  state.quickItem = '';
  state.originalUnit = null;
  state.selectedUnitId = '';
  q('.workspace').inert = false;
  if (state.opener?.isConnected) state.opener.focus({ preventScroll: true });
  else els.search.focus({ preventScroll: true });
  state.opener = null;
  if (state.refreshPending) refreshRecords();
  return true;
}

async function saveDrawer(event) {
  event.preventDefault();
  const unit = state.originalUnit;
  if (state.saving || !unit || !state.drawerDirty || (!canEditItems() && !canEditUnits())) return;
  const original = JSON.parse(state.drawerOriginal);
  const current = JSON.parse(drawerSnapshot());
  const changed = canEditItems() ? current.items.filter((item, index) =>
    JSON.stringify(item) !== JSON.stringify(original.items[index])) : [];
  const details = !state.quickItem && canEditUnits() &&
    JSON.stringify(current.unit) !== JSON.stringify(original.unit);
  if (details && !current.unit.unit_number) {
    els.drawerSaveStatus.textContent = 'Enter a condo number.';
    return;
  }
  state.saving = true;
  els.drawerForm.inert = true;
  els.drawerSaveStatus.textContent = 'Saving…';
  let saved = 0;
  const reversals = [];
  const conflict = 'Another update was detected. Close and reopen this condo to review it.';
  try {
    // Check only the fields being edited. Other categories may have changed independently.
    const { data: latest, error } = await supabase.from('units')
      .select('updated_at, unit_items(item_type_id,updated_at)')
      .eq('id', unit.id).eq('is_active', true).single();
    if (error) throw error;
    if (hasConflict(unit, latest, details, changed)) {
      throw new Error(conflict);
    }
    if (details) {
      const payload = Object.fromEntries(Object.entries(current.unit).map(([k, v]) => [k, v || null]));
      if (current.unit.unit_number !== original.unit.unit_number) payload.display_name = 'Unit ' + current.unit.unit_number;
      const before = Object.fromEntries(Object.keys(payload).map(key => [key,unit[key]]));
      const {row,reverse} = await writeChange(supabase,state.user.id,{
        table:'units',id:unit.id,version:unit.updated_at,before,after:payload,label:unit.unit_number + ' · Property details'
      });
      reversals.push(reverse);
      Object.assign(unit,payload,{updated_at:row.updated_at});
      original.unit = current.unit;
      saved++;
    }
    for (const item of changed) {
      const type = state.itemTypes.find(t => t.id === item.id);
      if (!type) throw new Error('Category unavailable. Reopen this record.');
      const {row, reverse} = await writeChange(supabase,state.user.id,itemOperation(unit,type,item));
      reversals.push(reverse);
      unit.unit_items = unit.unit_items.filter((r) => r.item_type_id !== item.id);
      unit.unit_items.push(row);
      original.items[original.items.findIndex((entry) => entry.id === item.id)] = item;
      saved++;
    }
    state.drawerDirty = false;
    state.refreshPending = false;
    await loadData();
    if (state.quickItem || !selectedUnit()) {
      state.opener = qa('[data-focus-item]').find((button) =>
        button.dataset.openUnit === unit.id && button.dataset.focusItem === state.quickItem);
      closeDrawer({ force: true });
    } else {
      populateDrawer(unit.id);
      els.drawerSaveStatus.textContent = 'Saved';
    }
    if (!els.drawer.classList.contains('is-open')) setMessage('Condo ' + current.unit.unit_number + ' saved.', 'success');
  } catch (error) {
    state.refreshPending = true;
    state.drawerOriginal = JSON.stringify(original);
    updateDrawerDirty();
    const prefix = !state.drawerDirty ? 'Saved. Refresh failed. ' : saved ? 'Partially saved. ' : 'Could not save. ';
    els.drawerSaveStatus.textContent = prefix + error.message;
  } finally {
    state.saving = false;
    if (reversals.length) rememberUndo(reversals);
    els.drawerForm.inert = false;
    if (!state.drawerDirty && state.refreshPending) refreshRecords();
  }
}

function markerIcon(unit,className) {
  return window.L.divIcon({
    className: `admin-map-marker ${className}`,
    html: `<span>${escapeHtml(unit.unit_number)}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function ensureMap() {
  if (state.map || !window.L || !els.mapElement) return;
  state.map = window.L.map(els.mapElement, { zoomControl: true }).setView([29.7485, -85.3975], 17);
  window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20,
    attribution: 'Tiles © Esri',
  }).addTo(state.map);
  state.map.on('click', onMapClick);
  renderMapMarkers();
}

function fitMapToUnits() {
  if (!state.map || state.mapMode) return;
  const coords = visibleUnits().filter(hasLocation)
    .map((unit) => [Number(unit.lat), Number(unit.lng)]);
  if (coords.length === 1) state.map.setView(coords[0], 18);
  else if (coords.length > 1) state.map.fitBounds(coords, { padding: [35, 35], maxZoom: 18 });
}

function renderMapMarkers() {
  if (!state.map) return;
  const units = visibleUnits();
  const mapped = units.filter(hasLocation);
  const ids = new Set(mapped.map((unit) => unit.id));
  const layer=q('[data-layer]').value;
  const key=q('.map-key');
  const labels=layer==='age'?['5+ years','3–4 years','Under 3 years','No paint date']:
    layer==='due'?['Overdue','Within 30 days','Later','No due date']:
    ['Needs attention / overdue','Monitor / due soon','Good','Not reviewed','N/A'];
  key.innerHTML=labels.map(text=>`<span>${text}</span>`).join('');
  q('[data-map-count]').textContent = (layer==='age'?'Exterior paint · all matching condos':columns().length === 1 ? columns()[0].label : 'Visible categories') +
    ' · ' + mapped.length + ' of ' + units.length + ' matching condos mapped';
  for (const [id, marker] of state.markers) {
    if (!ids.has(id)) {
      marker.remove();
      state.markers.delete(id);
    }
  }
  for (const unit of mapped) {
    const health=unitHealth(unit);
    const [tone,description]=layer==='health'?[health,healthLabels[health]]:layerInfo(unit,layer==='age'?state.itemTypes:columns(),layer);
    const label = 'Condo ' + unit.unit_number + ' · ' + description;
    const signature = JSON.stringify([unit.lat, unit.lng, label,tone]);
    const old = state.markers.get(unit.id);
    if (old?.signature === signature) continue;
    old?.remove();
    const marker = window.L.marker([Number(unit.lat), Number(unit.lng)], {
      icon: markerIcon(unit,tone), title: label, alt: label,
    }).addTo(state.map).bindTooltip(escapeHtml(label), { direction: 'top' });
    marker.signature = signature;
    marker.on('click', () => {
      if (!state.mapMode) openDrawer(unit.id);
    });
    state.markers.set(unit.id, marker);
  }
  const extent = [...ids].sort().join(',');
  if (extent !== state.extent) fitMapToUnits();
  state.extent = extent;
}

function tempMarkerIcon() {
  return window.L.divIcon({
    className: 'admin-temp-marker',
    html: '<span>+</span>',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

function setTempMarker(latlng) {
  state.pendingLatLng = { lat: latlng.lat, lng: latlng.lng };
  if (!state.tempMarker) {
    state.tempMarker = window.L.marker(latlng, { icon: tempMarkerIcon(), draggable: true }).addTo(state.map);
    state.tempMarker.on('dragend', () => {
      const next = state.tempMarker.getLatLng();
      state.pendingLatLng = { lat: next.lat, lng: next.lng };
    });
  } else {
    state.tempMarker.setLatLng(latlng);
  }
}

function startAddMode() {
  if (!canEditUnits() || state.mapMode) return;
  setView('map');
  if (!state.map) return;
  cancelMapMode({ keepView: true });
  state.mapMode = 'add';
  els.addCondo.disabled = true;
  els.mapInstructionText.textContent = 'Click the condo on the map. Then drag the pin if you need to fine-tune the location.';
  show(els.mapInstruction, true);
  show(els.saveMapLocation, false);
  show(els.addCard, false);
  els.mapElement.style.cursor = 'crosshair';
  setTimeout(() => state.map?.invalidateSize(), 20);
}

function startMoveMode() {
  if (!canEditUnits()) return;
  const unit = selectedUnit();
  if (!unit) return;
  if (!window.L) {
    els.drawerSaveStatus.textContent = 'Map unavailable. Reload to try again.';
    return;
  }
  if (!closeDrawer({ force: false })) return;
  setView('map');
  if (!state.map) return;
  cancelMapMode({ keepView: true });
  state.selectedUnitId = unit.id;
  state.mapMode = 'move';
  els.addCondo.disabled = true;
  els.mapInstructionText.textContent = `Move Condo ${unit.unit_number}: click a new location or drag the highlighted pin, then save.`;
  show(els.mapInstruction, true);
  show(els.saveMapLocation, true);
  show(els.addCard, false);
  els.mapElement.style.cursor = 'crosshair';
  if (hasLocation(unit)) {
    setTempMarker({ lat: Number(unit.lat), lng: Number(unit.lng) });
    state.map.setView([Number(unit.lat), Number(unit.lng)], Math.max(state.map.getZoom(), 18));
  }
}

function onMapClick(event) {
  if (!state.mapMode) return;
  setTempMarker(event.latlng);
  if (state.mapMode === 'add') {
    show(els.addCard, true);
    els.addError.textContent = '';
    show(els.addError, false);
    setTimeout(() => els.addNumber.focus(), 20);
  }
}

function cancelMapMode({ keepView = true } = {}) {
  state.mapMode = null;
  state.selectedUnitId = '';
  els.addCondo.disabled = false;
  state.pendingLatLng = null;
  if (state.tempMarker) {
    state.tempMarker.remove();
    state.tempMarker = null;
  }
  show(els.mapInstruction, false);
  show(els.saveMapLocation, false);
  show(els.addCard, false);
  els.addNumber.value = '';
  els.addOwner.value = '';
  els.addBuilding.value = '';
  els.addError.textContent = '';
  show(els.addError, false);
  if (els.mapElement) els.mapElement.style.cursor = '';
  if (keepView && state.map) fitMapToUnits();
  if (state.refreshPending) refreshRecords();
}

async function saveNewCondo(event) {
  event.preventDefault();
  if (!canEditUnits()) return;
  if (!state.pendingLatLng) {
    els.addError.textContent = 'Choose a map location first.';
    show(els.addError, true);
    return;
  }
  const unitNumber = els.addNumber.value.trim();
  if (!unitNumber) return;

  els.saveAddCondo.disabled = true;
  try {
    const { data, error } = await supabase.from('units').insert({
      unit_number: unitNumber,
      display_name: `Unit ${unitNumber}`,
      building: els.addBuilding.value.trim() || null,
      owner_name: els.addOwner.value.trim() || null,
      lat: state.pendingLatLng.lat,
      lng: state.pendingLatLng.lng,
      is_active: true,
    }).select('id').single();
    if (error) throw error;

    cancelMapMode({ keepView: false });
    await loadData();
    renderMapMarkers();
    setMessage(`Condo ${unitNumber} added.`, 'success');
    if (data?.id) openDrawer(data.id);
  } catch (error) {
    els.addError.textContent = error.message || 'Unable to add condo.';
    show(els.addError, true);
  } finally {
    els.saveAddCondo.disabled = false;
  }
}

async function saveMovedLocation() {
  if (state.mapMode !== 'move' || !state.pendingLatLng || !state.selectedUnitId) return;
  els.saveMapLocation.disabled = true;
  try {
    const unit = selectedUnit();
    const { error } = await supabase.from('units').update({
      lat: state.pendingLatLng.lat,
      lng: state.pendingLatLng.lng,
    }).eq('id', state.selectedUnitId);
    if (error) throw error;
    const id = state.selectedUnitId;
    cancelMapMode({ keepView: false });
    await loadData();
    renderMapMarkers();
    setMessage(`Condo ${unit?.unit_number || ''} location saved.`, 'success');
    openDrawer(id);
  } catch (error) {
    setMessage(error.message || 'Unable to save map location.', 'error');
  } finally {
    els.saveMapLocation.disabled = false;
  }
}

function exportSpreadsheet(event) {
  event.preventDefault();
  const { contacts, notes } = event.currentTarget.elements;
  const types = columns();
  const headers = ['Condo', 'Building'];
  if (contacts.checked) headers.push('Owner', 'Owner Email', 'Owner Phone');
  for (const type of types) {
    headers.push(type.label + ' - Condition', type.label + ' - ' + shortDateLabel(type), type.label + ' - Due');
    if (notes.checked) headers.push(type.label + ' - Notes');
  }
  headers.push('Last Updated');
  const rows = [headers];
  for (const unit of visibleUnits()) {
    const row = [unit.unit_number, unit.building];
    if (contacts.checked) row.push(unit.owner_name, unit.owner_email, unit.owner_phone);
    for (const type of types) {
      const record = materializedRecord(unit, type);
      row.push(conditionForRecord(record).label, completionDate(record), record.due_date);
      if (notes.checked) row.push(record.notes);
    }
    row.push(latestUpdatedAt(unit));
    rows.push(row);
  }
  els.exportOptions.close();
  const csv = rows.map((row) => row.map(csvEscape).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `barrier-dunes-condos-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

const tool = q('[data-tool]');
const body = q('[data-tool-body]');
const proceed = q('[data-proceed]');
const feedback = q('[data-tool-message]');
let submitTool;
function openTool(title, action, html, submit) {
  q('#tool-title').textContent = title;
  body.innerHTML = html;
  feedback.textContent = '';
  proceed.textContent = action;
  proceed.disabled = false;
  submitTool = submit;
  if (!tool.open) tool.showModal();
  else q('[data-dismiss]').focus();
  body.scrollTop = 0;
}

function statusOptions(type, current) {
  return Object.entries(CONDITION_META)
    .map(
      ([key, meta]) =>
        `<option value="${key}" ${key === current ? 'selected' : ''}>${escapeHtml(statusText(type, key, meta.label))}</option>`,
    )
    .join('');
}

function groupFor(type) {
  return ['dues', 'insurance', 'paperwork'].includes(type.slug) ? 'admin' : 'maintenance';
}

function interval(type) {
  return Number(state.prefs.months[type.id] ?? type.default_interval_months);
}

function renderPanel() {
  const quick = !!state.quickItem;
  const unit = selectedUnit();
  const units = visibleUnits();
  const index = units.findIndex((u) => u.id === unit?.id);
  const panel = state.panel;
  field?.panel(unit);
  qa('[data-step]').forEach((button) => {
    button.disabled = index < 0 || !units[index + Number(button.dataset.step)];
  });
  qa('[data-panel]').forEach((button) =>
    button.setAttribute('aria-pressed', String(button.dataset.panel === panel)),
  );
  q('[data-details]').hidden = quick || panel !== 'overview';
  q('[data-conditions]').hidden = !quick && !['maintenance', 'admin'].includes(panel);
  q('[data-history-section]').hidden = quick || panel !== 'history';
  els.historyDetails.open = panel === 'history';
  q('[data-maintenance-intro] h3').textContent = panel === 'admin' ? 'Administrative records' : 'Maintenance';
  const rows = qa('[data-condition-editor]');
  rows.forEach((row) => (row.hidden = !quick && row.dataset.group !== panel));
  q('[data-no-types]').hidden = quick || rows.some((row) => !row.hidden);
  q('[data-record-scroll]').scrollTop = 0;
  if (!quick && unit) {
    q('[data-overview]').innerHTML = state.itemTypes
      .map((type) => {
        const editor = rows.find((row) => row.dataset.itemTypeId === type.id);
        const record = {
          status: editor.querySelector('[data-condition-status]').value,
          due_date: editor.querySelector('[data-due]')?.value,
        };
        return `<button type="button" data-jump="${escapeHtml(type.id)}">${escapeHtml(type.label)}${conditionPill(conditionForRecord(record, type))}${scheduleLabel(record)}</button>`;
      })
      .join('');
  }
}

function itemOperation(unit, type, fields) {
  const record = recordForType(unit, type.id);
  return {
    table: 'unit_items',
    id: record?.id,
    version: record?.updated_at,
    unitId: unit.id,
    typeId: type.id,
    label: unit.unit_number + ' · ' + type.label,
    before: itemFields(record || {}),
    after: changesFor(record || {}, fields),
  };
}

function selectionBox(unit) {
  if (!canEditItems()) return '';
  return `<label class="select-unit"><input type="checkbox" data-select-unit="${escapeHtml(unit.id)}" aria-label="Select condo ${escapeHtml(unit.unit_number)}" ${state.selection.has(unit.id) ? 'checked' : ''}/></label>`;
}

function syncSelection(units = visibleUnits()) {
  const count = state.selection.size;
  const enabled = canEditItems() && state.activeView === 'properties';
  q('[data-select-label]').hidden = !enabled;
  const all = q('[data-select-all]');
  all.checked = count > 0 && count === units.length;
  all.indeterminate = count > 0 && !all.checked;
  all.disabled = !units.length;
  q('[data-bulk]').hidden = q('[data-deselect]').hidden = !enabled || !count;
  q('[data-bulk]').textContent = 'Edit selected (' + count + ')';
  for (const box of qa('[data-select-unit]')) box.checked = state.selection.has(box.dataset.selectUnit);
}

function rememberUndo(ops) {
  state.undo = ops;
  q('[data-undo]').hidden = !ops.length;
}

function bulkEditor() {
  const units = visibleUnits().filter((unit) => state.selection.has(unit.id));
  if (!units.length || !canEditItems()) return;
  const types = columns();
  openTool(
    'Edit ' + units.length + ' properties',
    'Review changes',
    `
    <p>Only the fields you fill in will change. Notes are appended to each existing entry.</p>
    <label>Category<select data-bulk-type>${types.map((t, i) => `<option value="${i}">${escapeHtml(t.label)}</option>`).join('')}</select></label>
    <label>Condition<select data-bulk-status></select></label>
    <label>Work date<input type="date" data-bulk-date/></label>
    <label>Next due<input type="date" data-bulk-due/></label>
    <label>Append note<textarea data-bulk-note rows="3"></textarea></label>`,
    () => {
      const type = types[Number(q('[data-bulk-type]').value)];
      const fields = {
        status: q('[data-bulk-status]').value,
        date: q('[data-bulk-date]').value || undefined,
        due: q('[data-bulk-due]').value || undefined,
        append: q('[data-bulk-note]').value.trim(),
      };
      const ops = units
        .map((unit) => itemOperation(unit, type, fields))
        .filter((op) => JSON.stringify(op.before) !== JSON.stringify(op.after));
      if (!ops.length) {
        feedback.textContent = 'Choose at least one change.';
        return;
      }
      review(ops, false);
    },
  );
  const reset = () => {
    const type = types[Number(q('[data-bulk-type]').value)];
    q('[data-bulk-status]').innerHTML = '<option value="">Keep current</option>' + statusOptions(type);
    q('[data-bulk-due]').value = '';
    q('[data-bulk-due]').parentElement.hidden = !type.supports_due_date;
  };
  q('[data-bulk-type]').onchange = reset;
  reset();
}

function review(ops, undo) {
  const labels = {
    last_completed_date: 'Work date',
    due_date: 'Next due',
    status: 'Condition',
    notes: 'Notes',
  };
  const preview = ops.map((op) => {
    const type = state.itemTypes.find((t) => t.id === op.typeId);
    const changes = Object.keys(op.after)
      .filter((key) => op.before[key] !== op.after[key] && key !== 'completed_date')
      .map((key) => {
        const value = (v) =>
          escapeHtml(key === 'status' ? conditionForRecord({ status: v }, type).label : v || '—');
        return `<p>${labels[key] || key.replaceAll('_', ' ')} · ${value(op.before[key])} to ${value(op.after[key])}</p>`;
      });
    return `<article><strong>${escapeHtml(op.label)}</strong>${changes.join('')}</article>`;
  });
  openTool(
    undo ? 'Review undo' : 'Review changes',
    (undo ? 'Undo ' : 'Apply ') + ops.length + ' changes',
    '<p>Records are saved individually. Changed or unavailable records will be skipped.</p>' +
      preview.join(''),
    async () => {
      if (!canEditItems() || state.saving) return;
      state.saving = true;
      proceed.disabled = q('[data-dismiss]').disabled = true;
      const succeeded = [],
        failed = [];
      try {
        for (const op of ops) {
          feedback.textContent = 'Saving ' + (1 + succeeded.length + failed.length) + ' of ' + ops.length;
          try {
            if (op.table === 'units' && !canEditUnits()) throw new Error('Read only');
            const { reverse } = await writeChange(supabase, state.user.id, op);
            succeeded.push(reverse);
          } catch (err) {
            failed.push({ op, message: err.message });
          }
        }
        if (undo) rememberUndo(failed.map((f) => f.op));
        else if (succeeded.length) rememberUndo(succeeded);
        state.selection = new Set(undo ? [] : failed.map((f) => f.op.unitId).filter(Boolean));
        state.refreshPending = false;
        let notice = succeeded.length + ' saved · ' + failed.length + ' skipped';
        try {
          await loadData();
        } catch {
          notice += ' · Reload to refresh the table.';
          state.refreshPending = true;
        }
        if (failed.length || state.refreshPending) {
          openTool(
            'Update results',
            'Close',
            `<p>${notice}</p>` +
              failed
                .map((f) => `<article>${escapeHtml(f.op.label)} · ${escapeHtml(f.message)}</article>`)
                .join(''),
            () => tool.close(),
          );
        } else {
          tool.close();
          setMessage(notice, 'success');
        }
      } finally {
        state.saving = false;
        q('[data-dismiss]').disabled = proceed.disabled = false;
      }
    },
  );
}

function viewKey() {
  return 'bd-board-v2-' + state.user.id;
}
function persist() {
  try {
    localStorage.setItem(viewKey(), JSON.stringify(state.prefs));
  } catch {
    setMessage('Preferences available for this session only.');
  }
}

function viewEditor() {
  const prefs = state.prefs;
  const types = orderedTypes(state.itemTypes, prefs.order);
  openTool(
    'Views & columns',
    'Apply',
    `
    <p>Saved on this browser for your account. Search text and selected properties stay out of saved views.</p>
    <div class="saved-views">${prefs.views
      .map(
        (view, i) => `<div><button type="button" data-apply-view="${i}">${escapeHtml(view.name)}</button>
      <button type="button" data-remove-view="${i}" aria-label="Delete view ${escapeHtml(view.name)}">×</button></div>`,
      )
      .join('')}</div>
    <label>Save current filters, sort and layout as<input data-view-name maxlength="50" placeholder="Optional view name"/></label>
    <label class="inline-check"><input type="checkbox" data-density ${prefs.compact ? 'checked' : ''}/> Compact rows</label>
    <h3>Categories and reminder intervals</h3>
    <p>Choose visible columns and arrange their order. An interval in months suggests the next due date when editing. Only saved dates are shared.</p>
    <div data-order>${types
      .map(
        (t, i) => `<div data-order-row="${i}">
      <label class="inline-check"><input type="checkbox" ${prefs.hidden.includes(t.id) ? '' : 'checked'}/>${escapeHtml(t.label)}</label>
      <input type="number" min="1" max="600" aria-label="${escapeHtml(t.label)} interval in months" placeholder="Mo." ${t.supports_due_date ? '' : 'hidden'} value="${interval(t) || ''}"/>
      <button type="button" data-direction="-1" aria-label="Move up" class="board-chevron up"></button>
      <button type="button" data-direction="1" aria-label="Move down" class="board-chevron down"></button></div>`,
      )
      .join('')}</div>`,
    () => {
      const rows = qa('[data-order-row]');
      const id = (row) => types[Number(row.dataset.orderRow)].id;
      const hidden = rows.filter((row) => !row.querySelector('input').checked).map(id);
      if (hidden.length && hidden.length === rows.length) {
        feedback.textContent = 'Keep one category visible.';
        return;
      }
      const layout = { hidden, order: rows.map(id), compact: q('[data-density]').checked };
      Object.assign(prefs, layout);
      for (const row of rows) prefs.months[id(row)] = Number(row.querySelector('[type=number]').value);
      if (hidden.includes(els.categoryFilter.value)) {
        els.categoryFilter.value = 'all';
        state.quickFilter = 'all';
      }
      if (hidden.includes(state.columnSort?.itemTypeId)) state.columnSort = null;
      const name = q('[data-view-name]').value.trim();
      if (name) {
        const view = {
          ...layout,
          name,
          category: els.categoryFilter.value,
          condition: els.conditionFilter.value,
          quick: state.quickFilter,
          sort: els.sort.value,
          columnSort: state.columnSort,
        };
        prefs.views = [...prefs.views.filter((v) => v.name !== name), view];
      }
      persist();
      tool.close();
      renderAll();
    },
  );
  body.onclick = (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const { direction, applyView, removeView } = button.dataset;
    if (direction) {
      const row = button.parentElement;
      if (direction === '1') row.nextElementSibling?.after(row);
      else row.previousElementSibling?.before(row);
      button.focus();
    } else if (removeView !== undefined) {
      if (!confirm('Delete this saved view?')) return;
      prefs.views.splice(Number(removeView), 1);
      persist();
      viewEditor();
    } else if (applyView !== undefined) {
      const v = prefs.views[Number(applyView)];
      Object.assign(prefs, { order: v.order, hidden: v.hidden, compact: v.compact });
      els.categoryFilter.value = state.itemTypes.some((t) => t.id === v.category) ? v.category : 'all';
      els.conditionFilter.value = v.condition;
      els.sort.value = v.sort;
      state.quickFilter = v.quick === 'paint' && !paintType() ? 'all' : v.quick;
      state.columnSort = v.columnSort;
      els.search.value = '';
      state.selection.clear();
      persist();
      tool.close();
      renderAll();
    }
  };
}

function printReport() {
  const units = visibleUnits();
  const rows = units.flatMap((unit) =>
    columns().map((type) => ({ unit, type, record: materializedRecord(unit, type) })),
  );
  const count = (key) => rows.filter(({ record }) => matchesCondition(record, key)).length;
  const report = q('[data-printout]');
  report.innerHTML = `<h1>Barrier Dunes · Property report</h1>
    <p>${new Date().toLocaleDateString()} · ${units.length} properties · ${count('open')} flagged items · ${count('overdue')} overdue · ${count('due_soon')} due within 30 days</p>
    <table><thead><tr><th>Condo</th><th>Category</th><th>Condition</th><th>Last completed</th><th>Next due</th></tr></thead>
    <tbody>${rows
      .map(
        ({
          unit,
          type,
          record,
        }) => `<tr><td>${escapeHtml(unit.unit_number)}</td><td>${escapeHtml(type.label)}</td>
      <td>${escapeHtml(conditionForRecord(record, type).label)}</td><td>${escapeHtml(formatDisplayDate(completionDate(record)))}</td>
      <td>${record.status === 'not_applicable' ? '—' : escapeHtml(formatDisplayDate(record.due_date))}${matchesCondition(record, 'overdue') ? ' · Overdue' : ''}</td></tr>`,
      )
      .join('')}</tbody></table>`;
  window.print();
}

function bindBoard() {
  try {
    const stored = JSON.parse(localStorage.getItem(viewKey()));
    if (stored && ['order', 'hidden', 'views'].every((k) => Array.isArray(stored[k])))
      Object.assign(state.prefs, stored);
  } catch {
    /* Browser storage may be disabled. */
  }
  q('[data-tool-form]').onsubmit = (event) => {
    event.preventDefault();
    if (!state.saving) submitTool();
  };
  tool.oncancel = (event) => {
    if (state.saving) event.preventDefault();
  };
  q('[data-dismiss]').onclick = () => tool.close();
  for (const dialog of [tool, els.exportOptions])
    dialog.addEventListener('close', () => {
      if (dialog === tool && !tool.open) {
        body.onclick = null;
        body.replaceChildren();
        submitTool = null;
      }
      if (state.refreshPending) refreshRecords();
    });
  q('[data-views]').onclick = viewEditor;
  q('[data-report]').onclick = printReport;
  window.addEventListener('afterprint', () => q('[data-printout]').replaceChildren());
  q('[data-undo]').onclick = () => review(state.undo, true);
  q('[data-bulk]').onclick = bulkEditor;
  q('[data-deselect]').onclick = () => {
    state.selection.clear();
    syncSelection();
  };
  q('[data-select-all]').onchange = (e) => {
    state.selection = new Set(e.target.checked ? visibleUnits().map((unit) => unit.id) : []);
    syncSelection();
  };
  q('[data-view-panel="properties"]').addEventListener('change', (event) => {
    const box = event.target.closest('[data-select-unit]');
    if (!box) return;
    if (box.checked) state.selection.add(box.dataset.selectUnit);
    else state.selection.delete(box.dataset.selectUnit);
    syncSelection();
  });
  els.tableBody.onkeydown = (event) => {
    const cell = event.target.closest('[data-focus-item]');
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!cell || !delta || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const td = cell.closest('td');
    const target =
      els.tableBody.rows[td.parentElement.sectionRowIndex + delta[1]]?.cells[
        td.cellIndex + delta[0]
      ]?.querySelector('[data-focus-item]');
    target?.focus();
  };
  for (const button of qa('[data-step]'))
    button.onclick = () => {
      const units = visibleUnits();
      const next = units[units.findIndex((u) => u.id === state.selectedUnitId) + Number(button.dataset.step)];
      if (!next || (state.drawerDirty && !confirm('Discard unsaved changes and change property?'))) return;
      populateDrawer(next.id);
      state.opener = qa('[data-open-unit]').find((b) => b.dataset.openUnit === next.id);
    };
  for (const button of qa('[data-panel]'))
    button.onclick = () => {
      state.panel = button.dataset.panel;
      renderPanel();
    };
  els.drawerForm.addEventListener(
    'invalid',
    (event) => {
      const row = event.target.closest('[data-condition-editor]');
      state.panel = row?.dataset.group || 'overview';
      renderPanel();
    },
    true,
  );
  els.drawerForm.addEventListener('click', (event) => {
    const jump = event.target.closest('[data-jump]');
    if (jump) {
      const row = qa('[data-condition-editor]').find((r) => r.dataset.itemTypeId === jump.dataset.jump);
      state.panel = row.dataset.group;
      renderPanel();
      row.scrollIntoView({ block: 'nearest' });
      row.querySelector('select').focus();
    }
    const suggest = event.target.closest('[data-suggest]');
    if (suggest) {
      event.preventDefault();
      suggest.parentElement.querySelector('[data-due]').value = suggest.dataset.suggest;
      updateDrawerDirty();
    }
  });
}

function bind() {
  bindBoard();
  field=setupField({db:supabase,state,visibleUnits,columns,openDrawer,closeDrawer,selectedUnit,setView,renderPanel,canEditItems,canEditUnits,hasLocation,unitHealth,healthLabels,escapeHtml,refreshRecords});
  q('[data-layer]').onchange=renderMapMarkers;
  els.signOut.addEventListener('click', async () => {
    await supabase.auth.signOut();
    location.replace(routes.adminLogin);
  });
  els.export.addEventListener('click', () => {
    els.exportOptions.querySelector('form').reset();
    q('[data-export-summary]').textContent = els.resultCount.textContent + ' · ' +
      columns().map((type) => type.label).join(', ');
    els.exportOptions.showModal();
  });
  els.exportOptions.querySelector('form').addEventListener('submit', exportSpreadsheet);
  q('[data-export-cancel]').addEventListener('click', () => els.exportOptions.close());
  q('[data-more-history]').addEventListener('click', () => loadHistory(state.selectedUnitId, state.selectedEvents.length));
  q('[data-fit-map]').addEventListener('click', fitMapToUnits);
  desktop.addEventListener('change', renderTable);
  window.addEventListener('resize', () => {
    if (state.quickItem) placeQuickEditor();
  });

  qa('[data-quick-filter]').forEach((button) => button.addEventListener('click', () => setQuickFilter(button.dataset.quickFilter)));
  qa('[data-view-tab]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.viewTab)));

  const toggle = q('[data-toggle-filters]');
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
  });
  els.search.addEventListener('input', renderAll);
  els.categoryFilter.addEventListener('change', () => {
    state.columnSort = null;
    if (state.quickFilter === 'paint') state.quickFilter = 'all';
    renderAll();
  });
  els.conditionFilter.addEventListener('change', () => {
    state.quickFilter = 'all';
    renderAll();
  });
  els.sort.addEventListener('change', () => {
    state.columnSort = null;
    renderTable();
    field?.refresh();
  });
  els.clearFilters.addEventListener('click', clearFilters);
  els.emptyClear.addEventListener('click', clearFilters);

  els.tableHead.addEventListener('click', (event) => {
    const button = event.target.closest('[data-sort-column]');
    if (!button) return;
    toggleColumnSort(button.dataset.sortColumn, button.dataset.itemTypeId || '');
  });

  const openFromClick = (event) => {
    const button = event.target.closest('[data-open-unit]');
    if (!button) return;
    openDrawer(button.dataset.openUnit, button.dataset.focusItem || '', button);
  };
  els.tableBody.addEventListener('click', openFromClick);
  els.mobileList.addEventListener('click', openFromClick);

  els.drawerForm.addEventListener('input', updateDrawerDirty);
  els.drawerForm.addEventListener('change', updateDrawerDirty);
  els.drawerForm.addEventListener('submit', saveDrawer);
  els.drawerClose.addEventListener('click', () => closeDrawer());
  els.drawerBackdrop.addEventListener('click', () => closeDrawer());
  els.movePin.addEventListener('click', startMoveMode);

  els.addCondo.addEventListener('click', startAddMode);

  els.cancelMapMode.addEventListener('click', () => cancelMapMode());
  els.cancelAddCard.addEventListener('click', () => cancelMapMode());
  els.addCard.addEventListener('submit', saveNewCondo);
  els.saveMapLocation.addEventListener('click', saveMovedLocation);

  window.addEventListener('keydown', (event) => {
    if (document.querySelector("dialog[open]")) return;
    if (event.key === 'Tab' && els.drawer.classList.contains('is-open')) {
      const controls = qa('[data-condo-drawer] :is(button,input,textarea,select,summary)')
        .filter((field) => !field.disabled && field.getClientRects().length);
      const first = controls[0];
      const last = controls.at(-1);
      if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
    if (event.key === 'Escape') {
      if (state.mapMode) cancelMapMode();
      else if (els.drawer.classList.contains('is-open')) closeDrawer();
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (!state.saving && !state.drawerDirty && !state.pendingLatLng) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

let refreshTimer;
function refreshRecords() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (state.saving || document.querySelector('dialog[open]') || els.drawer.classList.contains('is-open') || state.mapMode) {
      state.refreshPending = true;
      return;
    }
    state.refreshPending = false;
    loadData().catch((error) => setMessage(error.message, 'error'));
  }, 400);
}

function setupRealtime() {
  if (state.realtimeChannel) return;
  state.realtimeChannel = supabase
    .channel('admin-spreadsheet-updates')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'units' }, refreshRecords)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'unit_items' }, refreshRecords)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'unit_item_events' }, refreshRecords)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'item_types' }, refreshRecords)
    .subscribe();
}

async function init() {
  if (!await requireSession()) return;

  els.profileName.textContent = state.profile.full_name || state.profile.email || state.user.email || 'Board member';
  els.profileRole.textContent = state.profile.role;
  if (state.profile.role === "president") {
    q("[data-members]").style.removeProperty("display");
    q("[data-roster]").style.removeProperty("display");
    loadPropertyLinks().catch(()=>{});
  }
  show(els.loading, false);
  show(els.dashboard, true);
  show(els.addCondo, canEditUnits());
  setView('properties');

  bind();
  try {
    await loadData();
    const trackingId=new URLSearchParams(location.search).get('tracking');
    if(trackingId)openDrawer(trackingId);
    setupRealtime();
  } catch (error) {
    setMessage(error.message || 'Unable to load admin data.', 'error');
  }
}

init();


