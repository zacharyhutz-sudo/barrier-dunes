import test from 'node:test';
import assert from 'node:assert/strict';
import {ready,payload} from '../supabase/functions/portal-mail/message.js';

test('Live SES requires production access, sending, bounce and complaint suppression',()=>{
 const account={SendingEnabled:true,ProductionAccessEnabled:true,SuppressionAttributes:{SuppressedReasons:['BOUNCE','COMPLAINT']}};
 assert(ready(account,'live'));
 assert(!ready({...account,SendingEnabled:false},'live'));
 assert(!ready({...account,ProductionAccessEnabled:false},'live'));
 assert(!ready({...account,SuppressionAttributes:{SuppressedReasons:['BOUNCE']}},'live'));
 assert(!ready(account,'off'));
});
test('Simulator accepts only the exact SES test address for the chosen scenario',()=>{
 for(const kind of ['success','bounce','complaint']){
  const address=kind+'@simulator.amazonses.com';
  assert.deepEqual(payload({kind,address},'simulator').Destination.ToAddresses,[address]);
  assert.throws(()=>payload({kind,address},'live'));
  assert.throws(()=>payload({kind,address:'other@example.invalid'},'simulator'));
 }
});
test('Single-recipient alerts never embed private source content or invitation tokens',()=>{
 const address='owner@example.invalid',token='a'.repeat(64);
 for(const kind of ['notice','event','reminder','survey','request','reply']){
  const msg=payload({kind,address,token,body:'sensitive'},'live');
  assert.deepEqual(msg.Destination,{ToAddresses:[address]});
  assert(!JSON.stringify(msg).includes('sensitive'));
  assert(!JSON.stringify(msg).includes(token));
  assert.throws(()=>payload({kind,address},'simulator'));
 }
 assert.throws(()=>payload({kind:'invite',address,token:'unsafe'},'live'));
 assert.match(payload({kind:'invite',address,token},'live').Content.Simple.Body.Text.Data,/#invite=a{64}/);
 assert.throws(()=>payload({kind:'request',address:address+',b@example.invalid'},'live'));
});
