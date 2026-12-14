import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const redirectTo = 'https://barrierdunes.org/admin/password/';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store'
};
const reply = (status: number, message: string) => Response.json({ message }, { status, headers });

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  if (request.method !== 'POST') return reply(405, 'POST required.');
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ')) return reply(401, 'Sign in again.');
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      ...options, global: { headers: { Authorization: authorization } }
    });
    const { data: identity, error: authError } = await caller.auth.getUser(authorization.slice(7));
    if (authError || !identity.user) return reply(401, 'Sign in again.');
    const roleCheck = await caller.rpc('current_user_role');
    if (roleCheck.error || roleCheck.data !== 'president') return reply(403, 'Active president required.');

    const body = await request.json().catch(() => null);
    if (!['list', 'invite', 'reset'].includes(body?.action)) return reply(400, 'Unknown action.');
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options).auth.admin;
    const { data: members, error } = await caller.from('profiles').select('user_id,email,active');
    if (error || !members) return reply(503, 'Could not read board profiles.');

    if (body.action === 'list') {
      const accounts: Record<string, unknown> = {};
      for (let i = 0; i < members.length; i += 5) {
        await Promise.all(members.slice(i, i + 5).map(async m => {
          const { data: { user } } = await admin.getUserById(m.user_id);
          if (user) accounts[m.user_id] = {
            email: user.email, last: user.last_sign_in_at || null,
            pending: Boolean(user.invited_at && !user.email_confirmed_at)
          };
        }));
      }
      return Response.json({ accounts }, { headers });
    }

    if (body.action === 'reset') {
      const target = members.find(m => m.user_id === body.id && m.active);
      if (!target) return reply(400, 'Select an active member.');
      const { data: { user } } = await admin.getUserById(target.user_id);
      if (!user?.email) return reply(400, 'Member has no login email.');
      const mailer = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, options);
      const result = await mailer.auth.resetPasswordForEmail(user.email, { redirectTo });
      if (result.error) return reply(400, result.error.message);
      return reply(200, 'Requested');
    }

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const full_name = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    const role = body.role;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
        !full_name || full_name.length > 100 || !['viewer','editor','admin','president'].includes(role))
      return reply(400, 'Check the name, email and role.');
    if (members.some(m => m.email?.toLowerCase() === email))
      return reply(409, 'Already on the board list. Reactivate or send a reset instead.');
    const invited = await admin.inviteUserByEmail(email, { redirectTo });
    if (invited.error) return reply(400, invited.error.message);
    // Insert through the caller so RLS rechecks president access after the email request.
    const profile = await caller.from('profiles').insert({
      user_id: invited.data.user.id, full_name, email, role, active: true
    });
    if (profile.error) return reply(409, 'Email sent but profile creation failed. Check Supabase profiles before retrying.');
    return reply(200, 'Invited');
  } catch {
    return reply(500, 'Board service error. Refresh the roster before retrying.');
  }
});
