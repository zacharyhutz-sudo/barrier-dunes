import { AwsClient } from "npm:aws4fetch@1.0.20";
import { authentic, eventFrom, sns, topicName } from "./verify.js";
const env=(name:string)=>Deno.env.get(name)!;
const done=(status:number)=>new Response(null,{status});
let pinnedTopic="";
async function expectedTopic(){
 if(pinnedTopic)return pinnedTopic;
 const aws=new AwsClient({accessKeyId:env("BD_SES_ACCESS_KEY_ID"),secretAccessKey:env("BD_SES_SECRET_ACCESS_KEY"),
   service:"sts",region:"us-east-2",retries:0});
 const res=await aws.fetch("https://sts.us-east-2.amazonaws.com/?Action=GetCallerIdentity&Version=2011-06-15",{signal:AbortSignal.timeout(5000)});
 const account=res.ok&&(await res.text()).match(/<Account>(\d{12})<\/Account>/)?.[1];
 if(!account)throw Error("Account unavailable");
 return pinnedTopic="arn:aws:sns:us-east-2:"+account+":"+topicName;
}
Deno.serve(async req=>{
 if(req.method!=="POST")return done(405);
 if(Number(req.headers.get("content-length"))>400000)return done(413);
 const m=await req.json().catch(()=>null);
 try{
  if(!await authentic(m)||m.TopicArn!==await expectedTopic())return done(403);
  const confirm=m.Type==="SubscriptionConfirmation";
  if(confirm){
   // Use the known regional endpoint, never follow a supplied subscription URL.
   const res=await fetch(sns,{method:"POST",body:new URLSearchParams({Action:"ConfirmSubscription",Version:"2010-03-31",TopicArn:m.TopicArn,Token:m.Token}),redirect:"error",signal:AbortSignal.timeout(6000)});
   if(!res.ok)return done(503);
  }
  const event=confirm?{event_name:"Confirmed",ses_id:""}:eventFrom(m.Message);
  if(!event){console.info("Acknowledged signed SNS message without a portal event");return done(204)}
  const key=env("SUPABASE_SERVICE_ROLE_KEY");
  const res=await fetch(env("SUPABASE_URL")+"/rest/v1/rpc/bd_mail_feedback",{
   method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},
   body:JSON.stringify(event),signal:AbortSignal.timeout(5000)
  });
  if(!res.ok)return done(503);
  // SNS can beat the sender's finish transaction. Allow retries for recent events only.
  if(!(await res.json())&&Date.now()-Date.parse(m.Timestamp)<600000)return done(503);
  return done(204);
 }catch{return done(503)}
});
