# Instagram Archive

Browse a private, read-only copy of your Instagram history from an official data export. The app runs on your computer and supports one account per installation. The default installation uses Node.js, a SQLite file and a private media directory. No cloud provider, subscription or active Instagram account is required.

- Search conversations and jump to messages with their surrounding context.
- Find followers and following accounts by any part of a username. Search ignores capitalization, dots, underscores, spaces and a leading `@`. The original handle stays visible in results.
- Revisit posts, stories, saved links, historical connections and activity.
- Play included videos and voice messages, and browse photos in fullscreen.
- Merge newer exports while retaining older records.

**Export support:** HTML has been tested with an English-language Instagram export. JSON support has been tested with synthetic fixtures. The archive can only display material included in your backup. Links to external posts may have no local media.

## Quick start

Install Node.js 24 with npm and Python 3.12 with virtual environment support and SQLite FTS5. Allow several times the size of your export for temporary files and persistent storage.

Download or clone this repository, open a terminal in the project folder and follow the instructions for your operating system. The setup has been tested on Linux. The macOS and Windows commands have not been independently verified.

### 1. Create a Python environment

**macOS or Linux** (Bash or Zsh)

```bash
mkdir -p data .private
chmod 700 data .private
python3 -m venv .private/venv
source .private/venv/bin/activate
```

**Windows** (PowerShell)

```powershell
New-Item -ItemType Directory -Force -Path data, .private
py -3.12 -m venv .private/venv
.\.private\venv\Scripts\Activate.ps1
```

If PowerShell blocks activation, open Command Prompt in the project folder and run `.private\venv\Scripts\activate.bat`. Continue in that window.

### 2. Install dependencies and initialize storage

Use the same terminal with the virtual environment active. The remaining commands are the same on all platforms.

```sh
python -m pip install -r requirements.txt
npm ci
npm run migrate
```

### 3. Import your backup

Place one Instagram export ZIP in `data/`. You can also put an extracted export there. Keep only one copy of the export in that folder.

```sh
npm run import -- --inspect
npm run import -- --dry-run
npm run import
```

The first two commands check the input and preview record counts. The last command writes records and media to local storage. If timestamps lack an offset, the importer assumes UTC. See the [import guide](docs/IMPORT_GUIDE.md) to choose a different timezone before importing.

### 4. Open the archive

```sh
npm run dev
```

Visit [http://127.0.0.1:8787](http://127.0.0.1:8787). On first launch, set a private archive password of at least 12 characters. Use a password manager and choose a password different from your Instagram password. The sign-in page shows the imported username. Only the password is required.

Press **Ctrl+C** to stop the server. To restart, run `npm run dev` from the project folder. Your imported data persists in `.private/archive/`. After the first build, `npm start` starts the server directly.

## Update your archive

Reactivate the virtual environment from step 1 if you opened a new terminal. Pass the path to the new export explicitly, especially if you have multiple ZIPs.

```sh
npm run import -- "data/newer-export.zip"
```

Use a separate project folder for a different account.

## Home dashboard

Home shows your profile, archive search, six shortcuts, and up to five recent conversations. On this day checks this calendar date in previous years (UTC). Stories come first, followed by your posts, archived posts and reels, then messages, comments, likes and saved posts. Tap a preview to open the viewer. If nothing matches the date, the card shows a random dated memory. Shuffle also picks from the full archive. Open a message to read it in context. Your posts and stories remain available under Profile and Stories.

The profile counts use the latest available import for followers and following. Connections counts historical records across lists, which can include the same account more than once. Activity includes likes and comments. Insights show total messages, the busiest chat, the oldest dated record and the inclusive span in calendar days. That span includes days without activity.

## Settings

- **Security** lets you log out or change your password. Changing the password signs out other sessions. Sessions expire after 12 hours.
- **Contact photos** lets you fetch public avatars once and refresh them manually. External lookups are optional. If the Apify key is missing, Settings explains why sync is unavailable. The [hosted version](providers/cloudflare/README.md#optional-hosted-photo-sync) uses a separate Worker secret. [Photo sync instructions](docs/IMPORT_GUIDE.md#photos) explain provider costs, privacy and chat matching.

If you are upgrading from the old emulator, first follow the [one-time conversion instructions](providers/cloudflare/README.md#existing-emulator-data). For a portable archive upgrade, run `npm run migrate` and restart the server. Set the first password on your own computer before granting anyone access. There is no password recovery service.

## Privacy

The archive requires a password. On the local server, the imported username and setup status are visible before login. The first person to complete local setup controls the archive. The optional Cloudflare deployment hides the username before login and requires offline password setup. Keep it bound to loopback on a trusted computer and avoid public tunnels or port forwarding. The app does not encrypt files on disk.

Keep original exports in `data/` and private runtime files in `.private/`. Both directories are ignored by Git. Review staged files before publishing and avoid sharing a ZIP of your working folder. Git ignore rules do not apply to manually created ZIPs or remove previously tracked files.

## Hosting choices

The included server listens on loopback. You can run it on another machine by moving the whole private archive directory with the server stopped. Keep the database and media outside the public web root. Other hosting environments can implement the [storage interfaces](src/storage.ts) and provide their own request authorization.

A separately installed [Cloudflare Free adapter](providers/cloudflare/README.md) prepares and checks an optional hosted snapshot. It has its own dependencies and quota checks. The main app can be built, imported, tested and run without that directory.

## Interface

The splash screen, sign-in screen, expanded sidebar and mobile header display “Instagram” with “Archive” directly below it. The compact sidebar uses the camera icon. The app serves [Space Grotesk](public/space-grotesk-license.txt) locally with the rest of the UI. No external font service is required.

## Documentation

- [Import options and troubleshooting](docs/IMPORT_GUIDE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Database schema](docs/DATABASE.md)
- [Development and testing](docs/TESTING.md)
