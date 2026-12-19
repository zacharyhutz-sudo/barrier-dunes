import { downloadRows } from './operations.js';
const accessNames={owner:'Condo owner',rental:'Rental manager',member:'Board member',tech:'Maintenance staff',manager:'Property manager',admin:'Portal admin'};
export function invitePanel(root, client, units, esc, run, fail, preset, president, permissions={}) {
  root.innerHTML = `<h1>Portal invitations</h1><div class="columns"><section>
    <form>
      <label>Email<input type="email" name="email" autocomplete="off" maxlength="254" required></label>
      <label>Access<select name="access">${Object.entries(accessNames).filter(([key])=>key==='admin'?permissions.appoint:permissions.roles||['owner','rental'].includes(key)).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label>
      <label id="unit-choice">Unit<input name="unit" list="unit-codes" placeholder="Search by unit code" autocomplete="off" required></label>
      <datalist id="unit-codes">${units.map(u=>`<option value="${esc(u.code)}"></option>`).join('')}</datalist>
      <p id="access-note"></p>
      <button class="primary">Create invite link</button>
    </form>
    <article hidden><h3>Link ready</h3><p></p><input readonly aria-label="Private invite link"><button type="button">Copy link</button><button type="button" hidden id="send-invite">Email invitation</button></article>
    <details class="workflow-details"><summary>Invite multiple owners</summary>
      <form id="bulk">${permissions.reports?'<button type="button" id="fill-roster">Load unregistered owners</button>':''}<label>One unit and email per line<textarea name="rows" required rows="6" placeholder="PS111, owner@example.com"></textarea></label>
      <p>Only matching owner records qualify. New links replace pending links. Download the results before leaving and share each link individually.</p>
      <button>Create owner links</button></form>
      <p role="status"></p><button type="button" hidden id="export-links">Download private link CSV</button>
      <div id="results"></div>
    </details>
    </section><section><h2>Invitations &amp; access</h2><p>Creating a new link for the same email and access replaces the pending link.</p><label>Find an account<input type="search" id="access-search" placeholder="Email, role or unit"></label><div id="access-list"  aria-live="polite"></div></section></div>`;
  const form=root.querySelector('form'), {access,unit}=form.elements;
  const result=root.querySelector('article'), copy=result.querySelector('button'), field=result.querySelector('input');
  const list=root.querySelector('#access-list');
  const send=root.querySelector('#send-invite');
  function reset(){ send.hidden=true;send.onclick=null;result.hidden=true; field.value=''; copy.textContent='Copy link' }
  form.oninput=reset;
  function describe(){
    unit.disabled=!['owner','rental'].includes(access.value);
    root.querySelector('#unit-choice').hidden=unit.disabled;
    root.querySelector('#access-note').textContent={
      admin:'Manage portal content, requests and invitations. Additional access follows the Portal Admin group settings.',
      owner:'Must match an owner on the unit roster. Community updates, approved units and personal requests.',
      rental:'Must match a manager on the roster. Manager notices and personal requests for approved units.',
      tech:'Only assigned work orders, attachments and shared updates.',
      member:'Board notices, calendar, library and discussions. No administration.',
      manager:'Manage work orders, view unit counts and publish owner notices and events. No access to board discussions or account administration.'
    }[access.value];
  }
  if(preset?.email){
    form.elements.email.value=preset.email;
    access.value=preset.access;
    unit.value=preset.unit;
  }
  access.onchange=describe;
  describe();
  const search=root.querySelector('#access-search');
  search.oninput=()=>{for(const row of list.children)row.hidden=!row.textContent.toLowerCase().includes(search.value.trim().toLowerCase())};
  function roleEditor(i){
    if(!i.editable)return '';
    const choices=['member','manager','tech','admin'].filter(key=>key!==i.access&&(key!=='admin'||permissions.appoint));
    return `<details class="workflow-details"><summary>${i.unit?'Add portal role':'Change role'}</summary>
      <label>New role<select><option value="">Select a role</option>${choices.map(key=>`<option value="${key}">${accessNames[key]}</option>`).join('')}</select></label>
      <p>Unit access stays separate. Remove a board or staff role to return to existing unit access.</p>
      <button type="button" data-change="${esc(i.id)}" data-from="${esc(i.access)}">Save role</button></details>`;
  }
  async function refresh(){
    const {data,error}=await client.rpc('bd_invites',{op:'list'});
    if(error){list.textContent='Unable to load access. Refresh to retry.';return}
    list.innerHTML=data.map(i=>`<article><small>${esc(accessNames[i.access]||'Owner')}${i.unit?' · '+esc(i.unit):''}</small>
      <p>${esc(i.email)}</p><div class="line">${i.active?'Active':'Expires '+esc(new Date(i.expires).toLocaleDateString())}
      ${i.locked?'':`<button data-revoke="${esc(i.id)}">${i.active?(i.unit?'Remove unit access':'Remove role'):'Cancel link'}</button>`}</div>${roleEditor(i)}</article>`).join('')||'<p>No invitations yet.</p>';search.oninput();
  }
  list.onclick=e=>{
    const change=e.target.closest('[data-change]');
    if(change){
      const next=change.closest('details').querySelector('select');
      if(!next.value){next.focus();return}
      const email=change.closest('article').querySelector('p').textContent;
      const {from,change:id}=change.dataset;
      const action=['owner','rental'].includes(from)?'Add '+accessNames[next.value]:'Replace '+accessNames[from]+' with '+accessNames[next.value];
      if(!confirm(action+' for '+email+'?'+(from==='tech'?' Open work orders will be unassigned.':'')+' This takes effect immediately.'))return;
      const p={id,previous:from,access:next.value};
      run(async()=>{
        const {error}=await client.rpc('bd_invites',{op:'change_role',p});
        reset(); await refresh();
        if(error)fail('Role change failed. Check current access and the account email before retrying.');
      });
      return;
    }
    const b=e.target.closest('[data-revoke]');
    if(!b||!confirm(b.textContent+' for '+b.closest('article').querySelector('p').textContent+'?'))return;
    run(async()=>{
      const {error}=await client.rpc('bd_invites',{op:'revoke',p:{id:b.dataset.revoke}});
      if(error)fail('Could not revoke access. Refresh and try again.');
      reset(); await refresh();
    });
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const p=Object.fromEntries(new FormData(form));
    p.email=p.email.trim().toLowerCase();
    if(p.unit)p.unit=p.unit.trim().toUpperCase();
    if(p.access==='admin'&&!confirm('Give '+p.email+' portal admin access, including access to all requests?'))return;
    run(async()=>{
      reset();
      const {data,error}=await client.rpc('bd_invites',{op:'create',p});
      if(error)fail(error.message==='Owner mismatch'?'No unlinked roster contact matches this email and unit. Check the property roster.':'Could not create this invite. Check the email and existing permissions.');
      field.value=location.origin+location.pathname+'#invite='+data.token;
      result.querySelector('p').textContent='Send privately to '+p.email+' only. Anyone with this link and email could register. Single use, expires in 7 days.';
      const link=field.value;
      Promise.resolve(client.rpc('bd_mail',{op:'status'})).then(({data:settings})=>{
        if(settings?.mode!=='live'||field.value!==link)return;
        send.hidden=false;
        send.onclick=()=>run(async()=>{
          if(!confirm('Email this private invitation to '+p.email+'?'))return;
          const {error}=await client.rpc('bd_mail',{op:'invite',p:{token:data.token}});
          if(error)fail('Unable to queue. Check the invitation, exclusions and delivery history.');
          send.hidden=true;
          result.querySelector('p').textContent='Invitation queued. Check Notifications for email activity.';
        });
      }).catch(()=>{});
      result.hidden=false;
      result.scrollIntoView({block:'nearest'});
      await refresh();
    });
  };
  const bulk=root.querySelector('#bulk'),output=root.querySelector('#results'),download=root.querySelector('#export-links'),progress=root.querySelector('details [role=status]');
  const fill=root.querySelector('#fill-roster');
  if(fill)fill.onclick=()=>run(async()=>{
    const {data,error}=await client.rpc('bd_report',{report:'contacts'});
    if(error)fail('Could not load the roster.');
    const rows=data.filter(r=>r.relationship==='Owner'&&!r.registered&&r.email?.includes('@')&&!/[,;\s]/.test(r.email.trim()));
    bulk.elements.rows.value=[...new Set(rows.map(r=>r.unit+', '+r.email.trim().toLowerCase()))].join('\n');
    progress.textContent='Review these addresses before creating links. Owners without an email are omitted.';
  });
  bulk.onsubmit=e=>{
    e.preventDefault();
    const lines=bulk.elements.rows.value.trim().split(/\r?\n/).filter(l=>l.trim());
    const inputs=lines.map(line=>line.trim().split(/[,;\s]+/));
    if(!inputs.length||inputs.some(row=>row.length!==2||!row[1].includes('@'))){progress.textContent='Use one unit and email per line.';return}
    const unique=new Map(inputs.map(([code,address])=>[code.toUpperCase()+':'+address.toLowerCase(),{unit:code.toUpperCase(),email:address.toLowerCase(),access:'owner'}]));
    if(!confirm('Generate '+unique.size+' private owner links? This replaces matching pending links.'))return;
    run(async()=>{
      reset();const results=[];
      output.replaceChildren();download.hidden=true;
      for(const p of unique.values()){
        progress.textContent='Checking '+(results.length+1)+' of '+unique.size+'…';
        const {data,error}=await client.rpc('bd_invites',{op:'create',p}).catch(()=>({error:true}));
        const link=data?.token?location.origin+location.pathname+'#invite='+data.token:'';
        const status=link?'Ready':error?.message==='Owner mismatch'?'Check roster':'Check access or retry';
        results.push({unit:p.unit,email:p.email,status,link});
        const row=document.createElement('p');
        row.textContent=p.unit+' · '+p.email+' · '+status;
        if(link){
          const input=document.createElement('input');input.value=link;input.readOnly=true;
          input.setAttribute('aria-label','Link for '+p.email);input.onclick=()=>input.select();row.append(input);
        }
        output.append(row);
      }
      progress.textContent=results.filter(r=>r.link).length+' of '+unique.size+' links ready. No email was sent.';
      download.hidden=false;download.onclick=()=>downloadRows('private-invites',results);
      await refresh();
    });
  };
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(field.value);copy.textContent='Copied'}
    catch{field.focus();field.select();copy.textContent='Select and copy the link'}
  };
  if(president)permissionSettings(root,client,run,fail);
  refresh().catch(()=>{list.textContent='Refresh to load access.'});
}

export function joinPortal(content,client,token,run,fail,load){
  const invalid='This link is invalid, expired or already used. Check the invited email or ask for a new link.';
  content.innerHTML=`<div class="signin"><small>Barrier Dunes HOA</small><h1>Join the portal</h1>
    <form><label>Invited email<input type="email" name="email" autocomplete="username" required maxlength="254"></label>
    <label><span>Create a password (12+ characters)</span><input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>
    <button class="primary">Create account &amp; join</button>
    <button type="button">I already have an account</button></form><a href="${location.pathname}">Return to sign in</a></div>`;
  const form=content.querySelector('form'), pass=form.elements.password, toggle=form.querySelector('[type=button]');
  let existing=false;
  toggle.onclick=()=>{
    existing=!existing;
    pass.value='';
    pass.minLength=existing?1:12;
    pass.autocomplete=existing?'current-password':'new-password';
    form.querySelector('span').textContent=existing?'Current password':'Create a password (12+ characters)';
    form.querySelector('.primary').textContent=existing?'Sign in & join':'Create account & join';
    toggle.textContent=existing?'Create a new account':'I already have an account';
  };
  form.onsubmit=e=>{
    e.preventDefault();
    run(async()=>{
      const email=form.elements.email.value.trim().toLowerCase(), password=pass.value;
      if(!/^[a-f0-9]{64}$/.test(token))fail(invalid);
      if(!existing){
        const {data,error}=await client.functions.invoke('portal-registration',{body:{token,email,password}});
        if(error)fail(error.context?.status===403?invalid:'Registration failed. Check your password or try again later.');
        if(data.result==='existing'){toggle.click();fail('You already have an account. Enter its current password to join.')}
        if(data.result!=='created')fail(invalid);
      }
      const login=await client.auth.signInWithPassword({email,password});
      if(login.error)fail('Sign-in failed. Check your email and password.');
      const {error}=await client.rpc('bd_accept_invite',{token});
      if(error)fail(invalid);
      history.replaceState(null,'',location.pathname);
      await load();
    });
  };
}

function permissionSettings(root,client,run,fail){
  const labels={
    units:'Manage Unit File, owner records, transfers and voting designations',
    reports:'Export contacts, registration, activity and service history reports',
    roles:'Invite, change and remove non-admin staff and board roles',
    launch:'Review launch readiness',
    archive:'Browse the full confidential Condo Control archive',
    elections:'Manage formal votes, proxies and election reports',
    appoint:'Invite Portal Admins and allow promotions with role management'
  };
  const panel=document.createElement('details');
  panel.className='workflow-details';
  panel.innerHTML='<summary>Groups &amp; permissions</summary><p>Changes apply to everyone in the selected group. Only Presidents can change these settings or demote Portal Admins.</p><div>Loading…</div>';
  root.querySelector('h1').after(panel);
  const body=panel.querySelector('div');
  let groups;
  panel.ontoggle=async()=>{
    if(!panel.open||groups)return;
    try{
      const {data,error}=await client.rpc('bd_group_rights',{});
      if(error||!data)throw new Error();
      groups=data;
      body.innerHTML='<label>Staff group<select><option value="admin">Portal Admin</option><option value="manager">Property Manager</option><option value="member">Board Member</option></select></label><div></div><button type="button" class="primary">Save permissions</button><p role="status"></p>';
      const select=body.querySelector('select'),fields=body.querySelector('div'),status=body.querySelector('p');
      function render(){
        status.textContent='';
        const current=groups[select.value].rights;
        fields.innerHTML=Object.entries(labels).filter(([key])=>Object.hasOwn(current,key)).map(([key,label])=>
          '<label style="display:flex;align-items:center;gap:.65rem;margin:.85rem 0"><input style="width:auto;min-height:0" type="checkbox" name="'+key+'" '+(current[key]?'checked':'')+'>'+label+'</label>').join('');
      }
      select.onchange=render;
      render();
      body.querySelector('button').onclick=()=>{
        const key=select.value,group=groups[key];
        const changes=Object.fromEntries([...fields.querySelectorAll('input')].map(el=>[el.name,el.checked]));
        const diff=Object.keys(changes).filter(k=>changes[k]!==group.rights[k]);
        if(!diff.length){status.textContent='No changes to save.';return}
        const summary=diff.map(k=>(changes[k]?'Allow: ':'Remove: ')+labels[k]).join('\n');
        const note=diff.includes('appoint')&&!changes.appoint?'\nPending admin links issued by non-Presidents will be canceled.':'';
        if(!confirm('Update all users in '+accessNames[key]+'?\n'+summary+note))return;
        run(async()=>{
          const result=await client.rpc('bd_group_rights',{selected_group:key,changes,expected:group.revision});
          if(result.error)fail('Permissions could not be saved. Refresh to check for other changes.');
          groups=result.data;
          render();
          status.textContent='Saved. Members can refresh the portal to update their menus.';
        });
      };
    }catch{groups=null;body.textContent='Could not load permissions. Close and reopen to retry.'}
  };
}
