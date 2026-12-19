import { AwsClient } from "npm:aws4fetch@1.0.20";
import { ready, payload } from "./message.js";

const env=(key:string)=>Deno.env.get(key);
const awsUrl="https://email.us-east-2.amazonaws.com/v2/email";
const done=(status=204)=>new Response(null,{status});
async function rpc(op:string,p:Record<string,unknown>){
 const key=env("SUPABASE_SERVICE_ROLE_KEY")!;
 const res=await fetch(env("SUPABASE_URL")+"/rest/v1/rpc/bd_mail_worker",{
  method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},
  body:JSON.stringify({op,p}),signal:AbortSignal.timeout(5000)
 });
 if(!res.ok)throw Error("Worker unavailable");
 return res.json();
}
Deno.serve(async req=>{
 if(req.method!=="POST")return done(405);
 const ticket=(await req.json().catch(()=>null))?.ticket;
 if(typeof ticket!=="string"||!/^[a-f0-9]{64}$/.test(ticket))return done(403);
 const mode=await rpc("start",{ticket}).catch(()=>null);
 if(!mode)return done(403);
 const accessKeyId=env("BD_SES_ACCESS_KEY_ID"),secretAccessKey=env("BD_SES_SECRET_ACCESS_KEY");
 async function health(message:string){
  await rpc("health",{message});
  return done();
 }
 if(!accessKeyId||!secretAccessKey)return health("SES credentials missing");
 if(mode==="live"&&env("BD_SES_ALLOW_LIVE")!=="true")return health("Live sending locked in Supabase");
 const aws=new AwsClient({accessKeyId,secretAccessKey,service:"ses",region:"us-east-2",retries:0});
 const account=await aws.fetch(awsUrl+"/account",{signal:AbortSignal.timeout(6000)}).catch(()=>null);
 if(!account?.ok)return health("Check SES GetAccount permission and region");
 const info=await account.json();
 if(!ready(info,mode))return health("Check production status and bounce and complaint suppression");
 await health("SES connected");
 const until=Date.now()+30000;
 for(let i=0;i<25&&Date.now()<until;i++){
  const job=await rpc("claim",{mode});
  if(!job)break;
  if(job.skip)continue;
  const finish=(state:string,reason?:string,message?:string)=>rpc("finish",{id:job.id,state,reason,message});
  let body;
  try{body=JSON.stringify(payload(job,mode))}catch{await finish("failed","Invalid message");continue}
  const res=await aws.fetch(awsUrl+"/outbound-emails",{method:"POST",headers:{"Content-Type":"application/json"},body,
     signal:AbortSignal.timeout(7000)}).catch(()=>null);
  if(!res||res.status>=500){await finish("unknown","Check SES before repeating");break}
  if(!res.ok){
   const error=await res.json().catch(()=>({}));
   const code=(res.headers.get("x-amzn-errortype")||error.__type||error.code||"").split(":")[0];
   const detail=String(error.message||error.Message||"");
   const config=detail.match(/configuration-set\/([a-zA-Z0-9_-]{1,64})/)?.[1];
   const reason=config?"configuration set denied":/identity\/notifications/i.test(detail)?"sender identity denied":/identity\/barrierdunes/i.test(detail)?"domain identity denied":/explicit deny/i.test(detail)?"explicit deny":/no identity-based policy/i.test(detail)?"missing IAM allow":
     /not authorized/i.test(detail)?"authorization denied":/signature/i.test(detail)?"signature rejected":"";
   const label=/^[A-Za-z]{1,44}$/.test(code)?code:"";
   if(config)await health("SES permission required for configuration set "+config);
   await finish("failed",["SES HTTP",res.status,label,reason].filter(Boolean).join(" "));
   break;
  }
  await finish("accepted",undefined,(await res.json()).MessageId);
  await new Promise(resolve=>setTimeout(resolve,Math.max(200,1000/(info.SendQuota?.MaxSendRate||1))));
 }
 return done();
});
