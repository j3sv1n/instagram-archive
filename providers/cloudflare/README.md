# Cloudflare Free adapter

Optional hosting target for one private archive per account. The portable installation remains the editable source. The Worker uses D1 for the snapshot and account state, KV for media and Workers static assets for public application files. It has no R2, paid plan, remote actor or automatic upload requirement.

## Local preparation

Run from the project root after a normal portable import. Use the project Python environment. Stop imports and other writes first. These commands process sensitive data locally.

```sh
npm ci --prefix providers/cloudflare
npm run build
python providers/cloudflare/pack.py
node providers/cloudflare/check.mjs
node providers/cloudflare/simulate.mjs
npm run check --prefix providers/cloudflare
npm run build --prefix providers/cloudflare
npx vitest run providers/cloudflare/access.test.ts
```

The adapter build is a Wrangler dry run. The simulation uses disposable local resources. The query comparison expects a populated archive with messages, reactions, search matches and media. Snapshot preparation refuses to overwrite .private/free-snapshot. Move that directory aside before regenerating. It contains private plaintext SQL, a verification database, quota reports and binary packs encoded as KV bulk JSON. Never commit or serve any of those files publicly. The build only includes the public shell. A fresh snapshot excludes password verifiers, sessions and authentication rate limits.

## Storage and limits

The seed groups up to 160 records per timeline block, keeps related media and reactions together, and indexes content with FTS5 per block. An ID directory resolves search jumps and pagination. Search checks individual records after prefix matching candidate pages. Tokenization can differ from the standalone SQLite search, especially for accents. Broad filters can still consume significant read quota. Media is grouped into content-addressed packs targeting 4 MiB. Range playback fetches the containing pack and returns the requested bytes. Manual and newly retrieved photos use individual keys.

The packer checks a conservative 450 MB SQLite limit, 900 MB KV limit and 900 initial KV writes. It reports estimated row writes separately. The simulator flags runs above 90,000 emulated writes. These checks assume empty dedicated resources. They cannot determine remaining account quotas, plan status, real CPU limits, provider-side import costs or future pricing. Stay on Workers Free and check account-wide headroom. Avoid paid subscriptions or automatic upgrades. If limits are exceeded, expect requests or imports to stop. Use the published [Workers](https://developers.cloudflare.com/workers/platform/limits/), [D1](https://developers.cloudflare.com/d1/platform/pricing/) and [KV](https://developers.cloudflare.com/kv/platform/limits/) limits.

## Deploy once

Use Workers Free and activate a workers.dev subdomain in the Cloudflare dashboard. Keep the portable archive as your source. Finish photo sync and run [local preparation](#local-preparation) first. Check your remaining account quotas. Use fresh resources for the first import. The commands below create remote resources and upload private data to Cloudflare.

From the repository root, run these commands and decline any prompts to modify the tracked Wrangler configuration.

```sh
cd providers/cloudflare
npx wrangler login
npx wrangler whoami
npx wrangler d1 create archive --no-update-config
npx wrangler kv namespace create MEDIA --no-update-config
python3 setup.py
```

Enter the returned D1 and KV IDs and choose your hosted password locally. Keep the generated host.jsonc backed up. It contains resource IDs and the stable public password salt. The private owner.sql contains only the salted verifier and its salt. Public password setup is disabled. The browser uses PBKDF2-SHA256 with 600,000 iterations over HTTPS. Change the password later in Settings.

If you already created a Worker, change only the top-level `name` in the generated `host.jsonc` to match that Worker before copying the configuration into GitHub. Keep the shared `wrangler.jsonc` unchanged. Deploying replaces the existing Worker code, so verify the name and account first.

Run these once from the same directory. Stop if any command fails. Do not replay the seed against a populated database.

```sh
npx wrangler d1 execute archive --config host.jsonc --remote --file ../../.private/free-snapshot/seed.sql
npx wrangler d1 execute archive --config host.jsonc --remote --file ../../.private/owner.sql
for file in ../../.private/free-snapshot/kv-*.json; do
  npx wrangler kv bulk put "$file" --binding MEDIA --config host.jsonc --remote || break
done
```

## GitHub deployment

Use the included GitHub Actions workflow as the only deployment integration. Disable any existing Cloudflare Git builds. In GitHub repository **Settings → Secrets and variables → Actions**, add the following.

| Type | Name | Value |
| --- | --- | --- |
| Repository secret | CLOUDFLARE_ACCOUNT_ID | Account ID from Wrangler whoami |
| Repository secret | CLOUDFLARE_API_TOKEN | [Edit Cloudflare Workers token](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) scoped to your account |
| Repository variable | ARCHIVE_CONFIG | Entire contents of providers/cloudflare/host.jsonc |

Keep the token private. Restrict repository write access to trusted maintainers. Keep GitHub Actions within your included minutes. Push the workflow and app to main after configuration. Only pushes to main deploy. Open the workers.dev URL in the successful Actions log and sign in with your password. No email verification or Apify token is needed. Repositories without ARCHIVE_CONFIG skip deployment.

The workflow builds the frontend, including the locally bundled wordmark font. UI changes need no snapshot upload. Code updates preserve hosted data and credentials. New local imports, media, and schema changes require separate handling. Automated snapshot replacement is unsupported.

## Optional hosted photo sync

With no Worker secret, Settings shows that the Apify API key is missing. Existing pictures and manual uploads still work. A local `.dev.vars` file does not configure the Worker.

To opt in, add `APIFY_TOKEN` as a secret on the deployed Worker. Keep it out of `host.jsonc`, GitHub variables and source control. The Worker selects the supported profile scraper automatically. In **Settings → Contact photos**, try one profile first. The app sends usernames only after confirmation. Review the [credit checks and privacy notes](../../docs/IMPORT_GUIDE.md#optional-public-photo-sync).

Hosted batches contain up to four usernames. New photos consume KV storage and writes, and D1 stores their associations. Batching does not enforce an account-wide quota. Check available headroom before starting, especially for large lists. After a quota failure, wait for capacity before using **Fetch new photos** again. Hosted changes stay on the Worker’s storage and do not update your local copy.

## Existing emulator data

Only for older installations with data in .private/state/v3. Stop the old server first. Install this adapter's dependencies and run `node providers/cloudflare/convert.mjs` from the repository root. Then run `npm run migrate`. The converter expects a single local emulator database, verifies media against stored hashes and sizes, and clears sessions on the copy. It preserves the old files and refuses to replace an existing portable archive.
