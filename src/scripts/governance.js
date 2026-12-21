import { panelControls } from './workflows.js';
import { downloadRows, easternToday } from './operations.js';

const stamp = (t) =>
  new Date(t).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    dateStyle: 'medium',
    timeStyle: 'short',
  }) + ' ET';
const add = (day, n) =>
  new Date(Date.parse(day + 'T12:00Z') + n * 86400000)
    .toISOString()
    .slice(0, 10);
export function calendar(d) {
  const entries = [];
  const line = (task, due, done) =>
    entries.push({
      item: d.label,
      task,
      due,
      completed: done || '',
      status: done
        ? done > due
          ? 'Recorded late'
          : 'Recorded'
        : due < easternToday()
          ? 'Overdue'
          : due <= add(easternToday(), 30)
            ? 'Due soon'
            : 'Upcoming',
    });
  if (d.kind === 'Director') {
    line('Submit education certificate', add(d.base, 90), d.delivered);
    if (d.completed)
      line(
        'Renew education',
        String(Number(d.completed.slice(0, 4)) + 4) + d.completed.slice(4),
      );
    line(
      'Annual education · ' + (d.hours || 0) + ' of 4 hours',
      d.year_end,
      null,
    );
    if (Number(d.hours) >= 4) entries.at(-1).status = 'Hours logged';
    if (!d.completed && d.delivered) entries[0].status = 'Check training date';
  } else if (d.kind === 'Financial report') {
    line('Prepare or contract', add(d.base, 90), d.prepared || d.completed);
    line(
      'Send report or availability notice',
      d.completed
        ? [add(d.completed, 21), add(d.base, 120)].sort()[0]
        : add(d.base, 120),
      d.delivered,
    );
  } else line('Annual task', d.base, d.completed);
  return entries;
}
export function governancePanel(root, client, esc, board, message) {
  const {
    run,
    button: b,
    rpc,
  } = panelControls(root, client, esc, null, message);
  const api = (op, p = {}) => rpc('bd_governance', { op, p });
  const text = (t) => `<p>${esc(t)}</p>`;
  const field = (name, label, type = 'text', value = '', extra = 'required') =>
    `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`;
  const save = (label) =>
    `<button type="submit" class="primary">${label}</button>`;
  let data, schedule, editing;
  async function refresh() {
    data = await api(board ? 'overview' : 'mine');
    if (!root.isConnected) return;
    if (board) dashboard();
    else owner();
  }
  function owner() {
    root.innerHTML =
      `<h1>Delivery &amp; voting</h1>${text(data.units.join(' · '))}
 <p>Paper notices remain available. Community updates and Phone Book settings are managed separately in Account.</p>` +
      ['Notice', 'Voting']
        .map((purpose) => {
          const active = data.enabled.includes(purpose);
          const action = active ? 'Withdraw consent' : 'Give consent';
          return `<article><small>${active ? 'Consented' : 'No active consent'}</small><h3>${purpose === 'Notice' ? 'Official notices by email' : 'Online voting'}</h3>
 ${purpose === 'Notice' ? text(data.email || 'Verify your sign-in email before opting in.') : text('Check the board resolution and election instructions before opting in.')}
 ${text(data.terms[purpose])}
 <details><summary>${action}</summary><form data-task="choose" data-purpose="${purpose}">
 ${field('signature', 'Electronic signature · type your full name', 'text', '', 'required maxlength="160"')}
 <label class="check"><input type="checkbox" name="agree" value="yes" required>${active ? 'I withdraw my ' + purpose + ' consent.' : 'I agree to the statement above and sign electronically.'}</label>
 ${save(action)}</form></details></article>`;
        })
        .join('') +
      `<article><h3>Voting device check</h3><p>Test this device’s connection to the voting database without casting a vote.</p>${b('check', 'Test this device')}<p role="status" id="network-check"></p></article>
 <h2>Voting receipts</h2>${(data.receipts || []).map((r) => `<article>${text(r.meeting + ' · ' + r.unit)}${text(stamp(r.recorded))}${text(r.receipt)}</article>`).join('') || text('No ballots recorded.')}
 <details><summary>Consent history</summary>${(data.history || []).map((c) => text(stamp(c.stamp) + ' · ' + c.signature + ' · ' + c.wording)).join('') || text('No signed choices yet.')}</details>
 <button data-do="page" data-value="Home">Return to dashboard</button>`;
  }
  function dashboard() {
    const routes = data.routes || [],
      due = data.duties || [],
      meetings = data.meetings || [],
      mail = data.mail || [];
    const count = (key) => routes.filter((r) => r.channel === key).length;
    schedule = due
      .flatMap(calendar)
      .concat(
        meetings
          .filter((m) => m.state !== 'Cancelled')
          .map((m) => ({
            item: m.title,
            task: 'Notice · ' + m.state,
            due: new Date(m.deadline).toLocaleDateString('sv-SE', {
              timeZone: 'America/New_York',
            }),
            completed: '',
            status:
              m.state === 'Posted'
                ? 'Check evidence'
                : Date.parse(m.deadline) < Date.now()
                  ? 'Overdue'
                  : 'Pending',
          })),
      )
      .sort((a, b) => a.due.localeCompare(b.due));
    root.innerHTML = `<div class="line"><h1>Compliance</h1>${b('audit', 'Export audit history')}</div>
 <article><small>Official notices · Email ${esc(data.mode)}</small><h3>${count('Email')} electronic · ${count('Mail')} paper · ${count('Follow up')} follow-up</h3>
 ${text(routes.length + ' owner records across ' + new Set(routes.map((r) => r.unit)).size + ' parcels. Counts include co-owners and repeated owners.')}
 ${text(routes.filter((r) => r.channel !== 'Email' && !r.mailing?.trim()).length + ' paper or follow-up rows need address verification. Check addresses against the official roster before mailing.')}
 ${['Email', 'Mail', 'Follow up'].map((k) => (count(k) ? b('export', k + ' CSV', k) : '')).join('')}
 <details><summary>Recipients and exceptions</summary><label>Search owner or unit<input id="route-filter" type="search"></label><div id="route-list"></div></details>
 <p>Keep exports private. Verify recipient changes before use. Record physical posting and individual delivery under Notices.</p></article>
 <h2>Meeting delivery</h2>${
   meetings
     .filter((m) => m.state === 'Posted')
     .map(
       (
         m,
       ) => `<article><h3>${esc(m.title)}</h3>${text(stamp(m.meeting) + ' · version ' + m.version)}
 ${data.mode === 'live' && count('Email') ? b('queue', 'Review email send', m.id) : text('Official email dispatch unavailable.')}
 ${text(mail.filter((j) => j.meeting === m.id && j.revision === m.version && j.feedback === 'Delivery').length + ' confirmed deliveries for this version')}</article>`,
     )
     .join('') || text('No upcoming published meetings.')
 }
 ${mail.length ? b('mail', 'Export delivery log') : ''}
 <details><summary>Failed, bounced or uncertain delivery</summary>${
   mail
     .filter(
       (r) =>
         ['failed', 'unknown', 'skipped'].includes(r.state) ||
         ['Bounce', 'Complaint', 'Reject'].includes(r.feedback),
     )
     .map((r) =>
       text(
         stamp(r.updated) +
           ' · ' +
           routes
             .filter((x) => x.account === r.recipient)
             .map((x) => x.name + ' ' + x.unit)
             .join(', ') +
           ' · ' +
           (r.feedback || r.reason || r.state),
       ),
     )
     .join('') || text('No exceptions logged.')
 }</details>
 <h2>Annual calendar</h2>
 ${['Director', 'Financial report', 'Annual task'].map((k) => b('new', 'Add ' + k.toLowerCase(), k)).join('')}
 ${schedule.length ? b('calendar', 'Calendar CSV') : ''}
 <p>Planning dates use statutory defaults. Confirm bylaws, reporting dates and the applicable continuing education period. Use Annual task for additional or earlier deadlines.</p>
 ${schedule.map((t) => `<article><small>${esc(t.due)} · ${esc(t.status)}</small><h3>${esc(t.item)}</h3>${text(t.task)}</article>`).join('') || text('Add the fiscal year and director terms to begin.')}
 <h2>Tracking records</h2>${due.map((d) => `<article>${text(d.kind + ' · ' + d.label + ' · ' + d.base)}${text(d.notes)}${b('edit', 'Update', d.id)}</article>`).join('')}
 <h2>Election readiness</h2>${text(routes.filter((r) => r.voter && r.voting).length + ' voter records with consent · ' + routes.filter((r) => r.voter && r.device_checked).length + ' with a logged connection test')}
 <p>Confirm the resolution, notice affidavit, proxy terms, quorum, offline voting and secret ballot procedures before separate election clearance. A connection check does not establish voting eligibility.</p>
 ${(data.elections || []).map((e) => text(e.title + ' · ' + stamp(e.closes) + ' · ' + (e.cleared ? 'Cleared' : 'Locked'))).join('') || text('No formal elections scheduled.')}`;
    const filter = root.querySelector('#route-filter');
    filter.oninput = () => {
      root.querySelector('#route-list').innerHTML = routes
        .filter((r) =>
          (r.name + ' ' + r.unit)
            .toLowerCase()
            .includes(filter.value.trim().toLowerCase()),
        )
        .map(
          (r) =>
            text(
              r.unit +
                ' · ' +
                r.name +
                ' · ' +
                r.channel +
                (r.registered ? '' : ' · Unregistered') +
                (r.channel !== 'Email' && !r.mailing?.trim()
                  ? ' · Verify address'
                  : ''),
            ) + b('postal', 'Verify mailing address', r.id),
        )
        .join('');
    };
    filter.oninput();
  }
  function edit(d) {
    editing = d;
    const dir = d.kind === 'Director',
      fin = d.kind === 'Financial report';
    root.innerHTML = `<h1>${esc(d.kind)}</h1><form data-task="duty">
 ${field('label', dir ? 'Director name' : fin ? 'Report or fiscal year' : 'Task', 'text', d.label, 'required maxlength="160"')}
 ${field('base', dir ? 'Election or appointment' : fin ? 'Fiscal year end' : 'Due date', 'date', d.base)}
 ${fin ? field('prepared', 'Report prepared or contracted', 'date', d.prepared, '') : ''}
 ${field('completed', dir ? 'Training completed' : fin ? 'Final report received or completed' : 'Completed on', 'date', d.completed, '')}
 ${dir || fin ? field('delivered', dir ? 'Certificate submitted' : 'Report or notice distributed', 'date', d.delivered, '') : ''}
 ${dir ? field('year_end', 'Annual education period ending', 'date', d.year_end) + field('hours', 'Continuing education hours', 'number', d.hours, 'min="0" max="500" step="0.25"') : ''}
 <label>Evidence reference and notes<textarea name="notes" maxlength="1500">${esc(d.notes)}</textarea></label>
 <p>Upload required documents separately in Library and review owner access under Official records.</p>
 ${save('Save record')}${b('back', 'Cancel')}</form>`;
    root.scrollIntoView();
  }
  root.onclick = (e) => {
    const el = e.target.closest('[data-panel]');
    if (!el) return;
    const { panel: a, value: v } = el.dataset;
    run(async () => {
      if (a === 'check') {
        const challenge = crypto.randomUUID(),
          result = await api('check', { challenge });
        if (result.echo !== challenge) throw Error('Device check failed.');
        root.querySelector('#network-check').textContent =
          'Connection confirmed · ' + stamp(result.checked);
      }
      if (a === 'postal') {
        const r = data.routes.find((row) => row.id === v);
        const address = prompt(
          'Verify the official mailing address for ' +
            r.name +
            ' · ' +
            r.unit +
            '. Clear to flag for review. Owner suggestion: ' +
            (r.proposed || 'None'),
          r.mailing || '',
        );
        if (address === null) return;
        await api('postal', { id: r.id, name: r.name, unit: r.unit, address });
        await refresh();
        message('Address record updated. No mail sent.');
      }
      if (a === 'new') edit({ kind: v });
      if (a === 'edit') edit(data.duties.find((d) => d.id === v));
      if (a === 'back') dashboard();
      if (a === 'export') {
        const rows = await api('overview');
        downloadRows(
          v,
          rows.routes
            .filter((r) => r.channel === v)
            .map((r) => ({
              unit: r.unit,
              owner: r.name,
              route: r.channel,
              destination:
                v === 'Email'
                  ? r.address
                  : r.mailing?.trim() || 'VERIFY ADDRESS',
              registered: r.registered,
            })),
        );
      }
      if (a === 'calendar') downloadRows('calendar', schedule);
      if (a === 'mail')
        downloadRows(
          'delivery',
          data.mail.map((j) => ({
            ...j,
            units: data.routes
              .filter((r) => r.account === j.recipient)
              .map((r) => r.unit)
              .join(', '),
          })),
        );
      if (a === 'audit') {
        const rows = await api('audit');
        if (!rows.length) return message('No governance activity yet.');
        downloadRows(
          'audit',
          rows.map((r) => ({ ...r, snapshot: JSON.stringify(r.snapshot) })),
        );
      }
      if (a === 'queue') {
        const m = data.meetings.find((m) => m.id === v);
        if (
          confirm(
            'Send ' +
              m.title +
              ' version ' +
              m.version +
              ' to all currently eligible email recipients? Paper delivery remains separate.',
          )
        ) {
          const n = await api('queue', {
            id: v,
            version: m.version,
            confirm: 'send',
          });
          await refresh();
          message(n + ' email jobs queued.');
        }
      }
    });
  };
  root.onsubmit = (e) => {
    e.preventDefault();
    const f = e.target,
      p = Object.fromEntries(new FormData(f));
    run(async () => {
      if (f.dataset.task === 'choose') {
        const purpose = f.dataset.purpose;
        await api('choose', {
          ...p,
          purpose,
          enabled: !data.enabled.includes(purpose),
          wording: data.terms[purpose],
          units: data.units,
          email: data.email,
        });
      } else {
        for (const key of [
          'hours',
          'year_end',
          'prepared',
          'completed',
          'delivered',
        ])
          p[key] ||= null;
        await api('duty', {
          ...p,
          kind: editing.kind,
          id: editing.id,
          version: editing.version,
        });
      }
      await refresh();
      message('Saved. No email sent.');
    });
  };
  root.innerHTML = '<p>Loading…</p>';
  run(refresh);
}
