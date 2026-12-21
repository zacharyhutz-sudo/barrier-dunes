export const streets = {
  BD:'Barrier Dunes Drive', LS:'Lakeshore Drive', MD:'Myrtle Drive',
  PS:'Parkside Circle', PV:'Parkview Court', SC:'Sabal Circle', SP:'Sand Pine Drive'
};
const roles = ['Owner','Manager','Tenant','Resident','Other'];
const verbs = {
  add:'Contact added', edit:'Contact updated', vote:'Voting owner selected',
  clear_vote:'Voting designation cleared', hold:'Invitation held', cancel:'Invitation cancelled',
  transfer:'Ownership transferred', end:'Relationship ended', restore:'Contact restored',
  note:'Private note', link:'Maintenance record', pin:'Map location'
};
const street = code => streets[code.slice(0,2)] || code;
const address = code => Number(code.slice(2)) + ' ' + street(code);
const maps = code => 'https://www.google.com/maps/search/?api=1&query=' +
  encodeURIComponent(address(code) + ', Port St Joe, FL 32456');
const plural = (n,word) => n+' '+word+(n===1?'':'s');
const normalize = text => text.toLowerCase().replace(/[^a-z0-9]/g,'');

export function propertyPanel(root,client,esc,admin,requests,onRefresh,initial='',canInvite=true,website=false) {
  let state;
  let current;
  let selected = initial;
  let mode = 'Properties';
  let filter = 'All';
  let query = '';
  let editing;
  let busy = false;
  const action = (name,text,id='') =>
    `<button type="button" data-property="${name}" data-id="${esc(id)}">${esc(text)}</button>`;
  const input = (label,key,value='',attributes='') =>
    `<label>${label}<input name="${key}" value="${esc(value)}" ${attributes}></label>`;
  const active = unit => unit.people.filter(person=>!person.ended_at);
  const owners = unit => active(unit).filter(p=>p.relationship==='Owner');
  const votes = unit => owners(unit).filter(p=>p.voter).length;
  const pending = unit => active(unit).filter(p=>p.invitation==='Held').length;

  async function reload() {
    const {data,error}=await client.rpc('bd_properties');
    if(!root.isConnected)return;
    if(error || !data?.properties)throw new Error('Unable to open property records. Refresh to retry.');
    state=data;
    for(const unit of state.properties){
      unit.people=state.people.filter(p=>p.unit===unit.code);
      unit.records=state.log.filter(log=>log.unit===unit.code);
    }
    onRefresh(state.properties.map(u=>({
      code:u.code,owner_rows:owners(u).length,
      manager_rows:active(u).filter(p=>p.relationship==='Manager').length,
      voting_labels:votes(u)
    })));
    render();
  }

  function matches(unit) {
    if(filter==='Review voting' && votes(unit)===1)return false;
    if(filter==='Held invitations' && !pending(unit))return false;
    if(filter==='Managers' && !active(unit).some(p=>p.relationship==='Manager'))return false;
    if(filter==='Former contacts' && !unit.people.some(p=>p.ended_at))return false;
    if(filter==='Unlinked' && unit.maintenance_id)return false;
    const term=normalize(query);
    return [unit.code,address(unit.code),...unit.people.flatMap(p=>[p.name,p.email,p.phone])]
      .some(value=>normalize(value).includes(term));
  }

  async function showMap(units,editingPin=false) {
    const node=root.querySelector('.property-map');
    try {
      const {showPropertyMap}=await import('./propertyMap.js');
      if(!node?.isConnected)return;
      showPropertyMap(node,units,(value,lng)=>{
        if(editingPin){
          const form=node.closest('form');
          form.elements.namedItem('lat').value=value;
          form.elements.namedItem('lng').value=lng;
          form.querySelector('output').textContent=value+', '+lng;
          form.querySelector('.primary').disabled=false;
        }else{
          selected=value;
          render();
        }
      },editingPin);
    }catch{
      if(node?.isConnected)node.textContent='Map unavailable. Use the street list below.';
    }
  }

  function renderList() {
    const matched=state.properties.filter(matches);
    const list=root.querySelector('#property-list');
    root.querySelector('#property-count').textContent=plural(matched.length,'unit');
    if(!matched.length){ list.innerHTML='<p class="quiet">No matches. Try another filter.</p>';return; }
    if(mode==='Street map'){
      const mapped=matched.filter(u=>u.lat!=null).length;
      list.innerHTML='<div class="property-map" aria-label="Property locations"></div><p>'+mapped+' of '+matched.length+' units mapped. Amber pins show listing estimates. Select a unit below to set its location.</p>'+
        Object.entries(streets).map(([prefix,name])=>{
          const group=matched.filter(u=>u.code.startsWith(prefix));
          if(!group.length)return '';
          return `<section class="street"><h3>${name}</h3>${group.map(u=>
            `<button data-property="open" data-id="${u.code}" aria-label="${address(u.code)}">${u.code.slice(2)}</button>`
          ).join('')}</section>`;
        }).join('');
      showMap(matched);
      return;
    }
    list.innerHTML=matched.map(u=>{
      const names=active(u).filter(p=>p.relationship==='Owner'||p.relationship==='Manager')
        .sort((a,b)=>Number(a.relationship==='Manager')-Number(b.relationship==='Manager'))
        .map(p=>p.name+(p.relationship==='Manager'?' (manager)':''));
      const flag=votes(u)!==1?'<span class="tag flag">Review vote</span>':'';
      return `<button class="property-row" data-property="open" data-id="${u.code}">
        <span><b>${address(u.code)}</b><small>${u.code} · ${plural(owners(u).length,'owner')}</small></span>
        <span>${names.map(esc).join(' · ')||'No current owner'}</span>
        <span>${flag}${pending(u)?'<span class="tag">Held</span>':''} ›</span></button>`;
    }).join('');
  }

  function directory() {
    const filters=['All','Review voting','Managers','Held invitations','Former contacts','Unlinked'];
    root.innerHTML=`<div class="line"><h1>Unit File</h1>
      ${action('mode',mode==='Properties'?'Street map':'List view')}</div>
      <div class="property-tools">
        <label>Find a property or person<input id="property-search" type="search" value="${esc(query)}" placeholder="Street, unit, name, phone or email"></label>
        <label>Show<select id="property-filter">${filters.map(f=>`<option ${f===filter?'selected':''}>${f}</option>`).join('')}</select></label>
      </div><div class="line"><b id="property-count"></b></div>
      <div id="property-list"></div>`;
    root.querySelector('#property-search').oninput=e=>{query=e.target.value;renderList()};
    root.querySelector('#property-filter').onchange=e=>{filter=e.target.value;renderList()};
    renderList();
  }

  function contact(person) {
    const {id,relationship,name,voter,invitation,email,phone}=person;
    const owner=relationship==='Owner';
    const held=invitation==='Held';
    return `<article class="person">
      <div class="line"><small>${relationship}</small>
      ${voter?'<span class="tag">Voting owner</span>':''}
      ${held?'<span class="tag">Invitation held</span>':''}</div>
      <h3>${esc(name)}</h3><p>${[email,phone].filter(Boolean).map(esc).join('<br>')||'No contact details'}</p>
      ${action('edit','Edit',id)}
      ${owner && (!voter || votes(current)>1)?action('vote','Set voting owner',id):''}
      ${person.linked?'<span class="tag">Linked account</span>':canInvite&&(owner||relationship==='Manager')&&email?`<button type="button" data-do="invite-contact" data-email="${esc(email)}" data-role="${owner?'owner':'rental'}" data-value="${esc(current.code)}">Invite to portal</button>`:''}
      ${held?action('cancel','Cancel hold',id):''}
      ${owner?action('transfer','Transfer',id):''}
      ${action('end','Deactivate',id)}
      </article>`;
  }

  function editor() {
    const {op,person}=editing;
    const values=op==='edit'?person:{};
    const ownerTransfer=op==='transfer';
    if(op==='pin')return `<form>
      <h3>Set location</h3><p>Zoom in and tap the roof of ${esc(address(current.code))} to place a pin.</p>
      <div class="property-map" aria-label="Choose property location"></div>
      <input type="hidden" name="lat"><input type="hidden" name="lng">
      <output>${esc(current.location_source||'Choose a location')}</output>
      <button class="primary" disabled>Save pin</button>${action('close','Cancel')}
      ${current.lat!=null?action('remove-pin','Remove pin'):''}</form>`;
    if(op==='remove-pin')return '<form><p>Remove the current map pin?</p><button class="primary">Remove pin</button>'+action('close','Cancel')+'</form>';
    if(op==='note')return `<form><label>Private note<textarea name="detail" rows="4" maxlength="4000" required></textarea></label>
      <button class="primary">Add note</button>${action('close','Cancel')}</form>`;
    if(op==='link'){
      const available=state.maintenance.filter(m=>!state.properties.some(u=>u!==current && u.maintenance_id===m.id));
      return `<form><label>Confirm matching maintenance record<select name="maintenance_id">
        <option value="">Unlinked</option>${available.map(m=>`<option value="${m.id}" ${m.id===current.maintenance_id?'selected':''}>${esc(m.name)} · ${esc(m.number)} · ${esc(m.lat)}, ${esc(m.lng)}</option>`).join('')}
        </select></label><p>Verify the street before linking. Different streets share unit numbers.</p>
        <button class="primary">Save link</button>${action('close','Cancel')}</form>`;
    }
    if(['add','edit','transfer'].includes(op)){
      return `<form><h3>${ownerTransfer?'Replace '+esc(person.name):op==='edit'?'Edit contact':'Add contact'}</h3>
        ${ownerTransfer?'<p>Saving ends this owner’s relationship and linked access to this unit. Other owners stay in place.</p>':
        `<label>Relationship<select name="relationship">${roles.map(r=>`<option ${r===values.relationship?'selected':''}>${r}</option>`).join('')}</select></label>`}
        ${input(ownerTransfer?'New owner':'Name','name',values.name,'required maxlength="160"')}
        ${input('Contact email','email',values.email,'type="email" maxlength="320"')}
        <label>Phone numbers<textarea name="phone" maxlength="300">${esc(values.phone)}</textarea></label>
        ${values.invitation==='Held'?'<p>Editing clears the invitation hold.</p>':''}
        <button class="primary">${ownerTransfer?'Confirm transfer':'Save contact'}</button>${action('close','Cancel')}
      </form>`;
    }
    const prompts={
      end:'Deactivate this relationship and revoke any linked access to this unit?',
      restore:'Restore this contact without granting login access?',
      vote:'Replace all current voting designations on this property with this owner?',
      clear_vote:'Clear the voting designation for this unit?',
      hold:'Place this address on the invitation review list? Delivery is disabled.',
      cancel:'Remove this invitation from the review list?'
    };
    return `<form><strong>${esc(person?.name || current.code)}</strong><p>${prompts[op]}</p>
      <button class="primary">Confirm</button>${action('close','Cancel')}</form>`;
  }

  function profile() {
    const u=current;
    const former=u.people.filter(p=>p.ended_at);
    const tickets=requests.filter(t=>t.unit===u.code);
    const linked=state.maintenance.find(m=>m.id===u.maintenance_id);
    root.innerHTML=`<div class="line">${action('back','← Unit File')}<small>${u.code}</small></div>
      <h1>${address(u.code)}</h1>
      <div class="line"><div>${plural(owners(u).length,'owner')} · ${plural(votes(u),'voting owner')}</div>
        <a target="_blank" rel="noreferrer" href="${maps(u.code)}">Map address ↗</a></div>
      ${editing?editor():`
      <div class="property-actions">${action('add','Add contact')}${action('note','Private note')}
        ${votes(u)?action('clear_vote','Clear vote'):''}
        ${action('pin',u.lat==null?'Place pin':'Edit pin')}
        ${action('link',linked?'Change link':'Link maintenance')}
        ${website&&linked?`<a href="${esc(admin)}?tracking=${linked.id}">Open maintenance ↗</a>`:''}
      </div>
      ${u.vote_review?'<p class="quiet">An imported contact has a voting label without an owner role. Verify the relationship before designating a voter.</p>':''}
      ${votes(u)!==1?'<p class="tag flag">Review the voting designation</p>':''}
      <div class="people-grid">${active(u).map(contact).join('')}</div>
      ${former.length?`<details><summary>Former contacts (${former.length})</summary>${former.map(p=>`<p>${esc(p.name)} · ${esc(p.relationship)} ${action('restore','Restore',p.id)}</p>`).join('')}</details>`:''}
      <h2>Portal requests</h2>${tickets.map(t=>`<p>${esc(t.title)} · ${esc(t.status)}</p>`).join('')||'<p>No portal requests.</p>'}
      <h2>Private notes and changes</h2>${u.records.map(r=>`<article><small>${esc(verbs[r.action])} · ${new Date(r.date).toLocaleString()}</small><p>${esc(r.detail)}</p></article>`).join('')||'<p>No changes recorded.</p>'}`}`;
  }

  function render(){
    current=state.properties.find(u=>u.code===selected);
    if(current)profile();else directory();
    if(editing?.op==='pin')showMap([current],true);
  }

  root.onclick=event=>{
    const button=event.target.closest('[data-property]');
    if(!button || busy)return;
    const {property:op,id}=button.dataset;
    editing=null;
    if(op==='mode')mode=mode==='Properties'?'Street map':'Properties';
    else if(op==='open')selected=id;
    else if(op==='back')selected='';
    else if(op!=='close')editing={op,person:current.people.find(p=>p.id===id)};
    render();
    if(op!=='mode')root.scrollIntoView({block:'start'});
    if(editing)root.querySelector('form input,form textarea,form select')?.focus();
  };

  root.onsubmit=async event=>{
    event.preventDefault();
    event.stopPropagation();
    if(busy||!editing)return;
    const form=event.target;
    const payload=Object.fromEntries(new FormData(form));
    Object.assign(payload,{unit:current.code,revision:current.revision,id:editing.person?.id});
    busy=true;
    form.inert=true;
    try{
      const {error}=await client.rpc('bd_property_change',{op:editing.op==='remove-pin'?'pin':editing.op,p:payload});
      if(error){
        const message=error.code==='23505'?'Already linked to another property.':error.code==='P0001'?error.message:'Check the contact details and refresh before retrying.';
        form.querySelector('[role=alert]')?.remove();
        const warning=document.createElement('p');
        warning.role='alert';
        warning.textContent=message;
        form.append(warning);
        return;
      }
      editing=null;
      await reload();
    }catch{
      root.textContent='Unable to confirm the latest changes. Refresh to verify before retrying.';
    }finally{busy=false;form.inert=false}
  };
  root.textContent='Loading properties…';
  reload().catch(()=>{root.textContent='Unable to load properties. Refresh to retry.'});
}

export function ownerProperties(units, requests, esc) {
  const cards=units.map(code=>{
    const history=requests.filter(r=>r.unit===code);
    return `<article><small>${esc(code)}</small><h3>${esc(address(code))}</h3>
      <a href="${maps(code)}" target="_blank" rel="noreferrer">Map address ↗</a>
      <button data-do="request-unit" data-value="${esc(code)}">New request</button>
      <h3>My requests</h3>
      ${history.map(r=>`<details><summary>${esc(r.title)} · ${esc(r.status)}</summary><p>${esc(r.body)}</p></details>`).join('')||'<p>No requests yet.</p>'}</article>`;
  });
  return '<h1>My Unit File</h1>'+cards.join('');
}

export function notificationChoices(selected){
  const names={notice:'Announcements',request:'Service Requests',reply:'Discussion Forum replies',event:'Events and reminders',survey:'Surveys'};
  return `<fieldset class="mail-choices"><legend>Email topics</legend>
    ${Object.entries(names).map(([key,label])=>`<label class="check"><input type="checkbox" name="category" value="${key}" ${!selected||selected.includes(key)?'checked':''}>${label}</label>`).join('')}
    <small>Choose at least one topic. You can turn off all updates without losing these choices.</small></fieldset>`;
}

export async function accountPanel(root,client,esc,admin,directoryOnly=false,onComplete) {
  root.textContent='Loading your profile…';
  try{
    const response=await client.rpc('bd_owner_profile');
    if(!root.isConnected)return;
    if(response.error)throw response.error;
    const {profile,directory}=response.data;
    const user=profile||{};
    const units=response.data.units||[];
    const setup=units.length&&JSON.stringify(units)!==JSON.stringify(user.confirmed_units);
    const address=setup?(await client.auth.getSession()).data.session?.user.email:'';
    if(!root.isConnected)return;
    let revision=user.revision||0;
    root.innerHTML=`<h1>${setup?'Set up your owner account':'My account'}</h1>
      <a href="${esc(admin)}setup/">Login email and password</a>
      <form>
        ${setup?`<h2>1. Review your units</h2><p>${units.map(esc).join(' · ')}</p>
        <label class="check"><input type="checkbox" required name="confirm">These are my units</label>
        <p>Something missing or incorrect? Contact the board before confirming.</p>
        <button data-do="page" data-value="Home" type="button">Finish later</button>
        <h2>2. Contact information</h2><p>These details are private unless you share them below.</p>`:''}
        <label>Name<input name="name" required maxlength="160" value="${esc(user.name==='Portal member'?'':user.name)}"></label>
        <label>Contact email<input name="email" type="email" maxlength="320" value="${esc(user.email||address)}"></label>
        <label>Phone<input name="phone" type="tel" maxlength="60" value="${esc(user.phone)}"></label>
        <label>Mailing address<textarea name="mailing" maxlength="500">${esc(user.mailing)}</textarea></label>
        ${setup?'<h2>3. Email and privacy</h2>':''}
        <label class="check"><input type="checkbox" name="updates" ${user.updates?'checked':''}>Receive community updates at my sign-in email</label>
        ${notificationChoices(user.categories)}
        <h3>Phone Book privacy</h3>
        <label class="check"><input type="checkbox" name="listed" ${user.listed?'checked':''}>Share my name and unit with other owners</label>
        <label class="check"><input type="checkbox" name="share_email" ${user.share_email?'checked':''}>Include my email when listed</label>
        <label class="check"><input type="checkbox" name="share_phone" ${user.share_phone?'checked':''}>Include my phone when listed</label>
        <button class="primary">${setup?'Confirm and finish':'Save preferences'}</button>
        <span role="status"></span>
      </form>
      <button type="button" data-do="page" data-value="Delivery & voting">Delivery &amp; voting</button>
      <p>Official meeting notices and voting have separate consent settings.</p>
      <h2>Phone Book</h2><div id="public-names"></div>`;
    if(directoryOnly)root.innerHTML='<h1>Phone Book</h1><p>Only details shared by owners appear here. Manage your listing in Account.</p><label>Search<input id="directory-search" type="search" placeholder="Name, unit, phone or email"></label><div id="public-names"></div>';
    const showNames=rows=>{
      root.querySelector('#public-names').innerHTML=rows.map(row=>
        `<article><strong>${esc(row.name)} · ${esc(row.unit)}</strong><p>${[row.phone,row.email].filter(Boolean).map(esc).join(' · ')}</p></article>`).join('')||'<p>No shared profiles yet.</p>';
    };
    showNames(directory);
    if(directoryOnly){
      root.querySelector('input').oninput=e=>showNames(directory.filter(r=>Object.values(r).join(' ').toLowerCase().includes(e.target.value.trim().toLowerCase())));
      return;
    }
    const form=root.querySelector('form');
    form.onsubmit=async event=>{
      event.preventDefault();
      event.stopPropagation();
      const changes=Object.fromEntries(new FormData(form));
      changes.categories=new FormData(form).getAll('category');
      if(!changes.categories.length){form.querySelector('[role=status]').textContent='Choose a topic or keep your previous selections and turn off updates.';return}
      if(setup)changes.confirmed_units=units;
      changes.updates=form.elements.namedItem('updates').checked;
      changes.share_email=form.elements.share_email.checked;changes.share_phone=form.elements.share_phone.checked;
      changes.listed=form.elements.namedItem('listed').checked;
      changes.revision=revision;
      const status=form.querySelector('[role=status]');
      form.inert=true;
      try{
        const {data,error}=await client.rpc('bd_owner_profile',{changes});
        if(error)throw error;
        revision=data.profile.revision;
        if(setup&&onComplete){onComplete();return}
        showNames(data.directory);
        status.textContent='Saved';
      }catch{
        status.textContent='Unable to save. Refresh your account and try again.';
      }finally{form.inert=false}
    };
  }catch{
    root.textContent='Unable to load your account. Refresh to retry.';
  }
}
