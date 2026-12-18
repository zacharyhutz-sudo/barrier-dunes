// No email delivery. A valid invitation permits creating ONE new identity only.
// Never update an existing account. Access is granted by the signed-in RPC.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store'
};
const reply = (status: number, result: string) => Response.json({result}, {status,headers});
Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null,{headers});
  if (request.method !== 'POST') return reply(405,'invalid');
  try {
    const {token,email,password} = await request.json();
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
        typeof email !== 'string' || email.length > 254 ||
        typeof password !== 'string' || password.length < 12 || password.length > 128)
      return reply(400,'invalid');
    const address = email.trim().toLowerCase();
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const post = (path: string, body: object) => fetch(Deno.env.get('SUPABASE_URL')! + path,{
      method:'POST', headers:{apikey:key, Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    });
    const valid = await post('/rest/v1/rpc/bd_invite_valid',{token,address});
    if (!valid.ok || await valid.json() !== true) return reply(403,'invalid');
    const created = await post('/auth/v1/admin/users',{email:address,password,email_confirm:true});
    if (created.ok) return reply(200,'created');
    const error = await created.json();
    if (['email_exists','user_already_exists'].includes(error.code || error.error_code))
      return reply(200,'existing');
    return reply(422,'failed');
  } catch {
    return reply(400,'invalid');
  }
});
