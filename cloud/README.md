# Sytronic Runner Cloud MVP

Cloudflare Workers Free + D1 Free backend for the optional Sytronic account.

## What it stores

- Microsoft `sub` / `tid`, display name and optional email from the Microsoft ID token;
- SHA-256 hashes of opaque app session tokens (never the raw token);
- completed play sessions: profile id, game name, start/end and duration;
- **text configuration backups**: profiles, settings and the active profile id.

It never receives Microsoft passwords, Minecraft tokens, MOD binaries, saves or icons.
The deployed Worker does not call Microsoft's Graph API and does not track usage.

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

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | readiness check |
| POST | `/api/auth/microsoft` | verify a Microsoft ID token and issue an app session |
| POST | `/api/auth/logout` | revoke the current session |
| GET | `/api/me` | current user, aggregate playtime and backup metadata |
| POST | `/api/play-sessions` | idempotent upload of completed play sessions |
| POST | `/api/backups` | create a text config backup (keeps newest 10 per user) |
| GET / DELETE | `/api/backups/:id` | fetch a backup / delete one backup |
| DELETE | `/api/account` | delete the cloud user and all cloud data |

Backups are limited to 2 MB of JSON and 200 profiles. Only the authenticated
user can read or delete their own data.
