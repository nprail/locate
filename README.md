# CirclePin

Private, self-hosted family location sharing. A Life360 alternative you run yourself:
live map, places with arrive/leave alerts, location history, trips, and stale-sharing alerts.
MIT licensed. Working name.

Source: [github.com/nprail/locate](https://github.com/nprail/locate) · Docs: [noahprail.com/locate](https://www.noahprail.com/locate/)

This repo contains the **API server**, the **web app**, the **iOS app** ([ios/README.md](ios/README.md)) and the **Android app** ([android/README.md](android/README.md)),
which do the actual location sharing. All clients talk to the same API
([docs/API.md](docs/API.md), [docs/openapi.yaml](docs/openapi.yaml)). The spec is in [SPEC.md](SPEC.md).

![Map](docs/screenshots/map-desktop.png)

<p>
<img src="docs/screenshots/ios-map.png" width="220">
<img src="docs/screenshots/ios-me.png" width="220">
<img src="docs/screenshots/ios-diagnostics.png" width="220">

Android:

<img src="docs/screenshots/android-map.png" width="220">
<img src="docs/screenshots/android-activity.png" width="220">
<img src="docs/screenshots/android-me.png" width="220">
<img src="docs/screenshots/android-diagnostics.png" width="220">
</p>

## Run it

```bash
curl -O https://raw.githubusercontent.com/nprail/locate/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/nprail/locate/main/.env.example
# edit .env: set POSTGRES_PASSWORD and PUBLIC_URL
docker compose up -d
```

This pulls the prebuilt image (`ghcr.io/nprail/locate`, amd64 and arm64); you don't need the source. To build it
yourself, clone the repo and use `docker-compose.build.yml` (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).

Open <http://localhost:8080>. The first visit asks you to create the household and admin account.
Then **People → Invite** gives a link and QR code for each family member.

The server speaks plain HTTP and does not handle TLS. Put it behind a reverse proxy or tunnel
for HTTPS (phones require it): see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for Caddy, nginx and Cloudflare Tunnel,
or [docs/SYNOLOGY.md](docs/SYNOLOGY.md) for a Synology NAS.

## What's in the box

| Feature | Notes |
|---|---|
| Roles | **Admin** manages members, places, settings. **Member** and **Child** share and see everyone. A child pausing sharing alerts admins. |
| Live map | Position, accuracy, battery, last update; updates over WebSocket. Between fixes a marker glides along the person's inferred heading and speed instead of jumping (display only; see [docs/API.md](docs/API.md#smooth-markers)) |
| Places | Circular geofences. Admins add, edit and delete them in the web, iOS and Android apps |
| Arrive/leave | Server-side geofence engine with hysteresis; push to everyone else |
| History | 30 days by default (configurable); trail view with scrubber |
| Drive time | Select a person to see "~12 min drive" from you. A straight-line estimate tuned to your household's own driving by default; set `ROUTING_URL` to a self-hosted OSRM for real routes, no third party. See [docs/CONFIGURATION.md](docs/CONFIGURATION.md#drive-time) |
| Trips | Detected on the server from the normal position fixes: start, end, distance, walk/bike/drive, start and end place, route. Kept forever by default (configurable) |
| Profile photos | Each person can upload one (web, iOS, Android); it shows on the map, member cards and lists. Stored in Postgres, resized to 256 px by the app |
| Units | Metric or imperial, set once for the household; the web app and both apps all follow it |
| Alerts | Stale (silent too long), location permission revoked, paused/resumed |
| Pause sharing | Visible to everyone; server drops uploads while paused |
| Push | APNs/FCM through a [push relay](relay/README.md), opaque payloads ([docs/PUSH.md](docs/PUSH.md)). Both apps are wired up; Android push is an opt-in build setting. |
| Web app | React + Tailwind + MapLibre, responsive. It views; phones share. |
| Releases | Tag `v1.2.0` and GitHub Actions builds, signs and uploads to TestFlight and Google Play with fastlane. Store setup is scripted: [docs/RELEASING.md](docs/RELEASING.md) |
| Android app | Kotlin + Jetpack Compose. Foreground location service, offline queue, vector map, places and people management, invite QR scanning, local event notifications, diagnostics screen. See [android/README.md](android/README.md). |
| iOS app | SwiftUI. Background location, offline queue, places and people management, invite QR scanning, push, diagnostics screen. See [ios/README.md](ios/README.md). |

## Configuration

Environment variables on the server, plus a few household settings an admin changes in the app. Only `DATABASE_URL`
is required; set `PUBLIC_URL` too when you run behind a proxy. Every option, with defaults, is in
[docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Develop

Needs Node 24.7+ (password hashing uses the built-in argon2) and Postgres. `.tool-versions` pins Node for asdf.

```bash
docker run -d --name circlepin-pg -e POSTGRES_USER=hearth -e POSTGRES_PASSWORD=hearth \
  -e POSTGRES_DB=hearth -p 54329:5432 postgres:16-alpine
npm install
cp server/.env.example server/.env
npm run dev:server        # API on :8080 (migrations run on boot)
npm run dev:web           # web app on :5173, proxies /v1 to the API
npm test                  # server tests (need the Postgres above, or set TEST_DATABASE_URL)
npm run typecheck
npm run seed:demo -w server   # fill an EMPTY server with a demo family (login: jen / demo-password)
```

The tests **drop and recreate the `public` schema** of the test database. Point `TEST_DATABASE_URL`
at a throwaway database.

### Layout

```
server/src/
  app.ts, index.ts      Fastify app wiring, entry point
  config.ts, db.ts      env config; pg pool, transactions, SQL migrations
  auth.ts               tokens, password hashing, auth hooks
  members.ts            member view, device updates
  notify.ts, push.ts    events → WebSocket + push (PushProvider interface)
  geofence.ts           haversine + hysteresis (pure, unit tested)
  jobs.ts, live.ts      stale/retention timers; WebSocket hub
  routes/               auth, me, members, places, events, positions, live
server/migrations/      plain .sql, applied once in order
ios/                    SwiftUI app (plain Xcode project)
android/                Kotlin/Compose app (Gradle)
relay/                  Push relay: APNs + FCM, zero dependencies (relay/README.md)
docmd.config.js         Docs site (docmd), published to GitHub Pages; `npm run docs:dev` to preview
web/src/                pages/, components/, api.ts, store.tsx (session + live state)
```

### Design notes

- **Auth.** Every phone or browser is a *device* with its own revocable bearer token (stored hashed).
  Users sign in with username + password (or an invite link), which mints a device token.
- **One household per server**, but the schema has `circles` and `memberships` so circles can come later.
- **Geofences** run on each ingested position: enter when inside the radius; leave only once
  beyond radius + margin (the fix accuracy, 25–100 m). Fixes worse than 100 m never change state.
  Creating or moving a place records who is already inside silently, so it doesn't fire alerts.
- **Offline queue.** `POST /v1/positions` takes batches, is idempotent per `(device, ts)`,
  and only fixes newer than the device's last one update the live position and geofences. Alerts
  from fixes older than 15 minutes are recorded but not pushed.
- **Live updates** use an in-memory hub, so run **one server process**. (Postgres `LISTEN/NOTIFY` is the
  natural next step for multiple instances.)
- **Privacy.** Push payloads contain only an opaque event id and generic text.
  No analytics or third-party scripts. Map tiles are fetched from `MAP_STYLE_URL`'s host by each client (and by Apple Maps on iOS),
  which reveals viewed areas to the tile host; self-host a style and tiles if that matters.

## Status and what's not built

- **Push:** the relay ([relay/](relay/README.md)) is built and tested against mock APNs and FCM servers, and the iOS app
  registers and handles pushes. The Android app registers and handles FCM when built with Firebase values. Not yet done: delivery to a real device
  has not been verified on either (it needs an Apple `.p8` key and a Firebase project), and the project doesn't
  host a relay for the store apps. Self-hosters run their own relay, or go without push.
- **Mobile history:** the apps show the last 24 hours as a trail; the web app has the full 30-day History page.
- **Not verified:** a real Android device, battery behaviour on different manufacturers' phones, and release signing
  and store distribution for either app.
- **v2:** everything marked v2 in the spec (circles, check-in, webhooks, export).
