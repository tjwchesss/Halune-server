# Halune

Halune is an installable desktop chat app for Windows, built with Electron, React, Node.js, Express, Socket.IO and SQLite. It has its own red stick-figure mascot and a Discord-style layout: a server rail, channel list, chat area, member list and user panel.

Two or more people can chat live in shared servers and channels, send friend requests, open direct messages and talk in 1:1 calls or voice channels. An AI moderator checks messages, profiles and reports against the Terms of Service and bans accounts that break the rules.

![Halune icon](build/icons/halune-256.png)

## What is included

- **Accounts**: sign up with username, password and display name. Passwords are hashed with bcrypt. Login uses a JWT and stays signed in.
- **Profiles**: display name, bio, avatar (uploaded image, color or emoji), presence (online / idle / do not disturb / offline) and a custom status. Click any avatar or name to open the profile popup.
- **Personalisation**: dark or light theme, accent color, custom app background color (solid or gradient, with a theme-default option), message spacing (cozy or compact), notification sounds, and profile banners. Banners have five styles (Gradient, Glow, Clouds, Stripes, Solid), two colors and an optional uploaded banner image. Background is private to your account; banners are visible to everyone.
- **Servers**: create a server (name, icon color or uploaded image), join with an 8-character invite code, copy or regenerate the invite code, switch servers, leave a server, or delete it as the owner. Owners can edit the server name and icon.
- **Channels**: create, rename, delete and reorder text and voice channels. Channels can be grouped with an optional category. Text channels keep their message history in SQLite.
- **Messages**: send, edit, delete, reply, add emoji reactions, attach images (PNG, JPG, GIF, WebP up to 8 MB), timestamps, typing indicators, auto-scroll, jump-to-newest and "Load older messages". Everything updates live over WebSockets.
- **Friends and DMs**: send, accept, decline and cancel friend requests. Open a private 1:1 conversation from a profile or the Friends view.
- **Private calls**: 1:1 voice calls with WebRTC. Ring, accept, decline, mute, deafen and hang up. Signaling (offer, answer, ICE candidates) goes through Socket.IO.
- **Voice channels**: join a voice channel for group voice. Everyone in the call sees the participant list, and the sidebar shows who is connected. Mute, deafen and disconnect from the user panel or the voice view.
- **Report an account**: open any profile and choose **Report**. Pick a reason (harassment, hate speech, threats, sexual content involving minors, spam or scam, or something else), add details, and send it. The same person cannot report the same account twice in 24 hours while a report is open.
- **AI moderator**: Halune Sentinel is a built-in, offline TOS classifier. It checks every new message, edit, bio, custom status and display name. Accounts that reach the ban score are banned at once. Banned accounts cannot log in, use the API or connect live sockets, and they see a ban screen with the reason. Every report also triggers an account review: the moderator reads the reported profile and up to 80 recent messages and bans the account if it finds a TOS break. No API key or internet connection is needed.
- **Server URL setting**: point the app at a hosted Halune server later. In the desktop app, Halune restarts and connects to it.
- **Works in a browser**: open the server URL in any modern browser for quick testing.

## Requirements

- **Node.js 22 or newer** (Node 24 is recommended) and npm.
- **Windows 10/11 x64** to install the desktop app.
- A microphone for voice calls. If no microphone is available, Halune joins in listen-only mode.

## Quick start (web app)

```bash
npm install
npm run build
npm start
```

Open <http://localhost:4780>. The server serves the built web client, the REST API, uploaded files and Socket.IO on one port.

For development with hot reload:

```bash
npm run dev
```

This starts the server on port 4780 and the Vite dev server on <http://localhost:5173>. Open the Vite URL. API, uploads and WebSocket traffic are proxied to the server.

### Server settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `HALUNE_PORT` | `4780` | Port for the web server and Socket.IO |
| `HALUNE_HOST` | `0.0.0.0` | Interface to listen on (`127.0.0.1` for local only) |
| `HALUNE_DATA_DIR` | `server/data` | Folder for `halune.db`, uploads and the JWT key |
| `HALUNE_UPDATES_DIR` | `<data dir>/updates` | Folder served at `/updates` for desktop app updates (`latest.yml`, setup `.exe`, `.blockmap`) |
| `JWT_SECRET` | generated and saved in the data folder | Signing key for login tokens |

The older `ROVLO_PORT`, `ROVLO_HOST`, `ROVLO_DATA_DIR`, `ROVLO_UPDATES_DIR` and `ROVLO_UPDATE_URL` names still work as fallbacks.

Data persists across restarts in `server/data/halune.db` (SQLite, WAL mode) and `server/data/uploads/`. The JWT signing key is generated once and saved in the data folder, so logins survive restarts. Databases from Rovlo 1.x are upgraded on open.

### Ban score and Terms of Service rules

The moderator lives in `server/moderation.js`. Each rule group has a point value:

| Group | Points | Example triggers |
| --- | --- | --- |
| Hate speech against a group | 4–5 | slurs (also with numbers or symbols swapped in) |
| Threats of violence | 5 | "I will kill you", "kys", bomb or shooting threats |
| Sexual content involving minors | 5 | "child porn", "loli", underage nude requests |
| Sexual violence or unwanted explicit content | 4 | "rape", "send nudes" |
| Doxxing or real-world threats | 5 | "doxx you", "swat you", posting an address |
| Scam or fake giveaway | 4 | "free nitro", fake crypto giveaways |
| Illegal drugs or weapons sales | 4 | "selling weed", "buy cocaine" |
| Harassment | 2 | "you are a loser", "shut up", "nobody likes you" |
| Link flooding / spam | 2–4 | 5 or more links in one message, 30+ repeated characters |

A message that reaches **4 points** bans the account. Smaller hits add up in a report review: repeated harassment across messages (6 or more points from two or more rule groups) also bans.

To unban an account (for example after a false positive), run this on the machine that hosts the server data:

```bash
npm run unban -- <username>
# or point at the desktop app data folder:
node scripts/unban.mjs <username> "%APPDATA%\Halune"
# on Linux with a hosted server:
HALUNE_DATA_DIR=/var/lib/halune npm run unban -- <username>
```

## Desktop app (Electron)

```bash
# Development: server + Vite + Electron with hot reload
npm run electron:dev

# Run the desktop app with the built web client
npm run electron:start
```

When Halune Desktop starts, it does this:

1. If a hosted server URL is saved in Settings, it loads that server.
2. Otherwise it checks `http://127.0.0.1:4780/api/health`.
3. If a Halune server already answers there, Halune uses it.
4. If not, Halune starts its own bundled server on `127.0.0.1:4780` and stops it when the app quits.

Desktop data lives in the Electron user-data folder (`%APPDATA%\Halune` on Windows): `halune.db`, `uploads/`, `jwt-secret.key`, `halune-config.json` and `logs/`. The desktop app and a separately started `npm start` server on port 4780 share the same server, so you can open the same account in a browser too.

### Two accounts in two windows

- In the desktop app, open **Halune → New Window for Another Account** (`Ctrl+Shift+N`). This window uses a fresh, separate session, so you can log in as a second account while the first window stays logged in. Both windows talk to the same local server.
- In a browser, use a normal window and a private/incognito window, or two browser profiles.
- On two computers, both need to reach the same server (see "Hosting a server" below).

## Build the Windows installer

On a Windows PC with Node.js 22+ installed:

```bash
npm install
npm run dist:win
```

The installer is written to:

```
dist-installer/Halune-Setup-2.0.0.exe
```

Double-click it to install Halune. The installer lets you choose the install folder and creates Desktop and Start Menu shortcuts. It is a per-user install, so it does not need administrator rights.

The installer is **not code-signed**. Windows SmartScreen may show "Windows protected your PC" the first time. Click **More info → Run anyway** to continue. Code signing needs a paid certificate and is not set up.

You can also build from Linux or macOS if Wine is installed (`electron-builder --win nsis` uses Wine for some Windows steps). Without Wine, the NSIS step on Linux fails with `wine process failed ENOENT`. Building on Windows is the most reliable path.

Other packaging commands:

```bash
npm run dist:dir   # unpacked app folder in dist-installer/win-unpacked (no installer)
```

## Updates (no new installer download)

The installed Windows app updates itself. It uses `electron-updater` and reads update files from the public GitHub Releases feed `https://github.com/tjwchesss/halune-updates/releases/latest/download`, so every install gets updates without a hosted server.

How it works:

1. Halune checks for updates about 4 seconds after start, and also from **Halune → Check for Updates…**.
2. The update feed is the GitHub Releases feed above. You can still point at a custom folder with `HALUNE_UPDATE_URL`, `ROVLO_UPDATE_URL` or `"updateUrl"` in `halune-config.json`. The built-in server also still serves `<data dir>/updates` at `/updates`.
3. If a newer version is found, it downloads in the background while you keep using the app.
4. When the download is done, a dialog asks **Restart & Install** or **Later**. Later installs the update the next time you close Halune. The update keeps your install folder and all your data.

To publish a new version:

1. Raise `"version"` in `package.json` (for example `2.1.0`).
2. Run `npm run dist:win`. This writes `Halune-Setup-<version>.exe`, `Halune-Setup-<version>.exe.blockmap` and `latest.yml` to `dist-installer/`.
3. Run `npm run publish:update` with `GITHUB_TOKEN` set (a fine-grained GitHub token with **Contents: Read and write** on `tjwchesss/halune-updates`). It creates the GitHub release `v<version>`, uploads the three files, and copies them into `%APPDATA%\Halune\updates` on this PC (a local server keeps serving them too).
4. Installed apps find the new version on their next check and show **Restart & Install**. Apps opened in the browser update as soon as the server runs the new code (`client/dist` is served by the server), so no reinstall is needed there either.

Notes:

- Auto-update only runs in the installed, packaged Windows app. Running from source or with `npm run electron:dev` keeps updates off.
- You can point the app at a different update folder with the `HALUNE_UPDATE_URL` environment variable (or the older `ROVLO_UPDATE_URL`) or `"updateUrl"` in `%APPDATA%\Halune\halune-config.json`. Use `https://` for a remote folder.
- The first install of a new machine still needs the setup file once. After that, updates are automatic.
- The setup file is unsigned, so Windows SmartScreen may warn the first time you run it yourself. The automatic update starts the downloaded file directly.
- Update details are written to `main.log` in the logs folder (**Help → Open Logs Folder**).

## Hosting a server for remote friends

The local server only works for people on the same machine or LAN. For friends elsewhere, run the server on a machine they can reach:

```bash
# On the hosted machine (Linux VPS, home server, etc.)
HALUNE_HOST=0.0.0.0 HALUNE_PORT=4780 HALUNE_DATA_DIR=/var/lib/halune npm start
```

Put it behind HTTPS with a reverse proxy such as Caddy or Nginx, and make sure WebSocket upgrades for `/socket.io/` are allowed. Then in Halune open **Settings → Account & Server → Server connection**, enter `https://chat.example.com`, and choose **Connect & reload** (desktop) or reload the browser tab.

Voice uses WebRTC peer-to-peer connections with a public STUN server (`stun.l.google.com:19302`). There is no TURN relay. Calls work on most home networks, but strict corporate or carrier-grade NAT networks may block direct audio; add a TURN server in `client/src/useCall.js` (`RTC_CONFIG`) if you need that later.

## Testing

```bash
npm test
```

The automated tests start real Halune servers on temporary data folders and cover:

- registration, login, hashed passwords, JWT auth, profile and settings validation
- image upload, avatar persistence and data surviving a full server restart
- servers, invite codes, owner permissions, channel create/rename/reorder/delete
- messages: send, reply, edit, delete, reactions, pagination, access control
- friends: requests, accept, decline, cancel, reverse-request auto-accept
- DMs: creation, permissions, messages, reactions, persistence
- live Socket.IO: channel and DM messages, edits, deletes, reactions, typing, presence, friend events, server updates
- private call signaling (invite, accept, offer, answer, end) and friend-only restriction
- voice channels: join, participant lists, signaling relay, mute state, leave and disconnect cleanup
- personalisation: background color, background style, banner colors, banner style and banner image, plus validation and persistence
- reports and the AI moderator: report validation, duplicate blocking, live bans on messages and profile text, sockets rejected for banned accounts, report-triggered review bans, and bans surviving a restart

The tests do not open a real microphone or speaker, so actual WebRTC audio is not measured by the automated suite. The browser UI was also checked manually against the built app: sign-up, server creation, live messages from a second account, friend accept, DMs, replies, edits, reactions, image upload and lightbox, theme/accent/compact settings, channel create/rename/delete, invite copy, profile popup, voice join/mute/leave, and incoming/outgoing call panels.

## Project structure

```
electron/            Electron main process and preload bridge
  main.cjs           Window, local server launcher, menu, server URL setting, auto-update
  preload.cjs        Safe window.rovlo API for the renderer
server/              Node.js backend
  index.js           Starts HTTP + Socket.IO, loads env and data folder
  app.js             Express REST API, auth, uploads, reports, moderation hooks, static web client
  moderation.js      Halune Sentinel: built-in AI TOS classifier, ban and report review
  realtime.js        Socket.IO rooms, presence, typing, calls, voice state
  db.js              SQLite schema (better-sqlite3)
  serialize.js       API response shapes and permission helpers
  test/              Automated API + socket tests
client/              React + Vite web client
  src/App.jsx        App state, navigation, live events, ban screen
  src/Chat.jsx       Messages, replies, reactions, composer, attachments
  src/Sidebar.jsx    Server rail, channel list, DM list, user panel
  src/Friends.jsx    Friends and requests view
  src/VoiceView.jsx  Voice channel view
  src/CallDock.jsx   1:1 call panel
  src/Modals.jsx     Settings, banner editor, background picker, report dialog, profile dialogs
  src/useCall.js     1:1 WebRTC calls
  src/useVoice.js    Group voice (WebRTC mesh)
  src/styles.css     Dark/light red theme
build/               App icon set (PNG + ICO) and icon.svg
scripts/             Icon generator and unban tool
```

## Icons

`npm run icons` regenerates the Halune mascot from `scripts/generate-icons.mjs`: a little red stick-figure with a tiny head, two little black eyes and a huge round chest.

- `build/icon.ico` with 16, 32, 48, 64, 128 and 256 px images (installer and window icon)
- `build/icons/halune-{16,32,48,64,128,256,512}.png`
- `build/icon.png` (512 px)
- `client/public/favicon.ico`, `favicon-16.png`, `favicon-32.png`, `apple-touch-icon.png`, `logo-512.png`, `logo-256.png`, `logo-64.png`, `logo.svg`

The same mascot is used in the window, installer, favicon, auth screen, sidebar and ban screen.

## Troubleshooting

- **`better-sqlite3` fails to load**: run `npm rebuild better-sqlite3`. Node 22+ is required.
- **Port 4780 is already in use**: another Halune server is probably running and the desktop app will reuse it. For a separate server use `HALUNE_PORT=4781 npm start`.
- **Desktop app shows a blank page or cannot start its server**: open **Help → Open Logs Folder** and read `main.log` and `server.log`.
- **No sound**: check **Settings → Notifications** and the system volume. Halune synthesizes its own chimes; no audio files are needed. In December the notification, send and call ring sounds are Christmas sounds, and in October they are Halloween sounds.
- **Microphone permission**: the first voice join asks the browser/Windows for microphone access. If it is denied, Halune joins in listen-only mode.
- **I was banned by mistake**: run `npm run unban -- <username>` on the server that holds the data, or ask the server owner to do it.
- **Installer build fails on Linux/macOS**: install Wine, or run `npm run dist:win` on Windows.

## Not included yet

- Video calls, screen sharing and TURN relay servers
- Roles and granular permissions (only owner vs. member)
- An in-app moderation log or ban list screen (bans are stored in the `bans` table; use `npm run unban` to reverse one)
- Push notifications when the app is closed
- Code signing for the Windows installer
- Unread badges for channels you are not currently viewing (DMs show the latest message in the sidebar)
