import { panelControls } from './workflows.js';

const field=(label,name,limit,value='',esc=String)=>
  `<label>${label}<input name="${name}" maxlength="${limit}" value="${esc(value)}" required></label>`;
const box=(label,name,limit,required=true)=>
  `<label>${label}<textarea name="${name}" rows="4" maxlength="${limit}" ${required?'required':''}></textarea></label>`;

export function communityPanel(root,client,state,esc,page,refresh,message,selection,remember) {
  const {button,rpc,run,save}=panelControls(root,client,esc,refresh,message);
  const stamp=value=>new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium'}).format(new Date(value));
  const heading=(title,actions='')=>`<div class="line"><h1>${title}</h1>${actions}</div>`;
  const submit=(op,p,success)=>save('bd_community_work',{op,p},success);
  const stateData=state.community;
  if(!stateData){root.innerHTML='<p>Unable to load this section. Refresh to try again.</p>';return}
  const {topics,polls,proxies}=stateData;
  const meetings=state.entries.filter(e=>e.kind==='event');
  let topic=null,selectedProxy=null;
  const buttons=(label,action)=>`<button class="primary">${label}</button>${button('back','Cancel',action||'')}`;

  let search='',filter='Latest',limit=15;
  const icon=path=>`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const thumb=icon('M7 10H3v11h4z M7 10l5-7q3 0 2 4l-1 3h6q3 0 2 4l-2 7H7');
  const chat=icon('M4 4h16v13H9l-5 4z M8 9h8m-8 4h5');
  function byline(t){
    const name=t.mine?'You':t.display_name||'Community member';
    const when=t.created_at||t.updated_at;
    const mins=Math.floor((Date.now()-Date.parse(when))/60000);
    const ago=mins<1?'Just now':mins<60?mins+'m ago':mins<1440?Math.floor(mins/60)+'h ago':stamp(when);
    return `<div class="byline"><span class="avatar" aria-hidden="true">${esc(name.split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase())}</span>
      <div><strong>${esc(name)}</strong><div class="when"><time title="${esc(new Date(when).toLocaleString())}">${ago}</time>${t.audience?' · '+(t.audience==='owners'?'Owners':'Board only'):''}</div></div></div>`;
  }
  function reactions(t){
    return [1,-1].map(v=>{
      const label=v===1?'Like':'Dislike',count=v===1?t.likes:t.dislikes;
      return `<button data-panel="vote" data-value="${esc(t.id)}" data-vote="${v}" aria-label="${label}, ${count||0}" aria-pressed="${t.vote===v}">${thumb} ${count||0}</button>`;
    }).join('');
  }
  function card(t,detail=false){
    return `<article class="post ${t.pinned_at?'pinned':''}">
      <div class="line">${byline(t)}<div class="flags">${t.pinned_at?'<span>◆ Pinned</span>':''}${t.status!=='Open'?'<span>'+esc(t.status)+'</span>':''}</div></div>
      <h3>${detail?esc(t.title):button('topic',t.title,t.id,'post-title')}</h3><p class="post-body">${esc(t.body)}</p>
      <div class="post-actions"><div class="votes">${reactions(t)}</div>
      ${detail?'':`<button data-panel="topic" data-value="${esc(t.id)}" aria-label="Open discussion">${chat} ${t.replies} ${t.replies===1?'comment':'comments'}</button>`}</div>
      ${state.board||t.mine?`<details class="post-menu"><summary>${state.board?'Moderate discussion':'Post options'}</summary>
        ${state.board?button('pin',t.pinned_at?'Unpin post':'Pin post',t.id):''}
        ${state.board&&detail?` ${t.status!=='Open'?button('topic-status','Reopen','Open'):''}
          ${t.status!=='Locked'?button('topic-status','Lock replies','Locked'):''}
          ${t.status!=='Hidden'?button('topic-status','Hide discussion','Hidden'):''}`:''}
        ${button('delete-topic','Delete post',t.id,'danger')}</details>`:''}
    </article>`;
  }
  function topicList(){
    topic=null;
    remember('');
    root.innerHTML=heading('Discussions',button('new-topic','New discussion','','primary'))+
      `<input type="search" id="topic-search" placeholder="Search discussions" aria-label="Search discussions" value="${esc(search)}">
      <div class="feed-tabs">${['Latest','Pinned','My posts'].map(s=>button('filter',s,s)).join('')}</div><div id="topic-list"></div>`;
    root.querySelector('#topic-search').oninput=e=>{search=e.target.value;limit=15;paint()};
    paint();
  }
  function paint(){
    const term=search.toLowerCase().trim();
    const matches=topics.filter(t=>(filter==='Latest'||(filter==='Pinned'?t.pinned_at:t.mine))&&
      [t.title,t.body,t.display_name].join(' ').toLowerCase().includes(term));
    root.querySelectorAll('.feed-tabs button').forEach(b=>b.setAttribute('aria-pressed',String(filter===b.dataset.value)));
    root.querySelector('#topic-list').innerHTML=(matches.slice(0,limit).map(t=>card(t)).join('')||
      '<p class="quiet">'+(term?'No matching discussions.':filter==='Pinned'?'No pinned posts.':filter==='My posts'?'You haven’t posted yet.':'Start the first discussion with your neighbors.')+'</p>')+
      (matches.length>limit?button('more-topics','Load more'):'');
  }
  async function showTopic(id){
    const item=topics.find(t=>t.id===id);
    if(!item){topicList();return}
    const replies=await rpc('bd_topic',{topic_id:id});
    if(!root.isConnected)return;
    topic=item;
    remember(id);
    root.innerHTML=`<div class="line">${button('back','All discussions')}${button('notify',item.muted?'Resume notifications':'Mute notifications')}</div>
      ${card(item,true)}<h2>Comments (${replies.length})</h2>
      ${replies.map(r=>`<article class="comment">${byline(r)}${r.hidden?'Hidden':''}
      <p class="post-body">${esc(r.body)}</p>${state.board?button(r.hidden?'restore-reply':'hide-reply',r.hidden?'Restore reply':'Hide reply',r.id):''}</article>`).join('')}
      ${item.status==='Open'?`<form data-community="reply">${box('Add a comment','body',4000)}<button class="primary">Post comment</button></form>`:'<p class="quiet">Comments are closed.</p>'}`;
    root.scrollIntoView({block:'start'});
  }

  function surveys() {
    root.innerHTML=heading('Board polls')+
      '<p class="quiet">Earlier board polls. Create new surveys under Survey.</p>'+
      polls.map(p=>`<article><div class="line"><small>${stamp(p.created_at)}</small><span class="tag">${esc(p.state)}</span></div>
        <h3>${esc(p.title)}</h3><p>${esc(p.body)}</p>
        ${p.state==='Open'?`<form data-community="answer" data-id="${esc(p.id)}">
          <label>Your choice<select name="choice" required><option value="">Choose…</option>
          ${p.choices.map((c,i)=>`<option value="${i+1}" ${p.selection===i+1?'selected':''}>${esc(c)}</option>`).join('')}</select></label>
          <button>Save response</button></form>`:''}
        ${p.state==='Draft'?button('poll-open','Open to board',p.id):
          `<ul>${p.choices.map((c,i)=>`<li>${esc(c)} — ${p.counts[i]}</li>`).join('')}</ul>`}
        ${p.state==='Open'?button('poll-close','Close survey',p.id):''}
      </article>`).join('')+
      (state.entries.some(e=>e.kind==='survey')?`<details class="workflow-details"><summary>Earlier survey outlines</summary>
        ${state.entries.filter(e=>e.kind==='survey').map(e=>`<article><h3>${esc(e.title)}</h3><p>${esc(e.body)}</p></article>`).join('')}</details>`:'')+
      (polls.length?'':'<p class="quiet">No surveys yet.</p>');
  }

  function proxyRegister() {
    root.innerHTML=heading('Proxy register',meetings.some(e=>!e.archived)?button('new-proxy','Record proxy','','primary'):'')+
      '<p>Log verified proxy forms received for a meeting. Keep each signed form with the meeting records.</p>'+
      (meetings.some(e=>!e.archived)?'':'<p class="quiet">Add a meeting to the calendar to record proxies.</p>')+
      proxies.map(proxy=>`<article><div class="line"><small>${esc(proxy.unit)} · ${stamp(proxy.checked_at)}</small><span class="tag">${proxy.voided_at?'Voided':'Recorded'}</span></div>
        <h3>${esc(proxy.holder)}</h3><p>${esc(meetings.find(e=>e.id===proxy.meeting)?.title||'Meeting')}</p>
        <p>${esc(proxy.reference)}</p>${proxy.voided_at?`<p>${esc(proxy.void_reason)}</p>`:button('void-proxy','Void record',proxy.id)}</article>`).join('')+
      (proxies.length?'':'<p class="quiet">No proxy records yet.</p>');
  }

  async function launchReview(){
    const audit=await rpc('bd_launch_review');
    if(!root.isConnected)return;
    const counts=[
      ['Imported units',audit.units],['Units needing voting review',audit.voting_review],
      ['Approved homeowner accounts',audit.owner_accounts],['Portal library files',audit.library_files],
      ['Portal request attachments',audit.request_files],['Uploads missing a record',audit.unassigned_files]
    ];
    const table=rows=>`<dl class="audit-counts">${rows.map(([name,total])=>`<dt>${esc(name)}</dt><dd>${esc(total)}</dd>`).join('')}</dl>`;
    root.innerHTML=heading('Launch review')+`<article><h2>Portal inventory</h2>${table(counts)}</article>
      <article><h2>Legacy archive records</h2>${table(Object.entries(audit.archive).sort())}</article>
      <article><h2>Review checklist</h2><ul>
        <li>Reconcile source files and verify permissions before importing them.</li>
        <li>Resolve voting designations before electronic voting.</li>
        <li>Review owner access and communication preferences.</li>
      </ul></article>`;
  }

  function list(){
    if(page==='Discussions')return topicList();
    if(page==='Board polls')return surveys();
    if(page==='Proxy register'&&state.permissions.elections)return proxyRegister();
    if(page==='Launch review'&&state.permissions.launch)return launchReview();
    root.innerHTML='<p>This section requires additional permissions.</p>';
  }

  root.addEventListener('click',event=>{
    const control=event.target.closest('[data-panel]');
    if(!control)return;
    const {panel:action,value}=control.dataset;
    run(async()=>{
      switch(action){
        case 'back':return list();
        case 'filter':filter=value;limit=15;return paint();
        case 'more-topics':limit+=15;return paint();
        case 'vote':{
          const t=topics.find(row=>row.id===value);
          const old=t.vote||0, choice=Number(control.dataset.vote);
          const vote=choice===old?0:choice;
          await rpc('bd_community_work',{op:'vote',p:{id:value,vote}});
          t.likes=(t.likes||0)+Number(vote===1)-Number(old===1);
          t.dislikes=(t.dislikes||0)+Number(vote===-1)-Number(old===-1);
          t.vote=vote;
          control.closest('.votes').innerHTML=reactions(t);
          return;
        }
        case 'pin':{
          const pin=!topics.find(t=>t.id===value).pinned_at;
          return submit('pin_topic',{id:value,pin},pin?'Post pinned.':'Post unpinned.');
        }
        case 'delete-topic':
          if(!confirm('Permanently delete this post and all its comments?'))return;
          await rpc('bd_community_work',{op:'delete_topic',p:{id:value}});
          remember('');
          await refresh();
          return message('Post deleted.');
        case 'notify':return save('bd_topic_notifications',{topic_id:topic.id,enabled:!!topic.muted},topic.muted?'Notifications resumed.':'Discussion muted.');
        case 'topic':return showTopic(value);
        case 'new-topic':
          root.innerHTML=heading('New discussion')+`<form data-community="topic">${field('Title','title',120)}
            <label>Audience<select name="audience">${state.board||state.member?'<option value="board">Board only</option>':''}${state.board||state.units.length?'<option value="owners">All owners and board admins</option>':''}</select></label>
            ${box('Message','body',6000)}${buttons('Start discussion')}</form>`;
          break;
        case 'topic-status':return submit('topic_status',{id:topic.id,status:value,previous:topic.status},'Discussion updated.');
        case 'restore-reply':
        case 'hide-reply':return submit('reply_visibility',{id:value,hidden:action==='hide-reply'},'Reply updated.');
        case 'new-survey':
          root.innerHTML=heading('New survey')+`<form data-community="poll">${field('Question','title',120)}
            ${box('Details','body',4000,false)}${box('Choices · 2 to 8, one per line','choices',1000)}
            ${buttons('Save survey draft')}</form>`;
          break;
        case 'poll-open':return submit('poll_state',{id:value,state:'Open'},'Survey open to the board.');
        case 'poll-close':return submit('poll_state',{id:value,state:'Closed'},'Survey closed.');
        case 'new-proxy':
          root.innerHTML=heading('Record a verified proxy')+`<form data-community="proxy">
            <label>Meeting<select name="meeting" required>${meetings.filter(e=>!e.archived).map(e=>
              `<option value="${esc(e.id)}">${esc(e.title)} · ${stamp(e.starts_at)}</option>`).join('')}</select></label>
            <label>Unit<select name="unit" required><option value="">Choose…</option>
              ${state.review.filter(u=>u.voting_labels===1).map(u=>`<option>${esc(u.code)}</option>`).join('')}</select></label>
            ${field('Proxy holder','holder',120)}${field('Signed form reference','reference',300)}
            <label class="check-row"><input type="checkbox" required> I verified the signed form and the owner’s eligibility.</label>
            ${buttons('Record proxy')}</form>`;
          break;
        case 'void-proxy':
          selectedProxy=value;
          root.innerHTML=heading('Void proxy record')+`<form data-community="void_proxy">
            ${field('Reason','reason',300)}${buttons('Confirm void')}</form>`;
          break;
      }
    });
  });

  root.addEventListener('submit',event=>{
    event.preventDefault();
    const form=event.target;
    const op=form.dataset.community;
    const p=Object.fromEntries(new FormData(form));
    run(()=>{
      if(op==='topic'||op==='reply'){
        if(!p.body.trim()||(op==='topic'&&!p.title.trim()))throw new Error('Please fill in all fields.');
        if(op==='reply'){
          p.id=topic.id;
          return submit(op,p,'Comment posted.');
        }
      }
      if(op==='answer')p.id=form.dataset.id;
      if(op==='void_proxy')p.id=selectedProxy;
      if(op==='poll')p.choices=p.choices.split('\n').map(choice=>choice.trim()).filter(Boolean);
      return submit(op,p,'Saved.');
    });
  });

  if(page==='Discussions')root.classList.add('discussion-feed');
  if(page==='Discussions'&&selection?.id){run(()=>showTopic(selection.id))}
  else run(list);
}
