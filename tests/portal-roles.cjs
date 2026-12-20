// Run after npm run build. All requests stay inside the local fixture.
const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
 const html=fs.readFileSync('dist/portal/index.html','utf8').replace(/<script .*?<\/script>/g,'');
 const cases={
 president:['Invitations','Reports','Properties','Archive','Proxy voting','Requests'],
 admin:['Invitations','Reports','Requests','Surveys'],
 owner:['Directory','Account','My properties','Proxy voting','Requests'],
 member:['Discussions','Calendar','Library','Surveys'],
 manager:['Requests','Calendar','Announcements','Unit review'],
 tech:['Requests'],rental:['Requests','Surveys','Announcements']
 };
 for(const role of Object.keys(cases)){
 const p=await browser.newPage({viewport:{width:375,height:812},reducedMotion:'reduce'});
 p.setDefaultTimeout(3500);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.hostname!=='test.invalid')return route.abort();
   if(url.pathname==='/portal/')return route.fulfill({body:html,contentType:'text/html'});
   const path=url.pathname.startsWith('/src/scripts/')?'.'+url.pathname:'dist'+url.pathname;
   return fs.existsSync(path)?route.fulfill({path}):route.abort();
 });
 await p.goto('https://test.invalid/portal/');
 await p.evaluate(async role=>{
  const {startPortal}=await import('/src/scripts/portal.js');
  const board=['president','admin','member'].includes(role),ops=board||role==='manager';
  const state={board,ops,permissions:{units:board,reports:board,elections:board,archive:board,launch:board,roles:role==='president',appoint:role==='president'},tech:role==='tech',member:role==='member',units:role==='owner'?['PS111']:[],rentals:role==='rental'?['PS115']:[],
    review:ops?[{code:'PS111',voting_labels:0}]:null,
    summary:board?{owners:12,pending:4,activity:[{action:'request_manage',happened_at:new Date().toISOString()}],bytes:35000,listed:4}:null,
    entries:[{title:'Spring meeting',kind:'event',starts_at:'2030-05-10T14:00:00Z',body:'Meet at the clubhouse.',audience:'owners'}],
    requests:role==='member'?[]:[{id:'ticket',title:'Boardwalk handrail repair',unit:'PS111',priority:'Urgent',status:'Open'}]};
  const fixtures={bd_workspace:state,bd_communications:{notices:[],groups:{},feed:[{item_type:'notice',title:'Pool maintenance',body:'The south pool reopens on Friday.',stamp:new Date().toISOString(),unread:true}]},
    bd_community:{president:role==='president',topics:[],polls:[]},bd_archive_enabled:board,bd_request_detail:{files:[],updates:[]}};
  startPortal({auth:{getSession:async()=>({data:{session:{user:{id:'demo'}}}}),onAuthStateChange(){}},rpc:async key=>({data:fixtures[key]})});
 },role);
 await p.locator('.hero').waitFor();
 const paths=await p.locator('.rail [data-value]').evaluateAll(els=>els.map(el=>el.dataset.value));
 for(const key of [...cases[role],...(['president','admin','member'].includes(role)?[...cases.president,'Launch review','Proxy register']:[])])assert(paths.includes(key),role+' missing '+key);
 if(!['president','admin','member'].includes(role))for(const key of ['Invitations','Reports','Archive','Properties'])assert(!paths.includes(key));
 if(!['president','admin','member'].includes(role))assert(!paths.includes('Proxy register'));
 if(role==='tech')assert.deepEqual(paths,['Home','Requests']);
 for(const width of [320,390,768,1024,1366]){
  await p.setViewportSize({width,height:850});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),role+' overflow '+width);
  if(process.env.PORTAL_SHOTS&&[390,1366].includes(width))await p.screenshot({path:'/tmp/'+role+width+'.png'});
  if(width<=900){
    await p.locator('[data-do=more]').click();
    await p.locator('#sections[open]').waitFor();
    assert(await p.locator('#sections').evaluate(e=>e.scrollWidth<=e.clientWidth));
    await p.keyboard.press('Escape');
  }
 }
 if(['owner','rental'].includes(role)){
   await p.locator('.quick button').first().click();
   await p.locator('form[data-workflow=request]').waitFor();
 }
 if(role==='tech'){
   await p.locator('.job-row').click();
   await p.locator('form[data-workflow=comment]').waitFor();
   assert.equal(await p.locator('[data-workflow=manage]').count(),0);
 }
 assert.deepEqual(errors,[]);console.log(role,'passed');await p.close();
 }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
