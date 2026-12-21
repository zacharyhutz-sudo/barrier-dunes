const titles={
 official:'Official meeting notice',preview:'Portal email test',notice:'New HOA announcement',invite:'Your Barrier Dunes HOA invitation',
 request:'Service request update',reply:'New Discussion Forum reply',
 survey:'A new Survey is available',event:'New or updated HOA event',
 reminder:'HOA event reminder',success:'Delivery test',bounce:'Bounce test',complaint:'Complaint test'
};
export function ready(account,mode){
 const reasons=account.SuppressionAttributes?.SuppressedReasons||[];
 return account.SendingEnabled===true && (mode==='simulator'||(['preview','live'].includes(mode)&&account.ProductionAccessEnabled===true
   &&reasons.includes('BOUNCE')&&reasons.includes('COMPLAINT')));
}
export function payload(job,mode){
 const {address,kind,token}=job;
 const simulator=['success','bounce','complaint'].includes(kind);
 if(!Object.hasOwn(titles,kind)||!['live','simulator','preview'].includes(mode)||(mode==='preview')!==(kind==='preview')||simulator!==(mode==='simulator')
   ||(simulator&&address!==kind+'@simulator.amazonses.com')
   ||!/^\S+@[^\s@,;<>]+$/.test(address)||/[,;<>]/.test(address))throw Error('Invalid destination');
 if(kind==='official'){
   const m=job.meeting;
   if(!m||![m.title,m.time,m.venue,m.agenda].every(v=>typeof v==='string'&&v.trim()))throw Error('Missing meeting details');
   const body=[m.title,m.time,m.venue,'Agenda',m.agenda,'Meeting materials and revisions','https://barrierdunes.org/portal/?notices=1','Manage official notice consent under Delivery & voting in your account.'].join('\n\n');
   const part=Data=>({Charset:'UTF-8',Data});
   return {FromEmailAddress:'Barrier Dunes HOA <notifications@barrierdunes.org>',Destination:{ToAddresses:[address]},Content:{Simple:{Subject:part('Barrier Dunes HOA | Official meeting notice'),Body:{Text:part(body)}}}};
 }
 const invite=kind==='invite';
 if(invite&&!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid invite');
 const url='https://barrierdunes.org/portal/'+(invite?'#invite='+token:'');
 const title=titles[kind];
 const intro=kind==='preview'?'Your test email came from the Barrier Dunes HOA portal. Only your verified sign-in address received this copy.':invite?'Use your invited email address to join. This link is private and can be used once.':
   'Sign in to your community portal to view the details.';
 const action=invite?'Accept invitation':'Open HOA portal';
 const footer=kind==='preview'?'You can manage email updates under Notifications. This test did not change your preferences.':invite?'If you did not expect this invitation, you can ignore it.':
   'To unsubscribe, open Notifications in the portal and turn off email updates.';
 const part=Data=>({Charset:'UTF-8',Data});
 return {FromEmailAddress:'Barrier Dunes HOA <notifications@barrierdunes.org>',Destination:{ToAddresses:[address]},
   Content:{Simple:{Subject:part('Barrier Dunes HOA | '+title),Body:{
     Text:part(title+'\n\n'+intro+'\n'+url+'\n\n'+footer),
     Html:part(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
       <body style="margin:0;background:#f5f7f5">
       <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f7f5"><tr><td align="center" style="padding:28px 12px">
       <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#fff;border:1px solid #dbe6e3;border-radius:20px">
       <tr><td style="padding:28px;color:#153f47;font:16px/1.6 Arial,sans-serif">
       <img src="https://barrierdunes.org/portal-icon-192.png" width="48" height="48" style="vertical-align:middle;border-radius:50%;margin-right:10px" alt="">
       <strong>Barrier Dunes HOA</strong>
       <h1 style="font:30px/1.2 Georgia,serif;margin:24px 0 12px">${title}</h1>
       <p>${intro}</p><p style="margin:26px 0"><a style="background:#134f57;color:white;padding:12px 20px;border-radius:24px;display:inline-block;text-decoration:none" href="${url}">${action}</a></p>
       <p style="border-top:1px solid #dbe6e3;padding-top:16px;color:#476265;font-size:13px">${footer}</p>
       </td></tr></table></td></tr></table></body></html>`)
   }}}};
}
