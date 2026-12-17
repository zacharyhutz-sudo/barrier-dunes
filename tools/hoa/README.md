# HOA portal pilot

Build with the same public Supabase settings as the admin workspace. The route is /portal/ under the configured Astro base. Only the admin navigation links to it. Deploy the migration once, separately from the frontend build. The migration contains no association data.

The pilot recognizes active president and admin profiles. Owners require explicit bd_portal.memberships links to verified Auth UUIDs, independent of public.profiles.active. Never activate a board profile to enable owner access. Existing board tracking units and imported codes are independent.

There is no owner publishing operation, outbound mail, signup, invitation or voting operation. Drafts are visible to all portal administrators. Uploads accept PDFs up to 20 MB. A failed record save may leave an unreferenced private object. Preserve originals and handle all other formats in a separate archive. Never put exports, personal data, seed files or generated databases in the site or its build artifacts.

Test with a local Playwright installation and Chromium using node tests/portal-browser.cjs. Set CHROMIUM_PATH if necessary. The test exercises the client with a simulated backend at two widths. Run tests/portal-access.sql only against an isolated seeded database. The browser test uses synthetic records.

Before enabling homeowner access, reconcile identities, review unit relationships, validate legacy profile handling, preserve communication suppressions, confirm document audiences and test revocation. Reconcile original file hashes and historical records independently. Voting designations are informational only.
