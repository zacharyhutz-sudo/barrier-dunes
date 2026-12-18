const audiences = {
  board: 'Board members and admins',
  owners: 'All owners',
  voters: 'Designated voting owners',
  managers: 'Rental managers',
  street: 'Owners on a street',
  unit: 'Owners of a unit'
};
const noticeStatuses = {
  draft: 'Draft', held: 'On hold', posted: 'Board only', archived: 'Archived'
};
const statusOf = item => item.scheduled ? 'Scheduled' : item.state==='posted'&&item.audience!=='board'?'Published':noticeStatuses[item.state];
const localDate = stamp => new Intl.DateTimeFormat('en-US', {
  timeZone:'America/New_York', dateStyle:'medium', timeStyle:'short'
}).format(new Date(stamp)) + ' ET';

export function communicationsPanel(root, client, state, esc, streets, inbox, refresh, showMessage) {
  const { notices, groups, feed } = state.communications;
  let selectedFilter = 'Current';
  let search = '';
  let saving = false;
  let editing = null;
  const unitCodes = (state.review || []).map(unit => unit.code);
  const button = (action, label, id = '', style = '') =>
    `<button type="button" class="${style}" data-comms="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
  const audienceName = (audience, scope) => {
    if (audience === 'street') return streets[scope] || scope;
    if (audience === 'unit') return scope;
    return audiences[audience];
  };

  function renderInbox() {
    const unread = feed.filter(item => item.unread).length;
    const cards = feed.map((item,index) => `<article class="${item.unread ? 'unread' : ''}">
      <div class="line"><small>${({notice:'Announcement',request:'Service request',topic:'Discussion',event:'Calendar'})[item.item_type]} · ${localDate(item.stamp)}</small>
      ${item.unread ? '<span class="tag">Unread</span>' : ''}</div>
      <h3>${esc(item.title)}</h3><p>${esc(item.body)}</p>
      ${item.unread?button('read','Mark read',index):''}
      ${item.item_type==='request'?`<button data-do="ticket" data-value="${esc(item.item_id)}">Open request</button>`:item.item_type==='topic'?'<button data-do="page" data-value="Discussions">Discussion Forum</button>':item.item_type==='event'?'<button data-do="page" data-value="Calendar">Events</button>':''}
    </article>`).join('');
    root.innerHTML=`<div class="line"><h1>Notifications</h1>${unread?button('read-all','Mark all read'):''}</div>
      ${cards||'<p class="quiet">You’re all caught up.</p>'}`;
  }

  function renderList() {
    const filters=['Current','Draft','On hold','Scheduled','Published','Board only','Archived'];
    root.innerHTML=`<div class="line"><h1>Announcements</h1>${button('new','New draft','','primary')}</div>
      <p>Posts appear in the portal for the selected audience. Email is off.</p>
      <div class="property-tools"><label>Search<input type="search" name="search" placeholder="Title or message" value="${esc(search)}"></label>
      <label>Status<select name="filter">${filters.map(f=>`<option ${f===selectedFilter?'selected':''}>${f}</option>`).join('')}</select></label></div>
      <div id="notice-list"></div>`;
    function filterList() {
      const list=notices.filter(item =>
        (selectedFilter==='Current'?item.state!=='archived':statusOf(item)===selectedFilter)
        && (item.title+' '+item.body).toLowerCase().includes(search.trim().toLowerCase()));
      root.querySelector('#notice-list').innerHTML=list.map(item=>{
        const archived=item.state==='archived';
        const time=item.publish_at || item.updated_at;
        return `<article>
          <div class="line"><small>${esc(audienceName(item.audience,item.scope))} · ${item.state==='held'&&item.publish_at?'Proposed ':''}${localDate(time)}</small>
            <span class="tag ${item.state==='held'?'flag':''}">${statusOf(item)}</span></div>
          <h3>${esc(item.title)}</h3><p>${esc(item.body)}</p>
          ${archived?'':button('edit','Edit',item.id)}
          ${button('copy','Duplicate',item.id)}
          ${archived?'':button('archive',item.scheduled?'Cancel schedule':'Archive',item.id)}
        </article>`;
      }).join('')||'<p class="quiet">No announcements in this view.</p>';
    }
    root.querySelector('[name=search]').oninput=e=>{search=e.target.value;filterList()};
    root.querySelector('[name=filter]').onchange=e=>{selectedFilter=e.target.value;filterList()};
    filterList();
  }

  function composer(item={}) {
    editing=item;
    root.innerHTML=`<div class="line"><h1>${item.id?'Edit announcement':'New announcement'}</h1>${button('list','Close')}</div>
      <form id="notice-editor">
        <label>Title<input name="title" maxlength="120" required value="${esc(item.title)}"></label>
        <label>Message<textarea name="body" maxlength="6000" rows="7" required>${esc(item.body)}</textarea></label>
        <div class="property-tools">
          <label>Audience<select name="audience">${Object.entries(audiences).filter(([key])=>state.board||key!=='board').map(([key,name])=>
            `<option value="${key}" ${key===item.audience?'selected':''}>${name}</option>`).join('')}</select></label>
          <label id="scope-choice">Choose group<select name="scope"></select></label>
        </div>
        <p id="reach"></p>
        <label>Optional date and time · Eastern<input name="when" type="datetime-local" value="${esc(item.state==='posted'&&!item.scheduled?'':item.local)}"></label>
        <p id="delivery-details"></p>
        ${item.state==='posted'?'<p>Saving as a draft withdraws the current post or schedule.</p>':''}
        <div class="notice-actions"><button type="submit">Save draft</button>${button('preview','Preview','','primary')}</div>
        <div id="notice-preview" hidden></div>
      </form>`;
    const form=root.querySelector('form');
    const {audience,scope,when}=form.elements;
    const preview=root.querySelector('#notice-preview');
    function options() {
      const choices=audience.value==='street'?Object.entries(streets):
        audience.value==='unit'?unitCodes.map(code=>[code,code]):[];
      scope.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));
      if(choices.some(([key])=>key===item.scope))scope.value=item.scope;
      scope.disabled=!choices.length;
      scope.required=!!choices.length;
      root.querySelector('#scope-choice').hidden=!choices.length;
    }
    function update() {
      preview.hidden=true;
      const key=audience.value+(scope.disabled?'':':'+scope.value);
      const counts=groups[key] || {contacts:0,units:0};
      const board=key==='board';
      root.querySelector('#reach').textContent=board ? counts.contacts+' board accounts' :
        (counts.accounts??0)+' active accounts · '+counts.contacts+' roster records across '+counts.units+' units';
      root.querySelector('#delivery-details').textContent=board
        ? (when.value?'The board post will appear in the portal at the selected time.':'The board post will appear in the portal after confirmation.')
        : 'Only active portal accounts in this group can see a published post. No emails will be sent.';
    }
    options();
    update();
    audience.onchange=()=>{options();update()};
    form.oninput=update;
    form.onchange=update;
    root.querySelector('[data-comms=preview]').onclick=()=>{
      if(!form.reportValidity())return;
      const p=Object.fromEntries(new FormData(form));
      if(!p.title.trim()||!p.body.trim())return showMessage('Add a title and message.');
      const board=p.audience==='board';
      preview.innerHTML=`<article><small>${esc(audienceName(p.audience,p.scope))} · ${p.when?esc(p.when.replace('T',' '))+' ET':'Now'}</small>
        <h3>${esc(p.title)}</h3><p>${esc(p.body)}</p>
        ${button('confirm',board?(p.when?'Schedule board post':'Post to board'):'Place on hold','','primary')}
        ${board?'':button('publish',p.when?'Schedule portal post':'Publish to portal','','primary')}
        ${button('revise','Keep editing')}</article>`;
      preview.hidden=false;
      preview.scrollIntoView({block:'nearest'});
    };
    form.onsubmit=event=>{
      event.preventDefault();
      event.stopPropagation();
      saveForm('draft');
    };
  }

  function saveForm(destination) {
    const form=root.querySelector('#notice-editor');
    if(!form.reportValidity())return;
    const p=Object.fromEntries(new FormData(form));
    if(!p.title.trim()||!p.body.trim())return showMessage('Add a title and message.');
    const payload={...p,id:editing.id,revision:editing.revision,state:destination};
    const result=destination==='posted'?(p.when?'Portal post scheduled.':'Published in the portal.'):
      destination==='held'?'Saved on hold.':'Draft saved.';
    return submit('bd_notice_save',{p:payload},result);
  }

  async function submit(method,args,message) {
    if(saving)return;
    saving=true;
    root.inert=true;
    try {
      const {error}=await client.rpc(method,args);
      if(error){
        showMessage(error.code==='P0001'?error.message:'Save failed. Review the fields and retry.');
        return;
      }
      if(!root.isConnected)return;
      await refresh();
      showMessage(message);
    }catch{
      showMessage('Refresh to check whether your change was saved.');
    }finally{
      saving=false;
      root.inert=false;
    }
  }

  root.onclick=event=>{
    const control=event.target.closest('[data-comms]');
    if(!control||saving)return;
    const {comms:action,id}=control.dataset;
    const item=notices.find(n=>n.id===id);
    if(action==='new')composer();
    if(action==='edit')composer(item);
    if(action==='copy')composer({title:item.title,body:item.body,audience:item.audience,scope:item.scope});
    if(action==='list')renderList();
    if(action==='revise')root.querySelector('#notice-preview').hidden=true;
    if(action==='publish')saveForm('posted');
    if(action==='confirm'){
      const audience=root.querySelector('[name=audience]').value;
      saveForm(audience==='board'?'posted':'held');
    }
    if(action==='archive'){
      control.parentElement.innerHTML=`<p>Remove “${esc(item.title)}” from current posts and schedules?</p>
        ${button('remove','Confirm archive',id)}${button('list','Cancel')}`;
    }
    if(action==='remove')submit('bd_notice_save',{p:{id,revision:item.revision,state:'archived'}},'Archived.');
    if(action==='read'||action==='read-all'){
      const selected=action==='read'?[feed[Number(id)]]:feed.filter(entry=>entry.unread);
      const items=selected.map(({item_type,item_id,stamp})=>({item_type,item_id,stamp}));
      submit('bd_read_updates',{items},'Marked read.');
    }
  };
  if(inbox)renderInbox();else renderList();
}
