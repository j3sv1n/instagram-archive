# Database

The authoritative SQL is in migrations/001.sql and migrations/002.sql. Their idempotent statements run in sequence and record schema versions 1 and 2. Each top-level statement occupies one line for the loader.

| Table | Meaning |
| --- | --- |
| imports, profiles | Run timestamp and summary, historical owner fields and photo hash |
| threads, participants, aliases | Stable conversation identity, observed sender labels and exported titles |
| records | One dated item. Category selects messages, media, relationships, saved items or activity |
| snapshots | Many-to-many membership of historical connection records in imports |
| attachments, assets | Ordered record slots and SHA-256 object metadata. Null references preserve missing slots |
| reactions | Ordered exported labels associated with a message |
| preferences | Local corrections, theme, photos and bookmarks keyed by subject |
| owner, sessions, auth_limits | Salted password verifier, versioned session digests and persistent login throttling |
| portraits, photo_lock | Unique normalized handles, cached asset IDs, retrieval and attempt times, and synchronization lock |
| thread_hints, chat_handles, unlinked_chats | Candidate matches, selected chat links and explicit opt-outs |
| search | External-content FTS5 author and body index maintained on insert |

The primary keys for timeline items hash category, thread, sender, raw timestamp, body, links, media identity and repeated occurrence. Thread keys prefer the numeric folder suffix and fall back to the folder path. An extensionless attachment keeps the initial missing-slot identity for compatibility. Relationship records are historical observations. A username or participant display label alone cannot safely identify a person across threads. There is no global identity join. Participant labels can collide.

The records indices support ordered thread, category and global timelines. Search tokenizes ordinary words into quoted prefix terms. Symbols alone use a bounded result set with substring matching. A batch is one statement with up to 500 rows or about 400,000 serialized characters. Asset transfer precedes insertion. History accumulates. Newer summaries can replace older previews, aliases accumulate, new attachment data can fill missing slots and reactions can update by position. Full-text triggers affect SQLite change counters, so the loader compares primary table sizes for inserted records.

## Contact search

Connections and archive-wide search also compare a normalized query against each contact username. The local reader uses the existing category index to narrow this check to relationship records. The hosted reader includes contact blocks even when punctuation splits the username into separate full-text tokens. Both readers check substrings before pagination and preserve the original record IDs and spelling. This requires no migration or snapshot rebuild. Matching does not infer display names or link accounts.

## Hosted snapshots

The [Cloudflare adapter](../providers/cloudflare/README.md) packages timeline records and media separately from the portable database. It excludes local credentials and sessions. The hosted owner is initialized once with a separate verifier. UI assets, including fonts, ship with the frontend and use no database rows or archive media keys.
