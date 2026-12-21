import { panelControls, verifiedDownload } from './workflows.js';

const sections = [
  'Articles & amendments',
  'Bylaws & amendments',
  'Covenants & amendments',
  'Current rules',
  'Contracts register',
  'Bid register',
  'Annual budget',
  'Proposed budget',
  'Annual financial report',
  'Monthly statements',
  'Insurance policies',
  'Director certificates',
  'Related-party transactions',
  'Conflicts of interest',
  'Meeting materials',
  'Minutes',
  'Records retention policy',
  'Other',
];
const types = [
  'Membership',
  'Board posting',
  'Board delivery',
  'Special assessment',
  'Parcel rules',
  'Online voting resolution',
];
const et = 'America/New_York';
function local(t) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: et,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  );
  return (
    parts.year +
    '-' +
    parts.month +
    '-' +
    parts.day +
    'T' +
    parts.hour +
    ':' +
    parts.minute
  );
}
const when = (t) => (t ? local(t).replace('T', ' ') + ' ET' : 'Not recorded');
function saveFile(name, data, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function recordsPanel(
  root,
  client,
  state,
  esc,
  page,
  message,
  selection,
) {
  const {
    run,
    rpc,
    button: b,
    options,
  } = panelControls(root, client, esc, null, message);
  const api = (op, p = {}) => rpc('bd_records', { op, p });
  const board = state.board;
  const today = local(Date.now()).slice(0, 10);
  let files = [],
    meetings = [],
    requests = [],
    overview = {},
    history = {},
    inventory = [],
    target,
    filter = '',
    section = '',
    limit = 35;
  const field = (key, label, val = '', type = 'text', attrs = 'required') =>
    `<label>${label}<input name="${key}" type="${type}" value="${esc(val)}" ${attrs}></label>`;
  const area = (key, label, val = '', attrs = 'required') =>
    `<label>${label}<textarea rows="4" name="${key}" ${attrs}>${esc(val)}</textarea></label>`;
  const select = (key, label, list, val) =>
    `<label>${label}<select name="${key}" required>${options(list, val)}</select></label>`;
  const check = (name, label, required = true) =>
    `<label class="confirm"><input type="checkbox" name="${name}" value="yes" ${required ? 'required' : ''}>${label}</label>`;
  const submit = (label, name = '', value = '') =>
    `<button class="primary" type="submit" name="${name}" value="${value}">${label}</button>`;
  const heading = (title, actions = '') =>
    `<div class="line"><h1>${esc(title)}</h1><div>${actions}</div></div>`;
  const back = () => b('back', 'Back to ' + page);
  const text = (t) => `<p class="copy">${esc(t)}</p>`;
  const warn = (t) => `<p class="warning">${esc(t)}</p>`;
  const find = (id) => files.find((f) => f.id === id);
  const docs = (ids = []) =>
    ids
      .map((id) =>
        find(id)?.published
          ? b('download', esc(find(id).filename), id)
          : warn('Attachment withdrawn. Contact the board.'),
      )
      .join('');
  const proofForm = (
    kind,
  ) => `<form data-op="proof"><h3>${kind === 'Private response' ? 'Send a private response' : kind ? 'Record a backup check' : 'Log delivery or posting'}</h3>
 ${kind ? `<input type="hidden" name="kind" value="${kind}">` : select('kind', 'Method', ['Posting', 'Mail', 'Electronic delivery', 'Affidavit', 'Other'])}
 ${area('detail', kind === 'Private response' ? 'Message to this requester' : kind ? 'Date, storage location, verification and restore result' : 'Date, time, place, person, recipients and result', '', 'required maxlength="4000"')}
 <label>Supporting PDF · optional, 5 MB maximum<input type="file" name="pdf" accept="application/pdf"></label>
 ${kind === 'Private response' ? check('checked', 'I verified the requester, reviewed all pages and removed restricted information. This is visible immediately.') : ''}
 ${submit(kind === 'Private response' ? 'Deliver in portal' : 'Save evidence')}</form>`;
  const proofs = () =>
    (history.proof || [])
      .map(
        (e) =>
          `<article><small>${esc(e.kind)} · v${e.version} · ${when(e.stamp)}</small>${text(e.detail)}${e.file ? b('pdf', 'Download PDF', e.id) : ''}</article>`,
      )
      .join('');
  const audit = () =>
    board
      ? `<details><summary>History and evidence</summary>${proofs()}${(history.events || []).map((e) => `<p>${when(e.stamp)} · ${esc(e.source)} · ${esc(e.operation)} · ${esc(e.actor)}</p>`).join('')}${b('export', 'Download audit report')}</details>`
      : '';
  function show(html) {
    root.innerHTML = html;
    root.scrollIntoView({ block: 'start' });
  }
  let reviews = [], blocked = [];
  const boardApi = (op,p={}) => rpc('bd_board_reviews',{op,p});
  const decisionFor = f => reviews.find(r=>r.document===f.id);
  const locked = f => blocked.includes(f.digest) || f.folder==='Financial packets';
  const cleared = f => {
    if (locked(f)) return false;
    const r = decisionFor(f);
    if (!r) return f.folder!=='Statement extracts' && f.section!=='Monthly statements';
    return r.state==='Approved' && r.file_version===f.version;
  };
  async function refreshReviews(){
    const data = await boardApi('list');
    reviews = data?.items || [];
    blocked = data?.blocked || [];
  }
  function queue(){
    target=null;
    const card = r => {
      const f=find(r.document);
      const status=f?.published?'Published':f && r.file_version!==f.version?'Reopen for review':r.state;
      return `<article><small>${esc(status)} · ${esc(r.section)}</small>
        <h3>${esc(r.title)}</h3>${text(r.instructions)}
        ${r.note?text(r.note):''}
        ${b('decision',r.document?'Review extract':'Review item',r.id)}
        ${f?b('download','Download extract',f.id):''}</article>`;
    };
    const openItems=reviews.filter(r=>r.state!=='Approved');
    show(back()+heading('Board approvals')+
      text(openItems.length+' outstanding · '+(reviews.length-openItems.length)+' approved. These internal decisions never publish documents or record a formal board vote.')+
      '<h2>Financial extracts</h2>'+reviews.filter(r=>r.document).map(card).join('')+
      '<h2>Compliance checklist</h2>'+reviews.filter(r=>!r.document).map(card).join(''));
  }
  async function decide(id){
    target=reviews.find(r=>r.id===id);
    const r=target, f=find(r.document), original=r.source_digest && files.find(x=>x.digest===r.source_digest);
    const entries=await boardApi('history',{id}) || [];
    const pending=r.state==='Pending', stale=f && r.file_version!==f.version;
    const actions = stale || r.state==='Approved' ? submit('Reopen','state','Open') :
      pending ? check('checked','I verified the evidence and checked any extract for private data and missing pages.',false)+
        submit('Approve privately','state','Approved')+submit('Request changes','state','Changes requested') :
        submit('Submit for review','state','Pending');
    show(b('queue','All approvals')+heading(r.title)+text(r.state+' · '+r.instructions)+
      (original?b('download','Private original',original.id):'')+
      (r.pages?text('Source pages '+r.pages.join(', ')):'')+
      (f?b('download','Download extract',f.id)+b('open','Access settings',f.id):b('category','See category',r.section))+
      (r.note?text(r.note):'')+
      (f?.published?warn('Withdraw this file before reopening review.') :
        `<form data-op="decision">${f?'<input type="hidden" name="file_version" value="'+f.version+'">':''}
        ${area('note','Evidence, minutes reference or requested changes','','required maxlength="1500"')}
        ${actions}</form>`)+
      '<h2>Decision history</h2>'+entries.map(e=>`<article><small>${esc(e.state)} · ${when(e.stamp)}</small>${text(e.note)}${text(e.actor?'Reviewer '+e.actor:'Automated file match')}</article>`).join(''));
  }
  async function load() {
    target = null;
    if (page === 'Records requests') requests = await api('requests');
    else {
      files = (await rpc('bd_library', { op: 'list', p: {} })) || [];
      if (page === 'Notices') meetings = await api('meetings');
      else if (board) { overview = await api('overview'); await refreshReviews(); }
    }
    if (!root.isConnected) return;
    if (selection && board && find(selection)) {
      const id = selection;
      selection = null;
      return open(id);
    }
    home();
  }
  function home() {
    target = null;
    if (page === 'Records requests') {
      root.innerHTML =
        heading(
          page,
          (state.units.length
            ? b('new', 'Request records', '', 'primary')
            : '') + (board ? b('external', 'Log external request') : ''),
        ) +
        text(
          'Requests are private to the requester and board. Check here for responses. Written requests outside this portal remain available.',
        ) +
        (board
          ? text(
              'Targets count weekdays from receipt without excluding holidays. Check any earlier subpoena deadline. Record completion only after providing access.',
            )
          : '') +
        (requests
          .map(
            (
              r,
            ) => `<article><small>${esc(r.state)} · ${esc(r.unit)} · ${esc(r.channel)}</small>${text(r.description)}
      ${r.state !== 'Fulfilled' && r.urgent ? warn(r.late ? 'Overdue' : 'Due within two business days') : ''}
      <p>Received ${r.received} · Target ${r.due}${board ? ' · ' + esc(r.assigned || 'Unassigned') : ''}</p>${b('open', 'View request', r.id)}</article>`,
          )
          .join('') || text('No records requests yet.'));
    } else if (page === 'Notices') {
      const future = meetings
        .filter((m) => Date.parse(m.meeting) >= Date.now())
        .reverse();
      const past = meetings.filter((m) => Date.parse(m.meeting) < Date.now());
      root.innerHTML =
        heading(page, board ? b('new', 'New notice', '', 'primary') : '') +
        (board
          ? text(
              'Publication here does not send email, mail or post physical notices. Record each delivery separately.',
            )
          : '') +
        (future.map(card).join('') || text('No upcoming meeting notices.')) +
        (past.length
          ? `<details><summary>Past meetings</summary>${past.map(card).join('')}</details>`
          : '');
    } else library();
  }
  function library() {
    const publicFiles = files.filter((f) => f.published);
    const holds = (overview.holds || []).filter((h) => !h.released);
    root.innerHTML =
      heading(
        page,
        '<button data-do="page" data-value="Library">Library</button>',
      ) +
      (board
        ? `<article><small>Board review</small><h3>${publicFiles.length} published · ${files.filter((f) => !f.reviewed_at).length} unreviewed</h3>
    ${holds.length ? warn(holds.length + ' active preservation holds') : ''}
    ${overview.urgent ? warn(overview.urgent + ' requests due soon or overdue') : ''}
    <p>${files.filter((f) => f.expires_on && f.expires_on <= local(Date.now() + 30 * 86400000).slice(0, 10)).length} expired or expiring within 30 days</p>
    ${b('queue', 'Board approvals · '+reviews.filter(r=>r.state!=='Approved').length+' open','','primary')}
    ${b('match', 'Reconcile inventory · ' + overview.unmatched + ' unmatched')}${b('holds', 'Preservation & backups')}
    <details><summary>Publication checklist</summary><p>Counts show published files only. Confirm completeness, currency and applicability with the board.</p>
    ${sections.map((s) => `<div class="line"><span>${esc(s)}</span><strong>${publicFiles.filter((f) => f.section === s).length || 'Review'}</strong></div>`).join('')}</details></article>`
        : '') +
      `<div class="columns"><label>Search<input type="search" id="rec-query" value="${esc(filter)}"></label>
   <label>Category<select id="rec-section"><option value="">All categories</option>${options(board ? ['Unreviewed', 'Published', 'Expiring', ...sections] : sections.filter((s) => files.some((f) => f.section === s)), section)}</select></label></div><div id="rec-list"></div>`;
    root.querySelector('#rec-query').oninput = (e) => {
      filter = e.target.value;
      limit = 35;
      rows();
    };
    root.querySelector('#rec-section').onchange = (e) => {
      section = e.target.value;
      limit = 35;
      rows();
    };
    rows();
  }
  function rows() {
    const list = files.filter(
      (f) =>
        (!section ||
          f.section === section ||
          (section === 'Unreviewed' && !f.reviewed_at) ||
          (section === 'Published' && f.published) ||
          (section === 'Expiring' &&
            f.expires_on &&
            f.expires_on <= local(Date.now() + 30 * 86400000).slice(0, 10))) &&
        [f.folder, f.filename, f.section]
          .join(' ')
          .toLowerCase()
          .includes(filter.toLowerCase()),
    );
    root.querySelector('#rec-list').innerHTML =
      text(list.length + ' documents') +
      list
        .slice(0, limit)
        .map(
          (
            f,
          ) => `<article><small>${esc(f.section || f.folder)} · ${esc(f.published ? 'Published' : f.classification)}</small>
   <h3>${esc(f.filename)}</h3>${f.published ? text('Published ' + when(f.published_at)) : ''}${f.expires_on ? (f.expires_on <= today ? warn : text)('Expiration ' + f.expires_on) : ''}
   ${b('download', 'Download', f.id)}${board ? b('open', 'Review access', f.id) : ''}</article>`,
        )
        .join('') +
      (list.length > limit ? b('more', 'More files') : '');
  }
  function review(f) {
    show(
      back() +
        heading(f.filename) +
        text(f.folder) +
        b('download', 'Download for review', f.id) +
        (locked(f)?warn('Full financial packet. Keep private and use a separate extract.'): '') +
        (decisionFor(f)?b('decision','Board review · '+decisionFor(f).state,decisionFor(f).id):'') +
        text(
          'All restricted classifications are accessible to board administrators. Keep privileged originals restricted. Upload a separate redacted copy to publish. Owners see the folder and file name too.',
        ) +
        `<form data-op="review">${select('section', 'Category', sections, decisionFor(f)?.section || f.section || 'Other')}
   ${select('classification', 'Access classification', ['Unreviewed', 'Board', 'Confidential', 'Legal', 'Personal', 'Owner'], f.classification)}
   <div class="columns">${field('expires', 'Expiration', f.expires_on, 'date', '')}${field('retain', 'Retain at least through', f.retain_until || String(Number(today.slice(0, 4)) + 7) + (today.endsWith('02-29') ? '-03-01' : today.slice(4)), 'date', f.retain_until ? 'min="' + f.retain_until + '"' : '')}</div>
   <p>Set the retention date under the adopted policy. Dates only flag review. No automatic deletion or withdrawal.</p>
   ${check('checked', 'I reviewed this file, its category and metadata, verified currency and removed all protected information.', false)}
   ${f.published ? check('withdraw', 'Allow urgent withdrawal even if attached to a future meeting.', false) : ''}
   ${cleared(f)?submit('Publish to all owners', 'intent', 'publish'):warn('Publication unavailable for this version.')} ${submit(f.published ? 'Withdraw from owners' : 'Save restricted', 'intent', 'restrict')}</form>` +
        audit(),
    );
  }
  function reconcile() {
    const left = inventory.filter((x) => !x.digest),
      loose = files.filter((f) => f.inventory_id == null);
    const key = (v) => v.trim().toLowerCase();
    const candidates = loose
      .map((f) => [f, left.filter((x) => key(x.name) === key(f.filename))])
      .filter(([, xs]) => xs.length);
    show(
      back() +
        heading('Reconcile inventory') +
        text(
          left.length +
            ' unmatched inventory rows · ' +
            loose.length +
            ' unlinked files. Same names alone do not prove a match. Verify dates, content and size before linking.',
        ) +
        b('inventory', 'Export discrepancies') +
        `<details><summary>Match a renamed file</summary><form data-op="manual">
         <label>Unlinked file<select name="file" required><option value="">Choose file</option>${loose.map((f) => `<option value="${f.id}">${esc(f.folder + ' / ' + f.filename)}</option>`).join('')}</select></label>
         <label>Inventory entry<select name="inventory" required><option value="">Choose entry</option>${left.map((x) => `<option value="${Number(x.id)}">#${Number(x.id)} · ${esc(x.name)} · ${esc(x.date)}</option>`).join('')}</select></label>
         ${area('reason', 'How was this match verified?', '', 'required minlength="10" maxlength="800"')}
         ${check('verified', 'I compared the original and destination contents.')}${submit('Record verified match')}</form></details>` +
        text(candidates.length + ' files with name matches') +
        candidates
          .map(
            ([
              f,
              xs,
            ]) => `<article><h3>${esc(f.filename)}</h3>${text(f.folder + ' · ' + f.bytes + ' bytes · ' + (f.original_date || ''))}${b('download', 'Verify file', f.id)}
    ${xs.map((x) => `<div>${esc(x.date)} · ${esc(x.mb)} MB ${b('link', 'Link #' + Number(x.id), f.id + ':' + Number(x.id))}</div>`).join('')}</article>`,
          )
          .join(''),
    );
  }
  function preservation() {
    show(
      back() +
        heading('Preservation & backups') +
        text(
          'A hold blocks deletions across tracked portal records and discussions. Changes preserve earlier versions. Notify external custodians separately. Only a president can release a hold.',
        ) +
        `<form data-op="hold">${area('detail', 'Matter and scope')}${submit('Place portal-wide hold')}</form>` +
        (overview.holds || [])
          .map(
            (h) =>
              `<article>${text(h.reason)}${text('Opened ' + when(h.opened))}${h.released ? text('Released ' + when(h.released) + ' · ' + h.release_note) : state.permissions.roles ? `<form data-op="release" data-id="${h.id}">${area('detail', 'Release authority and reason')}${submit('Release hold')}</form>` : 'Active'}</article>`,
          )
          .join('') +
        '<h2>Independent backup</h2>' +
        text('Last logged check · ' + when(overview.backup)) +
        text(
          'Run the encrypted backup on the approved archive host and test recovery. Logging a check here does not create a backup.',
        ) +
        proofForm('Backup verification') +
        audit(),
    );
  }

  function card(m) {
    const late = Date.parse(m.posted_at || Date.now()) > Date.parse(m.deadline);
    const papers = Date.parse(m.papers_due) < Date.now();
    return `<article><small>${esc(m.state)} · ${esc(m.kind)} · v${m.version}</small><h3>${esc(m.title)}</h3>
  <strong>${when(m.meeting)}</strong>${text(m.venue)}${text(m.agenda)}${docs(m.attachments)}
  ${m.posted_at ? text('First posted ' + when(m.posted_at) + ' · Last change ' + when(m.revised_at)) : ''}
  ${
    board
      ? text(
          'Notice due ' +
            when(m.deadline) +
            ' · Materials due ' +
            when(m.papers_due),
        ) +
        (m.state !== 'Cancelled' && late
          ? warn(
              'Notice deadline missed. Review with counsel before proceeding.',
            )
          : '') +
        (m.state === 'Posted' &&
        Date.parse(m.revised_at) > Date.parse(m.deadline) &&
        !late
          ? warn('Revised after notice deadline. Review changes.')
          : '') +
        (m.state !== 'Cancelled' &&
        papers &&
        (!m.attachments.length ||
          Date.parse(m.revised_at) > Date.parse(m.papers_due))
          ? warn('Check required materials and publication times.')
          : '') +
        b('open', 'Manage & document delivery', m.id)
      : ''
  }</article>`;
  }
  function notice(m = {}) {
    show(
      back() +
        heading(m.id ? 'Manage notice' : 'New notice') +
        (m.id ? card(m) : '') +
        (m.state === 'Cancelled'
          ? ''
          : `<form data-op="meeting">
    ${select('kind', 'Notice procedure', types, m.kind)}
    ${field('title', 'Meeting title', m.title)}${field('meeting', 'Meeting time · Eastern', m.meeting ? local(m.meeting) : '', 'datetime-local')}
    <p id="cutoff" role="status"></p>${field('venue', 'Location and access', m.venue)}
    ${area('agenda', 'Full agenda, purpose and any assessment details', m.agenda)}
    <details><summary>Published attachments (${files.filter((f) => f.published).length} available)</summary>
    ${files
      .filter((f) => f.published)
      .map(
        (f) =>
          `<label class="confirm"><input type="checkbox" name="attachments" value="${f.id}" ${m.attachments?.includes(f.id) ? 'checked' : ''}>${esc(f.filename)}</label>`,
      )
      .join('')}
    <p>Review and publish files under Official records first.</p></details>
    ${check('checked', 'I reviewed the agenda, attachments, redactions and applicable bylaws. Posting here does not deliver individual notices.', false)}
    ${submit(m.posted_at ? 'Post revision' : 'Post now', 'state', 'Posted')}
    ${m.posted_at ? submit('Cancel meeting', 'state', 'Cancelled') : submit('Save draft', 'state', 'Draft')}</form>`) +
        (m.id
          ? proofForm() +
            b('affidavit', 'Download affidavit template') +
            audit()
          : ''),
    );
    const form = root.querySelector('[data-op="meeting"]');
    if (!form) return;
    function preview() {
      const time = form.elements.meeting.value;
      if (!time) return;
      const kind = form.elements.kind.value;
      const date = new Date(time + 'Z');
      const before = (days) =>
        new Date(+date - days * 86400000).toISOString().slice(0, 16);
      const due = before(
        kind === 'Board posting' ? 2 : kind === 'Board delivery' ? 7 : 14,
      );
      const papers = kind === 'Membership' ? before(7) : due;
      const label = root.querySelector('#cutoff');
      label.className = due <= local(Date.now()) ? 'warning' : '';
      label.textContent =
        (label.className ? 'Deadline reached or past. ' : '') +
        'Planning targets in Eastern time · Notice ' +
        due.replace('T', ' ') +
        ' · Materials ' +
        papers.replace('T', ' ') +
        '. Confirm any earlier requirements. Board posting requires 48 actual hours.';
    }
    form.oninput = preview;
    preview();
  }
  function newRequest(external) {
    show(
      back() +
        heading(
          external ? 'Log external request' : 'Request official records',
        ) +
        `<form data-op="request">
   ${external ? select('kind', 'Received by', ['Mail', 'Certified mail', 'Email', 'Hand delivery', 'Subpoena']) + field('received', 'Received on', today, 'date') + field('unit', 'Parcel and requester or agency') : '<input type="hidden" name="kind" value="Portal">' + select('unit', 'My parcel', state.units)}
   ${area('description', 'Records requested and preferred access method. No reason required.')}
   ${submit(external ? 'Log request' : 'Submit request')}</form>`,
    );
  }
  function request(r) {
    show(
      back() +
        heading('Records request') +
        text(r.unit + ' · ' + r.channel + ' · ' + r.state) +
        text(r.description) +
        text(
          'Received ' +
            r.received +
            ' · Target ' +
            r.due +
            ' · Updated ' +
            when(r.updated_at),
        ) +
        (board
          ? `<form data-op="respond">${field('assigned', 'Assigned to', r.assigned, 'text', '')}
   ${field('due', 'Earlier deadline if applicable', r.due, 'date', 'required max="' + r.due + '"')}
   ${select('state', 'Status', ['Received', 'In review', 'Inspection scheduled', 'Fulfilled', 'Reopened'], r.state)}
   ${area('response', r.online ? 'Status note visible to requester' : 'Response and external delivery record', r.response, '')}
   ${submit('Save status')}</form>` +
            (r.online ? proofForm('Private response') : '') +
            audit()
          : text(r.response) + proofs()),
    );
  }
  async function open(id) {
    history = await api('history', { id });
    if (page === 'Records requests') {
      target = requests.find((x) => x.id === id);
      request(target);
    } else if (page === 'Notices') {
      target = meetings.find((x) => x.id === id);
      notice(target);
    } else {
      target = find(id);
      review(target);
    }
  }
  function writeReport() {
    const lines = [
      'Barrier Dunes HOA',
      'Board record · keep private',
      when(Date.now()),
      JSON.stringify(target, null, 2),
      ...(history.events || []).map((e) => JSON.stringify(e, null, 2)),
      ...(history.proof || []).map((e) => JSON.stringify(e, null, 2)),
    ];
    saveFile('association-history.txt', lines.join('\n\n'));
  }
  function affidavit() {
    saveFile(
      'notice-affidavit.txt',
      [
        'Barrier Dunes Homeowners Association, Inc.',
        'Affidavit of notice · draft for legal review',
        'State of Florida, County of __________',
        'I, ____________________, being duly sworn, state from personal knowledge that I provided the following notice.',
        target.title,
        when(target.meeting),
        target.venue,
        'Notice version ' + target.version,
        target.agenda,
        'Materials: ' +
          target.attachments.map((id) => find(id)?.filename || id).join(', '),
        'Recipients and exceptions (attach roster): ____________________',
        'Methods, dates, times, addresses and posting locations: ____________________',
        'Evidence attached: ____________________',
        'Signature and date: ____________________',
        'Sworn or affirmed before me on __________ by __________ via __________.',
        'Identification / personal knowledge: __________',
        'Notary signature, commission and seal: __________',
        'Confirm required wording and execution with counsel. File the executed affidavit with official records.',
      ].join('\n\n'),
    );
  }
  root.onclick = (event) => {
    const button = event.target.closest('[data-panel]');
    if (!button) return;
    const { panel: action, value } = button.dataset;
    run(async () => {
      if (action === 'queue') return queue();
      if (action === 'decision') return decide(value);
      if (action === 'category') {
        section=value;
        filter='';
        home();
        return;
      }
      if (action === 'back') {
        home();
        root.scrollIntoView();
        return;
      }
      if (action === 'more') {
        limit += 35;
        return rows();
      }
      if (action === 'new' || action === 'external') {
        target = null;
        return page === 'Notices'
          ? notice()
          : newRequest(action === 'external');
      }
      if (action === 'download') return verifiedDownload(client, find(value));
      if (action === 'open') return open(value);
      if (action === 'holds') {
        target = null;
        history = await api('history', {
          id: '00000000-0000-0000-0000-000000000000',
        });
        return preservation();
      }
      if (action === 'match') {
        target = null;
        inventory = (await rpc('bd_library', { op: 'inventory', p: {} })) || [];
        return reconcile();
      }
      if (action === 'inventory')
        return saveFile(
          'unmatched.json',
          JSON.stringify(
            {
              inventory: inventory.filter((x) => !x.digest),
              library: files.filter((x) => x.inventory_id == null),
            },
            null,
            2,
          ),
          'application/json',
        );
      if (action === 'link') {
        const [id, n] = value.split(':');
        if (!confirm('Verified this exact inventory match?')) return;
        await api('match', { id, version: find(id).version, inventory: n });
        await load();
        inventory = (await rpc('bd_library', { op: 'inventory', p: {} })) || [];
        return reconcile();
      }
      if (action === 'export') return writeReport();
      if (action === 'affidavit') return affidavit();
      if (action === 'pdf') {
        const base64 = await api('pdf', { id: value });
        saveFile(
          'record-' + value + '.pdf',
          Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
          'application/pdf',
        );
      }
    });
  };
  root.onsubmit = (event) => {
    event.preventDefault();
    const form = event.target;
    const op = form.dataset.op;
    const raw = new FormData(form);
    const p = Object.fromEntries(raw);
    if (event.submitter?.name) p[event.submitter.name] = event.submitter.value;
    if (target) {
      p.id = target.id;
      p.version = target.version;
    }
    if (form.dataset.id) p.id = form.dataset.id;
    if (op === 'meeting') {
      p.attachments = raw.getAll('attachments');
      if (!p.state) return;
    }
    if (op === 'review') {
      if (!p.intent) return;
      p.publish = p.intent === 'publish';
      if (!p.publish && p.classification === 'Owner')
        p.classification = 'Board';
      p.expires ||= null;
      p.retain ||= null;
    }
    if (
      (p.publish ||
        p.state === 'Posted' ||
        p.state === 'Cancelled' ||
        op === 'release' ||
        p.kind === 'Private response') &&
      !confirm(
        p.state === 'Cancelled'
          ? 'Cancel this meeting for owners?'
          : op === 'release'
            ? 'Release this hold?'
            : p.kind === 'Private response'
              ? 'Deliver this private response?'
              : 'Publish this update to all owners?',
      )
    )
      return;
    run(async () => {
      if (op==='decision') {
        if (!p.state) return;
        if (p.state==='Approved' && !p.checked) throw Error('Confirm verification before approving.');
        await boardApi('decide',p);
        await refreshReviews();
        queue();
        message('Decision recorded privately. No documents published.');
        return;
      }
      if (p.pdf?.size) {
        if (p.pdf.size > 5242880) throw Error('Use a PDF up to 5 MB.');
        const bytes = new Uint8Array(await p.pdf.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192)
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        p.pdf = btoa(binary);
      } else delete p.pdf;
      if (op === 'manual') {
        await api('match', {
          id: p.file,
          version: find(p.file).version,
          inventory: p.inventory,
          reason: p.reason,
        });
      } else await api(op, p);
      await load();
      root.scrollIntoView({ block: 'start' });
      message(
        op === 'request'
          ? 'Request received. Check Records requests for updates.'
          : 'Saved. No email sent.',
      );
    });
  };
  root.innerHTML = '<p role="status">Loading…</p>';
  run(load);
}
