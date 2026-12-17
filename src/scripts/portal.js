import { communicationsPanel } from './communications.js';
import { streets } from './properties.js';
import { propertyPanel, accountPanel, ownerProperties } from './properties.js';
import { archiveView, archiveMarkup } from './hoaArchive.js';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const date = (value, time=false) => new Intl.DateTimeFormat('en-US', {
  timeZone:'America/New_York', dateStyle:'medium', ...(time ? {timeStyle:'short'} : {})
}).format(new Date(value));
const options = list => list.map(v=>`<option>${esc(v)}</option>`).join('');
const empty = text => `<p class="quiet">${text}</p>`;
const categories = {notice:'Announcements',event:'Calendar',document:'Library',survey:'Surveys'};
const button = (action,label,value='')=>`<button type="button" data-do="${action}" data-value="${esc(value)}">${esc(label)}</button>`;

export function startPortal(client){
  const shell=document.querySelector('#hoa'), content=shell.querySelector('#portal-content');
  const message=shell.querySelector('#portal-message');
  const searchParams=new URLSearchParams(location.search);
  let initialUnit=searchParams.get('property')||'';
  let fromDashboard=searchParams.has('properties') || Boolean(initialUnit);
  let data, page='Home', edit=false, busy=false, generation=0, viewer;
  let noticeTimer;
  const alert=text=>{message.textContent=text};
  function clear(text=''){
    clearTimeout(noticeTimer);
    generation++; data=null; viewer=null; page='Home'; edit=false;
    content.innerHTML='<div class="signin"><small>Barrier Dunes HOA</small><h1>Community portal</h1>'+
      (client ? '<form id="login"><label>Email<input type="email" autocomplete="username" name="email" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><button class="primary">Sign in</button></form><a href="'+esc(shell.dataset.admin)+'setup/">Set or reset password</a>' : empty('Sign-in is unavailable.'))+'</div>';
    alert(text);
  }
  if(!client){clear();return}
  async function load(){
    const id=++generation;
    const {data:{session}}=await client.auth.getSession();
    if(id!==generation)return;
    if(!session){clear();return}
    viewer=session.user.id;
    const [response,communications]=await Promise.all([
      client.rpc('bd_workspace'),client.rpc('bd_communications')
    ]);
    if(id!==generation)return;
    if(response.error){
      data=null;
      content.innerHTML='<div class="signin"><h1>Portal unavailable</h1>'+empty(response.error.code==='42501'?'This account has no approved portal access.':'Unable to load the portal. Please retry.')+button('refresh','Retry')+button('logout','Sign out')+'</div>';
      return;
    }
    const next=response.data;
    next.communications=communications.data;
    clearTimeout(noticeTimer);
    const upcoming=(communications.data?.notices||[]).filter(n=>n.scheduled).map(n=>Date.parse(n.publish_at)).filter(Number.isFinite);
    if(upcoming.length){
      const delay=Math.max(5000,Math.min(...upcoming)-Date.now()+1000);
      noticeTimer=setTimeout(()=>{
        if(id!==generation)return;
        if(busy || content.querySelector('form') || !['Home','Announcements','Notifications'].includes(page)){
          alert('A board post is due. Refresh to see the latest updates.');
        }else run(load);
      },Math.min(delay,2147483647));
    }
    if(next.board){
      const access=await client.rpc('bd_archive_enabled');
      if(id!==generation)return;
      next.archive=access.data===true;
    }
    if(fromDashboard && next.archive)page='Properties';
    fromDashboard=false;
    data=next;edit=false;render();
  }
  function entry(e){
    return `<article><small>${esc(categories[e.kind])} · ${date(e.starts_at||e.created_at,!!e.starts_at)}${e.starts_at?' ET':''}</small>
      <h3>${esc(e.title)}</h3><p>${esc(e.body)}</p>
      ${e.object_key?button('pdf','Download PDF',e.id):''}
      ${data.board?`<div class="line"><span class="tag">${esc(e.audience)}</span>
      ${e.kind!=='survey' && e.audience!=='owners'?button('visibility',e.audience==='draft'?'Share with board':'Return to drafts',e.id):''}</div>`:''}</article>`;
  }
  function ticket(r){
    return `<article><div class="line"><small>${esc(r.unit)} · ${date(r.created_at)}</small><span class="tag">${esc(r.status)}</span></div>
    <h3>${esc(r.title)}</h3><p>${esc(r.body)}</p>
    ${data.board?['Open','In progress','Resolved'].filter(s=>s!==r.status).map(s=>button('status',s,r.id)).join(''):''}</article>`;
  }
  function editor(kind){
    const request=kind==='request';
    return `<form id="compose"><input type="hidden" name="kind" value="${kind}">
    ${request?`<label>Unit<select name="unit" required>${options(data.units)}</select></label>`:''}
    <label>Title<input name="title" required maxlength="120" pattern=".*\\S.*"></label>
    ${kind==='event'?'<label>Start in your device’s local time<input name="starts_at" type="datetime-local" required></label>':''}
    ${kind==='document'?'<label>PDF · 20 MB maximum<input name="pdf" type="file" accept="application/pdf" required></label>':''}
    <label>${kind==='survey'?'Survey outline':'Details'}<textarea name="body" maxlength="${request?4000:6000}" rows="4" required></textarea></label>
    <div><button class="primary">${request?'Submit request':'Save draft'}</button>${button('cancel','Cancel')}</div></form>`;
  }
  function review(filter=''){
    const rows=(data.review||[]).filter(u=>u.code.includes(filter.trim().toUpperCase()));
    return rows.map(u=>`<li><b>${esc(u.code)}</b><span>${u.owner_rows} owner · ${u.manager_rows} manager</span>
    <span class="tag ${u.voting_labels!==1?'flag':''}">${u.voting_labels} voting</span></li>`).join('')||'<li>No matching units</li>';
  }
  function render(){
    const {board,entries,requests,units}=data;
    const tabs=['Home','Announcements','Calendar','Library','Requests',...(board?['Surveys','Unit review']:[])];
    if(data.archive)tabs.splice(1,0,'Properties','Archive');
    const unread=data.communications?.feed.filter(item=>item.unread).length||0;
    const latest=(data.communications?.feed||[]).filter(item=>item.item_type==='notice');
    const notifications=button('page',unread?'Notifications ('+unread+')':'Notifications','Notifications');
    if(units.length){
      tabs.splice(1,0,'My properties');
      tabs.push('Account');
    }
    if(page!=='Notifications'&&!tabs.includes(page))page='Home';
    const kind=Object.keys(categories).find(k=>categories[k]===page);
    const open=requests.filter(r=>r.status!=='Resolved');
    let body='';
    if(page==='Home'){
      body=`<div class="hero"><small>Barrier Dunes · Cape San Blas</small><h1>${board?'Board workspace':'Welcome home'}</h1>
        <p>${board?'Private preview · Homeowner delivery paused':units.map(esc).join(' · ')}</p>
        ${button('page',open.length+' open request'+(open.length===1?'':'s'),'Requests')}
        ${board?button('page',(data.review||[]).filter(u=>u.voting_labels!==1).length+' voting designations to review','Unit review'):''}</div>
      <div class="columns"><section><h2>Latest updates</h2>${[...latest.map(n=>({...n,kind:'notice',created_at:n.stamp})),...entries.filter(e=>e.kind==='notice'&&e.audience!=='draft'&&!data.communications?.notices.some(n=>n.id===e.id))].slice(0,3).map(n=>`<article><small>${date(n.created_at,true)} ET</small><h3>${esc(n.title)}</h3><p>${esc(n.body)}</p></article>`).join('')||empty('No announcements yet.')}</section>
      <section><h2>Upcoming events</h2>${entries.filter(e=>e.starts_at&&Date.parse(e.starts_at)>=Date.now()).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at)).slice(0,3).map(entry).join('')||empty('No upcoming events.')}</section></div>`;
    }else if(page==='Notifications'||(page==='Announcements'&&board)){
      body=data.communications?'<section id="communications"></section>':empty('Unable to load communications. Refresh to retry.');
    }else if(page==='Properties' && data.archive){
      body='<section id="properties"></section>';
    }else if(page==='Account' && units.length){
      body='<section id="account"></section>';
    }else if(page==='My properties' && units.length){
      body=ownerProperties(units,requests,esc);
    }else if(page==='Archive' && data.archive){
      body=archiveMarkup;
    }else if(page==='Unit review'&&board){
      body=`<h1>Unit review</h1><p>Counts reflect imported group labels. Voting eligibility requires separate approval.</p>
      <label>Find a unit<input type="search" id="find-unit" placeholder="Unit code"></label><ul id="rows">${review()}</ul>`;
    }else{
      const req=page==='Requests';
      const list=req?requests:entries.filter(e=>e.kind===kind);
      if(kind==='event')list.sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
      body=`<div class="line"><h1>${esc(page)}</h1>${!edit&&(req?units.length>0:board)?button('new',req?'New request':'New draft'):''}</div>
      ${board&&!req?empty('Drafts are visible to portal administrators. Homeowner delivery is disabled.'):''}
      ${edit?editor(req?'request':kind):''}
      ${list.map(req?ticket:entry).join('')||empty('Nothing here yet.')}`;
    }
    content.innerHTML=`<div class="line"><strong>${board?`<a href="${esc(shell.dataset.admin)}">← HOA admin</a>`:'Owner portal'}</strong><div>${notifications}${button('refresh','Refresh')}${button('logout','Sign out')}</div></div>
    <nav aria-label="Portal">${tabs.map(t=>`<button data-do="page" data-value="${t}" aria-current="${t===page?'page':'false'}">${t}</button>`).join('')}</nav>${body}`;
    const panel=shell.querySelector('#communications');
    if(panel)communicationsPanel(panel,client,data,esc,streets,page==='Notifications',load,alert);
    const properties=shell.querySelector('#properties');
    if(properties){
      propertyPanel(properties,client,esc,shell.dataset.admin,requests,rows=>{data.review=rows},initialUnit);
      initialUnit='';
    }
    const account=shell.querySelector('#account');
    if(account)accountPanel(account,client,esc,shell.dataset.admin);
    const archive=shell.querySelector('#archive-view');
    if(archive)archiveView(client,archive,esc);
    shell.querySelector('#find-unit')?.addEventListener('input',e=>{shell.querySelector('#rows').innerHTML=review(e.target.value)});
  }
  async function run(fn){
    if(busy)return;
    busy=true;alert('');content.inert=true;
    try{await fn()}catch(err){alert(err instanceof Error&&err.name==='PortalMessage'?err.message:'Unable to complete that action. Refresh and try again.')}
    finally{busy=false;content.inert=false}
  }
  const fail=text=>{throw Object.assign(new Error(text),{name:'PortalMessage'})};
  async function change(op,p){
    const {error}=await client.rpc('bd_action',{op,p});
    if(error)fail('Could not save. Check the fields and refresh before retrying.');
    await load();if(data)alert(op==='draft'?'Draft saved. No notifications sent.':'Saved.');
  }
  shell.addEventListener('submit',event=>{
    event.preventDefault();
    if(!['login','compose'].includes(event.target.id))return;
    const form=event.target, p=Object.fromEntries(new FormData(form));
    run(async()=>{
      if(form.id==='login'){
        const {error}=await client.auth.signInWithPassword(p);
        if(error)fail('Sign-in failed. Check your email and password.');
        return load();
      }
      if(!p.title.trim()||!p.body.trim())fail('Enter a title and details.');
      if(p.starts_at)p.starts_at=new Date(p.starts_at).toISOString();
      if(p.pdf){
        if(p.pdf.type!=='application/pdf'||p.pdf.size>20971520||!p.pdf.size)fail('Choose a PDF up to 20 MB.');
        p.object_key=crypto.randomUUID()+'.pdf';
        const {error}=await client.storage.from('bd-hoa-private').upload(p.object_key,p.pdf);
        if(error)fail('The PDF could not be uploaded.');
        delete p.pdf;
      }
      await change(p.kind==='request'?'request':'draft',p);
    });
  });
  shell.addEventListener('click',event=>{
    const b=event.target.closest('[data-do]');if(!b)return;
    const {do:action,value}=b.dataset;
    run(async()=>{
      if(action==='logout'){clear();const {error}=await client.auth.signOut({scope:'local'});if(error)fail('Sign-out failed. Close this browser session.');return}
      if(action==='refresh')return load();
      if(!data)return;
      if(action==='request-unit' && data.units.includes(value)){
        page='Requests';
        edit=true;
        render();
        shell.querySelector('select[name=unit]').value=value;
        return;
      }
      if(action==='page'){
        page=value;
        edit=false;
        render();
        shell.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
        return;
      }
      if(action==='new'||action==='cancel'){edit=action==='new';render();return}
      if(action==='status')return change('status',{id:value,previous:data.requests.find(r=>r.id===value).status,status:b.textContent});
      const item=data.entries.find(e=>e.id===value);
      if(action==='visibility')return change('visibility',{id:value,audience:item.audience==='draft'?'board':'draft'});
      if(action==='pdf'){
        const {data:blob,error}=await client.storage.from('bd-hoa-private').download(item.object_key);
        if(error)fail('File unavailable.');
        const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=item.title+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      }
    });
  });
  client.auth.onAuthStateChange((event,session)=>{
    if(event==='SIGNED_OUT'||(viewer&&session?.user.id!==viewer))clear();
  });
  window.addEventListener('pageshow',e=>{if(e.persisted){clear();run(load)}});
  run(load);
}
