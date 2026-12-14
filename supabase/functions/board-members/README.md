# Board member setup

The site uses the profiles table, president policy and current_user_role() from the existing schema. No new tables are required. Only active presidents see Board Members in Properties. The roster and profile edits work independently of this function.

1. In the Barrier Dunes Supabase project, open Authentication → URL Configuration. Add https://barrierdunes.org/admin/password/ to Redirect URLs, including the trailing slash. Use the standard ConfirmationURL links in the Invite and Reset Password templates.
2. Configure custom SMTP in Authentication for delivery to board members outside the project team. Check sender verification and rate limits.
3. Under Edge Functions, deploy a function named board-members using the contents of index.ts in this directory. Use the built-in server environment variables. Never put a service role key into the website or repository.
4. Open https://barrierdunes.org/admin/members/ as a president. Verify last sign-in information. Invite a test viewer at an address you control. Accept in a private window, set a password, verify read access, then try Send reset. Deactivate the test profile and confirm the dashboard denies access after a reload.

An inactive profile retains its Auth account and history. Deactivation blocks board data through row policies. It does not erase data previously viewed. The dashboard disables changes to your own role and status. Last sign-in reflects Supabase authentication, including email links.

If an invite succeeds but profile creation fails, verify the Auth user's ID and email in Authentication → Users. Check for an existing profile first. If absent, insert the matching user_id, email, full_name, role and active flag in public.profiles. Avoid creating another login.
