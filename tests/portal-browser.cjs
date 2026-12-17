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
 const portal=fs.readFileSync('src/scripts/portal.js','utf8').replace(/^import .*;/,'').replace('export function','function');
 await p.addScriptTag({content:archive+'\n'+portal});
 await p.evaluate(board=>{
 const state={board,units:board?[]:['XX111'],review:board?[{code:'XX111',owner_rows:1,manager_rows:0,voting_labels:2}]:null,entries:[],requests:[{id:'r',status:'Open',unit:'XX111',title:'Drain',body:'<img src=x onerror=alert(1)>',created_at:new Date().toISOString()}]};
 window.calls=[];
 startPortal({auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}}),signOut:async()=>({}),onAuthStateChange:()=>{}},
 rpc:async(name,args)=>{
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
 assert.equal(await p.getByText('Archive',{exact:true}).count(),0);
 assert.equal(await p.getByText('Unit review').count(),0);await click('New request');
 }
 await p.locator('input[name=title]').fill('Fixture');
 await p.locator('textarea').fill('Sample');
 await click(board?'Save draft':'Submit request');await p.getByText('Fixture',{exact:true}).waitFor();await fit();
 assert.deepEqual(await p.evaluate(()=>window.calls),board?['status','draft']:['request']);
 await click('Sign out');await p.locator('#login').waitFor();assert.equal(await p.getByText('Fixture').count(),0);
 assert.deepEqual(errors,[]);console.log(width,board?'board':'owner','passed');await p.close();
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
