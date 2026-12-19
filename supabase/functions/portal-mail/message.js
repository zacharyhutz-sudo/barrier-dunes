const titles={
 notice:'New HOA announcement',invite:'Your Barrier Dunes HOA invitation',
 request:'Service request update',reply:'New Discussion Forum reply',
 survey:'A new Survey is available',event:'New or updated HOA event',
 reminder:'HOA event reminder',success:'Delivery test',bounce:'Bounce test',complaint:'Complaint test'
};
export function ready(account,mode){
 const reasons=account.SuppressionAttributes?.SuppressedReasons||[];
 return account.SendingEnabled===true && (mode==='simulator'||(mode==='live'&&account.ProductionAccessEnabled===true
   &&reasons.includes('BOUNCE')&&reasons.includes('COMPLAINT')));
}
export function payload(job,mode){
 const {address,kind,token}=job;
 const simulator=['success','bounce','complaint'].includes(kind);
 if(!Object.hasOwn(titles,kind)||!['live','simulator'].includes(mode)||simulator!==(mode==='simulator')
   ||(simulator&&address!==kind+'@simulator.amazonses.com')
   ||!/^\S+@[^\s@,;<>]+$/.test(address)||/[,;<>]/.test(address))throw Error('Invalid destination');
 const invite=kind==='invite';
 if(invite&&!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid invite');
 const url='https://barrierdunes.org/portal/'+(invite?'#invite='+token:'');
 const title=titles[kind];
 const intro=invite?'Use your invited email address to join. This link is private and can be used once.':
   'Sign in to your community portal to view the details.';
 const action=invite?'Accept invitation':'Open HOA portal';
 const footer=invite?'If you did not expect this invitation, you can ignore it.':
   'To unsubscribe, open Notifications in the portal and turn off email updates.';
 const part=Data=>({Charset:'UTF-8',Data});
 return {FromEmailAddress:'Barrier Dunes HOA <notifications@barrierdunes.org>',Destination:{ToAddresses:[address]},
   Content:{Simple:{Subject:part('Barrier Dunes HOA | '+title),Body:{
     Text:part(title+'\n\n'+intro+'\n'+url+'\n\n'+footer),
     Html:part(`<div style="max-width:540px;margin:auto;padding:28px;color:#153f47;font:16px/1.6 Arial">
       <strong>Barrier Dunes HOA</strong><h1 style="font:30px Georgia">${title}</h1>
       <p>${intro}</p><p><a style="background:#134f57;color:white;padding:12px 20px;border-radius:20px;display:inline-block" href="${url}">${action}</a></p>
       <small>${footer}</small></div>`)
   }}}};
}
