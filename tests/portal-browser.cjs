// Standalone test with Playwright and Chromium. Only synthetic local fixtures.
const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 try{
 for(const width of [375,1280])for(const board of [true,false]){
 const p=await browser.newPage({viewport:{width,height:850}});
 const errors=[];
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});p.setDefaultTimeout(2500);
 await p.route('https://portal.example.invalid/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Portal fixture</title>'}));
 await p.goto('https://portal.example.invalid/');
 await p.setContent('<meta name="viewport" content="width=device-width"><section id="hoa" data-admin="/admin/"><div id="portal-content"></div><p id="portal-message"></p></section>');
 await p.addStyleTag({path:'src/styles/portal.css'});
 const archive=fs.readFileSync('src/scripts/hoaArchive.js','utf8').replaceAll('export ','');
 const properties=fs.readFileSync('src/scripts/properties.js','utf8').replaceAll('export ','');
 const communications=fs.readFileSync('src/scripts/communications.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
 const operations=fs.readFileSync('src/scripts/operations.js','utf8').replaceAll('export ','');
 const workflows=fs.readFileSync('src/scripts/workflows.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
 const community=fs.readFileSync('src/scripts/community.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
 const invitations=fs.readFileSync('src/scripts/invitations.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
 const participation=fs.readFileSync('src/scripts/participation.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
 const navigation=fs.readFileSync('src/scripts/navigation.js','utf8').replaceAll('export ','');
 const governance=fs.readFileSync('src/scripts/governance.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
 const records=fs.readFileSync('src/scripts/records.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
 const portal=fs.readFileSync('src/scripts/portal.js','utf8').replace(/^import .*;/gm,'').replace('export function','function');
 await p.addScriptTag({content:'{'+governance+';window.governancePanel=governancePanel;}{'+records+';window.recordsPanel=recordsPanel;}'+'\n'+navigation+'\n'+participation+'\n'+operations+'\n'+invitations+'\n'+properties+'\n'+archive+'\n'+communications+'\n'+workflows+'\n'+community+'\n'+portal});
 await p.evaluate(board=>{
 const state={board,summary:board?{owners:0,pending:0,bytes:0,listed:0,activity:[]}:null,units:board?[]:['PS111'],review:board?[{code:'PS111',owner_rows:1,manager_rows:0,voting_labels:1}]:null,entries:[],requests:[{id:'r',status:'Open',unit:'PS111',title:'Drain',body:'<img src=x onerror=alert(1)>',created_at:new Date().toISOString()}]};
 const updates={notices:[],groups:{board:{contacts:2},'unit:PS111':{contacts:1,units:1}},feed:[{item_type:'request',item_id:'r',stamp:new Date().toISOString(),unread:true,title:'Drain',body:'Open'}]};
 const forms=[];
 const discussion={president:board,topics:[],polls:[],proxies:[]};
 const details={updates:[],files:[]};
 window.calls=[];
 window.savedFiles=[];window.library=[];
 
 startPortal({auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}}),signOut:async()=>({}),onAuthStateChange:()=>{}},
 storage:{from:bucket=>({upload:async(key,file)=>{
   window.savedFiles.push({bucket,key,name:file.name,file});return {error:null};
 },download:async key=>({data:window.savedFiles.find(f=>f.key===key).file})})},
 rpc:async(name,args)=>{
 if(name==='bd_governance'){
 if(args.op==='overview')return {data:{routes:[{unit:'PS111',name:'Fixture',channel:'Mail'}],mode:'off',duties:window.duties||[]}};
 if(args.op==='duty')window.duties=[args.p];
 if(args.op==='check')return {data:{echo:args.p.challenge,checked:new Date().toISOString()}};
 if(args.op==='choose')window.chosen=args.p;
 return {data:{enabled:window.chosen?.enabled?['Notice']:[],terms:{Notice:'Meeting consent',Voting:'Voting consent'},units:['PS111']}};
 }
 if(name==='bd_records'){
   if(args.op==='overview')return {data:{unmatched:0,urgent:0}};
   if(args.op==='meetings')return {data:window.meetings||[]};
   if(args.op==='meeting')window.meetings=[{...args.p,meeting:'2031-07-01T16:00Z',deadline:'2031-06-17T16:00Z',papers_due:'2031-06-24T16:00Z',version:1,id:'m'}];
   if(args.op==='requests')return {data:[]};
   if(args.op==='request')window.recordsRequest=args.p;
   return {data:{}};
 }
 if(name==='bd_library'){
   if(args.op==='inventory')return {data:[]};
   if(args.op==='list')return {data:[...window.library]};
   if(args.op==='register'){window.library.push({...args.p,id:'fixture'});return {data:'fixture'}}
 }
 if(name==='bd_enrollment_needed')return {data:true};
 if(name==='bd_enrollment'){
   if(args.op==='review')return {data:{rows:['PS111','SC111'].map(unit=>({unit,status:'Ready',email:'demo@example.invalid'})),enabled:false,live:false,subscribers:0}};
   if(args.op==='link'){window.bundle=args.p;return {data:{token:'a'.repeat(64)}}}
   throw Error('Unexpected delivery');
 }
 if(name==='bd_invites'){
   if(args.op==='list')return {data:[]};
   window.invitePayload=args.p;
   return {data:{token:'a'.repeat(64)}};
 }
 if(name==='bd_participation_list')return {data:{forms:forms.filter(f=>!!f.meeting===args.formal),manage:board,issues:['PS111']}};
 if(name==='bd_participate'){
   const {op,p}=args;
   if(op==='draft')forms.unshift({...p,id:'s'+forms.length,status:'Draft',units:[],proxies:[],count:0,eligible:true});
   if(op==='publish')forms[0].status='Published';
   if(op==='respond'){forms[0].responded=true;forms[0].count=1}
   if(op==='close'){forms[0].status='Closed';forms[0].results=[[0,1],['Good']]}
   return {data:forms[0].id};
 }
 if(name==='bd_community')return {data:discussion};
 if(name==='bd_report')return {data:[{unit:'PS111',name:'=TEST',relationship:'Owner',email:'demo@example.invalid'}]};
 if(name==='bd_topic_notifications'){discussion.topics[0].muted=!args.enabled;return {data:null}}
 if(name==='bd_topic')return {data:[]};
 if(name==='bd_launch_review')return {data:{units:199,owner_accounts:0,library_files:1,request_files:1,unassigned_files:0,voting_review:1,archive:{files:2312}}};
 if(name==='bd_community_work'){
   const {op,p}=args;
   if(op==='topic')discussion.topics.push({...p,id:'discussion',status:'Open',replies:0,updated_at:new Date().toISOString()});
   if(op==='topic_status')discussion.topics[0].status=p.status;
   if(op==='poll')discussion.polls.push({...p,id:'survey',state:'Draft',counts:[0,0],created_at:new Date().toISOString()});
   if(op==='poll_state')discussion.polls[0].state=p.state;
   if(op==='answer'){discussion.polls[0].selection=Number(p.choice);discussion.polls[0].counts[Number(p.choice)-1]=1}
   if(op==='proxy')discussion.proxies.push({...p,id:'px',checked_at:new Date().toISOString()});
   return {data:'ok'};
 }
 if(name==='bd_resource_save'){
   const {p}=args;
   const row={...p,id:p.id||p.kind,starts_at:p.when?new Date(p.when).toISOString():null,created_at:new Date().toISOString(),archived:p.archived==='true'};
   state.entries=state.entries.filter(e=>e.id!==row.id).concat(row);
   return {data:row.id};
 }
 if(name==='bd_request_detail')return {data:details};
 if(name==='bd_request_work'){
   const {op,p}=args;
   if(op==='create'){
     window.calls.push('request');
     state.requests.push({...p,id:'n',status:'Open',created_at:new Date().toISOString()});
     return {data:'n'};
   }
   if(op==='manage'){
     window.calls.push('status');
     state.requests[0].status=p.status;
   }
   if(op==='attach')details.files.push({object_key:p.key,filename:p.filename});
   return {data:p.id};
 }
 
 if(name==='bd_mail'){
   if(args.op==='count')return {data:2};
   if(args.op==='preview')window.testMail=args.p;
   if(args.op==='subscribe')window.subscribed=args.p.enabled;
   if(args.op==='invite')window.mailed=args.p.token;
   if(args.op==='publish')name='bd_notice_save';
   else return {data:{mode:document.querySelector('#mail-controls')?'off':'live',invitations:true,manage:board,subscribed:window.subscribed}};
 }
 if(name==='bd_communications')return {data:updates};
 if(name==='bd_read_updates'){assertRead(args.items);updates.feed[0].unread=false;return {error:null}}
 function assertRead(items){if(items.length!==1||items[0].item_id!=='r')throw Error('Incorrect receipt')}
 if(name==='bd_notice_save'){
   const {p}=args;window.calls.push(p.state);
   updates.notices=[{...p,id:'fixture',revision:1,scheduled:p.state==='posted'&&!!p.when,publish_at:p.when||null,updated_at:new Date().toISOString()}];
   return {error:null};
 }
 if(name==='bd_properties')return {data:{properties:[{code:'PS111',revision:0},{code:'SC111',revision:0}],
 people:[{name:'Sample owner',unit:'PS111',relationship:'Owner',id:'a',email:'test@example.invalid',phone:'',voter:true}],
 log:[],maintenance:[]}};
 if(name==='bd_property_change'){window.lastChange=args;return {error:null}}
 if(name==='bd_owner_profile')return {data:{profile:args?.changes?{...args.changes,revision:1}:null,directory:[]}};
 if(name==='bd_archive_enabled')return {data:board};
 if(name==='bd_archive' && args.record_id){
   if(args.section==='service')return {data:{rows:[['Title','Example details']],verified_originals:[{title:'Fixture photo',extension:'jpg',bytes:2048}]}};
   if(args.section==='announcements')return {data:{rows:['Feb 2','Test','Notice excerpt',false]}};
   if(args.section==='discussions')return {data:{rows:['Mar 3',1,[['Sample','Feb 1','<b>Forum post</b>']]]}};
 }
 if(name==='bd_archive')return args.record_id?{data:{rows:[['Title','Example details']]}}:{data:{total:1,labels:['Open'],items:[{source_id:1,label:'Open',title:'Example record'}]}};
 if(name==='bd_workspace')return {data:state};
 const {op,p}=args;window.calls.push(op);
 if(op==='draft')state.entries.push({...p,id:'e',audience:'draft',created_at:new Date().toISOString()});
 if(op==='status')state.requests[0].status=p.status;
 if(op==='request')state.requests.push({...p,id:'n',status:'Open',created_at:new Date().toISOString()});
 return {data:'ok'};
 }});
 },board);
 const click=async name=>{
   const control=p.getByRole('button',{name,exact:true});
   if(width<=900&&!(await control.count())&&await p.locator('#sections button').getByText(name,{exact:true}).count()){
     await p.getByRole('button',{name:'More',exact:true}).click();
   }
   await control.click();
 };
 const fit=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await p.locator('.hero').waitFor();await fit();
 if(board){
 await p.locator('.hero [data-value="Compliance"]').click();await click('Add financial report');
 await p.fill('#governance [name=label]','FY 2026');await p.fill('#governance [name=base]','2026-12-31');await click('Save record');
 await p.getByText(/2027-03-31/).waitFor();await fit();
 }else{
 await click('Delivery & voting');await click('Test this device');await p.getByText(/Connection confirmed/).waitFor();
 const card=p.locator('#governance article').first();await card.locator('summary').click();await card.locator('input[name=signature]').fill('Owner');await card.locator('input[name=agree]').check();await card.locator('button').click();
 await p.getByText('Consented',{exact:true}).waitFor();await fit();
 }
 await click('Dashboard');
 await p.locator('.hero [data-value="Notices"]').click();await fit();
 if(board){
   await click('New notice');
   await p.fill('#official [name=meeting]','2031-07-01T12:00');
   await p.fill('#official [name=title]','Member meeting');
   await p.fill('#official [name=agenda]','Budget');
   await p.fill('#official [name=venue]','Clubhouse');
   await p.getByText(/Notice 2031-06-17/).waitFor();await fit();
   await click('Save draft');await p.getByText('Member meeting',{exact:true}).waitFor();
   await click('Manage & document delivery');await fit();
 }else assert.equal(await p.locator('#official form').count(),0);
 await click('Dashboard');
 await p.locator('.hero [data-value="Official records"]').click();await fit();
 if(board){await click('Preservation & backups');await fit()}
 await click('Records requests');
 if(board)await click('Log external request');
 else{
   await click('Request records');
   await p.fill('#official textarea','Minutes');
   await click('Submit request');
   assert.equal(await p.evaluate(()=>window.recordsRequest.unit),'PS111');
 }
 await fit();await click('Dashboard');
 if(width<=900)await click('More');
 await click('Add to home screen');await p.locator('#install-guide[open]').waitFor();await click('Close');
 await fit();
 if(board){
   await p.locator('.ops-metrics [data-value="Reports"]').first().click();
   await p.selectOption('#reports select','contacts');
   await p.locator('#reports td').first().waitFor();await fit();
   const report=p.waitForEvent('download');
   await click('Export CSV');
   assert(fs.readFileSync(await (await report).path(),'utf8').includes("'=TEST"));
   await click('Dashboard');
   await click('Invite someone');
   await p.fill('[name=email]','owner@example.invalid');
   await p.fill('[name=unit]','ps111');
   await click('Create invite link');
   await p.locator('[readonly]').waitFor();await fit();
   assert.equal(await p.inputValue('[readonly]'),'https://portal.example.invalid/#invite='+'a'.repeat(64));
   assert.equal(await p.evaluate(()=>window.invitePayload.unit),'PS111');
   p.once('dialog',dialog=>dialog.accept());
   await click('Email invitation');
   await p.waitForFunction(()=>window.mailed==='a'.repeat(64));
   await p.selectOption('[name=access]','admin');
   p.once('dialog',dialog=>dialog.accept());
   await click('Create invite link');
   await p.locator('[readonly]').waitFor();
   assert.deepEqual(await p.evaluate(()=>window.invitePayload),{access:'admin',email:'owner@example.invalid'});
   await p.getByText('Invitation email paused').waitFor();
   await p.getByText('Review owner roster').click();
   await p.locator('#enrollment select').selectOption('Ready');
   assert.equal(await p.locator('[data-queue]').count(),0);
   await fit();
   await p.getByText('Invite multiple owners').click();
   await click('Load unregistered owners');
   p.once('dialog',dialog=>dialog.accept());
   await click('Create owner links');
   await p.getByText(/1 of 1 links ready/).waitFor();await fit();
   assert.equal(await p.locator('#results input').count(),1);
   assert.deepEqual(await p.evaluate(()=>window.bundle.units),['PS111','SC111']);
 }else {
   assert.equal(await p.getByText('Invite someone').count(),0);
   await click('Phone Book');await p.locator('#directory-search').fill('test');await fit();
   await click('Discussion Forum');await click('New discussion');
   assert.equal(await p.inputValue('[name=audience]'),'owners');
   await p.fill('[name=title]','Community thread');await p.fill('[name=body]','Owner post');await click('Start discussion');
   await click('Open discussion');await click('Mute notifications');await p.getByText('Resume notifications').waitFor();
   assert.equal(await p.getByText('Moderate discussion').count(),0);
 }
 await click('Service Requests');assert.equal(await p.locator('#workspace img').count(),0);
 if(board){
 await click('Unit File');
 await p.locator('#property-search').fill('sample');
 assert.equal(await p.locator('.property-row').count(),1);
 await click('Street map');
 await click('111 Parkside Circle');
 await click('Transfer');
 await p.locator('[name=name]').fill('Test owner');
 await click('Confirm transfer');
 assert.equal(await p.evaluate(()=>window.lastChange.p.unit),'PS111');
 assert.equal(await p.evaluate(()=>window.lastChange.op),'transfer');
 await fit();
 await click('Archive');await p.locator('summary').click();await p.getByText(/Example details/).waitFor();
 await p.getByText('Fixture photo.jpg · 2 KB',{exact:true}).waitFor();await fit();
 await p.selectOption('#archive-section','announcements');
 await p.locator('summary').click();
 await p.getByText('Preview only',{exact:true}).waitFor();
 assert.equal(await p.locator('details a').getAttribute('href'),'https://app.condocontrol.com/announcement/detail/1');
 await p.selectOption('#archive-section','discussions');
 await p.locator('summary').click();
 await p.getByText('<b>Forum post</b>',{exact:true}).waitFor();
 await fit();
 await click('Service Requests');
 await click('Open request');await p.getByText('Manage request',{exact:true}).click();
 await p.selectOption('[name=status]','Resolved');await click('Save request');
 await p.locator('#workflows .tag').getByText('Resolved').waitFor();
 await click('Events');await click('New event');await p.selectOption('[name=audience]','owners');await p.fill('[name=repeat]','3');
 await p.fill('input[name=title]','Fixture meeting');await p.fill('[name=when]','2031-07-03T14:30');await click('Save event');
 await p.getByRole('heading',{name:'Fixture meeting'}).waitFor();await fit();
 const calendar=p.waitForEvent('download');await click('Add to calendar');
 assert(fs.readFileSync(await (await calendar).path(),'utf8').includes('BEGIN:VALARM'));
 await click('Library');await click('Add files');
 await p.locator('[name=uploads]').setInputFiles({name:'minutes.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
 await click('Upload files');await click('Return to Library');
 await click('General · 1');await p.getByText('minutes.pdf',{exact:true}).waitFor();
 await p.fill('#library-query','absent');await p.getByText('No matching documents.').waitFor();
 await click('Discussion Forum');await click('New discussion');
 await p.fill('[name=title]','Fixture thread');await p.fill('[name=body]','Discussion details');await click('Start discussion');
 await click('Open discussion');await p.getByText('Moderate discussion').click();await click('Lock replies');
 await p.getByText('Locked',{exact:true}).waitFor();
 await click('Survey');await click('New survey');await p.fill('[name=title]','Fixture survey');
 await p.fill('[name=closes]','2031-07-01T12:00');await p.fill('[name=prompt]','Which?');await p.fill('[name=choices]','A\nB');
 await click('Add question');await p.locator('[name=type]').last().selectOption('comment');await p.locator('[name=prompt]').last().fill('Why?');
 await click('Review');await click('Save draft');p.once('dialog',d=>d.accept());await click('Publish survey');
 await click('Complete survey');await p.locator('[name=q0]').last().check();await p.fill('[name=q1]','Good');
 p.once('dialog',d=>d.accept());await click('Submit response');await p.getByText(/Your response is final/).waitFor();
 p.once('dialog',d=>d.accept());await click('Close survey');await p.getByText('1 · 100%').waitFor();await fit();
 await click('Proxy Voting');await click('New election');await p.fill('[name=title]','Test election');
 await p.fill('[name=quorum]','1');await p.fill('[name=terms]','Test terms');await p.fill('[name=closes]','2031-07-01T12:00');
 await p.fill('[name=prompt]','Choose');await p.fill('[name=choices]','A\nB');await click('Review');await click('Save draft');
 await p.getByText(/Publication locked/).waitFor();await fit();assert.equal(await p.getByText('Open voting').count(),0);
 await click('Proxy register');await click('Record proxy');
 await p.selectOption('[name=unit]','PS111');await p.fill('[name=holder]','Fixture holder');await p.fill('[name=reference]','Fixture form');
 await p.locator('input[type=checkbox]').check();await click('Record proxy');await p.getByRole('heading',{name:'Fixture holder'}).waitFor();
 await click('Launch review');await p.getByText('2312',{exact:true}).waitFor();await fit();
 await click('Unit review');await p.locator('#find-unit').fill('ZZ');await p.getByText('No matching units').waitFor();
 await click('Announcements');await click('New draft');
 }else{
 await click('Survey');await p.getByText('No surveys are available.').waitFor();assert.equal(await p.getByText('New survey').count(),0);
 await click('Proxy Voting');await p.getByText(/No elections/).waitFor();assert.equal(await p.getByText('New election').count(),0);
 await click('Account');
 await p.locator('input[name=name]').fill('Sample');
 await click('Save preferences');
 await p.getByText('Saved',{exact:true}).waitFor();
 await click('My Unit File');
 await click('New request');
 assert.equal(await p.locator('select[name=unit]').inputValue(),'PS111');
 await click('Cancel');
 assert.equal(await p.getByText('Archive',{exact:true}).count(),0);
 assert.equal(await p.getByText('Unit review').count(),0);await click('New request');
 }
 await p.locator('input[name=title]').fill('Fixture');
 await p.locator('textarea').fill('Sample');
 await click(board?'Save draft':'Submit request');await p.getByRole('heading',{name:'Fixture',exact:true}).waitFor();await fit();
 if(!board){
   await p.locator('[name=file]').setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
   await click('Attach file');await p.getByRole('button',{name:'fixture.pdf'}).waitFor();
   assert.equal(await p.getByRole('button',{name:'Board tools'}).count(),0);
 }

 assert.deepEqual(await p.evaluate(()=>window.calls),board?['status','draft']:['request']);
 if(board){
   await click('Edit');await p.selectOption('[name=audience]','unit');
   assert.equal(await p.inputValue('[name=scope]'),'PS111');
   await click('Preview');await fit();assert.equal(await p.getByText('Post to board').count(),0);
   await click('Place on hold');await p.locator('.tag.flag').waitFor();
   await click('Edit');await p.selectOption('[name=audience]','board');
   await p.fill('[name=when]','2031-06-01T10:00');await p.check('[name=notify]');await click('Preview');
   await p.getByText(/2 eligible email recipients/).waitFor();
   await click('Schedule board post');await p.locator('#notice-list .tag').filter({hasText:'Scheduled'}).waitFor();
   await click('Cancel schedule');await click('Confirm archive');await p.getByText('No announcements in this view.').waitFor();
   assert.deepEqual(await p.evaluate(()=>window.calls.slice(-3)),['held','posted','archived']);
 }
 await click('Notifications (1)');await fit();
 await p.getByText('Choose email topics').click();
 await p.locator('#mail-controls input[value=reply]').uncheck();
 await click('Save email topics');
 await click('Turn on email updates');await click('Turn off email updates');
 assert.equal(await p.getByRole('button',{name:'Send test email'}).count(),board?1:0);
 if(board){
   await click('Send test email');
   await p.waitForFunction(()=>window.testMail);
   assert.equal(await p.evaluate(()=>window.testMail.address),undefined);
 }
 assert.equal(await p.getByText('Delivery settings').count(),board?1:0);
 await click('Mark read');await click('Notifications');
 await click('Sign out');await p.locator('#login').waitFor();assert.equal(await p.getByText('Fixture').count(),0);
 await p.evaluate(()=>{
   history.replaceState(null,'','#invite='+'a'.repeat(64));
   startPortal({auth:{onAuthStateChange(){},signInWithPassword:async()=>({}),getSession:async()=>({data:{session:{user:{id:'joined',email:'owner@example.invalid'}}}})},
     functions:{invoke:async()=>({data:{result:'created'}})},
     rpc:async(name,args)=>{
       if(name==='bd_accept_invite'){window.accepted=[name,args.token];return {}}
       if(name==='bd_workspace')return {data:{board:false,entries:[],requests:[],units:['PS111','SC111']}};
       if(name==='bd_governance'&&args.op==='mine')return {data:{enabled:[],units:['PS111'],terms:{Notice:'Consent',Voting:'Vote'}}};
 if(name==='bd_owner_profile'){
         if(args?.changes)window.joinedProfile=args.changes;
         return {data:{units:['PS111','SC111'],profile:window.joinedProfile?{...window.joinedProfile,revision:1}:null,directory:[]}};
       }
       return {data:null};
     }});
 });
 await p.fill('[name=email]','owner@example.invalid');
 await p.fill('[name=password]','sample-password');
 await fit();
 await click('Create account & join');
 await p.getByRole('heading',{name:'Set up your owner account'}).waitFor();await fit();
 assert.equal(await p.isChecked('[name=updates]'),false);
 assert.equal(await p.isChecked('[name=listed]'),false);
 await p.fill('[name=name]','Test owner');
 await p.check('[name=confirm]');await p.check('[name=updates]');
 await p.uncheck('[name=category][value=reply]');
 await click('Confirm and finish');await p.locator('#governance').waitFor();
 const profile=await p.evaluate(()=>window.joinedProfile);
 assert.deepEqual(profile.confirmed_units,['PS111','SC111']);
 assert.equal(profile.updates,true);assert.equal(profile.categories.includes('reply'),false);
 assert.deepEqual(await p.evaluate(()=>window.accepted),['bd_accept_invite','a'.repeat(64)]);
 assert.equal(new URL(p.url()).hash,'');
 assert.deepEqual(errors,[]);console.log(width,board?'board':'owner','passed');await p.close();
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
