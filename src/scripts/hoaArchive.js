const sections = {
  service: 'Service history',
  announcements: 'Announcements',
  discussions: 'Homeowner forum',
  files: 'File inventory',
  contacts: 'Unit contacts',
  directory: 'Directory export',
  suppression: 'Email exclusions'
};
const labels = {
  contacts: ['Unit','Name','Groups','Additional field','Email','Phone numbers'],
  directory: ['Unit','Name and address','Groups','Username and phone','Mailing address'],
  files: ['File','Size (MB)','','','Format','','Uploaded'],
  suppression: ['Units','Name','Email','Date','Status','Reason']
};

export function archiveView(client, root, escape) {
  let page = 0;
  let version = 0;
  let items = [];
  const select = root.querySelector('#archive-section');
  const filter = root.querySelector('#archive-filter');
  const search = root.querySelector('#archive-query');
  const results = root.querySelector('#archive-results');
  const hint = root.querySelector('#archive-hint');
  const hints = {
    announcements:'Filter by posting year. Previews link to the original notice.',
    discussions:'Filter by year of the last post. Open a thread to see its archived messages.',
    service:'Historical service requests. Use the status filter to find open work.',
    files:'File names, upload details and verification status for migrated originals.',
    contacts:'People listed for each unit. A person can appear under several units.',
    directory:'Original directory rows. Blank unit fields are preserved.',
    suppression:'Unsubscribed addresses and failed deliveries.'
  };
  const sectionOptions = Object.entries(sections).map(([key,label]) =>
    new Option(label,key));
  select.replaceChildren(...sectionOptions);

  function formatRecord(rows, id) {
    const notice = select.value === 'announcements';
    if (notice || select.value === 'discussions') {
      const path = notice ? 'announcement/detail' : 'spa/forum/view-topic';
      const source = 'https://app.condocontrol.com/' + path + '/' + Number(id);
      const link = '<a target="_blank" rel="noopener noreferrer" href="' + source + '">Open in Condo Control ↗</a>';
      if (notice) {
        const [date, author, body, complete] = rows;
        const metadata = [date, author].filter(Boolean).map(escape).join(' · ');
        return '<p>' + metadata + '</p>' +
          (complete ? '' : '<strong>Preview only</strong>') +
          '<p>' + escape(body) + '</p>' + link;
      }
      const [last, total, posts] = rows;
      const count = posts.length === 0 ? 'Index only' : posts.length + ' of ' + total + ' messages archived';
      const messages = posts.map(([author, posted, body]) =>
        '<section class="archived-message"><strong>' + escape(author) + '</strong>' +
        '<div>' + escape(posted) + '</div><p>' + escape(body) + '</p></section>'
      ).join('');
      return '<p>Last post · ' + escape(last) + '</p><strong>' + count + '</strong>' + messages + link;
    }
    if (select.value === 'service') {
      return rows.map(row => {
        const cells = row.filter(cell => cell && String(cell).trim());
        return cells.length ? '<p>'+cells.map(escape).join(' · ')+'</p>' : '';
      }).join('');
    }
    return rows.map((value,index) => value
      ? '<p><b>'+escape(labels[select.value][index] || 'Additional field')+'</b><br>'+escape(value)+'</p>'
      : '').join('');
  }

  function formatVerifiedOriginals(originals = []) {
    if (!originals.length) return '';
    const size = new Intl.NumberFormat(undefined, {maximumFractionDigits: 1});
    const files = originals.map(file =>
      '<li>' + escape(file.title) + '.' + escape(file.extension) + ' · ' +
      size.format(file.bytes / 1024) + ' KB</li>'
    ).join('');
    return '<section class="archived-message"><strong>Verified originals in restricted storage</strong><ul>' + files + '</ul></section>';
  }

  async function load(resetFilter = false) {
    const request = ++version;
    const section = select.value;
    hint.textContent = hints[section];
    const history = section === 'announcements' || section === 'discussions';
    root.querySelector('#filter-label').textContent = history ? 'Year' : 'Filter';
    root.querySelector('#query-label').textContent = history ? 'Search titles and archived text' : 'Find by name, title, unit or number';
    if (resetFilter) {
      filter.replaceChildren(new Option('All',''));
      search.value = '';
    }
    const selected = filter.value;
    results.textContent = 'Loading records…';
    try {
      const {data,error} = await client.rpc('bd_archive',{
        section, query_text: search.value.trim(), filter_label: selected, page_number: page
      });
      if (!root.isConnected || request !== version) return;
      if (error) throw error;
      filter.replaceChildren(new Option('All',''),...(data.labels || []).map(label => new Option(label,label)));
      filter.value = selected;
      items = data.items;
      if (!data.total) {
        results.textContent = 'No matches. Try a different filter or search term.';
        return;
      }
      const first = page*25+1;
      const last = page*25+items.length;
      const rows = items.map((row,index) => {
        const info = [row.unit_code,row.label,row.coverage].filter(Boolean).map(escape).join(' · ');
        return `<details><summary><span>${escape(row.title || 'Untitled')}</span>
          <small>#${row.source_id} · ${info}</small></summary><div data-index="${index}"></div></details>`;
      });
      results.innerHTML = `<div class="line"><span>${first}–${last} of ${data.total}</span>
        <div><button data-step="-1" ${page===0?'disabled':''}>Previous</button>
        <button data-step="1" ${last>=data.total?'disabled':''}>Next</button></div></div>` + rows.join('');
    } catch {
      if (request===version) results.textContent='Unable to load records. Try Search again.';
    }
  }

  root.querySelector('form').onsubmit = event => {
    event.preventDefault();
    event.stopPropagation();
    page=0;
    load();
  };
  select.onchange = () => { page=0; load(true); };
  filter.onchange = () => { page=0; load(); };
  results.onclick = event => {
    const step = event.target.dataset.step;
    if (step) { page+=Number(step); load(); }
  };
  results.addEventListener('toggle',async event=>{
    if (!event.target.open) return;
    const box=event.target.querySelector('[data-index]');
    if (!box || box.dataset.loaded) return;
    const record = items[Number(box.dataset.index)];
    box.textContent='Loading details…';
    try {
      const {data,error}=await client.rpc('bd_archive',{section:select.value,record_id:record.source_id});
      if (!box.isConnected) return;
      if (error || !data) throw error;
      box.innerHTML=formatRecord(data.rows,record.source_id)+formatVerifiedOriginals(data.verified_originals);
      box.dataset.loaded='yes';
    } catch {
      box.textContent='Close and reopen this record to retry.';
    }
  },true);
  load(true);
}

export const archiveMarkup = `<section id="archive-view">
  <h1>Condo Control archive</h1>
  <form>
    <label>Records<select id="archive-section"></select></label>
    <label><span id="filter-label">Filter</span><select id="archive-filter"></select></label>
    <label><span id="query-label">Find by name, title, unit or number</span><input id="archive-query" type="search" maxlength="150"></label>
    <button class="primary">Search</button>
  </form>
  <p id="archive-hint"></p>
  <div id="archive-results" aria-live="polite"></div>
</section>`;
