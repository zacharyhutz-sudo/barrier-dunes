import { overdue } from './operations.js';
function calendarFile(item){
  const utc=ms=>new Date(ms).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
  const clean=value=>String(value||'').replaceAll('\\','\\\\').replace(/\r?\n|\r/g,'\\n').replace(/[,;]/g,'\\$&');
  const start=Date.parse(item.starts_at);
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Barrier Dunes//HOA//EN','BEGIN:VEVENT',
    'UID:'+item.id+'@barrierdunes.org','DTSTAMP:'+utc(Date.now()),'DTSTART:'+utc(start),
    'SUMMARY:'+clean(item.title),'DESCRIPTION:'+clean(item.body),'BEGIN:VALARM','TRIGGER:-PT30M','ACTION:DISPLAY',
    'DESCRIPTION:Upcoming HOA event','END:VALARM','END:VEVENT','END:VCALENDAR',''];
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/calendar;charset=utf-8'}));
  a.download='Barrier-Dunes.ics';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
const documentCategories = ['General','Governing documents','Meeting minutes','Forms','Financial reports'];
const requestKinds = ['Maintenance','Architectural'];
const requestStatuses = ['Open','In progress','Resolved'];
const fileExtensions = {'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
const maxFileSize = 20 * 1024 * 1024;

export function panelControls(root,client,esc,refresh,message) {
  let busy=false;
  const button=(action,label,value='',style='') =>
    `<button type="button" class="${style}" data-panel="${action}" data-value="${esc(value)}">${esc(label)}</button>`;
  const options=(list,selected)=>list.map(value=>
    `<option ${value===selected?'selected':''}>${esc(value)}</option>`).join('');
  async function rpc(name,args){
    const {data,error}=await client.rpc(name,args);
    if(error)throw new Error(error.code==='P0001'?error.message:
      error.code==='23505'?'An active record already exists.':'The portal could not save or load this record.');
    return data;
  }
  async function run(action) {
    if(busy)return;
    busy=true;
    root.inert=true;
    message('');
    try{await action()}
    catch(error){if(root.isConnected)message(error.message||'Try again.')}
    finally{busy=false;root.inert=false}
  }
  async function save(name,args,success){
    const result=await rpc(name,args);
    if(root.isConnected){await refresh();message(success)}
    return result;
  }
  async function upload(bucket,key,file){
    const {error}=await client.storage.from(bucket).upload(key,file);
    if(error)throw new Error('The file could not be uploaded. Choose a supported file up to 20 MB and try again.');
  }
  async function download(bucket,key,name){
    const {data,error}=await client.storage.from(bucket).download(key);
    if(error)throw new Error('File unavailable.');
    if(!root.isConnected)return;
    const url=URL.createObjectURL(data);
    const link=document.createElement('a');
    link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  return {button,options,rpc,run,save,upload,download};
}

export function workflowsPanel(root,client,state,esc,page,refresh,message,selection,remember) {
  const {button,options,rpc,run,save,upload,download}=panelControls(root,client,esc,refresh,message);
  const dateTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'});
  const documents=page==='Library';
  const requestsPage=page==='Requests';
  const entries=state.entries.filter(entry=>entry.kind===(documents?'document':'event'));
  const canEdit=state.board||(!documents&&state.ops);
  const allowedUnits=state.ops?(state.review||[]).map(unit=>unit.code):[...state.units,...(state.rentals||[])];
  let active=null, requestFiles=[], pendingFile=null;
  const heading=(title,actions='')=>`<div class="line"><h1>${title}</h1><div>${actions}</div></div>`;
  const nextRequest=(id,notice)=>{remember(id);return refresh().then(()=>message(notice))};
  const writeRequest=(op,p)=>rpc('bd_request_work',{op,p});

  const libraryCall=(op,p={})=>rpc('bd_library',{op,p});
  const checksum=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  const supported=/\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|heic|rtf|numbers|mov|mp4|txt|csv|webp)$/i;
  let files=[],folder='',term='',count=30;
  async function library(){
    root.oninput=null;
    root.innerHTML=heading('Library')+'<p role="status">Loading files…</p>';
    try{files=await libraryCall('list')||[]}
    catch(err){root.innerHTML=heading('Library')+button('lib-refresh','Retry');throw err}
    if(!root.isConnected)return;
    root.innerHTML=heading('Library',state.board?button('lib-upload','Add files','','primary'):'')+
      '<button type="button" data-do="page" data-value="Official records">Official records</button> <button type="button" data-do="page" data-value="Records requests">Records requests</button><label>Search files and folders<input type="search" id="library-query" value="'+esc(term)+'"></label><div id="library-results"></div>';
    root.querySelector('#library-query').oninput=e=>{term=e.target.value;count=30;paintFiles()};
    paintFiles();
  }
  function paintFiles(){
    const query=term.trim().toLowerCase();
    const groups=new Map(),rows=[];
    for(const f of files){
      if(query){
        if((f.folder+'/'+f.filename).toLowerCase().includes(query))rows.push(f);
      }else if(f.folder===folder)rows.push(f);
      else if(!folder||f.folder.startsWith(folder+'/')){
        const next=f.folder.slice(folder?folder.length+1:0).split('/')[0];
        groups.set(next,(groups.get(next)||0)+1);
      }
    }
    const crumbs=folder?folder.split('/'):[];
    root.querySelector('#library-results').innerHTML=
      '<div class="lib-path">'+button('lib-folder','All files')+(query?' Search results':crumbs.map((part,i)=>' / '+button('lib-folder',part,crumbs.slice(0,i+1).join('/'))).join(''))+'</div>'+
      '<div class="lib-folders">'+Array.from(groups,([name,n])=>button('lib-folder',name+' · '+n,folder?folder+'/'+name:name)).join('')+'</div>'+
      rows.slice(0,count).map((f,i)=>`<article class="lib-file">
        <div><strong>${esc(f.filename)}</strong>
        <div>${query?esc(f.folder)+' · ':''}${Math.ceil(f.bytes/1024).toLocaleString()} KB${f.original_date?' · '+esc(f.original_date):''}</div>
        ${state.board?'<span class="tag">'+(f.published?'All owners':'Board only')+'</span>':''}</div>
        <div>${button('lib-get','Download',f.id)}${state.board?`<button type="button" data-do="page" data-value="Official records" data-filter="${esc(f.id)}">Review access</button>`:''}</div></article>`).join('')+
      (rows.length>count?button('lib-more','Show more'):'')+
      (!groups.size&&!rows.length?'<p class="quiet">No matching documents.</p>':'')+
      (!folder&&!query&&entries.length?button('legacy','Earlier PDF records'):'');
  }
  function addFiles(){
    root.innerHTML=heading('Add files',button('lib-refresh','Cancel'))+
      `<form data-workflow="library"><label>Destination folder<input name="folder" maxlength="500" value="${esc(folder||'General')}" required></label>
      <label>Files · up to 50 MB each<input type="file" multiple name="uploads"></label>
      <label>Or choose an exported folder<input type="file" webkitdirectory multiple name="tree"></label>
      <label><input type="checkbox" name="migration" style="display:inline;width:auto"> Match Condo Control File Library inventory</label>
      <p>Files start as board only. Subfolders are preserved. You can rerun the same import to retry failed files.</p>
      <button class="primary">Upload files</button><p role="status"></p><div id="lib-report"></div></form>`;
  }
  async function importFiles(form){
    const inputs=form.elements;
    const dest=inputs.folder.value.trim().split('/').map(x=>x.trim()).filter(Boolean).join('/');
    const queue=[...inputs.uploads.files,...inputs.tree.files];
    if(!dest||!queue.length)throw new Error('Choose a destination and at least one file.');
    const status=form.querySelector('[role=status]'),report=form.querySelector('#lib-report');
    let done=0,skipped=0;
    const failures=[],results=[];
    const inventory=inputs.migration.checked?await libraryCall('inventory'):[];
    const counts=new Map();
    for(const file of queue){
      const name=file.name.toLowerCase();
      counts.set(name,(counts.get(name)||0)+1);
    }
    const known=new Set(files.map(f=>JSON.stringify([f.folder,f.filename,f.digest])));
    const stored=new Set(files.filter(f=>!f.pilot).map(f=>f.digest));
    for(const file of queue){
      if(!root.isConnected)return;
      status.textContent='Checking '+(done+1)+' of '+queue.length;
      const path=file.webkitRelativePath||file.name;
      const row={path,status:'failed'};
      results.push(row);
      try{
        if(!supported.test(file.name)||!file.size||file.size>52428800)throw new Error('Unsupported type, empty or over 50 MB');
        const folder=[dest,...path.split('/').slice(0,-1)].join('/');
        const digest=await checksum(file),key=JSON.stringify([folder,file.name,digest]);
        row.digest=digest;
        const name=file.name.toLowerCase();
        const matches=inventory.filter(i=>i.name?.toLowerCase()===name);
        const hit=counts.get(name)===1&&matches.length===1&&matches.find(i=>!Number(i.mb)||[1000000,1048576].some(scale=>Math.abs(file.size/scale-Number(i.mb))<=.011));
        if(hit)row.inventory_id=hit.id;
        if(known.has(key)||hit?.digest===digest){row.status='Already present';skipped++;continue}
        if(hit?.digest)throw new Error('Inventory record has different content');
        if(inputs.migration.checked&&!hit&&files.some(f=>f.digest===digest))throw new Error('Existing content, verify inventory match');
        const bucket=client.storage.from('bd-library');
        if(!stored.has(digest)){
          const {error}=await bucket.upload(digest,file.slice(0,file.size,'application/octet-stream'),{contentType:'application/octet-stream',upsert:false});
          if(error&&!/duplicate|already exists/i.test(error.message))throw new Error('Upload failed');
          const {data}=await bucket.download(digest);
          if(!data||await checksum(data)!==digest)throw new Error('Verification failed');
          stored.add(digest);
        }
        await libraryCall('register',{folder,inventory_id:hit?.id,filename:file.name,bytes:file.size,digest,date:new Date(file.lastModified).toISOString().slice(0,10)});
        row.status=inputs.migration.checked&&!hit?'Staged for review':'Added';
        known.add(key);
      }catch(err){row.detail=err.message;failures.push(path+' — '+err.message)}
      finally{done++}
    }
    status.textContent=(done-skipped-failures.length)+' added · '+skipped+' skipped · '+failures.length+' failed';
    report.innerHTML=button('lib-refresh','Return to Library')+failures.map(s=>'<p>'+esc(s)+'</p>').join('');
    const exportReport=document.createElement('button');
    exportReport.type='button';exportReport.textContent='Download report';
    exportReport.onclick=()=>{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify(results,null,2)],{type:'application/json'}));
      a.download='library-import.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    };
    report.append(exportReport);
    inputs.uploads.value='';inputs.tree.value='';
  }

  function resources() {
    active=null;
    pendingFile=null;
    const visible=canEdit?entries:entries.filter(entry=>!entry.archived);
    root.innerHTML=heading(documents?'Library':'Events',canEdit?button('resource-new',documents?'Upload PDF':'New event','','primary'):'')+
      `<div class="property-tools"><label>Search<input id="workflow-search" type="search"></label>
      ${documents?`<label>Category<select id="document-category">${options(['All categories',...documentCategories])}</select></label>`:''}
      ${canEdit?'<label>Show<select id="resource-view"><option>Current</option><option>Archived</option></select></label>':''}</div>
      <div id="workflow-list"></div>`;
    const paint=()=>{
      const query=root.querySelector('#workflow-search').value.trim().toLowerCase();
      const category=root.querySelector('#document-category')?.value||'All categories';
      const archived=root.querySelector('#resource-view')?.value==='Archived';
      const list=visible.filter(e=>Boolean(e.archived)===archived &&
        (category==='All categories'||(e.category||'General')===category) &&
        (e.title+' '+e.body).toLowerCase().includes(query));
      if(!documents)list.sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
      root.querySelector('#workflow-list').innerHTML=list.map(e=>`<article>
        <div class="line"><small>${documents?esc(e.category||'General'):dateTime.format(new Date(e.starts_at))+' ET'}</small>
        ${canEdit?`<span class="tag">${esc(e.audience==='owners'?'Owners':e.audience==='draft'?'Draft':'Board only')}</span>`:''}</div>
        <h3>${esc(e.title)}</h3><p>${esc(e.body)}</p>
        ${documents?button('pdf','Download PDF',e.id):button('ics','Add to calendar',e.id)}
        ${canEdit&&(!documents||e.audience!=='owners')?button('resource-edit','Edit',e.id):''}
        </article>`).join('')||`<p class="quiet">${documents?'No matching documents.':'No matching events.'}</p>`;
    };
    root.oninput=paint;
    paint();
  }

  function resourceForm(item) {
    root.oninput=null;
    active=item;
    pendingFile=null;
    let when='';
    if(item.starts_at){
      const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short',timeStyle:'short'}).format(new Date(item.starts_at));
      when=parts.replace(' ','T');
    }
    root.innerHTML=heading(item.id?'Edit '+(documents?'document':'event'):documents?'Upload a document':'New event',
      button('back','Back'))+
      `<form data-workflow="resource">
        <label>Title<input name="title" required maxlength="120" value="${esc(item.title)}"></label>
        ${documents
          ? `<label>Category<select name="category">${options(documentCategories,item.category)}</select></label>
             ${item.id?'':'<label>PDF · up to 20 MB<input name="file" type="file" accept="application/pdf" required></label>'}`
          : `<label>Start time · Eastern<input name="when" required type="datetime-local" value="${esc(when)}"></label>`}
        <label>${documents?'Description':'Event details and location'}<textarea name="body" rows="5" maxlength="6000">${esc(item.body)}</textarea></label>
        <label>Visibility<select name="audience"><option value="draft">Draft</option>${state.board?`<option value="board" ${item.audience==='board'?'selected':''}>Board only</option>`:''}${documents?'':`<option value="owners" ${item.audience==='owners'?'selected':''}>All owners</option>`}</select></label>
        ${documents||item.id?'':'<div class="property-tools"><label>Occurrences<input type="number" min="1" max="12" value="1" name="repeat"></label><label>Repeat interval<select name="frequency"><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label></div><p>Each occurrence can be edited separately.</p>'}
        ${item.id?`<label>Listing<select name="archived"><option value="false">Current</option><option value="true" ${item.archived?'selected':''}>Archived</option></select></label>`:''}
        <button class="primary">Save ${documents?'document':'event'}</button>
      </form>`;
  }

  function requests() {
    remember('');
    active=null;
    root.innerHTML=heading('Service Requests',allowedUnits.length?button('request-new','New request','','primary'):'')+
      `<div class="property-tools"><label>Search<input type="search" id="workflow-search" placeholder="Unit, number, assignee or title"></label>
      <label>Type<select id="request-kind">${options(['All types',...requestKinds])}</select></label>
      <label>Status<select id="request-status">${options(['All statuses',...requestStatuses])}</select></label>
      ${state.ops?`<label>Queue<select id="queue">${options(['All requests','Overdue','Unassigned','Unit needed','Imported','Urgent'],selection?.filter)}</select></label>`:''}</div>
      <div id="workflow-list"></div>`;
    const paint=()=>{
      const query=root.querySelector('#workflow-search').value.trim().toLowerCase();
      const kind=root.querySelector('#request-kind').value;
      const status=root.querySelector('#request-status').value;
      const queue=root.querySelector('#queue')?.value;
      root.querySelector('#workflow-list').innerHTML=state.requests.filter(r=>
        (!queue||queue==='All requests'||(queue==='Imported'&&r.legacy_no)||(r.status!=='Resolved'&&
         ((queue==='Overdue'&&overdue(r))||(queue==='Unassigned'&&!r.technician&&!r.assigned_to)||
         (queue==='Unit needed'&&!r.unit)||(queue==='Urgent'&&r.priority==='Urgent')))) &&
        (kind==='All types'||kind===(r.kind||'Maintenance')) &&
        (status==='All statuses'||status===r.status) &&
        [r.title,r.unit,r.assigned_to,r.legacy_no,state.technicians?.find(t=>t.id===r.technician)?.name].join(' ').toLowerCase().includes(query)
      ).map(r=>`<article><div class="line"><small>${esc(r.unit||'Unit needed')} ${r.legacy_no?'· #'+esc(r.legacy_no):''} · ${esc(r.kind||'Maintenance')}</small>
        <span class="tag ${r.priority==='Urgent'?'flag':''}">${esc(r.status)}${r.priority==='Urgent'?' · Urgent':''}</span></div>
        <h3>${esc(r.title)}</h3><p>${esc(r.assigned_to||state.technicians?.find(t=>t.id===r.technician)?.name)} ${overdue(r)?'<strong>Overdue</strong>':''} ${esc(r.due_on)}</p>${button('request-open','Open request',r.id)}</article>`).join('')||
        '<p class="quiet">No matching requests.</p>';
    };
    root.oninput=paint;
    paint();
  }

  function createRequest(unit='') {
    root.oninput=null;
    root.innerHTML=heading('New request',button('back','Cancel'))+`<form data-workflow="request">
      <label>Unit<select name="unit" required>${options(allowedUnits,unit)}</select></label>
      <label>Type<select name="kind">${options(requestKinds)}</select></label>
      <label>Title<input name="title" maxlength="120" required></label>
      <label>Details<textarea name="body" maxlength="4000" required rows="5"></textarea></label>
      <button class="primary">Submit request</button>
    </form>`;
  }

  async function openRequest(id) {
    const item=state.requests.find(r=>r.id===id);
    if(!item){requests();return}
    pendingFile=null;
    const detail=await rpc('bd_request_detail',{ticket:id});
    if(!root.isConnected)return;
    active=item;
    requestFiles=detail.files;
    remember(id);
    root.oninput=null;
    root.innerHTML=heading(esc(item.title),button('back','All requests'))+
      `<article><div class="line"><small>${esc(item.unit)} · ${esc(item.kind||'Maintenance')}</small><span class="tag">${esc(item.status)}</span></div>
        ${item.legacy_no?`<p>Condo Control #${esc(item.legacy_no)} · Opened ${esc(item.original_date)} · Staff only</p>`:''}
        <p>${esc(item.body)}</p>${item.decision?`<p><strong>Decision</strong> ${esc(item.decision)}</p>`:''}
        ${item.due_on?`<p><strong>Target date</strong> ${esc(item.due_on)}</p>`:''}
        ${item.assigned_to?`<p><strong>Assigned to</strong> ${esc(item.assigned_to)}</p>`:''}
      </article>
      ${state.ops?`<details class="workflow-details"><summary>Manage request</summary>
        <form data-workflow="manage">
          ${!item.unit?`<label>Match unit<select name="unit"><option value="">Pending review</option>${options(allowedUnits)}</select></label>`:''}
          <label>Maintenance account<select name="technician"><option value="">No account assigned</option>${(state.technicians||[]).map(t=>`<option value="${esc(t.id)}" ${t.id===item.technician?'selected':''}>${esc(t.name)}</option>`).join('')}</select></label>
          <div class="property-tools"><label>Status<select name="status">${options(requestStatuses,item.status)}</select></label>
          <label>Priority<select name="priority">${options(['Normal','Urgent'],item.priority)}</select></label></div>
          <div class="property-tools"><label>Assigned to<input name="assigned_to" maxlength="100" value="${esc(item.assigned_to)}"></label>
          <label>Target date<input type="date" name="due_on" value="${esc(item.due_on)}"></label></div>
          ${item.kind==='Architectural'?`<label>Decision<select name="decision"><option value="">Pending</option>${options(['Approved','Changes requested','Declined'],item.decision)}</select></label>`:''}
          <label>${item.legacy_no?'Shared staff update':'Update for requester'}<textarea name="body" maxlength="4000" rows="3"></textarea></label>
          <button class="primary">Save request</button>
        </form><form data-workflow="internal"><label>Private note · admins and property managers only<textarea name="body" required maxlength="4000"></textarea></label><button>Save private note</button></form></details>`:''}
      <section><h2>Files</h2>${requestFiles.map(f=>button('request-file',f.filename,f.object_key)).join('')||'<p class="quiet">No files attached.</p>'}
        <form data-workflow="attach"><label>Photo or PDF · up to 20 MB<input name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required></label>
        <button>Attach file</button></form></section>
      <section><h2>Updates</h2>
        ${detail.updates.map(update=>`<article class="${update.internal?'internal':''}"><small>${update.internal?'Private note':update.board?'Management':'Participant'} · ${dateTime.format(new Date(update.created_at))} ET</small><p>${esc(update.body)}</p></article>`).join('')}
        <form data-workflow="comment"><label>Add an update<textarea name="body" maxlength="4000" required rows="3"></textarea></label><button>Post update</button></form>
      </section>`;
  }

  function checkFile(file,onlyPdf=false){
    const ext=fileExtensions[file.type];
    if(!ext||(onlyPdf&&ext!=='pdf')||!file.size||file.size>maxFileSize)
      throw new Error(onlyPdf?'Choose a PDF up to 20 MB.':'Choose a PDF, JPEG, PNG or WebP up to 20 MB.');
    return ext;
  }

  root.addEventListener('click',event=>{
    const control=event.target.closest('[data-panel]');
    if(!control)return;
    const {panel:action,value}=control.dataset;
    run(async()=>{
      if(action==='lib-refresh')return library();
      if(action==='lib-upload'&&state.board)return addFiles();
      if(action==='legacy')return resources();
      if(action==='lib-folder'){folder=value;term='';count=30;root.querySelector('#library-query').value='';return paintFiles()}
      if(action==='lib-more'){count+=30;return paintFiles()}
      if(action==='lib-get')return verifiedDownload(client,files.find(f=>f.id===value));
      if(action==='back')return requestsPage?requests():resources();
      if(action==='resource-new')return resourceForm({});
      if(action==='resource-edit')return resourceForm(entries.find(e=>e.id===value));
      if(action==='ics')return calendarFile(entries.find(e=>e.id===value));
      if(action==='pdf'){
        const item=entries.find(e=>e.id===value);
        return download('bd-hoa-private',item.object_key,item.title+'.pdf');
      }
      if(action==='request-new')return createRequest();
      if(action==='request-open')return openRequest(value);
      if(action==='request-file')return download('bd-request-files',value,requestFiles.find(f=>f.object_key===value).filename);
    });
  });
  root.addEventListener('input',event=>{if(event.target.type==='file')pendingFile=null});
  root.addEventListener('submit',event=>{
    event.preventDefault();
    const operation=event.target.dataset.workflow;
    const p=Object.fromEntries(new FormData(event.target));
    run(async()=>{
      if(operation==='library'&&state.board)return importFiles(event.target);
      if(operation==='resource'){
        if(!p.title.trim())throw new Error('Enter a title.');
        if(p.file){
          checkFile(p.file,true);
          if(!pendingFile){
            const key=crypto.randomUUID()+'.pdf';
            await upload('bd-hoa-private',key,p.file);
            pendingFile=key;
          }
          p.object_key=pendingFile;
          delete p.file;
        }
        Object.assign(p,{id:active.id,revision:active.revision,kind:documents?'document':'event'});
        return save('bd_resource_save',{p},documents?'Document saved.':'Event saved.');
      }
      if(operation==='request'){
        const id=await writeRequest('create',p);
        if(root.isConnected)await nextRequest(id,'Request submitted. You can attach files below.');
        return;
      }
      p.id=active.id;
      p.version=active.updated_at;
      if(operation==='attach'){
        const ext=checkFile(p.file);
        if(!pendingFile){
          const key=active.id+'/'+crypto.randomUUID()+'.'+ext;
          await upload('bd-request-files',key,p.file);
          pendingFile=key;
        }
        p.key=pendingFile;
        p.filename=p.file.name.slice(0,180);
        delete p.file;
      }
      await writeRequest(operation,p);
      if(root.isConnected)await nextRequest(p.id,'Request updated.');
    });
  });

  if(documents)run(library);
  else if(!requestsPage)resources();
  else if(selection?.unit)createRequest(selection.unit);
  else if(selection?.id){requests();run(()=>openRequest(selection.id))}
  else requests();
}

export async function verifiedDownload(client,f){
    let blob;
    if(f.pilot){
      const chunks=[];
      for(let offset=0;offset<f.bytes;offset+=393216){
        const b64=(await client.rpc('bd_library',{op:'chunk',p:{id:f.id,offset}})).data;
        chunks.push(Uint8Array.from(atob(b64),c=>c.charCodeAt(0)));
      }
      blob=new Blob(chunks);
    }else{
      const result=await client.storage.from('bd-library').download(f.digest);
      if(result.error)throw new Error('Download unavailable. Refresh and try again.');
      blob=result.data;
    }
    if(blob.size!==f.bytes||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('')!==f.digest)throw new Error('File verification failed.');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);a.download=f.filename;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
