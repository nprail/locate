# Configuration

CirclePin is configured in three places:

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

### Location fix filter

Uploaded fixes are checked for outliers (a stale cell-tower position, a `(0, 0)`, a jump across the planet). See
[Location fix filter](FIX_FILTER.md) for how it works. The defaults suit most households; change them only if real fixes
are being held.

| Variable | Default | Meaning |
|---|---|---|
| `FIX_MAX_SPEED_MS` | `100` | Metres per second. A fix further from the last accepted one than this speed allows (minus both accuracy radii) is held. |
| `FIX_MAX_ACCURACY_M` | `1000` | Fixes with a worse accuracy radius are rejected. |
| `FIX_CONFIRM_FIXES` | `3` | A held jump is accepted once this many fixes agree... |
| `FIX_CONFIRM_SECONDS` | `30` | ...and span at least this many seconds. |
| `FIX_PENDING_TTL_SECONDS` | `600` | A held chain older than this is forgotten. |
| `FIX_MAX_FUTURE_SECONDS` | `60` | Clock skew allowed before a fix counts as being from the future and is rejected. |
| `FIX_PENDING_CAP` | `32` | Most fixes held per device. |

### Limits

| Variable | Default | Meaning |
|---|---|---|
| `RATE_LIMIT_MAX` | `600` | Requests per client IP per minute, across the whole API. |
| `AUTH_RATE_LIMIT_MAX` | `10` | Requests per client IP per minute to the login, setup and invite-accept endpoints. This is what slows down password guessing. |
| `INVITE_TTL_HOURS` | `168` | How long an invite link works (7 days). Invites are also single-use. |

Request bodies are capped at 64 KB, or 1 MB for position uploads. These caps are fixed.

### Drive time

Apps show "~12 min drive" from you to the person you select. With nothing configured the server estimates it: straight-line
distance x 1.3 for roads, divided by your household's own average speed on recent drives (typical speeds until there are 5).

| Variable | Default | Meaning |
|---|---|---|
| `ROUTING_URL` | unset | Base URL of a self-hosted [OSRM](https://project-osrm.org)-compatible router, for example `http://osrm:5000`. The server asks it for the real route (`/route/v1/driving/lon,lat;lon,lat`) and falls back to the estimate if it is down or slow (3 s). No data leaves your network. |

To run OSRM next to CirclePin, download an OpenStreetMap extract of your region from [Geofabrik](https://download.geofabrik.de),
prepare it once with `osrm-extract`, `osrm-partition` and `osrm-customize` (MLD algorithm), then run `osrm-routed --algorithm mld`
(the `ghcr.io/project-osrm/osrm-backend` image has all of them). A US state needs a few GB of RAM. Typical speeds only: there is no live traffic.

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
| Keep trips for (days) | forever | 1–3650, or blank | Finished trips older than this are deleted by the same hourly job. Blank keeps them forever. Trips are stored separately from positions, so they outlive the position history above. |
| Units | Metric | Metric or Imperial | How distances and speeds are shown to everyone, on the web and in both apps: km, m and km/h, or mi, ft and mph. It is display only. The API, stored places and trips stay in metres and m/s, so switching never changes any data. |
| Alert when silent for (minutes) | `30` | 5–1440 | If someone who hasn't paused sharing reports nothing for this long, everyone else gets one "stale" alert (checked every minute, once per silence). |

## Trips

The server turns position fixes into trips; the apps don't do anything extra. A trip starts when someone moves at
walking pace or faster (1.5 m/s) and ends after 5 minutes of being still, or 10 minutes of silence. Trips under
400 m or 2 minutes are dropped, so a walk to the mailbox or GPS jitter doesn't show up. Fixes with accuracy worse than
100 m are ignored. Each trip gets a mode from its speed: **drive** if the top speed passed 12 m/s (about 27 mph),
otherwise **walk** under 2.5 m/s average, **bike** under 6.5 m/s, else drive. A trip records the place it started
and ended at when there is one, and keeps a simplified path (at most 400 points) so it stays viewable after the
raw positions are pruned. Everyone in the household sees everyone's trips, the same as the live map. These
thresholds are constants in `server/src/trips.ts`.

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
