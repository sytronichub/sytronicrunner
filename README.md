# Sytronic Runner

A minimal, **local-first** mod launcher for anime games on Windows.

Sytronic Runner brings game profiles, a per-profile mod library, and launch-time mod staging into one desktop app. It has no online Workshop, resource catalog, feeds, or download manager. Game content comes from files you choose on this PC. Minecraft: Java Edition profiles can sign in with a Microsoft account to launch the game with its official session.

Website: [runner.sytronichub.com](https://runner.sytronichub.com) | Repository: [sytronichub/sytronicrunner](https://github.com/sytronichub/sytronicrunner) · Releases: [latest version](https://github.com/sytronichub/sytronicrunner/releases/latest)

> **Sample content:** The first launch includes a clearly labelled sample profile called **Starlit Echo** with six sample library entries and a harmless bundled demo executable. It is there to show the profile, import, library, and launch flows safely. Real mods are folders in the 3DMigoto style, with `mod.ini` at the root.

![Sytronic Runner overview](docs/screenshots/overview.png)

## What it does

- **Game profiles** for any game, with optional quick labels for Genshin Impact, Honkai: Star Rail, Zenless Zone Zero, and Wuthering Waves, plus **Minecraft: Java Edition**. Anime-game profiles record one of three editions: **China**, **International**, or **Not edition-specific** (the default).
- **Batch game management:** use **Manage** beside **Game profiles** to multi-select profiles. Duplicate selected games (including their local mod libraries) or remove them after a confirmation. Running profiles block the whole batch before any deletion.
- **Clean launch:** every profile has **Launch without mods**. For 3DMigoto / XXMI profiles this starts the game executable directly, bypassing the mod loader and removing previously managed staging; for Minecraft it starts the vanilla parent version with no managed mods.
- **Minecraft: Java Edition:** choose one of two sources in the profile editor — an existing `.minecraft` folder, or **Online download** into any chosen folder where Sytronic Runner creates `.minecraft` automatically. Pick an installed vanilla version or a **mod base** such as Fabric, Quilt, Forge, or NeoForge, and optionally choose Java. Online download can also install Fabric, Quilt, Forge, or NeoForge as the mod base. A **User profile** page appears in the Workspace navigation for Minecraft, with account mode, player name, UUID, edition/account type, and a rendered character skin preview.
- **Minecraft offline mode:** switch between **Online (Microsoft)** and **Offline** at any time in the account panel. Offline mode needs only a local username (1–16 characters) and an optional 64×64 or 64×32 PNG skin; it launches with a local offline UUID and no Microsoft sign-in or ownership check. The User profile page shows the offline user, launch mode, and local skin preview. Online Microsoft sign-in remains available and its encrypted tokens are kept while you switch modes.
- **Multiple accounts & third-party servers:** the Minecraft account manager keeps multiple offline accounts and multiple authlib-injector compatible Yggdrasil accounts alongside the Microsoft account. Sign in with a third-party server's API root, username, and password (sent only to that server, never stored); tokens are encrypted with Electron `safeStorage`. On launch the authlib-injector agent is downloaded automatically from its official release and passed as `-javaagent`. You can switch the active account at any time, create/remove offline accounts, and remove third-party accounts. HTTPS is required except for localhost.
- **Minecraft reliability:** Java selection now reads each version's required Java major version and picks the matching installed runtime automatically (explicit Java path still wins). New Minecraft profiles enable **version isolation** by default: saves, options, config, MODs, packs, shaders, and logs live in that profile's version game directory while the version/libraries/assets stay shared. Per-profile Java memory is configurable (512–32768 MB). Before a modded launch, armed mods are checked for loader-family compatibility and missing required MOD IDs (Fabric/Quilt/Forge/NeoForge metadata).
- **Minecraft mods, resource packs, and shaders:** in Library choose **Add .jar mods**, **Add resource packs**, or **Add shader packs**. JAR metadata is read from `fabric.mod.json`, `quilt.mod.json`, `META-INF/mods.toml`, or `mcmod.info` when present. Armed files are copied into `.minecraft/mods`, `.minecraft/resourcepacks`, or `.minecraft/shaderpacks` with managed names; existing user files are left untouched. Shaders also need a shader loader such as Iris or OptiFine in your selected mod base, and packs still need to be selected in Minecraft's in-game options.
- **User-chosen paths:** point a profile at its executable, a 3DMigoto loader folder, or an XXMI / custom launcher executable. Paths can be typed or picked with the native folder picker.
- **Game images:** known presets use their bundled official game icons; otherwise the launcher reads the exe icon. Create/edit profile also has an icon editor: custom PNG/JPG/WebP/ICO/BMP is resized to at most 256px PNG and overrides everything; **Use default icon** returns to bundled preset icon → exe icon → generated tile.
- **Online & local content:** local folder/ZIP import is still available. Minecraft also has a **Browse Modrinth online** browser with MODs / resource packs / shaders / modpacks tabs (filtered by the current Minecraft version and loader), direct installation, and an **Check updates** button for Modrinth-installed content. CurseForge/MCIM, HMCL, MCBBS, and Modrinth modpacks can be imported; self-contained exports are available in all four formats.
- **Per-profile mod library:** arm or disarm entries, inspect details, filter, search, and remove entries. Imports are copied into the app's own library first. MODs have no thumbnails or generated artwork; the library is deliberately text-first. Author and version are read from `mod.ini` and shown only when the MOD actually provides them — no placeholder author or default version is invented.
- **Launch-time staging:** armed mods are linked into the loader's `Mods` folder before launch and removed from staging when disarmed. Existing user mods in that folder are never touched.
- **3DMigoto configuration:** optionally points `d3dx.ini` at the profile executable and enables `include_recursive = Mods`. The original file is backed up once as `d3dx.ini.sytronic-orig`.
- **Local receipts:** activity history, storage shortcuts, and a clear safety notice.
- **System tray:** Sytronic Runner starts with a tray icon. Its right-click menu has **Open Sytronic Runner Window** and **Exit**.
- **Close prompt:** by default, closing the window asks whether to **Minimize to tray** or **Exit application**, with a **Remember this choice** checkbox. **Settings → When closing the window** can also set **Ask every time**, **Minimize to tray**, or **Exit application** directly.
- **Five languages:** English, 简体中文, 繁體中文, 日本語, and 한국어. Sytronic Runner follows the Windows display language automatically by default; unsupported languages fall back to English. **Settings → Language** lets you override it at any time.
- **In-app updates:** **Settings → Updates** checks GitHub Releases and, when a newer release with a verified package exists, downloads it with progress, verifies its SHA-256, replaces the application files while keeping `data`, and restarts the app. Nothing is checked, downloaded, or installed without pressing a button.
- **Local-first & opt-in network:** no telemetry and no background remote checks. Online discovery, CurseForge/MCIM mirror resolution, Modrinth downloads, Microsoft/authlib sign-in, and Minecraft file downloads run only when you open the relevant browser/import or press a shown action. Content sources and download hosts are restricted to the documented hosts in the source.

## Quick start

### Project website

The official site lives at [runner.sytronichub.com](https://runner.sytronichub.com), published with GitHub Pages from the generated `site/` directory. It includes an Apple-inspired product homepage, privacy policy and terms of use in the same five languages as the app (`en`, `zh-CN`, `zh-TW`, `ja`, `ko`). The browser account console at [/account/](https://runner.sytronichub.com/account/) (and `/<locale>/account/`) uses a light Xbox-inspired profile header and a real tab bar that shows one account settings panel at a time.

```powershell
npm run site:build        # regenerate localized HTML/CSS, OG image, sitemap and CNAME
npm run site:previews     # recapture localized website preview images
```

The homepage app previews are responsive **HTML/CSS recreations** of the real Sytronic Runner UI, localized with the app's own translation dictionary. There are no bitmap app screenshots in the published site. Website preview screenshots live in `docs/site-previews/`. The generated site goes into `site/` and is published to the `gh-pages` branch. SEO metadata includes localized canonical/hreflang links, Open Graph/Twitter cards, SoftwareApplication/WebSite/WebPage JSON-LD, a sitemap with x-default alternates, and robots directives.


### Portable build

1. Download `Sytronic-Runner-0.6.21-win-x64.zip` from [GitHub Releases](https://github.com/sytronichub/sytronicrunner/releases/latest) (or use the copy in `release/`) and extract it somewhere you can write to.
2. Run `Sytronic Runner.exe`.
3. Explore the sample workspace, or choose **Add a game** in the sidebar to set up a real profile.

The portable build keeps its workspace in a `data` folder beside `Sytronic Runner.exe`, so keep the app in a writable location. Set `SYTRONIC_DATA_DIR` before starting to use another folder; **Settings → Open data folder** shows the current one. If a workspace from an older AppData-based build exists and the portable `data` folder has none yet, its profiles and local mods are copied over on first launch.

If no tray icon appears on a locked-down Windows setup, copy the whole app folder to the system drive first — for example `%LOCALAPPDATA%\Programs\Sytronic Runner` — and launch it from there. Some Windows configurations refuse notification-area registration for executables launched from a secondary drive. No reinstall is needed; the portable `data` folder travels with the app.

By default the window close button opens a prompt with **Minimize to tray**, **Exit application**, and **Remember this choice**. Without the checkbox the prompt appears again next time. If you remember the choice, or pick a direct behavior in **Settings → When closing the window**, later closes use that behavior silently. The tray menu always has **Open Sytronic Runner Window** and **Exit**.

Requirements: Windows 10 or 11, x64. The build is unsigned, so Windows SmartScreen may warn about an unknown publisher. The source is in this repository and the portable archive contains the packaged Electron app.

### From source

Requires Node.js 22.12 or newer.

```powershell
npm install
npm run build:artifacts   # app icon, demo executable, icon-extraction helper
npm run build             # renderer (dist/)
npm run dev               # Vite + Electron
```

If Electron cannot start because the host session forbids its sandbox, set `SYTRONIC_NO_SANDBOX=1` for local development only. Do not ship a build that needs that.

Other useful commands:

```powershell
npm test                  # backend, i18n, update, and Minecraft unit tests
npm run test:ui           # real Electron UI smoke test (needs a desktop session)
npm run test:tray         # tray icon, close prompt, Remember choice, silent tray/exit
npm run test:i18n         # system-language detection + manual switching in the UI
npm run test:update-ui    # updates panel: available release, install button, release link, up-to-date, failure
npm run test:minecraft-ui # Minecraft profile, mod base/mod import, account panel, user-profile page
npm run test:all          # every test group
npm run typecheck
npm run package           # portable folder + zip in release/
npm run docs:screenshots  # refresh docs/screenshots from the packaged app
```

`npm run test:ui`, `npm run test:tray`, `npm run test:i18n`, `npm run test:update-ui`, and `npm run test:minecraft-ui` use fresh temporary data folders and remove them after passing. To run the same smoke tests against the packaged executable:

```powershell
$env:SYTRONIC_UI_EXE = "$PWD\release\Sytronic Runner-win32-x64\Sytronic Runner.exe"
npm run test:ui
npm run test:tray
npm run test:i18n
npm run test:update-ui
npm run test:minecraft-ui
```

The UI smoke runs with Chromium's `--no-sandbox` flag because it is an automated test harness. Normal app use does not pass that flag.

## Using a real game

### 1. Add a game profile

Choose **Add a game** and fill in:

| Field | What it means |
| --- | --- |
| **Profile name** | A label just for your workspace. |
| **Game executable** | The game `.exe` you normally start. This is also what 3DMigoto's loader targets. |
| **3DMigoto loader** | The folder containing `3DMigoto Loader.exe` and `d3dx.ini`. Sytronic Runner finds the loader executable in that folder and uses `Mods` beside it. |
| **XXMI / custom launcher** | A launcher executable, optional arguments, and the folder that launcher reads mods from. For example, an XXMI setup reads the per-game model importer's `Mods` folder. |

For XXMI, check the command-line flags supported by your installed version. The form's placeholder (`--nogui --xxmi GIMI`) is an example, not a guarantee for every build. Sytronic Runner passes the arguments to the configured launcher without a shell.

When you save a profile, Sytronic Runner chooses its game image in this order: a bundled icon for one of the four preset games, then the icon embedded in the selected game executable, then a generated geometric tile with the game's initial. Updating the profile's game executable refreshes the extracted executable icon. The bundled preset images and their sources are listed in `resources/preset-icons/README.md`.

Sytronic Runner does not download games, loader binaries, mods, or private-server software. Install those yourself from sources you choose.

### 2. Import mods from this PC

Open **Library → Add mods** and pick one of:

- **Import a folder:** a folder with `mod.ini` at its root. A parent folder containing several such folders also works.
- **Import a .zip archive:** one mod at its root, a single wrapped folder, or a pack of mod folders (each with `mod.ini`).

Imported entries start **unarmed**. Arm the switches for the mods you want on the next launch. Click a row to see details, storage information, and removal.

Other archive formats (7z, rar, etc.) are not extracted by the app. Extract them first, then import the resulting folder or zip. Nothing is downloaded or uploaded during import.

### 3. Launch

The **Launch game** button on Overview:

1. Checks the game and launcher paths.
2. For a 3DMigoto profile with **Configure 3DMigoto automatically** enabled, updates `target` and `launch` under `[Loader]` and makes sure `include_recursive = Mods` is active under `[Include]`. The first edit leaves a `.sytronic-orig` backup beside `d3dx.ini`.
3. Creates a directory junction (or symlink on non-Windows) from each armed library entry into the configured Mods folder. If linking is unavailable, it falls back to a copy. Sytronic-managed names start with `syt_`.
4. Starts the configured launcher. The session is marked running until that launcher process exits.

Only Sytronic-managed entries recorded in `deploy/<profile>.json` are cleaned up on the next staging pass. User-created mods in `Mods` are left alone. The game executable is never patched. If a launcher hands off to another process and exits immediately, the session is considered closed; this is noted in **Settings → Launch behavior**.

While a profile is running, its profile and mod controls are locked. Close the game first if you need to change them.


- **Launch method not added:** regular game profiles can choose **Do not add yet** as their launch method. Only the game executable/location is required; the game can already be launched directly from Overview. Add a 3DMigoto or custom launcher later by editing the profile. MOD importing is disabled until a launch method is added.
- **Window behavior on launch:** Settings → When a game launches offers **Hide launcher (default)**, **Minimize window**, or **Keep window visible**. When the launched game process exits (and no other game is still running), a hidden/minimized launcher is shown and focused again.
- **Dependencies & Modrinth modpacks:** MOD metadata now stores dependency version ranges (Fabric/Quilt semver-ish, Maven intervals for Forge/NeoForge); launch checks report version mismatches. Missing required MODs are automatically looked up on Modrinth by mod id + loader + Minecraft version + range, downloaded, imported, and armed before launching. **Import/Export Modrinth `.mrpack`** is available in the Minecraft Add mods dialog; import includes overrides and referenced files and requires a matching Minecraft base version.
- **Shader auto-enable:** enabled managed shader packs are written to `config/iris.properties` (`shaderPack`, `enableShaders=true`) and `optionsshaders.txt` (`shaderPack=...`); clearing the pack or clean launch removes only managed values.


- **Anime-game loader detection:** for Genshin Impact, Honkai: Star Rail, Zenless Zone Zero, and Wuthering Waves, choosing the game executable or pressing **Auto-detect XXMI / 3DMigoto** scans the game folder and common XXMI Launcher locations, then pre-fills the XXMI launcher path/args and Mods folder or a local 3DMigoto loader folder. This mirrors the automatic setup flow of mainstream XXMI-based game mod launchers. The fixed **Do not add yet** launch method now hides all loader fields.


- **Per-profile recent activity:** activity records now carry `profileId` (legacy entries are attributed by matching profile names on load). Overview **Recent activity** and the Activity page show only entries for the active profile.
- **More MOD dependency self-healing:** when an armed MOD version does not satisfy a required range, the launcher looks up a replacement on Modrinth for the current mod id, loader, Minecraft version and range, arms it, and disarms the unsatisfied old version.


- **Visible game windows fix (0.6.16):** game/loader/Java processes now spawn with `windowsHide: false`. Previously Node/Electron set a hidden-window STARTUPINFO flag; XXMI Launcher/3DMigoto children (for example Honkai: Star Rail CN) could run in the background with no game window.


- **Custom game icons & icon precedence (0.6.16):** create/edit profile shows an icon editor. Priority is **custom icon → bundled icon for a known game → icon read from the game executable → generated tile**. Custom icons accept PNG/JPG/WebP/ICO/BMP, are resized to at most 256px and stored as PNG under `icons/<profileId>-custom.png`; **Use default icon** removes the custom override. Extract-on-startup still fills missing exe icons for non-Minecraft profiles.
- **Online MOD browser (0.6.16):** Minecraft → Add mods → **Browse Modrinth online** lets you search Modrinth filtered by the current Minecraft base version and mod loader and install the newest compatible file directly into the current profile, enabling it and recording a profile-scoped activity. Available for Fabric/Quilt/Forge/NeoForge profiles; vanilla/OptiFine/LiteLoader show an explanatory note.
- **HMCL .zip modpack import (0.6.16):** Import modpack now accepts HMCL `.zip` archives (`modpack.json` + `minecraft/`), checks Minecraft version and loader patch against the active profile, then imports `minecraft/mods`, `resourcepacks`, and `shaderpacks` files. Other HMCL files such as configs are not copied. CurseForge manifests are not supported yet.
- **Duplicate MOD conflict detection (0.6.16):** enabling multiple files that declare the same MOD ID now blocks launch with a clear conflicting-files list; disarm all but one.


## Batch game management

- **Manage mode:** the Game profiles header has a **Manage** button. It reveals checkboxes, select-all/clear, a live selected count, and Duplicate / Remove actions.
- **Duplicate:** copies each selected profile and its local MOD library entries and files into new IDs. Copies get numbered names such as `Starlit Echo (2)`; copied sample profiles become regular profiles and start with no last-played time. Profile icon caches are copied too.
- **Remove:** validates every selected profile first; if any selected game is running, nothing is removed. Otherwise a single danger confirmation removes the profiles, their mods and their library folders.
- **Safety:** stale selections are pruned after refresh, batch controls disable while busy, and the confirmation dialog reports failures without closing.

## Sytronic Cloud (optional MVP)

Sytronic Cloud is optional; local profiles, local playtime and all local features work without an account. With a Microsoft or Sytronic Hub sign-in it syncs completed playtime totals and stores text configuration backups. The backend uses only Cloudflare Workers Free + D1 Free (no KV, R2, Durable Objects or telemetry).

- App source: `electron/core/cloud-account.js`, `electron/core/playtime.js`, `src/pages/AccountPage.tsx` (shown as the **Account** / account-management page).
- Backend source: `cloud/` (Worker, D1 migration, wrangler config, API notes).
- Default API: `https://sytronic-cloud.sytronichub.com` (override with `SYTRONIC_CLOUD_API_URL` for development).
- Text backups include game profiles, app settings and the active profile id; they exclude MOD files, saves, icons, account tokens and credentials. The newest 10 backups per user are kept.
- Play sessions are recorded locally first, queued while offline, and uploaded idempotently after sign-in. No background cloud polling is used.
- Each synced play session carries the device name plus structured game metadata: configuration/profile name, canonical English game name, CN/Global edition and executable process name. Custom games use `shared/game-registry.js` (executable filename → English game name table); older queued sessions are enriched before upload.
- The app can delete individual backups or the cloud account and all cloud data. Legal pages explain the optional cloud data flow in all five languages.
- Sytronic Hub SSO uses OAuth 2.0 through the Cloud worker. A linked Hub account can independently opt in to show the total completed playtime and the current game ("playing…") on its Hub profile. Presence is heartbeated only during a game and expires server-side after three minutes.
- A Hub account with a linked Microsoft identity reuses the matching existing Microsoft-based Runner Cloud account on Hub sign-in (no email-only guessing); a plain Hub account can still link or sign in independently.
- Microsoft account binding is shared with Sytronic Account (Hub) through the same verified Microsoft `tid:sub` identity: Microsoft sign-in reuses a Sytronic Account already bound to it, Hub-linked accounts refresh their Microsoft binding from Sytronic Account, and a Runner-verified Microsoft sign-in is mirrored back to Sytronic Account. Unlinking Microsoft from Sytronic Account releases the mirrored Runner sign-in binding.
- The **Account** page shows the current sign-in method (Microsoft or Sytronic Hub) and account-binding details for both Microsoft and Sytronic Hub. Per-game playtime labels show `<profile name>（<real game name> (<region>)）`; the region suffix is omitted when the profile is not region-specific.
- The **Runner Web account console** (`runner.sytronichub.com/account/`, plus localized `/<locale>/account/` routes) supports direct Microsoft OAuth authorization-code + PKCE sign-in (no device-code input) and Sytronic Account OAuth, binding/unbinding both providers, Hub sharing switches, cloud playtime, backup download/delete, and cloud-account deletion. It reuses the same Sytronic Cloud account and Worker API as the desktop app; text backups are still created and restored in the desktop app because only it has the local configuration.
- Microsoft-account email addresses are masked using the Hub rule (`k***s@163.com`: first + exactly three asterisks + last + domain) in Worker responses, the desktop Account page and the Web console; old cached raw addresses are masked at display time.
- When signed in, the sidebar **Account** icon and the account hero use the user's avatar: the Hub avatar, or the Microsoft Graph photo fetched during Microsoft device-code sign-in (scope `User.Read`). If no photo is available, an initial-letter avatar is shown instead.
- Game records and presence remain in Sytronic Cloud D1. Hub reads the shared summary server-to-server and does not store a copy. Hub sign-in/linking and Microsoft sign-in/binding live in `F:\SYHubNew\sytronichub`; setup notes are in `cloud/README.md` and `docs/RUNNER-SSO.md` there.

## 0.6.21 highlights

- Play sessions now sync structured game metadata: profile/configuration name, canonical English game name, edition (`cn` / `global`) and executable process name, alongside the computer device name. Worker migration 0005 adds those columns and `/api/me` groups records by all of them.
- Custom game profiles resolve their selected executable filename through the shared exe-name registry (`shared/game-registry.js`) to an English game name (for example `StarRail.exe` → Honkai: Star Rail, `YuanShen.exe` → Genshin Impact + CN). Unknown custom executables fall back to a readable English exe name. Hub presence labels use the same metadata.
- The Runner Web playtime list now renders `配置名 (English Game Name (Edition)) · N 次记录 · 设备名 · 最近游玩日期` from the structured fields.
- Microsoft-account emails are masked on the server/API and in both desktop and Web UI using the Hub format: first character + exactly three asterisks + last character + domain (`k***s@163.com`); cached old sessions are masked on display too.
- Runner Web Microsoft sign-in/binding now uses direct OAuth authorization-code + PKCE redirect instead of the device-code input flow.

## 0.6.20 highlights

- Playtime sync now records the computer name (`device_name`) from the desktop hostname for every completed session. Cloud summaries group records by game and device, and the Runner Web playtime list shows the game, session count, device name and last-played date.
- Account display names now prefer **Hub nickname > Hub username > Microsoft name** in both the desktop app and the Web account console.
- The Runner Web account console now uses a light, flat Xbox-inspired layout: profile header with gamertag, a tab bar that switches between overview, sharing, playtime and backups (only the selected panel is rendered), restrained green accents and device-aware playtime rows. The duplicate in-console brand row was removed because the site header already carries the Runner brand.
- The Sytronic Account OAuth page now preserves the full OAuth query when switching languages, strips the stale `lang` override, and respects the signed-in user's chosen language over the browser's `Accept-Language`.

## 0.6.19 highlights

- Account binding follows the Sytronic Account layout: Microsoft and Sytronic Account each have **Bind / Unbind** controls, with the button reflecting the current state.
- Microsoft can be linked to or unlinked from the signed-in account from Runner itself (its binding stays shared with Sytronic Account).
- Hub-sharing permissions (playtime and current game) now use accessible switch controls instead of checkboxes.
- The Hub profile page now shows opted-in playtime and current-game cards at the top of the right sidebar; the current-game card is omitted when no game is running.
- The Runner Web account console now covers the desktop Account settings with an Xbox-inspired green profile header, sidebar navigation and cards: Microsoft and Sytronic Account sign-in/binding, sharing switches, playtime stats, backup download/delete and cloud-account deletion.
- At startup the app checks GitHub Releases for a newer version. When one is available it automatically opens an update prompt with the GitHub Release notes and lets the user choose **Later**, **Open release on GitHub**, or **Update to {version}**.

## 0.6.18 highlights

- Account sign-in buttons, login-method badge and account-binding rows now use the official Microsoft four-square logo and the Sytronic Hub logo.
- The Linked Hub account is presented as **Sytronic Account** in Runner; Hub-profile sharing references remain labelled Hub.

## 0.6.17 highlights

- Optional Sytronic Cloud account with Microsoft or Sytronic Hub sign-in, account-binding details, encrypted local account state and text configuration backups.
- Account management page with sign-in method badge, Microsoft/Hub binding status, Hub sharing controls, local/cloud playtime and the signed-in user's avatar in the sidebar and account hero.
- Per-game playtime labels include the preset's real game name and region when applicable (for example `崩铁CN（Honkai: Star Rail (CN)）`); the Hub "playing" presence uses the same readable label.
- Hub SSO and optional playtime/current-game sharing; a Hub account linked to Microsoft reuses the matching Microsoft-based account instead of creating an empty one.
- Play sessions are queued locally first and uploaded idempotently after sign-in; no background cloud polling is used.

## 0.6.16 highlights

- Custom game icon picker (custom → preset icon → exe icon → generated tile).
- Multiple Microsoft accounts stored encrypted and switchable; offline/authlib accounts retained.
- Game window behavior: hide/minimize/keep launcher while a game runs; restore after the game process exits. Game/loader/Java processes spawn with `windowsHide:false` so GUI windows stay visible.
- Per-profile activity filtering; launch crashes detected from real `crash-reports`, with Overview crash banner + open report/logs actions.
- MOD dependency range parsing, optional/incompatible dependency checks, duplicate MOD ID conflict blocking, missing/mismatched dependency auto-download from Modrinth and old-version disable.
- Modrinth online browser for MODs / resource packs / shaders / modpacks, plus update checking.
- Modpack formats: Modrinth `.mrpack` import/export, HMCL `.zip` import/export, CurseForge `.zip` import via MCIM mirror (required external files, hash verification), MCBBS `.zip` import/export. Exports embed library files in overrides.
- Version repair of vanilla base files, guarded version deletion, NeoForge/ForgeCDN mirror handling, Forge + OptiFine combination pinned to Forge 47.3.39 for 1.20.1 compatibility.

Real-file validation (2026-12-25): Forge 1.20.1 47.4.32 installed; OptiFine 1.20.1 HD U I6 installed; Forge + OptiFine 1.20.1 with Forge 47.3.39 installed AND launched (243 log lines, 50s, no crash); NeoForge 20.4.253 installed AND launched (texture atlases loaded, 50s, no crash). Full detailed evidence is in `docs/live-minecraft-validation.md`.


## 0.6.16 improvements

- **Microsoft sign-in / app identity:** sign-in now uses Sytronic Runner's own registered application (client id `a943663f-425f-4df0-9e96-27a02e5267d1`, Microsoft identity platform v2 `common` authority), so Microsoft's own sign-in and consent screens show **Sytronic Runner**. The login code has a **Copy code** button. Environment overrides remain available for forks; see `docs/microsoft-app-registration.md`. Existing refresh tokens from the old public client are tried through a compatibility fallback, and the user can sign in again when needed.
- **Feedback:** **Feedback** appears above Settings in the sidebar and opens the GitHub Issues page in the browser.
- **Safer destructive actions:** profile/mod removal already used confirmations; now removing saved Minecraft accounts, Microsoft sign-out, resetting the custom game icon, and deleting Minecraft versions also ask for confirmation first.
- **Download telemetry:** Minecraft/loader/Java downloads and in-app update downloads show bytes downloaded / total size and a current transfer speed alongside the phase and percentage. Forge/NeoForge installer phases report overall progress and latest known byte totals (the installer JVM does not expose per-byte progress to the launcher).
- **Standalone mod base download:** in an installed Minecraft version's editor, choose Fabric / Quilt / Forge / Forge + OptiFine / NeoForge / OptiFine / LiteLoader and press **Download mod base** to install a loader against the selected already-installed vanilla version without re-downloading Minecraft from scratch. Progress is shown inline.
- **Sidebar navigation:** clicking any game (or the already-active game) now switches the active profile when needed and always goes straight to its **Overview** page.

## Clean launch

Every game profile has **Launch without mods**. For 3DMigoto and custom-launcher profiles, Sytronic Runner clears its managed staging and starts the profile's game executable directly, without the loader, loader arguments, or MODs. For Minecraft, it removes its own staged JARs and launches the vanilla parent version of the selected version/mod base. Your own mods already in a game folder are never deleted.

## Minecraft: Java Edition

- Add **Minecraft** from the game preset picker. Choose a **Minecraft source**:
  - **Installed Minecraft:** choose an existing `.minecraft` folder containing `versions`, `libraries`, `assets`, and `mods`.
  - **Online download:** choose any download directory, then Sytronic Runner installs into `<chosen folder>\.minecraft` automatically — you do not need to select `.minecraft` yourself. After the download finishes, the profile switches to the installed list with the new version selected.
- **Minecraft version / MOD base:** Sytronic Runner scans `versions/*/*.json` and groups installed loaders (Fabric, Quilt, Forge, NeoForge) separately from vanilla versions. Pick an installed loader version as your mod base to load JAR mods, or a vanilla version for no loader. Use **Refresh versions** after installing a loader.
- **Online download & location:** choose **Online download**, pick a download directory, then load Mojang’s version list (release, snapshot, old beta/alpha). Download verifies SHA-1 for the client jar, version JSON, libraries, natives, asset index and asset objects; legacy virtual/resources assets and logging configs are created. Files already matching are reused and other versions are kept. The target is `<directory>\.minecraft` and the new version is selected after completion.
- **Download source, pause/resume, cancel, repair, delete:** choose Official or BMCLAPI for vanilla files. Pause stops active requests but reuses verified files; Resume re-runs from them; Cancel aborts and leaves verified files for retry. The installed-version section also has **Repair base files** (re-verifies/repairs the vanilla parent files) and **Delete version** (guarded against versions in use by profiles, running games, or inherited loader versions).
- **Online mod bases:** Fabric, Quilt, Forge, NeoForge, LiteLoader, OptiFine, and the combined **Forge + OptiFine (Forge mod mode)** option. The combined flow installs Forge, extracts the OptiFine mod jar from the official installer, and copies it into the Forge mods folder. Forge/NeoForge installers run with a workspace JVM temp directory (`-Djava.io.tmpdir`) to avoid system TEMP permission failures; NeoForge metadata/installer downloads fall back to BMCLAPI/ForgeCDN and rewrite the installer’s library URLs when the official Maven is unreachable. For real-file validation results see `docs/live-minecraft-validation.md`.
- **Java & memory:** choose `javaw.exe` / `java.exe` manually or let the launcher scan JAVA_HOME, PATH, the Minecraft folder, app data `runtimes`, and common install roots, preferring the major declared by `javaVersion.majorVersion`. **Download matching Java** verifies/extracts Eclipse Temurin (Adoptium) and falls back to the official Microsoft OpenJDK CDN when Adoptium GitHub downloads are blocked. Per-profile memory is 512–32768 MB.
- **Version isolation:** new Minecraft profiles isolate their game directory under `<minecraftDir>\versions\<selectedVersion>\sytronic`. Saves, `options.txt`, `config`, `logs`, MODs, resource packs, shader packs, and other game files live there per profile; the shared install root keeps versions, libraries, and assets. An existing profile without the setting stays shared unless you enable **Version isolation** while editing it. Changing version or isolation mode clears only Sytronic-managed staging before switching.
- **Offline launch (local account):** in the account panel choose **Offline**. Enter a local username (1–16 characters, no spaces or reserved symbols) and optionally choose a PNG skin (64×64 or 64×32). The skin is copied into the app data folder and previewed in User profile. Offline launch uses the standard offline UUID (UUID v3 from `OfflinePlayer:<name>`), access token `0`, and `legacy` user type. No Microsoft sign-in or ownership check is performed. Switching back to **Online** keeps both the offline data and any signed-in Microsoft account; you can switch back and forth at any time. Vanilla offline mode does not upload local skins: use a local-skin mod such as CustomSkinLoader in your mod base if you want the skin to appear in-game.
- **Microsoft account:** sign in from the Minecraft account panel (Overview or User profile). The app uses Microsoft's device-code flow: a code is shown and Microsoft's sign-in page opens in your browser. Your password is entered only on Microsoft's page. The Microsoft → Xbox Live → XSTS → Minecraft services sign-in checks Java Edition ownership and gets your player name, UUID, and XUID. Access tokens are stored encrypted with Electron `safeStorage` in `data/minecraft-account.json` when encryption is available; nothing is stored in plain text. Sign out from the same panel.
- **User profile:** while a Minecraft profile is active, Workspace navigation gains **User profile** (用户档案). It shows the signed-in Microsoft account, player name, UUID, Java Edition/account type, and a rendered front-view character + face preview built from the active Minecraft skin texture.
- **MODs, resource packs, and shaders:** in Library choose **Add .jar mods**, **Add resource packs**, or **Add shader packs** and select one or more files. JAR metadata is read from `fabric.mod.json`, `quilt.mod.json`, `META-INF/mods.toml`, or `mcmod.info`; resource pack descriptions can come from `pack.mcmeta`. Missing fields stay hidden. Armed files are copied to the profile game directory's `mods`, `resourcepacks`, or `shaderpacks` folder with `syt_<id>__<original>` managed names and cleaned up on the next staging or clean launch. Existing user files are left alone. Managed resource packs are also added to the `resourcePacks` line in `options.txt` automatically when staged and removed when disarmed or clean-launched; your own entries in that line are preserved. Shader packs still need to be selected in-game and require Iris or OptiFine in the selected mod base.
- **MOD compatibility checks:** dependency, optional-dependency, incompatible/conflict, and loader-family metadata are parsed from `fabric.mod.json`, `quilt.mod.json`, Forge/NeoForge TOML, and legacy `mcmod.info`. Before a modded launch the launcher blocks loader mismatches, duplicate MOD IDs, missing required MODs, incompatible armed MODs, and unsatisfied required version ranges; optional mismatches are non-blocking warnings. Missing required MODs and mismatched required versions are looked up on Modrinth by mod id, loader, Minecraft version, and range, then installed/armed automatically (old unsatisfied versions are disabled).
- **Launch:** Sytronic Runner folds the version inheritance chain (child libraries override the same group:artifact version, argument lists are concatenated), builds the classpath and natives, checks the client jar, libraries, and asset index, supplies `auth_session` / `game_assets` for legacy versions, adds a downloaded log4j config when present, and starts Java with the online or offline session. If files are missing, it tells you to finish installing that version with the online download button or the official launcher. The launcher tracks the Java process as the running session.
- **Platform scope:** Minecraft: Java Edition on Windows only. Bedrock and automatic Microsoft account creation are not included. Validation covered real full-game installs and launches (see `docs/live-minecraft-validation.md`).

## Languages

- English (default fallback), 简体中文, 繁體中文, 日本語, and 한국어.
- New workspaces start on **System default**. Sytronic Runner reads the Windows display language at startup: `zh-CN` / `zh-Hans` / `zh-SG` map to Simplified Chinese, `zh-TW` / `zh-HK` / `zh-Hant` to Traditional Chinese, and `ja` / `ko` to Japanese and Korean. Anything else falls back to English.
- **Settings → Language** offers System default plus every supported language. The change applies immediately to pages, dialogs, the close prompt, and the tray menu. A manual choice is saved in the workspace.
- Older workspaces from before the language option are migrated to System default, so the UI switches to the system language after upgrading.

## Updates

- Releases are published on [GitHub](https://github.com/sytronichub/sytronicrunner/releases). The app version `0.6.21` matches the `v0.6.21` release tag.
- **Settings → Updates → Check for updates** reads the latest public release metadata in the Electron main process and compares it numerically with the installed version. It first asks `https://api.github.com/repos/sytronichub/sytronicrunner/releases/latest`; if GitHub's unauthenticated API is rate-limited or unavailable, it falls back to the public Releases Atom feed at `https://github.com/sytronichub/sytronicrunner/releases.atom`.
- When a newer release exists, the panel shows its version, publication date, **Update to {version}**, and **Open release on GitHub**. **Update to {version}** downloads the release zip in the app with byte progress, checks its expected size and SHA-256 from the release notes, then starts a small PowerShell helper outside the app folder. The helper waits for Sytronic Runner to exit, replaces the application files while leaving the `data` folder untouched, and relaunches the app with the same arguments. Profiles, MODs, and settings are preserved.
- While the update downloads, **Pause** stops the current request and keeps the bytes already saved; **Resume** continues from that offset with an HTTP Range request. **Cancel update** removes the partial download and returns the panel to the available-update state. An idle timeout retries stalled connections from the saved offset instead of restarting the whole download.
- If a release has no verified zip asset or no `SHA-256: ...` line in its notes, the install button is hidden and only the release page link is offered. Only GitHub release pages under `https://github.com/sytronichub/sytronicrunner/releases` and zip downloads under `https://github.com/sytronichub/sytronicrunner/releases/download/` are accepted.
- At startup the app automatically checks GitHub Releases for a newer version. If one is available, a dialog shows the release notes from GitHub and asks whether to update; **Later** dismisses it without downloading. Checks can also be started manually in Settings. Startup checks are best-effort and failures never block the app. The check sends no profile, MOD, or machine data — only a normal GitHub request with the app version in its User-Agent. The update download happens only after you press the update button.
- Update downloads and the helper log stay in `<data folder>\update-cache\<version>\` (beside the workspace). If replacing files fails (for example, the install folder is not writable), the helper writes the reason to `apply-update.log` there and tries to relaunch the existing installation.
- GitHub API failures (offline, rate limit, no stable release yet) are shown inline in Settings and never block the rest of the app.

## Local-first by design

This version intentionally has no online mod resource feature:

- No Workshop page, resource catalog, feed URL, source management, or download queue.
- No remote MOD download, checksum-receipt, or remote-install code in the Electron main process or preload API. The only remote install is Sytronic Runner's own checksum-verified application update described above.
- Optional outbound requests are the GitHub release check at startup or on demand, update downloads when approved, Microsoft/Xbox/Minecraft account requests when you sign in, open a Minecraft User profile, or launch Minecraft, and Mojang/Minecraft download requests only when you press **Download selected version**. There is no telemetry and no periodic background update timer.
- No bundled downloadable asset archives. The only bundled files are the sample workspace data, the harmless demo executable, icons, and application source.
- The renderer's CSP does not allow connecting to remote origins. Release metadata, the validated update download, opening the release link, Microsoft sign-in, Minecraft profile/skin fetches, and online Minecraft version downloads are handled by the main process.

Upgrading an older workspace is automatic. Profiles and locally stored mods are kept. Old download records, feed sources, and download/catalog activity entries are removed; old download metadata never returns. Version 3 added the language setting and the three-way close behavior. Version 4 added game editions and removed placeholder author and version values from older local MOD imports. Version 5 (the current schema) makes **Not edition-specific** the default for game editions while keeping any existing China / International choice. An old workspace that only had the old default close behavior starts with **Ask every time** and the system language. Cached archive files that may already exist in a legacy `downloads` folder are not silently deleted; you can remove that folder yourself if you no longer need it.

## Where things live

The default data folder is `data` beside the executable for the portable build (`.data` in a source checkout), or the directory in `SYTRONIC_DATA_DIR`. It is created automatically at startup. The installed copy lives in `%LOCALAPPDATA%\Programs\Sytronic Runner`, so its default data folder is `%LOCALAPPDATA%\Programs\Sytronic Runner\data`, inside AppData; a portable copy extracted elsewhere keeps its `data` folder beside the executable.

| Path | Contents |
| --- | --- |
| `workspace.json` | Profiles (including edition), library metadata, activity, and settings (schema version 5). |
| `library/<profileId>/<modId>/` | App-owned copy of each locally imported mod. |
| `deploy/<profileId>.json` | Managed staging record used to clean up safely. |
| `deploy/minecraft-<profileId>.json` | Managed Minecraft JAR names currently staged in `.minecraft/mods`. |
| `icons/<profileId>.png` | Icon extracted from the profile's game executable. |
| `minecraft-account.json` | Encrypted Microsoft refresh/Minecraft access token and account identity (Electron `safeStorage`). |
| `minecraft-local-account.json` | Active Minecraft account mode (online/offline), local offline username, and copied skin path. |
| `minecraft-skins/<hash>.png` | App-owned copy of the offline local skin file. |
| `minecraft-authlib-accounts.json` | Encrypted saved authlib-injector third-party accounts/tokens (never passwords). |
| `authlib-injector/authlib-injector.jar` | Cached official authlib-injector agent used for third-party launch. |
| `runtimes/temurin-<major>/` | App-managed matching Java runtime downloaded from Adoptium. |
| `minecraft-natives/<profileId>/` | Extracted native libraries for the next Minecraft launch. |
| `update-cache/<version>/` | Verified in-app update zip, helper script, and update log. |
| `tools/SytronicIconExtractor.exe` | Runtime copy of the bundled icon helper (Windows). |
| `runtime/tray.ico` (`.png` on non-Windows) | Runtime copy of the tray icon so Electron can load it outside the asar archive. |
| `demo-game/` | Copy of the harmless sample executable and its `Mods` folder, created at first run. |

No telemetry is sent. Sytronic Runner has no built-in facility to download or publish MOD content. The only application download is the optional, user-started in-app update from this repository's GitHub Releases, verified with SHA-256 before it is applied.

## Safety and limitations

- **Use mods at your own risk.** Visual mods can still conflict with a game's terms of service and may be detected by anti-cheat, even if they do not change gameplay. Use them only on accounts and in modes where you accept that risk.
- Sytronic Runner does not bypass anti-cheat, modify game binaries, unlock in-game content, or proxy game traffic to private servers. It is a mod launcher, not a private-server client or a cheat tool.
- This version imports 3DMigoto-style folders (a folder with `mod.ini` at its root) from directories or `.zip` files, and Minecraft Java mod JARs, resource pack zips, and shader pack zips through the Minecraft dialogs. It does not manage arbitrary package formats.
- Launch session state follows the launcher or Java process that Sytronic Runner starts. It does not inspect or inject into the game process.
- The app is Windows-focused (junctions, `.exe` pickers, Windows-style paths). The core modules use cross-platform fallbacks but only Windows is tested and packaged.
- The UI ships in English, Simplified Chinese, Traditional Chinese, Japanese, and Korean. Unsupported system languages use English.
- Sytronic Runner is not affiliated with HoYoverse, Kuro Games, Papergames, Mojang, Microsoft, the Cultivation project, XXMI, 3DMigoto, or any game publisher. Game names are used only to label presets. The bundled preset icons are official storefront artwork used only to identify those games and remain the property of their rights holders; see `resources/preset-icons/README.md` for sources. Other artwork and demo assets are original to this project. Third-party mods and loaders remain under their own licenses.
- Minecraft is a trademark of Mojang Synergies AB. A genuine Microsoft account owning Minecraft: Java Edition is required to sign in and launch. This app never asks for your Microsoft password; sign-in uses Microsoft's device-code page.

## Design notes

Cultivation's launch-first workflow was the main reference point: keep configuration in one place, make launching the obvious action, and let mods live beside the profile they belong to. Sytronic Runner is an independent codebase. It does not include Cultivation's private-server proxying, game-client patching, or its UI assets.

The interface deliberately stays close to a desktop utility: a narrow profile sidebar, compact tables, neutral surfaces, one orange action colour, and no MOD thumbnails at all. Game images are either the recognized game's official storefront icon or the icon read from the executable you selected. Online discovery was removed on purpose to keep the tool focused on local files and launching.

References:

- [Grasscutters/Cultivation](https://github.com/Grasscutters/Cultivation)
- [3DMigoto](https://github.com/bo3b/3Dmigoto)
- [XXMI Launcher](https://github.com/SpectrumQT/XXMI-Launcher)

## Project layout

```text
electron/
  main.js                 Electron lifecycle, tray, game-icon extraction, dialogs, IPC, broadcasts
  preload.cjs             Narrow contextBridge API (window.sytronic)
  core/
    services.js           Profiles, local imports, toggles, launch pipeline
    deploy.js             Managed staging and d3dx.ini updates
    archive.js            Safe zip/folder reading and mod unit detection
    profiles.js           Profile validation and loader resolution
    minecraft.js          Minecraft folder scan, version inheritance, JAR metadata, staging, launch arguments
    minecraft-auth.js     Microsoft device-code login, Xbox/XSTS/Minecraft session, encrypted account storage
    store.js / seeds.js   Versioned workspace persistence and first-run samples
    updates.js            GitHub release metadata check, checksum parsing, Atom fallback, URL validation
    update-installer.js   Verified streaming download + prepares the post-exit helper
    apply-update.ps1      PowerShell helper: replace app files (not data) and relaunch
resources/
  demo-game/              Tiny C# demo launcher (6 second session)
  preset-icons/           Game icons for the five known presets (+ source notes)
  seed/seed.json          Six sample library entries
  tools/                  Windows icon-extraction helper (source + compiled exe)
  icon.ico / icon.png     Original app icon
shared/
  i18n.js                 English, 简体中文, 繁體中文, 日本語, 한국어 strings + locale helpers
src/
  App.tsx, pages/         React UI (Overview, Library, Activity, Settings, Minecraft User profile)
  components/             Sidebar, dialogs, close prompt, drawer, icon components
  styles.css              Neutral desktop utility styling
scripts/
  build-demo.mjs          Compiles the harmless demo launcher with csc.exe
  build-icon-helper.mjs   Compiles the game-icon extraction helper with csc.exe
  build-icon.mjs          Renders the app icon as PNG and ICO
  check-i18n.mjs          Verifies every used key exists in all five dictionaries
  dev.mjs                 Vite dev server + Electron
  package.mjs             Electron Packager build + portable zip
  capture-docs.mjs        Documentation screenshots
  validate-minecraft-installers.mjs  Optional live full-game/installer validation harness
tests/
  backend.test.mjs        13 unit/integration tests
  cloud.test.mjs           11 playtime/local queue/cloud auth/Hub SSO manager/text backup/game label/mail mask/Worker helper tests
  cloud-hub.test.mjs       4 Worker-route integration tests for Hub link/login, sharing, presence, profile bridge, shared Microsoft binding and the browser account console
  i18n.test.mjs           4 language, fallback, and dictionary completeness tests
  updates.test.mjs        6 version-comparison, release-feed, Atom-fallback, error, and URL-safety tests
  update-installer.test.mjs  7 pause/resume/cancel, Range-retry, SHA-256, and PowerShell-helper tests
  minecraft.test.mjs      35 Minecraft auth-chain/multi-account/authlib/launch-argument/JAR/pack staging/online-downloader/Fabric/LiteLoader/Java-download/isolation/MOD-validation/Modrinth/modpack/icon/crash tests
  ui-smoke.mjs            Real Electron end-to-end local-only test
  tray-smoke.mjs          Tray menu, close prompt, Remember choice, silent modes, tray Exit
  i18n-ui-smoke.mjs       System language detection + manual switching through all five languages
  update-ui-smoke.mjs     Updates panel against a local fake GitHub feed, including the install button
  minecraft-ui-smoke.mjs  Minecraft profile, mod base, JAR import, account panel, and User profile page
```

## Screenshots

| | |
| --- | --- |
| ![Library](docs/screenshots/library.png) | ![Add mods](docs/screenshots/add-mods.png) |
| **Library:** one row per mod, switches arm entries for the next launch. | **Add mods:** imports only from a local folder or `.zip`. |
| ![Add a game](docs/screenshots/add-game.png) | ![Settings](docs/screenshots/settings.png) |
| **Add a game:** presets fill labels and loader family; pick China, International, or Not edition-specific and your own paths. | **Settings:** storage, language, close behavior, launch behavior, updates, and safety notes. |
| ![Close prompt](docs/screenshots/close-prompt.png) | ![Simplified Chinese settings](docs/screenshots/zh-CN-settings.png) |
| **Close prompt:** choose tray or exit, with an optional Remember this choice. | **简体中文:** the UI follows a Chinese system language automatically. |
| ![Minecraft profile](docs/screenshots/minecraft-profile.png) | ![Minecraft User profile](docs/screenshots/minecraft-user-profile.png) |
| **Minecraft:** official game icon, installed version/mod base, clean launch, JAR mods, and Microsoft sign-in. | **User profile:** a Minecraft-only Workspace page; signed in it shows player info and the rendered skin. |
| ![Minecraft online versions](docs/screenshots/minecraft-download.png) | |
| **Online versions:** choose a release or snapshot and the `.minecraft` download location. | |
| ![Minecraft offline profile](docs/screenshots/minecraft-offline-profile.png) | |
| **Offline profile:** local username, online/offline switch, offline launch mode, and local skin preview. | |

## License

MIT. See [LICENSE](LICENSE).
