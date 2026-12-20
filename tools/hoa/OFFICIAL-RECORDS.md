# Barrier Dunes records operations

## Before switching systems

Keep the existing official system in service until the board and association counsel have verified the governing law, bylaws, current documents, notice procedures, owner access and retention rules. The public Notices link opens a sign-in page. Check access with a verified owner account before using this as the official channel. No email or physical delivery is performed by this module.

## Board workflow

1. In Official records, open Reconcile inventory and export discrepancies only to an approved private location. Check contents before linking. New uploads in Library start restricted. Keep originals separate from redacted owner copies. All board administrators can see all restricted classifications, so store material requiring narrower access separately. Review access grants before importing any such records.
2. Review the full file and its name and folder, classification, dates and checklist. Publish only approved owner copies. Zero counts are review prompts. A file count cannot establish completeness. Replace expired copies manually. Review the retention policy with counsel, adopt it formally and publish the approved copy in Records retention policy.
3. In Notices, select the procedure and enter Eastern time, venue, specific agenda and approved attachments. Use the earliest applicable deadline and verify it against the governing documents. Post each required notice separately from ordinary announcements. Review drafts, published revisions and deadlines daily. Send and physically post notices separately. Record delivery, failures and corrections, attach executed affidavits and export the audit report with supporting files. The template requires legal review and execution.
4. In Records requests, log external written requests using their actual receipt date. Check the queue each business day. Weekend-only calculations intentionally give no holiday extension. Enter any earlier deadline, assign a custodian, provide inspection or copies, document fulfillment and retain proof. Private PDF replies become available immediately to the requesting account. Verify revocations and ownership changes promptly. Contact requesters separately.
5. Place a portal-wide hold under Preservation & backups on notice of a dispute. Alert custodians covering external records and backups. Hold release requires the president and a documented reason. History captures changes from installation forward on library, meetings, evidence, requests, holds, discussions, announcements and entries. Holds block deletion on those tracked tables and preserve changes. They do not control external systems, privileged database administrators or storage service operators. Do not purge records based solely on displayed dates.

## Independent encrypted backup

Run tools/hoa/records_backup.py on a board-approved, access-controlled Florida host. Install Python 3.10+, GnuPG, psql and compatible pg_dump. Provide the project-specific PGHOST, PGUSER, PGDATABASE, PGPORT, PGSSLMODE=verify-full, PGSSLROOTCERT and PGPASSFILE through a restricted service account. Provide ARCHIVE_SERVICE_JWT through its secret store. Never put secrets in source control. Import only the verified GPG public key into that service account and set ARCHIVE_FINGERPRINT to its full verified fingerprint. Keep the decryption key and recovery copy separately under association control.

Configure a nightly monitored job during a quiet period, for example after setting the service environment:

    15 2 * * * /usr/bin/python3 /opt/barrier-dunes/tools/hoa/records_backup.py /srv/hoa-archive

Require a new COMPLETE file and alert the custodian on failure. No files are automatically pruned. Protect snapshots against deletion and preserve them during holds. This exports bd_portal (including restricted records, evidence and pilot bytes) and the three private file buckets. It complements a full project backup. Auth accounts, public schema, infrastructure and storage policies need separate recovery coverage.

Test in isolation. Decrypt portal.dump.gpg into pg_restore --list, then restore into an isolated compatible database with corresponding public and auth dependencies and migrations. Decrypt objects.tar.gpg on a protected host, verify all lengths and SHA-256 digests against manifest.json, and restore object paths through the Storage API to a test project. Verify board and owner boundaries and recover a sample file from each source. Record date, outcome, storage location and custodian in Preservation & backups. Never restore over production as a test.
