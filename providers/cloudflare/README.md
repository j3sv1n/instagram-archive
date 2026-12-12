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

The seed groups up to 160 records per timeline block, keeps related media and reactions together, and indexes content with FTS5 per block. An ID directory resolves search jumps and pagination. Search checks individual records after prefix matching candidate pages. Tokenization can differ from the standalone SQLite search, especially for accents. Broad filters can still consume significant read quota. Media is grouped into content-addressed packs targeting 4 MiB. Range playback fetches the containing pack and returns the requested bytes. Manual photos use individual keys. Paid third-party photo retrieval is disabled in this adapter.

The packer checks a conservative 450 MB SQLite limit, 900 MB KV limit and 900 initial KV writes. It reports estimated row writes separately. The simulator flags runs above 90,000 emulated writes. These checks assume empty dedicated resources. They cannot determine remaining account quotas, plan status, real CPU limits, provider-side import costs or future pricing. Stay on Workers Free and check account-wide headroom. Avoid paid subscriptions or automatic upgrades. If limits are exceeded, expect requests or imports to stop. Use the published [Workers](https://developers.cloudflare.com/workers/platform/limits/), [D1](https://developers.cloudflare.com/d1/platform/pricing/) and [KV](https://developers.cloudflare.com/kv/platform/limits/) limits.

## Authentication and scope

The Worker requires a configured Access issuer and audience, an Access policy restricted to the owner, and a stable independent ARCHIVE_SALT of 32 random bytes encoded as 64 lowercase hex digits. Example binding IDs are placeholders. The adapter rejects missing configuration. Behind Access, first use creates a separate password for the hosted copy. The browser derives a credential using PBKDF2-SHA256 with 600,000 iterations and the per-instance salt, reducing Worker CPU use. Treat that credential as password-equivalent and require HTTPS. The server stores a salted verifier. Changing the instance salt invalidates existing password verification.

Snapshot SQL targets a fresh database. In-place synchronization to a hosted copy, preserving hosted changes across snapshot replacements, actual billing and live Access behavior are unverified. The portable store supports incremental imports. No remote provisioning or deployment is performed by these tools.

## Existing emulator data

Only for older installations with data in .private/state/v3. Stop the old server first. Install this adapter's dependencies and run `node providers/cloudflare/convert.mjs` from the repository root. Then run `npm run migrate`. The converter expects a single local emulator database, verifies media against stored hashes and sizes, and clears sessions on the copy. It preserves the old files and refuses to replace an existing portable archive.
