# Configuration

Hearth is configured in three places:

1. **Environment variables** on the server (this page). Set once when you deploy.
2. **Household settings**, changed by an admin in the app while it runs.
3. **Relay variables**, only if you run your own [push relay](../relay/README.md).

There are no config files. The server reads its environment at startup, so restart it after changing a variable.

## Server environment variables

Only `DATABASE_URL` is required. Behind a proxy you will also want `PUBLIC_URL`.

### Core

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | Postgres connection string, e.g. `postgres://hearth:secret@db:5432/hearth`. Migrations run automatically at startup. |
| `PORT` | `8080` | Port to listen on (plain HTTP). |
| `HOST` | `0.0.0.0` | Address to listen on. Use `127.0.0.1` if only a proxy on the same machine should reach it. |
| `PUBLIC_URL` | `http://localhost:$PORT` | The URL people actually use, with `https://` in production. Invite links are built from it, so a wrong value gives links that don't work. |
| `WEB_DIR` | `web-dist` | Built web app to serve. If the directory doesn't exist, only the API is served. |
| `LOG_LEVEL` | `info` | Log verbosity: `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |

### Behind a proxy

The server speaks plain HTTP and expects a reverse proxy or tunnel for HTTPS (see [Self-hosting](DEPLOYMENT.md)).

| Variable | Default | Meaning |
|---|---|---|
| `TRUSTED_PROXIES` | `loopback,linklocal,uniquelocal` | Comma-separated peers allowed to set `X-Forwarded-For` and `X-Forwarded-Proto`: IP addresses, CIDR ranges, or the keywords `loopback`, `linklocal`, `uniquelocal`. The default covers local and private networks, which fits Docker and local tunnels. If it is wrong, rate limiting sees every user as the proxy's address. |

### Limits

| Variable | Default | Meaning |
|---|---|---|
| `RATE_LIMIT_MAX` | `600` | Requests per client IP per minute, across the whole API. |
| `AUTH_RATE_LIMIT_MAX` | `10` | Requests per client IP per minute to the login, setup and invite-accept endpoints. This is what slows down password guessing. |
| `INVITE_TTL_HOURS` | `168` | How long an invite link works (7 days). Invites are also single-use. |

Request bodies are capped at 64 KB, or 1 MB for position uploads. These caps are fixed.

### Map

| Variable | Default | Meaning |
|---|---|---|
| `MAP_STYLE_URL` | `https://tiles.openfreemap.org/styles/positron` | A [MapLibre style](https://maplibre.org/maplibre-style-spec/) JSON URL used by the web and Android apps. The iOS app uses Apple Maps and ignores it. |

Other OpenFreeMap styles work as drop-ins: `/styles/liberty` (colourful) and `/styles/bright`. For full control, point it at
a style you host yourself.

**Privacy:** every client fetches map tiles directly from the style's host, which can therefore see roughly what area is
being viewed (not who is in it). Self-host a style and tiles if that matters to you. Apple Maps on iOS is Apple's service.

### Push

| Variable | Default | Meaning |
|---|---|---|
| `PUSH_RELAY_URL` | unset | Base URL of a push relay, e.g. `https://relay.example.com`. Unset means pushes are logged and dropped; the apps still get live updates while they are running. |
| `PUSH_RELAY_KEY` | unset | Bearer key the relay expects. Must be one of the relay's `RELAY_KEYS`. |

See [Push notifications](PUSH.md) for what is sent, and [Push relay](../relay/README.md) to run one.

## Docker Compose

`docker-compose.yml` reads a few of these from a `.env` file next to it (copy `.env.example`):

| Variable | Meaning |
|---|---|
| `POSTGRES_PASSWORD` | Password for the bundled Postgres. Set it before first start. |
| `PUBLIC_URL` | Passed through to the server. |
| `PUSH_RELAY_URL`, `PUSH_RELAY_KEY` | Passed through to the server. |

Compose sets `DATABASE_URL` for you. Any other variable on this page can be added under the `app` service's `environment:`.

## Household settings

An admin changes these in the web app under **Settings → Household**, or with `PATCH /v1/settings`
([API](API.md)). They apply immediately and are stored in the database, not the environment.

| Setting | Default | Range | Meaning |
|---|---|---|---|
| Household name | the name you chose at setup | | Shown in the apps. |
| Keep history for (days) | `30` | 1–3650 | Positions and timeline events older than this are deleted by a job that runs hourly. |
| Alert when silent for (minutes) | `30` | 5–1440 | If someone who hasn't paused sharing reports nothing for this long, everyone else gets one "stale" alert (checked every minute, once per silence). |

## Per-person settings

These live in each person's app, not on the server:

- **Pause sharing** (Me tab, or Settings on the web). While paused nothing is uploaded and everyone can see the pause.
  If a *child* pauses, admins are notified.
- **Server address.** Typed once in the iOS and Android apps. Without a scheme they assume `https://`, so use
  `http://…` explicitly for a plain-HTTP test server. The web app uses whatever address you opened it from.

## What is fixed

Some behaviour is deliberately not configurable:

| Behaviour | Value |
|---|---|
| Geofence enter / leave | Enter inside the radius; leave only beyond radius plus a margin equal to the fix accuracy, clamped to 25–100 m. Fixes less accurate than 100 m never change state. |
| Alerts from old data | Events more than 15 minutes old (replayed from an offline queue) are recorded but not pushed. |
| Position upload size | 1–500 fixes per request. |
| Password hashing | argon2id (64 MiB, 3 passes). Existing hashes are upgraded at login if these settings change. |
| Login lifetime | Device tokens never expire; they end when the device is signed out, removed, or its member is removed. |

## Push relay variables

Only needed if you run your own relay: `RELAY_KEYS`, `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC`, `APNS_ENV`,
`FCM_SERVICE_ACCOUNT`, `PORT` and `RATE_PER_MINUTE`. They are documented with the relay in
[relay/README.md](../relay/README.md).
