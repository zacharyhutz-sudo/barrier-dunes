# Supabase setup for Barrier Dunes admin

1. Create a Supabase project.
2. Open SQL Editor and run `schema.sql`.
3. Create the first Auth user in Authentication → Users.
4. Copy that user's UUID and run the profile insert at the bottom of `schema.sql`.
5. Copy your Project URL and anon/publishable key into local `.env` and GitHub repository variables.
6. Visit `/barrier-dunes/admin/login`.

For GitHub Pages, use repository variables:

- `PUBLIC_SUPABASE_URL`
- `PUBLIC_SUPABASE_ANON_KEY`

The anon key is public. Do not use or commit the service role key.

## Field records

Run [20261212_field_records.sql](migrations/20261212_field_records.sql) in the project's SQL Editor after the existing admin schema. It adds an append-only work log and the private bd-field-photos bucket. Check for any pre-existing broad storage policies that would also cover this bucket. Active board accounts can view entries. Editors, admins and presidents can add them. Photos are resized JPEGs. Reload the dashboard after setup. The calendar, map, category management and inspection controls use the existing schema.
