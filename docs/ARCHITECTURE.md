# Architecture

The Python CLI treats the source as untrusted input. It opens a validated ZIP as a virtual filesystem or walks a directory. Limits are 500,000 entries, 1 GiB per member, 50 GiB expanded and a 1,000-fold compression ratio. lxml and ijson process HTML and JSON incrementally. The browser receives normalized values, private references and HTTP(S) links. React renders text without injecting the original HTML.

## Portable runtime

The CLI stages SQLite records and SHA-256 object files. The loader transfers bounded batches with parameterized SQL to the selected store. The default runtime uses Node's SQLite module and private files. A migration creates local storage with no provider SDK. The complete portable archive is .private/archive, including archive.sqlite and media/. Stop writes and the server before copying it. Secrets, original exports and application code live separately.

The same Hono API and React frontend serve all targets. src/storage.ts defines the database and media interfaces. src/api.ts implements shared pagination, profile, contacts, chat, settings and streaming endpoints. An optional reader can use another representation for timeline queries. A host supplies request authorization and storage. The shared production entry denies requests when authorization is missing. The Node adapter in scripts/server.mjs serves only the Vite dist directory and API on loopback. Windows, Linux and macOS use the same npm commands.

Only the local loopback entry accepts requests without an outer identity service. A first-run archive password protects private data. The local verifier uses salted scrypt and a timing-safe comparison. The browser receives a 12-hour HttpOnly, SameSite=Strict cookie with Secure on HTTPS. SQLite stores a digest of the random token. Password rotation invalidates older sessions. Changes require a matching origin. Private API and media responses use no-store. The service worker precaches an offline page and icon. Photo lookups require configuration and explicit confirmation.

## Dashboard

The authenticated dashboard and memory endpoints read the existing archive. The portable queries use the timeline and date indexes. The Cloudflare reader aggregates block counts and checks exact timestamps within candidate blocks. No new tables or snapshot rebuild are required. UTC anniversary matching skips invalid leap days. Search text passes to the archive search screen in memory and stays out of the URL.

## Shared branding

[Wordmark.tsx](../src/Wordmark.tsx) renders both lines for the login heading and home links. Vite bundles the Latin 700 weight of Space Grotesk from Fontsource. The regular subtitle uses the local Helvetica or Arial family with a generic sans-serif fallback. The responsive rules in [style.css](../src/style.css) keep the left edges aligned and switch to the icon in compact navigation. Retain the [font license](../public/space-grotesk-license.txt) when redistributing the build.

## Alternate hosts

Each provider owns its tooling, configuration and any supplemental access checks. The Cloudflare adapter in providers/cloudflare packages a read-only snapshot with a small mutable account store. Its platform restrictions and validation are documented there. No cloud account, provider-specific types or emulator are part of the standard installation.
