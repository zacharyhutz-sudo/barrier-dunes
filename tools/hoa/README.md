# HOA portal operations

Use the public footer’s HOA Portal link or open /portal/. Board administration remains a separate site workspace. Build with the existing public Supabase configuration. Apply the database migrations in order and deploy portal-registration with the service credential kept on the server.

## Access and rollout

- President accounts manage the property roster, original records, proxy register and sensitive exports. Active website administrators retain portal administration. Invited portal administrators receive no website privileges.
- Board members read board announcements, events and documents and participate in board discussions. Property managers manage requests and post community announcements and events. Maintenance accounts see only explicitly assigned work. A text assignee alone grants no access.
- Condo owners and rental managers must match the corresponding active unit contact. Each approved unit requires its own link. Rental managers can submit and follow their own requests and receive manager notices. Owners can opt into directory sharing, with separate email and phone controls.
- Under Invitations, review pending and active grants. To change access, revoke the previous grant and issue a replacement. Only the president can revoke another active portal admin. Protect link exports as credentials, deliver each link privately, and delete the working copy after use. New links replace pending links for the same email and unit or staff position. The portal does not send invitations or announcements by email.

## Operations

Select Reports for filtered CSV downloads. The preview shows up to 100 records. Mailing addresses and service history are imported snapshots. Service requests shows current work. Marked read counts are explicit portal actions. Storage totals cover new portal uploads only.

Open historical work orders carry the original reference and opening date. The archive stays unchanged. Use Requests → Unit needed to resolve missing matches. Assigning a unit does not expose historical information to current owners. Private notes are limited to operations staff. Shared updates and attachments are visible to assigned maintenance accounts and eligible requesters.

Check the audience before posting a notice, discussion or event. Existing board content remains restricted. Repeated events are independent after creation. Calendar downloads include a reminder for supported calendar apps. Email and push delivery remain off. Do not infer voting approval from contact counts. Document migration remains paused.

Run node --test tests/*.test.js and use Playwright with tests/portal-browser.cjs. The SQL tests in tests/portal-{invites,workflows,operations}.sql use temporary identities and must retain their rollback. Keep all exports, keys and source data out of the public repository.

## Offline staging

Use Python 3.10+ with openpyxl and a private, encrypted working directory. Keep input and output paths outside this repository. Run the following with absolute paths (shown here as shell variables).

```sh
python "$TOOLS/stage.py" "$UNIT_XLSX" "$CONTACT_CSV" "$DIRECTORY_DB"
python "$TOOLS/archive.py" "$DIRECTORY_DB" "$REQUEST_CSV" "$INVENTORY_CSV" "$SUPPRESSION_CSV" "$HISTORY_DB"
```

The contact CSV is Phone Numbers and Emails. Use Service Request Details, File Storage Usage Details and Unsubscribed Users with all filters unrestricted. Verify the output totals against the source before importing anything into the portal.

The service table preserves complete report blocks and leaves unmatched unit codes null. A code match never authorizes access to a prior owner's tickets. The inventory is metadata only. Suppression records are for exclusion, never enrollment. No script provisions accounts or contacts anyone.
