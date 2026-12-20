# Barrier Dunes File Library

Use only the Barrier Dunes File Library export. Keep owner records, requests, votes, photos from other modules, reports and credentials outside the import directory. Never commit exports, manifests or import reports to this public repository.

## Browser

Sign in as a president, board member or portal admin. Open Library → Add files. Choose an extracted folder or individual files. The destination is a parent folder. Check the inventory matching box for Condo Control exports. Keep the tab open. Review the report and rerun the same selection to retry. Files start board only. Confirm the source audience before using Share with owners. Restrict removes future access but cannot recall downloaded copies.

## Local batch importer

Use Python 3.10+ with a dedicated, private export directory. The portal project is fixed in the script. Use the project's publishable or legacy anon key at the prompt, never a service key. Enter a board account's credentials locally. No credentials are written to disk. Use the browser flow for accounts requiring interactive portal sign-in.

    python3 tools/hoa/migrate_library.py "/path/to/File Library"
    python3 tools/hoa/migrate_library.py "/path/to/File Library" --apply

Without --apply the importer only reads portal data, scans files and writes a local report. With --apply it uploads up to three files concurrently, checks stored bytes, and registers board-only metadata. Rerun after interruption or session expiry. The report defaults to library-report.jsonl in the working directory and is replaced each run. Keep it outside the export. Use --report with a fresh filename to retain each run. The last line lists inventory IDs still unmatched. Files that cannot be uniquely mapped by filename and approximate size stay unlinked for review. Dates for matched records come from the archived inventory. Root files use General. The 50 MiB bucket cap is also subject to the project's global storage limit.

Optional --links private.csv downloads before scanning, even in dry-run mode. Install Playwright for Python and its Chromium browser first. Provide trusted, unique path,url rows for direct HTTPS downloads from app.condocontrol.com, with paths relative to the export root. Sign in through the opened browser. Existing paths are skipped. This cannot infer download URLs from the inventory, scrape folder pages or process a ZIP automatically. Use an extracted export if direct links are unavailable. Keep the local staging folder private and retain the source until reconciliation.
