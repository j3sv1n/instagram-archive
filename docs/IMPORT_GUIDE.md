# Import guide

Run from the project root with the [Python environment](../README.md#1-create-a-python-environment) active. The CLI searches data recursively for one ZIP, otherwise reads extracted files. Pass an explicit path when there are multiple exports. Keep ZIPs and extracted copies separate. Import a single account per database. Allow several times the input size for temporary work and emulation.

```bash
npm run migrate
npm run import -- --inspect
npm run import -- --dry-run
npm run import
npm run import -- data/later.zip
npm run import -- data/extracted --timezone Asia/Kolkata --dry-run
```

Inspection inventories members without extracting them. Dry run parses, hashes and counts records in a temporary SQLite file without changing persistent files. Normal mode also streams local media to a private temporary directory, checks SHA-256 media filenames, and runs bounded SQL batches. Each line of CLI progress is JSON when invoked with `python importer/main.py` directly. Inserted and skipped refer to primary records. Updated covers changed attachments, reactions and thread summaries. Failed pages are counted separately. The archive is never unpacked to paths controlled by ZIP names.

Default zone is UTC. Use the same IANA zone on subsequent imports. Offset-bearing timestamps and JSON epoch timestamps carry their own times. Ambiguous DST folds take Python's first occurrence. Raw values remain stored. Changing the zone later does not rewrite existing history.

The loader stops on a changed or missing profile username when a username is already known. Only use `--same-owner` after independently verifying an account rename. Avoid concurrently importing into the same instance. A failed run can leave a partial batch history or unreferenced objects. Correct the error and repeat the same input. Prior completed batches are idempotent. Back up `.private/archive/` with the server stopped and preserve original exports.

## Photos

Manual overrides in Settings, conversation details or a connection detail view take precedence. Reset removes the override. Browsing cached pictures never contacts the provider.

### Optional public photo sync

To include local photos in a new hosted snapshot, finish syncing before [packing the archive](../providers/cloudflare/README.md#local-preparation). Alternatively, enable [hosted sync](../providers/cloudflare/README.md#optional-hosted-photo-sync) with a Worker secret and skip the local configuration below.

1. Set `APIFY_ACTOR=apify~instagram-profile-scraper` and `APIFY_TOKEN` in the ignored project-root `.dev.vars` file. Restart the local server. The token needs access to account details, usage limits and the actor.
2. Open **Settings → Contact photos → Try one profile**. Confirm to send one pending username. This consumes Apify credit. Check the result and usage before continuing.
3. **Fetch new photos** skips attempted usernames. **Refresh all** retries unavailable profiles and updates existing pictures. Leave Settings open during the run. Stop finishes the current batch. Before each batch the app checks for a Free account with a spending limit within the included credit and at least $0.25 left after the requested cap. It requests a cap of $0.0026 per username and disables the About add-on. Usage estimates can lag.
4. Only public handles are submitted, in batches of up to ten locally or four on the Worker. The server downloads images only from allowed HTTPS Instagram or Facebook CDN hosts, verifies image signatures and caches them under `.private/archive/media/` locally or in KV on Cloudflare. Missing images retain prior cached photos. A failed actor request stops the run. Check the provider before retrying.

The importer indexes usernames in contact lists. Automatic direct-chat links require agreement between a contact handle, thread title and normalized export folder name. This is a heuristic. A current username may belong to another person. To correct a match, open the chat information panel and save a public username or clear it to unlink. New handles are included in the next sync. Display names alone and message text are never sent.

### Standalone estimate

The separate CLI accepts an explicit list of usernames, one per line. It defaults to a dry run.

```sh
python importer/enrich.py .private/usernames.txt --batch 20
```

Its optional live mode bypasses the Settings budget checks, uses environment variables and saves a separate review cache under .private/enrichment. Use Settings for integrated photo storage.
