const sections = {
  service: 'Service history',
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
    service:'Historical service requests. Use the status filter to find open work.',
    files:'File names and upload details. Open originals in Condo Control.',
    contacts:'People listed for each unit. A person can appear under several units.',
    directory:'Original directory rows. Blank unit fields are preserved.',
    suppression:'Unsubscribed addresses and failed deliveries.'
  };
  const sectionOptions = Object.entries(sections).map(([key,label]) =>
    new Option(label,key));
  select.replaceChildren(...sectionOptions);

  function formatRecord(rows) {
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

  async function load(resetFilter = false) {
    const request = ++version;
    const section = select.value;
    hint.textContent = hints[section];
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
        const info = [row.unit_code,row.label].filter(Boolean).map(escape).join(' · ');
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
      box.innerHTML=formatRecord(data.rows);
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
    <label>Filter<select id="archive-filter"></select></label>
    <label>Find by name, title, unit or number<input id="archive-query" type="search" maxlength="150"></label>
    <button class="primary">Search</button>
  </form>
  <p id="archive-hint"></p>
  <div id="archive-results" aria-live="polite"></div>
</section>`;
