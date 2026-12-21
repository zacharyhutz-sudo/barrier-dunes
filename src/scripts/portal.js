import { governancePanel } from './governance.js';
import { recordsPanel } from './records.js';
import { navigation } from './navigation.js';
import { participationPanel } from './participation.js';
import { dashboard, reportPanel } from './operations.js';
import { invitePanel, joinPortal } from './invitations.js';
import { workflowsPanel } from './workflows.js';
import { communityPanel } from './community.js';
import { communicationsPanel } from './communications.js';
import { streets } from './properties.js';
import { propertyPanel, accountPanel, ownerProperties } from './properties.js';
import { archiveView, archiveMarkup } from './hoaArchive.js';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const date = (value, time=false) => new Intl.DateTimeFormat('en-US', {
  timeZone:'America/New_York', dateStyle:'medium', ...(time ? {timeStyle:'short'} : {})
}).format(new Date(value));
const empty = text => `<p class="quiet">${text}</p>`;
const categories = {notice:'Announcements',event:'Calendar',document:'Library',survey:'Surveys'};
const button = (action,label,value='')=>`<button type="button" data-do="${action}" data-value="${esc(value)}">${esc(label)}</button>`;

export function startPortal(client){
  const shell=document.querySelector('#hoa'), content=shell.querySelector('#portal-content');
  const message=shell.querySelector('#portal-message');
  const searchParams=new URLSearchParams(location.search);
  let openNotices=searchParams.has('notices');
  let surveyLink=searchParams.get('survey');
  let initialUnit=searchParams.get('property')||'';
  let fromDashboard=searchParams.has('properties') || Boolean(initialUnit);
  let data, page='Home', busy=false, generation=0, viewer;
  let panelSelection=null;
  let installPrompt,previousPage,joined=false;
  const locationRoot=esc(shell.dataset.home||'/');
  const brand=esc(shell.dataset.brand||'/gulf-breeze.svg');
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event});
  window.addEventListener('appinstalled',()=>{installPrompt=null;alert('Portal installed.')});
  let noticeTimer;
  const alert=text=>{message.textContent=text};
  function clear(text=''){
    clearTimeout(noticeTimer);
    generation++; data=null; viewer=null; page='Home'; panelSelection=null; previousPage=null;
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
    const workspace=client.rpc('bd_workspace');
    const inbox=Promise.resolve(client.rpc('bd_communications')).catch(()=>({data:null}));
    const response=await workspace;
    if(id!==generation)return;
    if(response.error){
      data=null;
      content.innerHTML='<div class="signin"><h1>Portal unavailable</h1>'+empty(response.error.code==='42501'?'This account has no approved portal access.':'Unable to load the portal. Please retry.')+button('refresh','Retry')+button('logout','Sign out')+'</div>';
      return;
    }
    const next=response.data;
    next.ops??=next.board;
    const [communications,access,community]=await Promise.all([inbox,
      next.board?client.rpc('bd_archive_enabled'):{data:false},
      next.board||next.member||next.units.length?client.rpc('bd_community'):{data:null}]);
    if(id!==generation)return;
    next.communications=communications.data;
    next.permissions??={units:access.data===true,archive:access.data===true,reports:access.data===true,launch:community.data?.president,elections:community.data?.president,appoint:community.data?.president};
    next.archive=next.permissions.archive;
    next.community=community.data;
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
    if(openNotices && (next.board||next.units.length)){page='Notices'; openNotices=false;}
    if(surveyLink)page='Surveys';
    if(fromDashboard && next.permissions.units)page='Properties';
    fromDashboard=false;
    if(joined&&next.units.length)page='Account';
    joined=false;
    data=next;render();
  }
  function entry(e){
    return `<article><small>${esc(categories[e.kind])} · ${date(e.starts_at||e.created_at,!!e.starts_at)}${e.starts_at?' ET':''}</small>
      <h3>${esc(e.title)}</h3><p>${esc(e.body)}</p></article>`;
  }
  function review(filter=''){
    const rows=(data.review||[]).filter(u=>u.code.includes(filter.trim().toUpperCase()));
    return rows.map(u=>`<li><b>${esc(u.code)}</b><span>${u.owner_rows} owner · ${u.manager_rows} manager</span>
    <span class="tag ${u.voting_labels!==1?'flag':''}">${u.voting_labels} voting</span></li>`).join('')||'<li>No matching units</li>';
  }
  function render(){
    const {board,entries,requests,units}=data;
    const tabs=['Home'];
    if(board||units.length)tabs.push('Notices','Official records','Records requests');
    if(data.ops||units.length||data.member||data.rentals?.length)tabs.push('Announcements');
    if(data.ops||units.length||data.member)tabs.push('Calendar');
    if(board||units.length||data.member)tabs.push('Library');
    if(data.ops||units.length||data.rentals?.length||data.tech)tabs.push('Requests');
    if(!board&&(units.length||data.member))tabs.push('Discussions');
    if(!board&&(units.length||data.member||data.rentals?.length))tabs.push('Surveys');
    if(units.length&&!data.permissions.elections)tabs.push('Proxy voting');
    const communityPages=['Discussions','Board polls','Proxy register','Launch review'];
    const tools=board?['Reports','Invitations','Discussions','Surveys','Unit review']:[];
    if(data.ops&&!board)tabs.push('Unit review');
    if(data.archive)(board?tools:tabs).unshift('Archive');
    if(data.permissions.units)(board?tools:tabs).unshift('Properties');
    if(board&&data.community?.polls?.length)tools.push('Board polls');
    if(data.permissions.elections)tools.push('Proxy voting','Proxy register');
    if(data.permissions.launch)tools.push('Launch review');
    const unread=data.communications?.feed.filter(item=>item.unread).length||0;
    const latest=(data.communications?.feed||[]).filter(item=>item.item_type==='notice');
    const role=data.community?.president?'President':data.member?'Board member':board?'Portal admin':data.ops?'Property manager':data.tech?'Maintenance':units.length?'Owner portal':'Rental manager';
    if(units.length){
      tabs.splice(1,0,'My properties');
      tabs.push('Directory','Account','Delivery & voting');
    }
    if(board)tools.push('Compliance');
    if(page!=='Notifications'&&![...tabs,...tools].includes(page))page='Home';
    const kind=Object.keys(categories).find(k=>categories[k]===page);
    const open=requests.filter(r=>r.status!=='Resolved');
    let body='';
    if(page==='Home'){
      const codes=[...new Set([...units,...(data.rentals||[])])];
      const voting=(data.review||[]).filter(u=>u.voting_labels!==1).length;
      const events=entries.filter(e=>e.starts_at&&!e.archived&&e.audience!=='draft'&&Date.parse(e.starts_at)>=Date.now()).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
      const updates=[...latest.map(n=>({...n,kind:'notice',created_at:n.stamp})),...entries.filter(e=>e.kind==='notice'&&!e.archived&&e.audience!=='draft'&&!data.communications?.notices.some(n=>n.id===e.id))];
      const work=open.slice(0,4);
      body=`<div class="hero"><small>Barrier Dunes · Cape San Blas</small>
        <h1>${board?'Board dashboard':data.ops?'Property management':data.tech?'Assigned work':data.member?'Board dashboard':units.length?'Welcome home':'Rental dashboard'}</h1>
        <p>${codes.length?codes.map(esc).join(' · '):date(Date.now())}${tabs.includes('Requests')?' · '+open.length+' open request'+(open.length===1?'':'s'):''}</p>
        <div class="quick">
        ${tabs.includes('Notices')?button('page','Notices','Notices')+button('page','Official records','Official records'):''}
        ${board?button('page','Compliance','Compliance'):''}
        ${data.ops?button('page','View service requests','Requests'):codes.length?button('request-unit','New service request',codes[0]):button('page',data.tech?'View assignments':'View events',data.tech?'Requests':'Calendar')}
        ${board?button('page','Invite someone','Invitations'):units.length?button('page','View my unit','My properties'):''}</div></div>
        ${board?'<div id="records-reminder"></div>':''}
        ${units.length?'<section id="setup-prompt" hidden></section>':''}
        ${data.ops?dashboard(data,esc,date):''}
        ${board&&voting?button('page',voting+' voting designation'+(voting===1?'':'s')+' to review','Unit review'):''}
        ${!data.ops&&tabs.includes('Requests')?`<section><h2>${data.tech?'My assignments':'My service requests'}</h2>${work.map(r=>`<button class="job-row" data-do="ticket" data-value="${esc(r.id)}"><small>${esc(r.unit||'Unit pending')} · ${esc(r.status)}</small>${esc(r.title)}</button>`).join('')||empty('No open requests.')}</section>`:''}
        <div class="columns">
        ${tabs.includes('Announcements')?`<section><h2>Latest updates</h2>${updates.slice(0,3).map(entry).join('')||empty('No announcements yet.')}</section>`:''}
        ${tabs.includes('Calendar')?`<section><h2>Upcoming events</h2>${events.slice(0,3).map(entry).join('')||empty('No upcoming events.')}</section>`:''}</div>`;
    }else if(['Delivery & voting','Compliance'].includes(page)){
      body='<section id="governance"></section>';
    }else if(['Notices','Official records','Records requests'].includes(page)){
      body='<section id="official"></section>';
    }else if(page==='Surveys'||page==='Proxy voting'){
      body='<section id="participation"></section>';
    }else if(page==='Reports'&&board){
      body='<section id="reports"></section>';
    }else if(page==='Announcements'&&!data.ops){
      body='<h1>Announcements</h1>'+ (latest.map(n=>entry({...n,kind:'notice',created_at:n.stamp})).join('')||empty('No announcements yet.'));
    }else if(page==='Notifications'||(page==='Announcements'&&data.ops)){
      body=data.communications?'<section id="communications"></section>':empty('Unable to load communications. Refresh to retry.');
    }else if(['Calendar','Library','Requests'].includes(page)){
      body='<section id="workflows"></section>';
    }else if(communityPages.includes(page)&&(board||page==='Discussions')){
      body='<section id="community-workspace"></section>';
    }else if(page==='Properties' && data.permissions.units){
      body='<section id="properties"></section>';
    }else if(['Account','Directory'].includes(page) && units.length){
      body='<section id="account"></section>';
    }else if(page==='My properties' && units.length){
      body=ownerProperties(units,requests,esc);
    }else if(page==='Archive' && data.archive){
      body=archiveMarkup;
    }else if(page==='Invitations'&&board){
      body='<section id="invitations"></section>';
    }else if(page==='Unit review'&&data.ops){
      body=`<h1>Unit review</h1><p>Counts reflect current property relationships. Voting eligibility requires separate approval.</p>
      <label>Find a unit<input type="search" id="find-unit" placeholder="Unit code"></label><ul id="rows">${review()}</ul>`;
    }else{
      const list=entries.filter(e=>e.kind===kind&&!e.archived);
      body=`<h1>${esc(page)}</h1>${list.map(entry).join('')||empty('Nothing here yet.')}`;
    }
    const labels={Home:'Dashboard',Calendar:'Events',Requests:'Service Requests',Discussions:'Discussion Forum',Directory:'Phone Book',Surveys:'Survey','Proxy voting':'Proxy Voting',Properties:'Unit File','My properties':'My Unit File'};
    const railScroll=content.querySelector('.rail')?.scrollTop||0;
    const changed=previousPage!==page;
    previousPage=page;
    content.innerHTML=navigation({tabs,tools,page,labels,unread,home:locationRoot,brand,role})+
      `<div id="workspace" tabindex="-1" class="${changed?'enter':''}">${body}</div>`;
    content.querySelector('.rail').scrollTop=railScroll;
    if(changed){
      window.scrollTo({top:0,behavior:'instant'});
      requestAnimationFrame(()=>content.querySelector('#workspace')?.focus({preventScroll:true}));
    }
    const governance=content.querySelector('#governance');
    if(governance)governancePanel(governance,client,esc,page==='Compliance',alert);
    const records=content.querySelector('#official');
    if(records)recordsPanel(records,client,data,esc,page,alert,panelSelection?.filter);
    const reminder=content.querySelector('#records-reminder');
    if(reminder)Promise.resolve(client.rpc('bd_records',{op:'overview',p:{}})).then(({data:r})=>{
      if(reminder.isConnected&&r?.pending)reminder.innerHTML=button('page',r.pending+' open records requests · '+r.urgent+' due soon or overdue','Records requests');
    }).catch(()=>{});
    const participation=content.querySelector('#participation');
    if(participation){
      participationPanel(participation,client,data,esc,page==='Proxy voting',surveyLink);
      if(surveyLink){surveyLink=null;history.replaceState(null,'',location.pathname)}
    }
    const reports=content.querySelector('#reports');
    if(reports)reportPanel(reports,client,data,esc);
    const invites=content.querySelector('#invitations');
    if(invites)invitePanel(invites,client,data.review||[],esc,run,fail,panelSelection,data.community?.president,data.permissions);
    const remember=id=>{panelSelection=id?{id}:null};
    const workflows=shell.querySelector('#workflows');
    if(workflows)workflowsPanel(workflows,client,data,esc,page,load,alert,panelSelection,remember);
    const community=shell.querySelector('#community-workspace');
    if(community)communityPanel(community,client,data,esc,page,load,alert,panelSelection,remember);
    const panel=shell.querySelector('#communications');
    if(panel)communicationsPanel(panel,client,data,esc,streets,page==='Notifications',load,alert);
    const properties=shell.querySelector('#properties');
    if(properties){
      propertyPanel(properties,client,esc,shell.dataset.admin,requests,rows=>{data.review=rows},initialUnit,board,data.community?.president===true);
      initialUnit='';
    }
    const account=shell.querySelector('#account');
    if(account)accountPanel(account,client,esc,shell.dataset.admin,page==='Directory',()=>{page='Delivery & voting';render();alert('Account saved. Review your optional delivery and voting choices.')});
    const prompt=content.querySelector('#setup-prompt');
    if(prompt)Promise.resolve(client.rpc('bd_enrollment_needed',{})).then(({data:needed})=>{
      if(needed===true&&prompt.isConnected){
        prompt.innerHTML='<article><h3>Finish setting up your account</h3><p>Review your units, contact details and email choices.</p>'+button('page','Review my account','Account')+'</article>';
        prompt.hidden=false;
      }
    }).catch(()=>{});
    const archive=shell.querySelector('#archive-view');
    if(archive)archiveView(client,archive,esc);
    shell.querySelector('#find-unit')?.addEventListener('input',e=>{shell.querySelector('#rows').innerHTML=review(e.target.value)});
  }
  async function run(fn){
    if(busy)return;
    busy=true;alert('');content.inert=true;
    const timer=setTimeout(()=>shell.setAttribute('aria-busy','true'),180);
    try{await fn()}catch(err){alert(err instanceof Error&&err.name==='PortalMessage'?err.message:'Unable to complete that action. Refresh and try again.')}
    finally{clearTimeout(timer);shell.removeAttribute('aria-busy');busy=false;content.inert=false}
  }
  const fail=text=>{throw Object.assign(new Error(text),{name:'PortalMessage'})};
  shell.addEventListener('submit',event=>{
    event.preventDefault();
    if(event.target.id!=='login')return;
    const form=event.target, p=Object.fromEntries(new FormData(form));
    run(async()=>{
      if(form.id==='login'){
        const {error}=await client.auth.signInWithPassword(p);
        if(error)fail('Sign-in failed. Check your email and password.');
        return load();
      }
    });
  });
  shell.addEventListener('click',event=>{
    const b=event.target.closest('[data-do]');if(!b)return;
    const {do:action,value}=b.dataset;
    if(action==='dismiss'){b.closest('dialog').close();return}
    if(action==='more'){content.querySelector('#sections').showModal();return}
    b.closest('dialog')?.close();
    if(action==='install'){
      if(installPrompt){installPrompt.prompt();installPrompt=null}
      else content.querySelector('#install-guide').showModal();
      return;
    }
    run(async()=>{
      if(action==='logout'){clear();const {error}=await client.auth.signOut({scope:'local'});if(error)fail('Sign-out failed. Close this browser session.');return}
      if(action==='refresh')return load();
      if(!data)return;
      if(action==='invite-contact'&&data.board){
        page='Invitations';
        panelSelection={unit:value,email:b.dataset.email,access:b.dataset.role};
        render();
        shell.querySelector('#invitations')?.scrollIntoView({block:'start'});
        return;
      }
      if(action==='request-unit' && [...data.units,...(data.rentals||[])].includes(value)){
        page='Requests';
        panelSelection={unit:value};
        render();
        return;
      }
      if(action==='page'||action==='ticket'){
        page=action==='ticket'?'Requests':value;
        panelSelection=action==='ticket'?{id:value}:b.dataset.filter?{filter:b.dataset.filter}:null;
        render();
        return;
      }
    });
  });
  client.auth.onAuthStateChange((event,session)=>{
    if(event==='SIGNED_OUT'||(viewer&&session?.user.id!==viewer))clear();
  });
  window.addEventListener('pageshow',e=>{if(e.persisted){clear();run(load)}});
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState!=='visible'||!data||busy)return;
    if(['Home','Notifications','Announcements'].includes(page)&&!content.querySelector('form,[inert]'))run(load);
  });
  const token=new URLSearchParams(location.hash.slice(1)).get('invite');
  if(token!==null)joinPortal(content,client,token,run,fail,()=>{joined=true;return load()});
  else run(load);
}
