# Verification

Start in the project root with the [Python environment](../README.md#1-create-a-python-environment) active and dependencies installed. For browser checks, install Chromium with `npx playwright install chromium`.

```bash
npm run check
npm run lint
npm test
npm run integration
npm run test:access
npm run e2e
npm run build
```

The build creates the Vite production assets. The Node server bundles its API on startup. Do not rebuild while testing the running app, since Vite replaces assets. The integration command creates isolated temporary SQLite and media storage. It imports synthetic data three times and verifies duplicate handling, incremental history, alias preservation, indexing and stored media bytes.

The default browser tests start an isolated archive on port 8798. The access suite uses an isolated synthetic archive, a temporary random password and port 8799. It checks setup, login, logout, session revocation, protected routes, password rotation and throttling. Vitest uses synthetic provider responses to check caching and refresh behavior.

Start `npm run dev` and set the owner password. For populated tests only, supply the current archive password in the test shell via the temporary environment variable ARCHIVE_TEST_PASSWORD. Keep it out of command history, files and source control. Unset it after testing. In that shell run the following.

```bash
npm run e2e:populated
npm run verify
```

These checks open and close sessions against a populated local archive. Some checks require particular categories, a matching search term, reactions and a long thread. Results depend on the contents of your export. E2E exercises the live API, cursor and range handling, browser navigation and responsive layouts at 1360, 820 and 390 pixels. The layout tests check that the Archive subtitle sits below Instagram with matching left edges on desktop and mobile, and that the tablet sidebar stays icon-only. The access suite checks the full accessible heading. Browser screenshots use visual masking and stay under .private. Treat screenshots, Playwright failure reports and traces as sensitive. Verification compares media file counts against SQLite and uses Chrome for Testing for sample playback, profile text comparison, a reaction jump and loading older messages. It requires the development server and the project’s local archive.

Python tests create synthetic HTML, JSON and ZIP fixtures in temporary directories. They include malformed markup, Unicode, broken links, split pages, duplicate-looking messages, renamed groups, timestamps, unsafe paths and an offline provider double. Vitest tests failed authentication and invalid API requests. Optional provider tests are documented with the respective adapter.

The access test holds the initial status request open to check the splash screen. Layout tests verify the missing-key message and hidden sync action. The Worker test uses a fake provider and KV store to check photo retrieval with a synthetic token and zero external calls when the token is absent.

The contact search tests use synthetic usernames to check partial matches, mixed case, optional punctuation and the leading @ sign in both connection lists and archive-wide search. The adapter test also checks that unrelated post authors do not gain substring matches.

Dashboard tests cover protected endpoints, leap days, timestamp boundaries in packed records, shuffle exclusion, search navigation, mobile headings, shortcut filters and recent conversations. Check the dashboard on narrow screens and in both color themes.
