import { Buffer } from "node:buffer";
import { verify, X509Certificate } from "node:crypto";
export const topicName="barrier-dunes-portal-feedback";
export const sns="https://sns.us-east-2.amazonaws.com";
export function canonical(m){
 const fields=m.Type==="Notification"
   ?["Message","MessageId",...(m.Subject!==undefined?["Subject"]:[]),"Timestamp","TopicArn","Type"]
   :["Message","MessageId","SubscribeURL","Timestamp","Token","TopicArn","Type"];
 if(fields.some(key=>typeof m[key]!=="string"))throw Error("Malformed SNS message");
 return fields.map(key=>key+"\n"+m[key]+"\n").join("");
}
export async function authentic(m){
 if(!m||!["Notification","SubscriptionConfirmation"].includes(m.Type)||m.SignatureVersion!=="2"
   ||!new RegExp("^arn:aws:sns:us-east-2:[0-9]{12}:"+topicName+"$").test(m.TopicArn)
   ||typeof m.Signature!=="string"||typeof m.SigningCertURL!=="string"
   ||!/^https:\/\/sns\.us-east-2\.amazonaws\.com\/SimpleNotificationService-[a-zA-Z0-9_-]+\.pem$/.test(m.SigningCertURL))return false;
 const stamp=Date.parse(m.Timestamp);
 if(!Number.isFinite(stamp)||stamp>Date.now()+300000||stamp<Date.now()-86400000*4)return false;
 const data=canonical(m);
 const res=await fetch(m.SigningCertURL,{redirect:"error",signal:AbortSignal.timeout(5000)});
 if(!res.ok)throw Error("Certificate unavailable");
 const cert=new X509Certificate(await res.text());
 if(Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<Date.now())return false;
 return verify("RSA-SHA256",Buffer.from(data),cert.publicKey,Buffer.from(m.Signature,"base64"));
}
export function eventFrom(message){
 // Signed SNS setup messages can be plain text. Retrying cannot turn them into SES events.
 let e;
 try{e=JSON.parse(message)}catch{return null}
 if(!e||typeof e.mail?.source!=="string")return null;
 if(!["Delivery","Bounce","Complaint","Reject"].includes(e.eventType)||
    typeof e.mail?.messageId!=="string"||!["notifications@barrierdunes.org","barrier dunes hoa <notifications@barrierdunes.org>"].includes(e.mail.source?.toLowerCase()))return null;
 return {event_name:e.eventType,ses_id:e.mail.messageId};
}
