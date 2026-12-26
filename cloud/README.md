# Sytronic Runner Cloud

Cloudflare Workers Free + D1 Free backend for the optional Sytronic account.

## What it stores

- Microsoft `sub` / `tid`, display name and optional email from the Microsoft ID token;
- SHA-256 hashes of opaque app session tokens (never the raw token);
- completed play sessions: profile id, configuration/profile name, canonical English game name, edition, executable name, computer device name, start/end and duration;
- per-session sign-in method (`microsoft` or `hub`) and the account's linked
  Microsoft / Sytronic Hub binding state for the Account page;
- **text configuration backups**: profiles, settings and the active profile id.
- an optional Sytronic Hub link: Hub UID/username/nickname/avatar snapshot and
  two independent sharing switches (total playtime; currently playing);
- a short-lived live presence row (`game_name`, `started_at`, `last_seen_at`)
  used for the opt-in "currently playing" status.

It never receives Microsoft passwords, Minecraft tokens, MOD binaries, saves or icons.
The deployed Worker does not call Microsoft's Graph API and does not track usage.
Hub OAuth access tokens are used once for `oauth/userinfo` and are not stored.

Game records and presence remain in this D1 database. Sytronic Hub does not keep
a copy: its profile view asks the authenticated bridge endpoint for the public
subset each time. The profile bridge requires a server-only shared secret.

## Deploy

```powershell
cd cloud
npx wrangler d1 create sytronic-runner
# put the returned database_id into wrangler.toml
npx wrangler d1 migrations apply sytronic-runner --remote
npx wrangler deploy
```

The app defaults to `https://sytronic-cloud.sytronichub.com`, and also accepts
`SYTRONIC_CLOUD_API_URL` for local development or a workers.dev URL.

### Sytronic Hub SSO and profile bridge

Create an approved confidential OAuth application in Syhub (developer platform
or admin) with:

- redirect URI: `https://sytronic-cloud.sytronichub.com/api/hub/oauth/callback`
- allowed scopes: `profile email identities` (`identities` exposes only the
  linked Microsoft subject to Runner so an existing Runner cloud account can be
  recognized during Hub login)
- website: `https://runner.sytronichub.com`

Then set the shared values in both deployments:

```powershell
# In the Worker (add the non-sensitive client ID to [vars] or a secret; encrypt secrets)
npx wrangler secret put SYTRONIC_HUB_CLIENT_ID
npx wrangler secret put SYTRONIC_HUB_CLIENT_SECRET
npx wrangler secret put SYTRONIC_HUB_PROFILE_SECRET

# In Syhub's environment
# SYTRONIC_RUNNER_API_SECRET       = same value as SYTRONIC_HUB_PROFILE_SECRET
# SYTRONIC_RUNNER_API_URL          = https://sytronic-cloud.sytronichub.com
# SOCIAL_AUTH_MICROSOFT_KEY        = the same public Entra client ID as Runner
# SOCIAL_AUTH_MICROSOFT_SECRET     = optional; omit for the public client + PKCE
```

Also register `https://account.sytronichub.com/oauth/complete/microsoft/` as an
allowed redirect URI on the Microsoft Entra app. `SYTRONIC_HUB_ORIGIN` defaults
to `https://account.sytronichub.com`; `SYTRONIC_HUB_REDIRECT_URI` is already in
`wrangler.toml` and can be overridden for a staging domain.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | readiness check |
| POST | `/api/auth/microsoft` | verify a Microsoft ID token and issue an app session |
| GET | `/api/web/auth/microsoft/config` | public client ID, authority tenant and registered redirect URI for browser OAuth + PKCE |
| POST | `/api/web/auth/microsoft/exchange` | exchange a Microsoft OAuth authorization code + PKCE verifier for a browser session or linked Microsoft identity |
| POST | `/api/web/auth/microsoft/start` | legacy device-code start endpoint (the Web console no longer uses it) |
| POST | `/api/web/auth/microsoft/poll` | legacy device-code polling endpoint (the Web console no longer uses it) |
| POST | `/api/auth/logout` | revoke the current session |
| GET | `/api/me` | current user, aggregate playtime and backup metadata |
| POST | `/api/play-sessions` | idempotent upload of completed play sessions |
| POST | `/api/backups` | create a text config backup (keeps newest 10 per user) |
| GET / DELETE | `/api/backups/:id` | fetch a backup / delete one backup |
| DELETE | `/api/account` | delete the cloud user and all cloud data |
| POST | `/api/hub/auth/start` | start Hub SSO (login or link to current cloud user) |
| POST | `/api/hub/auth/poll` | poll one-time Hub SSO result using its private poll token |
| GET | `/api/hub/oauth/callback` | Hub OAuth callback; exchanges code and links/creates user |
| POST | `/api/hub/sharing` | update the two opt-in sharing switches |
| DELETE | `/api/hub/link` | unlink the Hub account and clear presence |
| POST | `/api/hub/presence` | heartbeat current game (or clear with `playing: null`) |
| GET | `/api/hub/profile/:hubUid` | server-only opt-in summary for the Hub profile card |

Backups are limited to 2 MB of JSON and 200 profiles. Only the authenticated
user can read or delete their own data. The profile bridge additionally requires
`Authorization: Bearer <SYTRONIC_HUB_PROFILE_SECRET>`. Current-game status expires
after three minutes without a heartbeat.

`GET /api/me` groups playtime by game and device (`deviceName`), so records from
different computers stay distinguishable. Older rows synced before migration
0004 keep an empty device name.

Migration 0005 adds `profile_name`, `edition` and `executable_name` to each
play session. `/api/me` returns `profileName`, `gameName`, `edition`,
`executableName`, `deviceName`, session count and last-played time per group.
User email addresses in API responses are masked Hub-style
(`a***b@example.com`, always three asterisks).

The browser account console at `https://runner.sytronichub.com/account/` uses
the same authenticated API. CORS is allowed only for origins listed in the
optional comma-separated `SYTRONIC_WEB_ORIGINS` Worker variable (default:
`https://runner.sytronichub.com`). Browser sessions are stored in that browser's
`localStorage` and can be revoked with `/api/auth/logout`.

The browser Microsoft flow uses the public-client authorization-code flow with
PKCE. Its redirect URI is `SYTRONIC_WEB_MICROSOFT_REDIRECT_URI`, defaulting to
`https://account.sytronichub.com/oauth/complete/microsoft/` — the existing
Microsoft Entra callback already registered for Sytronic Hub. Runner Web sends
state values prefixed with `runnerweb.`; Syhub's Microsoft social callback
relays those authorization responses to `https://runner.sytronichub.com/account/`
without consuming them, and Runner Web validates its own state in
`sessionStorage` before exchanging the code with this Worker.
