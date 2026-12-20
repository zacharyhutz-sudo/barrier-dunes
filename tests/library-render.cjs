const fs=require('node:fs'),assert=require('node:assert/strict');
const source=fs.readFileSync('src/scripts/workflows.js','utf8').replace(/^import .*;/gm,'').replaceAll('export ','');
const panel=Function(source+';return workflowsPanel')();
(async()=>{
 for(const board of [true,false]){
  const handlers={},results={},search={};
  const root={isConnected:true,addEventListener:(k,f)=>handlers[k]=f,querySelector:k=>k==='#library-query'?search:results};
  const client={rpc:async()=>({data:[{id:'one',folder:'Board/2026',filename:'Minutes.docx',bytes:99,published:!board}]})};
  const errors=[];
  panel(root,client,{board,entries:[],units:[]},String,'Library',()=>{},s=>{if(s)errors.push(s)},null,()=>{});
  await new Promise(r=>setImmediate(r));
  assert.equal(root.innerHTML.includes('Add files'),board);
  assert.match(results.innerHTML,/Board · 1/);
  search.oninput({target:{value:'minutes'}});
  assert.match(results.innerHTML,/Minutes.docx/);
  assert.equal(results.innerHTML.includes('Share with owners'),board);
  search.oninput({target:{value:'missing'}});
  assert.match(results.innerHTML,/No matching/);
  assert.deepEqual(errors,[]);
 }
 console.log('Library rendering checks passed');
})();
