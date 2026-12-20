// Exercise the portal renderer and event handlers with synthetic accounts.
const assert=require('node:assert/strict');
const read=path=>require('node:fs').readFileSync('src/scripts/'+path+'.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
const {communityPanel,navigation}=Function(read('navigation')+'\n'+read('workflows')+'\n'+read('community')+'\nreturn {communityPanel,navigation}')();
(async()=>{
for(const board of [false,true]){
 const nav=navigation({tabs:['Home','Calendar','Requests',...board?[]:['Discussions']],tools:board?['Discussions']:[],labels:{Discussions:'Discussion Forum'},page:'Discussions'});
 assert.match(nav.split('class="dock"')[1].split('</nav>')[0],/data-value="Discussions" aria-current="page".*Discuss</);
 const handlers={},list={},search={},votes={},calls=[];
 const root={classList:{add(){}},isConnected:true,querySelector:s=>s==='#topic-search'?search:list,querySelectorAll:()=>[],addEventListener:(key,fn)=>handlers[key]=fn,scrollIntoView(){}};
 const post={title:'Question',body:'Message',created_at:new Date().toISOString(),status:'Open',audience:'owners',id:'abc',replies:0};
 const state={board,community:{topics:[post]},entries:[],units:['A']};
 const client={rpc:async(name,args)=>{calls.push(args);return {data:[]}}};
 const errors=[];
 communityPanel(root,client,state,String,'Discussions',()=>{},msg=>{if(msg)errors.push(msg)},null,()=>{});
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 const click=async(panel,vote)=>{handlers.click({target:{closest:()=>({dataset:{panel,value:'abc',vote},closest:()=>votes})}});await tick()};
 await tick();
 assert.equal(list.innerHTML.includes('Pin post'),board);
 assert.equal(list.innerHTML.includes('Delete post'),board);
 post.mine=true;search.oninput({target:{value:'Question'}});
 assert.ok(list.innerHTML.includes('Delete post'));
 await click('vote',1);assert.equal(post.likes,1);
 await click('vote',-1);assert.deepEqual([post.likes,post.dislikes],[0,1]);
 await click('vote',-1);assert.equal(post.dislikes,0);
 if(board){await click('pin');assert.equal(calls.at(-1).op,'pin_topic')}
 await click('topic');assert.match(root.innerHTML,/Post comment/);
 global.confirm=()=>true;await click('delete-topic');assert.equal(calls.at(-1).op,'delete_topic');
 assert.deepEqual(errors,board?['Post pinned.','Post deleted.']:['Post deleted.']);
}
console.log('Owner and admin discussion checks passed');
})();
