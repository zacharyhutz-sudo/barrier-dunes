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

import {authentic,canonical,eventFrom} from '../supabase/functions/portal-feedback/verify.js';

test('Private tests and live messages cannot cross delivery modes',()=>{
 const address='admin@example.invalid';
 for(const mode of ['off','simulator','live'])assert.throws(()=>payload({kind:'preview',address},mode));
 for(const kind of ['notice','invite','request','complaint'])assert.throws(()=>payload({kind,address},'preview'));
 const test=payload({kind:'preview',address},'preview');
 assert.deepEqual(test.Destination.ToAddresses,[address]);
 assert.match(test.Content.Simple.Body.Html.Data,/portal-icon-192.png/);
 assert.match(test.Content.Simple.Body.Text.Data,/https:\/\/barrierdunes.org\/portal\//);
});
test('SNS receiver rejects unsigned and untrusted inputs before certificate lookup',async()=>{
 assert.equal(await authentic({Type:'Notification'}),false);
 const m={Type:'Notification',Timestamp:new Date().toISOString(),TopicArn:'arn:aws:sns:us-east-2:123456789012:barrier-dunes-portal-feedback',Message:'{}',Signature:'invalid',SignatureVersion:'2',MessageId:'id'};
 for(const url of ['https://example.invalid/cert.pem','https://sns.us-east-2.amazonaws.com.evil.invalid/SimpleNotificationService-a.pem','http://sns.us-east-2.amazonaws.com/SimpleNotificationService-a.pem']){
   assert.equal(await authentic({...m,SigningCertURL:url}),false);
 }
 assert.equal(canonical(m),['Message','{}','MessageId','id','Timestamp',m.Timestamp,'TopicArn',m.TopicArn,'Type','Notification',''].join('\n'));
});
test('Feedback keeps only SES IDs and outcomes for the HOA sender',()=>{
 const mail={messageId:'fixture',source:'notifications@barrierdunes.org',destination:['private@example.invalid']};
 for(const eventType of ['Delivery','Complaint','Bounce','Reject']){
  assert.deepEqual(eventFrom(JSON.stringify({eventType,mail})),{event_name:eventType,ses_id:'fixture'});
 }
 assert.equal(eventFrom(JSON.stringify({eventType:'Open',mail})),null);
 assert.equal(eventFrom(JSON.stringify({eventType:'Delivery',mail:{...mail,source:'other@example.invalid'}})),null);
});

test('Signed setup notices without an SES event do not trigger retries',()=>{
 for(const message of ['Topic validation','null','{}','{"eventType":"Delivery","mail":{"source":42}}']){
  assert.equal(eventFrom(message),null);
 }
});

test('Formal notice requires live mode and all meeting details',()=>{
 const job={address:'owner@example.org',kind:'official',meeting:{title:'Annual meeting',agenda:'Approval of minutes',time:'12:00 ET',venue:'Hall'}};
 assert.throws(()=>payload(job,'preview'));
 assert.throws(()=>payload({...job,meeting:null},'live'));
 const msg=payload(job,'live').Content.Simple.Body.Text.Data;
 for(const value of [...Object.values(job.meeting),'?notices=1'])assert(msg.includes(value));
});
