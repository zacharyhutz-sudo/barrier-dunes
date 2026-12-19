export const easternToday=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
export const overdue=r=>r.status!=='Resolved' && r.due_on && r.due_on<easternToday();
export function downloadRows(name,rows){
  if(!rows.length)return;
  const fields=Object.keys(rows[0]);
  const quote=value=>{
    const raw=String(value??'');
    return '"'+(/^[\s\u0000-\u001f]*[=+@-]/.test(raw)?"'":'')+raw.replaceAll('"','""')+'"';
  };
  const csv=[fields,...rows.map(row=>fields.map(k=>row[k]))].map(line=>line.map(quote).join(',')).join('\r\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  link.download='Barrier-Dunes-'+name+'-'+easternToday()+'.csv';
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export function dashboard(data,esc,date){
  const {requests,summary:s}=data;
  const open=requests.filter(r=>r.status!=='Resolved');
  const metric=(label,count,page,filter='')=>`<button data-do="page" data-value="${page}" data-filter="${filter}"><b>${count}</b>${label}</button>`;
  const latest=open.slice().sort((a,b)=>Number(!!overdue(b))-Number(!!overdue(a))||Number(b.priority==='Urgent')-Number(a.priority==='Urgent')).slice(0,5);
  return `<section class="ops-metrics">
    ${metric('Overdue',open.filter(overdue).length,'Requests','Overdue')}
    ${metric('Unassigned',open.filter(r=>!r.assigned_to&&!r.technician).length,'Requests','Unassigned')}
    ${metric('Unit needed',open.filter(r=>!r.unit).length,'Requests','Unit needed')}
    ${s?metric('Pending invites',s.pending,'Invitations')+metric('Owner accounts',s.owners,'Invitations')+metric('Reports & exports','<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-7-7 7 7-7 7"/></svg>','Reports'):''}
    </section><div class="columns"><section><h2>Open work</h2>${latest.map(r=>`<button class="job-row" data-do="ticket" data-value="${esc(r.id)}">
    <small>${esc(r.unit||'Unit needed')} · ${overdue(r)?'Overdue':esc(r.priority||'Normal')}</small>${esc(r.title)}</button>`).join('')||'<p>No open work.</p>'}</section>
    ${s?`<section><h2>Recent activity</h2><article>${(s.activity||[]).map(a=>`<div class="line"><span>${esc(a.action.replace(/[_-]/g,' '))}</span><small>${date(a.happened_at,true)}</small></div>`).join('')||'No recent activity.'}</article>
    <p>${s.listed} library files · ${(s.bytes/1048576).toFixed(1)} MB of portal uploads</p></section>`:''}</div>`;
}
export function reportPanel(root,client,data,esc){
  const names={requests:'Service requests',units:'Unit directory',posts:'Announcement engagement',storage:'Portal storage',participation:'Survey participation',responses:'Survey results'};
  if(data.community?.polls?.length)names.surveys='Earlier board poll results';
  if(data.permissions.elections)names.elections='Election participation';
  if(data.permissions.reports)Object.assign(names,{contacts:'Phone & email directory',mailing:'Imported mailing addresses',voting:'Voting eligibility',registrations:'Registration history',activity:'Activity log',exclusions:'Email exclusions',history:'Original service history'});
  root.innerHTML=`<div class="line"><h1>Reports</h1><button class="primary" disabled>Export CSV</button></div>
    <div class="property-tools"><label>Report<select>${Object.entries(names).map(([key,label])=>`<option value="${key}">${esc(label)}</option>`).join('')}</select></label>
    <label>Filter rows<input type="search" placeholder="Search any column"></label></div>
    <p role="status"></p><div class="report-scroll" tabindex="0"></div>
    <p class="quiet">Exports include every matching row. Keep downloaded association records private. Marked read counts reflect explicit actions in the portal.</p>`;
  const select=root.querySelector('select'),search=root.querySelector('input'),output=root.querySelector('.report-scroll'),status=root.querySelector('[role=status]'),download=root.querySelector('button');
  let rows=[],filtered=[],generation=0;
  function paint(){
    const query=search.value.toLowerCase().trim();
    filtered=rows.filter(row=>Object.values(row).join(' ').toLowerCase().includes(query));
    download.disabled=!filtered.length;
    status.textContent=filtered.length+' of '+rows.length+' rows'+(filtered.length>100?' · showing first 100':'');
    const fields=Object.keys(rows[0]||{});
    output.innerHTML=filtered.length?`<table><thead><tr>${fields.map(k=>`<th>${esc(k.replaceAll('_',' '))}</th>`).join('')}</tr></thead><tbody>${filtered.slice(0,100).map(row=>`<tr>${fields.map(k=>`<td>${esc(row[k]??'—')}</td>`).join('')}</tr>`).join('')}</tbody></table>`:'<p>No matching records.</p>';
  }
  async function refresh(){
    const id=++generation,report=select.value;
    rows=[];filtered=[];search.value='';download.disabled=true;output.replaceChildren();status.textContent='Loading…';
    if(report==='requests')rows=data.requests.map(({technician,...row})=>({...row,overdue:!!overdue(row),technician:data.technicians?.find(t=>t.id===technician)?.name||''}));
    else if(report==='units')rows=data.review||[];
    else if(['participation','responses','elections'].includes(report)){
      const result=await client.rpc('bd_participation_list',{formal:report==='elections'}).catch(()=>({error:true}));
      if(id!==generation)return;
      if(result.error){status.textContent='Unable to load participation. Refresh to retry.';return}
      const forms=result.data.forms;
      if(report==='elections')rows=forms.map(f=>({election:f.title,status:f.status,deadline:f.closes,quorum:f.quorum,represented:f.represented,ballots:f.count}));
      if(report==='participation')rows=forms.map(f=>({survey:f.title,status:f.status,audience:f.audience,group:f.scope,deadline:f.closes,responses:f.count}));
      if(report==='responses')rows=forms.filter(f=>f.results).flatMap(f=>surveyRows(f).map(r=>({survey:f.title,...r})));
    }else{
      const result=await client.rpc('bd_report',{report}).catch(()=>({error:true}));
      if(id!==generation)return;
      if(result.error){status.textContent='Report unavailable. Refresh to retry.';return}
      rows=result.data;
    }
    paint();
  }
  select.onchange=refresh;search.oninput=paint;download.onclick=()=>downloadRows(select.value,filtered);
  refresh();
}

export function surveyRows(f){
    return f.questions.flatMap((q,i)=>{
      const values=f.results[i];
      if(!values)return [];
      if(q.type==='comment')return values.map(value=>({question:q.prompt,answer:value,count:'',percent:''}));
      return q.choices.map((answer,j)=>({question:q.prompt,answer,count:values[j],percent:f.count?Math.round(values[j]*1000/f.count)/10:0}));
    });
  }
