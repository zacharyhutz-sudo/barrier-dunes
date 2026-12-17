// Standalone test with Playwright and Chromium. Only synthetic local fixtures.
const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 try{
 for(const width of [375,1280])for(const board of [true,false]){
 const p=await browser.newPage({viewport:{width,height:850}});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(2500);
 await p.setContent('<meta name="viewport" content="width=device-width"><section id="hoa" data-admin="/admin/"><div id="portal-content"></div><p id="portal-message"></p></section>');
 await p.addStyleTag({path:'src/styles/portal.css'});
 const archive=fs.readFileSync('src/scripts/hoaArchive.js','utf8').replaceAll('export ','');
 const properties=fs.readFileSync('src/scripts/properties.js','utf8').replaceAll('export ','');
 const communications=fs.readFileSync('src/scripts/communications.js','utf8').replaceAll('export ','');
 const portal=fs.readFileSync('src/scripts/portal.js','utf8').replace(/^import .*;/gm,'').replace('export function','function');
 await p.addScriptTag({content:properties+'\n'+archive+'\n'+communications+'\n'+portal});
 await p.evaluate(board=>{
 const state={board,units:board?[]:['PS111'],review:board?[{code:'PS111',owner_rows:1,manager_rows:0,voting_labels:2}]:null,entries:[],requests:[{id:'r',status:'Open',unit:'PS111',title:'Drain',body:'<img src=x onerror=alert(1)>',created_at:new Date().toISOString()}]};
 const updates={notices:[],groups:{board:{contacts:2},'unit:PS111':{contacts:1,units:1}},feed:[{item_type:'request',item_id:'r',stamp:new Date().toISOString(),unread:true,title:'Drain',body:'Open'}]};
 window.calls=[];
 startPortal({auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}}),signOut:async()=>({}),onAuthStateChange:()=>{}},
 rpc:async(name,args)=>{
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
 const click=name=>p.getByRole('button',{name,exact:true}).click();
 const fit=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await p.locator('.hero').waitFor();await fit();
 await click('Requests');assert.equal(await p.locator('img').count(),0);
 if(board){
 await click('Properties');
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
 await click('Archive');await p.locator('summary').click();await p.getByText(/Example details/).waitFor();await fit();
 await p.selectOption('#archive-section','announcements');
 await p.locator('summary').click();
 await p.getByText('Preview only',{exact:true}).waitFor();
 assert.equal(await p.locator('details a').getAttribute('href'),'https://app.condocontrol.com/announcement/detail/1');
 await p.selectOption('#archive-section','discussions');
 await p.locator('summary').click();
 await p.getByText('<b>Forum post</b>',{exact:true}).waitFor();
 await fit();
 await click('Requests');
 await click('Resolved');await p.getByText('Resolved',{exact:true}).waitFor();
 await click('Unit review');await p.locator('#find-unit').fill('ZZ');await p.getByText('No matching units').waitFor();
 await click('Announcements');await click('New draft');
 }else{
 await click('Account');
 await p.locator('input[name=name]').fill('Sample');
 await click('Save preferences');
 await p.getByText('Saved',{exact:true}).waitFor();
 await click('My properties');
 await click('New request');
 assert.equal(await p.locator('select[name=unit]').inputValue(),'PS111');
 await click('Cancel');
 assert.equal(await p.getByText('Archive',{exact:true}).count(),0);
 assert.equal(await p.getByText('Unit review').count(),0);await click('New request');
 }
 await p.locator('input[name=title]').fill('Fixture');
 await p.locator('textarea').fill('Sample');
 await click(board?'Save draft':'Submit request');await p.getByText('Fixture',{exact:true}).waitFor();await fit();
 assert.deepEqual(await p.evaluate(()=>window.calls),board?['status','draft']:['request']);
 if(board){
   await click('Edit');await p.selectOption('[name=audience]','unit');
   assert.equal(await p.inputValue('[name=scope]'),'PS111');
   await click('Preview');await fit();assert.equal(await p.getByText('Post to board').count(),0);
   await click('Place on hold');await p.locator('.tag.flag').waitFor();
   await click('Edit');await p.selectOption('[name=audience]','board');
   await p.fill('[name=when]','2031-06-01T10:00');await click('Preview');
   await click('Schedule board post');await p.locator('#notice-list .tag').filter({hasText:'Scheduled'}).waitFor();
   await click('Cancel schedule');await click('Confirm archive');await p.getByText('No announcements in this view.').waitFor();
   assert.deepEqual(await p.evaluate(()=>window.calls.slice(-3)),['held','posted','archived']);
 }
 await click('Notifications (1)');await fit();await click('Mark read');await click('Notifications');
 await click('Sign out');await p.locator('#login').waitFor();assert.equal(await p.getByText('Fixture').count(),0);
 assert.deepEqual(errors,[]);console.log(width,board?'board':'owner','passed');await p.close();
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
