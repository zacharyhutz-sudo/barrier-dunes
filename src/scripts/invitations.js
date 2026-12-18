export function invitePanel(root, client, units, esc, run, fail) {
  root.innerHTML = `<h1>Portal invitations</h1><div class="columns"><section>
    <form>
      <label>Email<input type="email" name="email" autocomplete="off" maxlength="254" required></label>
      <label>Access<select name="access"><option value="owner">Condo owner</option><option value="admin">Portal admin</option></select></label>
      <label id="unit-choice">Unit<input name="unit" list="unit-codes" placeholder="Search by unit code" autocomplete="off" required></label>
      <datalist id="unit-codes">${units.map(u=>`<option value="${esc(u.code)}"></option>`).join('')}</datalist>
      <p id="access-note"></p>
      <button class="primary">Create invite link</button>
    </form>
    <article hidden><h3>Link ready</h3><p></p><input readonly aria-label="Private invite link"><button type="button">Copy link</button></article>
    </section><section><h2>Invitations &amp; access</h2><p>Creating a new link for the same email and access replaces the pending link.</p><div id="access-list" aria-live="polite"></div></section></div>`;
  const form=root.querySelector('form'), {access,unit}=form.elements;
  const result=root.querySelector('article'), copy=result.querySelector('button'), field=result.querySelector('input');
  const list=root.querySelector('#access-list');
  function reset(){ result.hidden=true; field.value=''; copy.textContent='Copy link' }
  form.oninput=reset;
  function describe(){
    const admin=access.value==='admin';
    unit.disabled=admin;
    root.querySelector('#unit-choice').hidden=admin;
    root.querySelector('#access-note').textContent=admin
      ? 'Can manage portal content, see all service requests and invite other admins. Website administration and president tools stay separate.'
      : 'Use the owner email on the unit roster. Owners see community updates, their approved units and their own requests.';
  }
  access.onchange=describe;
  describe();
  async function refresh(){
    const {data,error}=await client.rpc('bd_invites',{op:'list'});
    if(error){list.textContent='Unable to load access. Refresh to retry.';return}
    list.innerHTML=data.map(i=>`<article><small>${i.unit?'Owner · '+esc(i.unit):'Portal admin'}</small>
      <p>${esc(i.email)}</p><div class="line">${i.active?'Active':'Expires '+esc(new Date(i.expires).toLocaleDateString())}
      ${i.locked?'':`<button data-revoke="${esc(i.id)}">${i.active?'Remove access':'Cancel link'}</button>`}</div></article>`).join('')||'<p>No invitations yet.</p>';
  }
  list.onclick=e=>{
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
    if(p.access==='admin'&&!confirm('Give '+p.email+' portal admin access, including permission to invite other admins?'))return;
    run(async()=>{
      reset();
      const {data,error}=await client.rpc('bd_invites',{op:'create',p});
      if(error)fail(error.message==='Owner mismatch'?'No unlinked owner matches this email and unit. Check the property roster.':'Could not create this invite. Check the email and existing permissions.');
      field.value=location.origin+location.pathname+'#invite='+data.token;
      result.querySelector('p').textContent='Send privately to '+p.email+' only. Anyone with this link and email could register. Single use, expires in 7 days.';
      result.hidden=false;
      result.scrollIntoView({block:'nearest'});
      await refresh();
    });
  };
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(field.value);copy.textContent='Copied'}
    catch{field.focus();field.select();copy.textContent='Select and copy the link'}
  };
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
