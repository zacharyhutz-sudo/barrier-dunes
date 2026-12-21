import {downloadRows,surveyRows} from './operations.js';

const recipients={owners:'All owners',voters:'Voting owners',board:'Board members and admins',managers:'Rental managers',unit:'One unit',street:'One street'};
export async function participationPanel(root,client,data,esc,formal,deepLink){
  const name=formal?'Proxy Voting':'Survey';
  const time=v=>new Date(v).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/New_York'})+' ET';
  const btn=(action,label,id='',primary=false)=>`<button type="button" data-part="${action}" data-key="${esc(id)}" class="${primary?'primary':''}">${esc(label)}</button>`;
  const heading=(title,actions='')=>`<div class="line"><h1>${esc(title)}</h1><div>${actions}</div></div>`;
  const back=()=>btn('list','Back to '+name.toLowerCase());
  const check=(key,label,on=false,required=false)=>`<label class="check"><input type="checkbox" name="${key}" ${on?'checked':''} ${required?'required':''}>${esc(label)}</label>`;
  const options=(pairs,value)=>pairs.map(([k,l])=>`<option value="${esc(k)}" ${k===value?'selected':''}>${esc(l)}</option>`).join('');
  const meetings=data.entries.filter(e=>e.kind==='event'&&e.audience==='owners'&&!e.archived&&Date.parse(e.starts_at)>Date.now());
  let state,active,busy=false;
  const status=root.closest('#hoa').querySelector('#portal-message');
  const say=text=>{if(root.isConnected&&status)status.textContent=text};
  const paint=html=>{root.innerHTML=html;root.scrollIntoView({block:'start'})};
  async function run(fn){
    if(busy)return;
    busy=true;root.inert=true;say('');
    try{await fn()}catch(e){say(e.public||'Unable to complete this action. Refresh to verify the current status.')}
    finally{root.inert=false;busy=false}
  }
  async function rpc(proc,args){
    const {data:response,error}=await client.rpc(proc,args);
    if(error)throw {public:error.code==='P0001'?error.message:error.code==='23505'?'Already recorded. Refresh to check your status.':'Access or eligibility changed. Refresh and try again.'};
    return response;
  }
  async function load(id){
    state=await rpc('bd_participation_list',{formal});
    if(!root.isConnected)return;
    const target=state.forms.find(f=>f.id===id);
    if(target)detail(target);
    else{list();if(id)say('This item is unavailable for your account.')}
  }
  async function write(op,p,message){
    const id=await rpc('bd_participate',{op,p});
    await load(op==='discard'?null:id);
    if(op==='cast'){
      const {data}=await client.rpc('bd_governance',{op:'mine',p:{}});
      const receipt=data?.receipts?.find(r=>r.unit===p.unit&&r.form===id);
      message+=' '+(receipt?'Receipt '+receipt.receipt+'. ':'')+'View your receipts under Delivery & voting.';
    }
    say(message);
  }
  function list(){
    active=null;
    const issues=state.issues||[];
    const intro=formal&&state.manage?`<article class="gate"><strong>Election readiness</strong>
      <p>Formal voting requires separate clearance for each meeting and one confirmed voter per unit. Drafts stay private. Paper proxies are managed in Proxy register.</p>
      <details><summary>${issues.length} units need review</summary><p>Check the designation against the association records.</p>
      ${issues.map(u=>`<a href="?property=${encodeURIComponent(u)}">${esc(u)}</a>`).join('')}</details></article>`:'';
    paint(heading(name,state.manage?btn('new',formal?'New election':'New survey','',true):'')+intro+
      (state.forms.length?`<div class="property-tools"><label>Search<input type="search" id="find-form"></label><label>Status<select id="form-status"><option>All</option>${state.manage?'<option>Draft</option>':''}<option>Published</option><option>Closed</option></select></label></div><div id="forms"></div>`:
       `<p class="quiet">${formal?'No elections or proxy requests are available.':'No surveys are available.'}</p>`));
    if(!state.forms.length)return;
    const show=()=>{
      const query=root.querySelector('#find-form').value.toLowerCase(),filter=root.querySelector('#form-status').value;
      root.querySelector('#forms').innerHTML=state.forms.filter(f=>f.title.toLowerCase().includes(query)&&(filter==='All'||filter===f.status)).map(f=>
        `<article><div class="line"><small>${esc(f.status)} · ${esc(time(f.closes))}</small>
        <span class="tag">${f.responded?'Completed':formal?f.proxies.filter(p=>p.state==='Pending').length+' pending proxies':f.minutes+' min'}</span></div>
        <h3>${esc(f.title)}</h3><p>${esc(f.description)}</p>
        <div class="line">${btn('open',!formal&&f.eligible&&f.status==='Published'&&!f.responded?'Respond':'View',f.id,true)}
        ${state.manage?`<span>${f.count} ${formal?'ballots':'responses'}</span>`:''}</div></article>`).join('')||'<p>No matches.</p>';
    };
    root.querySelector('#find-form').oninput=show;root.querySelector('#form-status').onchange=show;show();
  }
  function addQuestion(q={}){
    const block=document.createElement('fieldset');
    block.innerHTML=`<legend>Question</legend>
      <label>Question text<input name="prompt" required maxlength="500" value="${esc(q.prompt)}"></label>
      ${formal?'':'<label>Response type<select name="type"><option value="choice">Multiple options</option><option value="comment">Comment box</option></select></label>'}
      <div class="answers"><label>Options · one per line<textarea name="choices" rows="4" required maxlength="8040">${esc(q.choices?.join('\n'))}</textarea></label>
      ${formal?`<label>Maximum selections<input type="number" name="limit" min="1" max="40" value="${q.limit||1}" required></label>`:''}</div>
      ${btn('remove','Remove question')}`;
    const mode=block.querySelector('select');
    if(mode){
      mode.value=q.type||'choice';
      mode.onchange=()=>{
        block.querySelector('.answers').hidden=mode.value==='comment';
        block.querySelector('textarea').disabled=mode.value==='comment';
      };
      mode.onchange();
    }
    root.querySelector('#questions').append(block);
  }
  function editor(f={}){
    if(formal&&!meetings.length){
      paint(heading('New election',back())+'<article><h3>Add a meeting first</h3><p>Create a future event in Events and set its visibility to All owners. You can then prepare a private election draft.</p><button data-do="page" data-value="Calendar">Open Events</button></article>');return;
    }
    paint(heading(formal?'New election':'New survey',back())+`<form id="author-form">
      <small>1 · Details</small><label>Title<input name="title" required maxlength="120" value="${esc(f.title)}"></label>
      <label>Description<textarea name="description" rows="3" maxlength="4000">${esc(f.description)}</textarea></label>
      ${formal?`<label>Meeting<select name="meeting" required>${options(meetings.map(e=>[e.id,e.title+' · '+time(e.starts_at)]),f.meeting)}</select></label>
      <label>Units required for quorum<input type="number" name="quorum" min="1" max="${data.review.length}" required value="${esc(f.quorum)}"></label>
      <label>Meeting terms and proxy instructions<textarea name="terms" rows="5" maxlength="4000" required>${esc(f.terms)}</textarea></label>`:
      `<label>Recipients<select name="audience">${options(Object.entries(recipients),f.audience)}</select></label>
      <label id="scope-label">Group<select name="scope"></select></label>
      <label>Estimated minutes<input type="number" name="minutes" min="1" max="180" required value="${f.minutes||5}"></label>
      <label>Thank-you message<textarea name="thanks" maxlength="600" required>${esc(f.thanks||'Thank you. Your response was recorded.')}</textarea></label>
      ${check('delayed','Hide results until the survey closes',f.delayed??true)}
      ${check('shared','Let recipients view aggregate choice results. Comments stay with admins.',f.shared)}`}
      <label>Deadline · Eastern time<input type="datetime-local" name="closes" required></label>
      <h2>2 · Questions</h2><div id="questions"></div>${btn('add','Add question')}
      <button class="primary">Review</button></form><div id="review" hidden></div>`);
    const form=root.querySelector('form');
    if(!formal){
      const {audience,scope}=form.elements;
      audience.onchange=()=>{
        const codes=data.review.map(u=>u.code);
        const list=audience.value==='street'?[...new Set(codes.map(c=>c.slice(0,2)))]:audience.value==='unit'?codes:[];
        scope.innerHTML=options(list.map(c=>[c,c]),f.scope);
        scope.disabled=!list.length;scope.parentElement.hidden=scope.disabled;
      };audience.onchange();
    }
    (f.questions||[{}]).forEach(addQuestion);
  }
  let draft;
  function review(form){
    const values=Object.fromEntries(new FormData(form));
    const questions=Array.from(form.querySelectorAll('fieldset'),block=>{
      const prompt=block.querySelector('input').value.trim();
      if(!prompt)throw {public:'Enter each question.'};
      if(block.querySelector('select')?.value==='comment')return {prompt,type:'comment'};
      const choices=block.querySelector('textarea').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      const limit=Number(block.querySelector('[name=limit]')?.value||1);
      if(choices.length<2||choices.length>40||choices.some(s=>s.length>200)||new Set(choices.map(c=>c.toLowerCase())).size!==choices.length||limit>choices.length)
        throw {public:'Use 2 to 40 distinct options per question and check the selection limit.'};
      return {type:'choice',prompt,choices,limit};
    });
    if(!questions.length)throw {public:'Add a question first.'};
    const {title,description,meeting,quorum,terms,audience,scope,minutes,thanks,closes}=values;
    draft={title,description,meeting,quorum,terms,audience,scope,minutes,thanks,closes,questions,shared:!!values.shared,delayed:!!values.delayed};
    form.hidden=true;
    const preview=root.querySelector('#review');preview.hidden=false;
    preview.innerHTML=`<article><small>3 · Review</small><h2>${esc(title)}</h2><p>${esc(description)}</p>
      <p>${formal?esc(meetings.find(m=>m.id===meeting)?.title)+' · Quorum '+esc(quorum):esc(recipients[audience])+' '+esc(scope)} · ${esc(closes.replace('T',' '))} ET</p>
      <p>${esc(terms||thanks)}</p>${outline(draft)}${btn('edit','Back to edit')}${btn('draft','Save draft','',true)}
      <p>Saving a draft does not publish it.</p></article>`;preview.scrollIntoView({block:'start'});
  }
  function outline(f){
    return f.questions.map((q,i)=>`<h3>${i+1}. ${esc(q.prompt)}</h3><p>${q.type==='comment'?'Comment box':esc(q.choices.join(' · '))+(q.limit>1?' · Choose up to '+q.limit:'')}</p>`).join('');
  }
  function sign(f){
    return `<p>${esc(f.terms)}</p><label>Type your full name<input name="signature" required maxlength="160" autocomplete="name"></label>${check('agree','I agree to these terms and confirm I am authorized to act for this unit.',false,true)}`;
  }
  function answer(f,unit=''){
    paint(heading(f.title,btn('open','Back',f.id))+`<form id="respond"><p>${esc(f.description)}</p>
      ${formal?`<h2>Unit ${esc(unit)}</h2><input type="hidden" name="unit" value="${esc(unit)}">`:'<p>All questions are required. You can submit once.</p>'}
      ${f.questions.map((q,i)=>`<fieldset><legend>${i+1}. ${esc(q.prompt)}</legend>
        ${q.type==='comment'?`<textarea aria-label="Comment ${i+1}" name="q${i}" required rows="4" maxlength="2000"></textarea>`:
         (q.limit>1?`<p>Select up to ${q.limit}.</p>`:'')+q.choices.map((c,j)=>`<label class="check"><input type="${q.limit>1?'checkbox':'radio'}" name="q${i}" value="${j}" ${q.limit>1?'':'required'}>${esc(c)}</label>`).join('')}</fieldset>`).join('')}
      ${formal?sign(f):''}<button class="primary">${formal?'Submit ballot':'Submit response'}</button></form>`);
  }
  function election(f){
    const open=f.status==='Published'&&f.cleared;
    const summary=state.manage?`<article><h3>Quorum tracking</h3>
      <p>${f.represented} of ${f.quorum} units represented · ${f.count} ballots cast</p>
      <progress value="${Math.min(f.represented,f.quorum)}" max="${f.quorum}"></progress>
      <p>Each unit with an approved proxy or a recorded ballot counts once. Confirm final attendance separately.</p>
      ${f.attendance?.length?btn('attendance','Export participation'):''}
      ${f.proxies.length?btn('proxies','Export proxy history'):''}</article>`:'';
    const actions=f.units.map(u=>{
      const proxy=f.proxies.find(d=>d.own&&d.unit===u.code&&['Pending','Approved'].includes(d.state));
      return `<article><small>${u.delegated?'Acting as proxy':'Designated voter'}</small><h3>Unit ${esc(u.code)}</h3>
        ${u.voted?'Ballot recorded':!open?'Voting unavailable':
          (proxy?btn('withdraw','Withdraw proxy',proxy.id):btn('vote','Complete ballot',u.code,true))+
          (u.delegated?'':btn('appoint',proxy?'Replace proxy':'Appoint proxy',u.code))}</article>`;
    }).join('');
    return summary+actions+(f.proxies.length?'<h2>Proxy requests</h2>':'')+f.proxies.map(d=>
      `<article><small>${esc(d.unit)} · ${esc(time(d.submitted))}</small><h3>${esc(d.state)}</h3>
      <p>${esc(d.signature)} appointed ${esc(d.holder)}</p><p>${esc(d.reason)}</p>
      ${open&&d.state==='Pending'&&d.reviewable?btn('approve','Approve',d.id,true)+btn('reject','Reject',d.id):''}</article>`).join('');
  }
  function detail(f){
    active=f;
    const pending=f.status==='Draft';
    const open=f.status==='Published';
    const locked=formal&&(!f.cleared||state.issues?.length);
    const meeting=data.entries.find(e=>e.id===f.meeting);
    const canRespond=!formal&&f.eligible&&open&&!f.responded;
    paint(heading(f.title,back())+`<article><small>${esc(f.status)} · ${esc(time(f.closes))}</small>
      <p>${esc(f.description)}</p>${meeting?`<p><strong>${esc(meeting.title)}</strong> · ${esc(time(meeting.starts_at))}</p>`:''}<p>${formal?esc(f.terms):esc(recipients[f.audience])+' '+esc(f.scope)+' · '+f.minutes+' min'}</p>
      ${f.responded?`<p class="quiet">${esc(f.thanks)} Your response is final.</p>`:''}
      ${canRespond?btn('answer','Complete survey','',true):''}
      ${state.manage&&pending?(Date.parse(f.closes)<=Date.now()?'<p>Deadline passed. Use as template to choose a new deadline.</p>':locked?'<p class="quiet">Publication locked until this election is cleared and voter review is complete.</p>':btn('publish',formal?'Open voting':'Publish survey','',true))+btn('discard','Discard draft'):''}
      ${state.manage?btn('duplicate','Use as template'):''}
      ${state.manage&&open&&!formal?btn('close','Close survey')+btn('link','Copy survey link'):''}
      ${state.manage&&!formal?`<p>${f.count} responses · ${f.shared?'Choice totals shared':'Results restricted to admins'} · ${f.delayed?'Results after closing':'Live results'}</p>`:''}
      ${pending?outline(f):''}</article>
      ${formal?election(f):''}
      ${f.results?`<section><div class="line"><h2>${formal?'Ballot totals':'Responses'} · ${f.count}</h2>${state.manage&&surveyRows(f).length?btn('export','Export results'):''}</div>
      ${f.questions.map((q,i)=>`<article><h3>${esc(q.prompt)}</h3>${!f.results[i]?'<p>Comments are private.</p>':q.type==='comment'?f.results[i].map(c=>`<p>${esc(c)}</p>`).join(''):
       q.choices.map((c,j)=>`<div class="line"><span>${esc(c)}</span><strong>${f.results[i][j]} · ${f.count?Math.round(100*f.results[i][j]/f.count):0}%</strong></div>
        <progress max="${f.count||1}" value="${f.results[i][j]}"></progress>`).join('')}</article>`).join('')}</section>`:''}`);
  }
  root.onclick=e=>{
    const b=e.target.closest('[data-part]');if(!b)return;
    const {part:action,key}=b.dataset;
    run(async()=>{
      const f=active;
      if(action==='new')return editor();
      if(action==='duplicate')return editor(f);
      if(action==='list')return list();
      if(action==='open')return detail(state.forms.find(x=>x.id===key));
      if(action==='add'){
        if(root.querySelectorAll('fieldset').length>=30)return say('Maximum 30 questions.');
        addQuestion();root.querySelector('fieldset:last-child').scrollIntoView({block:'nearest'});return;
      }
      if(action==='remove')return b.closest('fieldset').remove();
      if(action==='edit'){root.querySelector('form').hidden=false;root.querySelector('#review').hidden=true;return}
      if(action==='draft')return write('draft',draft,'Private draft saved.');
      if(['publish','discard','close'].includes(action)&&confirm(b.textContent+' for “'+f.title+'”?')){
        return write(action,{id:f.id},'Status updated.');
      }
      if(action==='answer'||action==='vote')return answer(f,key);
      if(action==='link'){
        const link=location.origin+location.pathname+'?survey='+f.id;
        try{await navigator.clipboard.writeText(link);say('Link copied. Only eligible accounts can respond.')}
        catch{prompt('Copy survey link',link)}
      }
      if(action==='export')downloadRows('results',surveyRows(f));
      if(action==='attendance')downloadRows('participation',f.attendance);
      if(action==='proxies')downloadRows('proxy-register',f.proxies.map(({unit,signature,holder,state,reason,submitted,reviewed})=>({unit,signature,holder,state,reason,submitted,reviewed})));
      if(action==='appoint')paint(heading('Appoint proxy',btn('open','Back',f.id))+`<form id="appoint"><h2>Unit ${esc(key)}</h2>
        <input type="hidden" name="unit" value="${esc(key)}"><p>Choose another registered owner. Your new request replaces any earlier appointment and requires approval. You can withdraw before a ballot is cast or voting closes.</p>
        <label>Proxy’s login email<input name="email" type="email" required></label>${sign(f)}<button class="primary">Submit for review</button></form>`);
      if(action==='withdraw'&&confirm('Withdraw this appointment?'))return write('withdraw',{id:f.id,unit:f.proxies.find(d=>d.id===key).unit,appointment:key},'Proxy withdrawn.');
      if(action==='approve'||action==='reject'){
        const approve=action==='approve';
        const note=approve?'':prompt('Reason for rejection');
        if(note===null||(approve&&!confirm('Approve this appointment after verifying the owner and holder?')))return;
        await rpc('bd_review_proxy',{appointment:key,approve,note});await load(f.id);
      }
    });
  };
  root.onsubmit=e=>{
    e.preventDefault();e.stopPropagation();
    const form=e.target,fields=new FormData(form);
    run(async()=>{
      if(form.id==='author-form')return review(form);
      const p={id:active.id,unit:fields.get('unit'),signature:fields.get('signature'),agree:fields.has('agree')};
      if(form.id==='appoint')return write('appoint',{...p,email:fields.get('email')},'Proxy submitted for review.');
      p.answers=active.questions.map((q,i)=>{
        const values=fields.getAll('q'+i);
        if(!values.length||values.length>(q.limit||1))throw {public:'Check question '+(i+1)+' and its selection limit.'};
        return q.type==='comment'?values[0].trim():values.map(v=>q.choices[Number(v)]);
      });
      if(confirm('Submit now? Your '+(formal?'ballot':'response')+' cannot be changed.'))return write(formal?'cast':'respond',p,formal?'Ballot recorded.':'Response recorded.');
    });
  };
  root.textContent='Loading…';
  await run(()=>load(deepLink));
}
