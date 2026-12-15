# Family Location (working name: CirclePin) — Spec

Status: draft v0.6 · Open-source (MIT), self-hosted Life360 replacement.

## 1. Decisions locked

- Full custom build: own server, own native iOS and Android apps. No existing project as a base.
- Platforms: iOS and Android.
- Visibility: everyone in the household sees everyone. Limited circles are post-MVP.
- Server does **not** terminate TLS. It speaks plain HTTP and is deployed behind a reverse proxy or tunnel (Cloudflare Tunnel, Caddy, nginx, etc.).
- Push: native APNs / FCM via the push relay only. No other delivery methods are planned.
- Web app: React + Tailwind, responsive (mobile and desktop).
- Home Assistant is out of scope. No HA integration planned.
- License: MIT.
- Server: TypeScript/Node.
- Push model: push relay only.
- First app: iOS, then Android.
- Database: Postgres only (no SQLite option).
- Name: CirclePin (working name, keep for now).

## 2. Goals and non-goals

**Goals**
- Private location sharing for a household: live map, places, arrive/leave alerts, history.
- One `docker compose up` to run. Small footprint, runs on a Pi or NAS.
- Reliable background location on both platforms.
- Clean enough to open source: documented API, easy self-setup.

**Non-goals (v1)**
- Crash detection, driving reports, SOS
- Hosted/multi-tenant SaaS
- Hardware GPS trackers
- Chat
- Limited circles / per-member visibility rules

## 3. Users and roles

- **Admin**: creates the household, invites members, manages places, sets retention.
- **Member**: shares location, sees everyone, can pause sharing (adults).
- **Child member**: shares and sees everyone. Pausing notifies admins.

One household per server instance for MVP. Schema includes `circle_id` from day one so circles can be added later without migration pain.

## 4. Features

### MVP
1. Server setup flow: first-run admin creation, invite links / QR codes
2. Live map of all members (position, accuracy, battery, last-updated)
3. Places: named circular geofences (Home, School, Church...)
4. Arrive/leave events with push notifications to everyone (configurable per place later)
5. Location history (default 30 days, configurable) with trail view
6. Stale-sharing alert ("X hasn't reported in N minutes", "location permission revoked")
7. Pause sharing (adults), visible to others
8. Push via APNs/FCM through the project relay
9. Responsive web app (React + Tailwind): live map, history, places, member list. Works on phones and desktops, same login
10. Profile photos (built after the MVP list): each person can upload one (stored in Postgres, resized to 256 px by the client, served with auth).
11. Trips (built after the MVP list): the server derives them from the normal position fixes (start, end, distance,
    walk/bike/drive from speed, start and end place, simplified route). Retained forever by default, configurable per
    household. Visible to the whole household like the live map; no per-person opt-out and no driving-behaviour
    reports. No trip notifications. Details in [docs/CONFIGURATION.md](docs/CONFIGURATION.md#trips).
12. Units (built after the MVP list): a household setting, metric (default) or imperial, that the web app and both apps follow
    for distances, speeds and place radii. The API and stored data stay in metres and m/s.

### v2
- Limited circles and per-circle visibility
- Check-in button and "request location now"
- Low-battery alerts
- Per-place alert rules (who, direction, quiet hours)
- Webhooks / generic event API
- Export (GPX/GeoJSON)

## 5. Architecture

```
iOS app ──┐                       ┌─> Push: APNs / FCM (relay)
          ├─ HTTP(S) via proxy ─> API ──> Postgres
Android ──┘      (TLS upstream)    │
Web app ─────────────────────────> └─> WebSocket (live updates)
```

- **API server:** stateless, plain HTTP on a configurable port. Trusts `X-Forwarded-*` headers from a configurable trusted-proxy list. REST for CRUD and ingest, WebSocket (or SSE) for live updates.
- **Database:** Postgres. Geofence math is simple haversine in application code, so PostGIS is optional.
- **Geofence engine:** server-side on each ingested position, with hysteresis. Clients may also send OS region events as extra signals.
- **Web app:** React + Tailwind SPA, mobile-first responsive layout (bottom nav and full-screen map on phones, side panel on desktop). MapLibre GL with a vector style (OpenFreeMap by default, style URL configurable via `MAP_STYLE_URL`). Served as static files, by the API or separately behind the proxy.
- **Config:** environment variables only. No TLS config, no cert handling.

## 6. Push notifications

Push uses `apns` and `fcm` through the push relay, and nothing else.

- **APNs / FCM:** require credentials tied to an Apple Developer account and a Firebase project. For an open-source self-hosted project this is the hard part, because the app's push identity belongs to whoever signs and ships the app. Approach:
  1. **Push relay.** A minimal relay holds the APNs/FCM keys. The self-hosted server sends an opaque wake-up payload through it. No location data passes through the relay. Anyone can run their own relay with their own keys.
  2. **Published store apps:** the project ships official apps wired to the relay.
- Push payloads carry only an opaque event id plus generic fallback text. The relay, Apple and Google never see names or places.
- **iOS:** alert push with `mutable-content: 1`. A Notification Service Extension fetches the event from the server (device token shared via keychain access group) and rewrites the title and body before display. If the fetch fails or times out (~30s), the generic fallback text is shown.
- **Android:** high-priority FCM data-only message handled in `FirebaseMessagingService`. The app fetches the event and builds the notification locally. Always show a notification to avoid FCM priority downgrades.

Decision: relay only.

## 7. Client apps

Native apps are preferred because background location is the core of the product and cross-platform frameworks are fragile here.

- **iOS (Swift/SwiftUI):** CoreLocation with significant-change and region monitoring, "Always" permission onboarding, background modes, APNs. Adaptive accuracy: high while moving, low while stationary.
- **Android (Kotlin/Compose):** foreground service with persistent notification, background location permission flow, OEM battery-optimization guidance, FCM.
- **Both:** offline queue with batch upload, device token auth, battery and permission-state reporting, diagnostics screen ("why am I not updating?").
- API contract defined with OpenAPI. Generate client models for Swift and Kotlin.

## 8. Data model (sketch)

- `users(id, name, role, ...)`
- `avatars(user_id, content_type, image, updated_at)` (profile photo bytes, at most 256 KB)
- `circles(id, name)` (single household in MVP)
- `memberships(user_id, circle_id)`
- `devices(id, user_id, platform, token_hash, push_provider, push_target, last_seen)`
- `positions(id, device_id, ts, lat, lon, accuracy, speed, battery, source, status, reject_reason)`: `status` is `accepted|held|rejected` (outlier filter, see docs/FIX_FILTER.md)
- `places(id, circle_id, name, lat, lon, radius_m)`
- `events(id, user_id, place_id, type, ts)`
- `trips(id, user_id, status, started_at, ended_at, start/end lat, lon, place, distance_m, max_speed, mode, path)`
- Retention job prunes positions and events beyond the configured window, and trips beyond the trip window (none by default).

## 9. Security and privacy

- Per-device bearer tokens, revocable. Invite tokens are single-use and expire.
- Server assumes it sits behind a proxy: no TLS handling, but rate limiting, request size limits, and trusted-proxy config built in.
- Document recommended proxy setups (Cloudflare Tunnel, Caddy, nginx) with sample configs.
- Visible sharing state on every client. Nothing is shared silently.
- No analytics, no third-party SDKs in the apps beyond platform push.
- Optional at-rest encryption of position data (v2).

## 10. Risks

| Risk | Mitigation |
|---|---|
| OS or OEM kills background location | Native code, battery prompts, diagnostics screen, stale alert |
| Push credentials for open source | Push relay (section 6) |
| Geofence flapping | Hysteresis and accuracy thresholds |
| App store review and distribution | TestFlight, F-Droid, sideload; or self-build |
| Two native apps to maintain | Keep apps thin; logic on server; OpenAPI contract |
| Relay is a single point of failure for push | Keep it stateless and tiny; anyone can run their own |

## 11. Milestones

1. **Server core:** auth, invites, positions ingest, retention (1 week)
2. **Web app (React + Tailwind) + live updates** (1-2 weeks)
3. **iOS app:** location service, onboarding, map, offline queue (3-4 weeks)
4. **Android app:** same scope (3-4 weeks)
5. **Places + geofence engine + events** (1 week)
6. **Push:** relay service plus APNs/FCM delivery (1-2 weeks)
7. **Hardening and packaging:** Docker Compose, docs, proxy samples, MIT release (1-2 weeks)

Roughly 3-4 months solo, part-time. iOS first, since it is the household's primary platform.

## 12. Open questions

None at this time.
