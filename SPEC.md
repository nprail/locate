# Family Location (working name: Hearth Locate) — Spec

Status: draft v0.6 · Open-source (MIT), self-hosted Life360 replacement.

## 1. Decisions locked

- Full custom build: own server, own native iOS and Android apps. No existing project as a base.
- Platforms: iOS and Android.
- Visibility: everyone in the household sees everyone. Limited circles are post-MVP.
- Server does **not** terminate TLS. It speaks plain HTTP and is deployed behind a reverse proxy or tunnel (Cloudflare Tunnel, Caddy, nginx, etc.).
- Push (MVP): native APNs / FCM via the project relay only. ntfy is deferred to post-MVP.
- Web app: React + Tailwind, responsive (mobile and desktop).
- Home Assistant is out of scope. No HA integration planned.
- License: MIT.
- Server: TypeScript/Node.
- Push model: project relay for MVP. Self-build with own keys is a later option.
- First app: iOS, then Android.
- Database: Postgres only (no SQLite option).
- Name: Hearth Locate (working name, keep for now).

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

### v2
- Limited circles and per-circle visibility
- Check-in button and "request location now"
- Low-battery alerts
- ntfy / UnifiedPush push option (Google-free Android)
- Self-build push (own APNs/FCM keys, no relay)
- Per-place alert rules (who, direction, quiet hours)
- Trip detection (start, end, distance)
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

MVP uses `apns` and `fcm` through the project relay. Code sits behind a `PushProvider` interface so `ntfy` and self-build providers can be added post-MVP without changes elsewhere.

- **ntfy (post-MVP):** each member's device subscribes to a server-generated private topic. On Android this can also run via UnifiedPush (fully Google-free). On iOS, ntfy's own app is the delivery path and has limits, so treat it as secondary.
- **APNs / FCM:** require credentials tied to an Apple Developer account and a Firebase project. For an open-source self-hosted project this is the hard part, because the app's push identity belongs to whoever signs and ships the app. Approach:
  1. **MVP: project push relay.** A minimal relay run by the project holds the APNs/FCM keys. The self-hosted server sends an opaque wake-up payload through it. No location data passes through the relay.
  3. **Published store apps:** the project ships official apps wired to the relay.
- Push payloads carry only an opaque event id plus generic fallback text. The relay, Apple and Google never see names or places.
- **iOS:** alert push with `mutable-content: 1`. A Notification Service Extension fetches the event from the server (device token shared via keychain access group) and rewrites the title and body before display. If the fetch fails or times out (~30s), the generic fallback text is shown.
- **Android:** high-priority FCM data-only message handled in `FirebaseMessagingService`. The app fetches the event and builds the notification locally. Always show a notification to avoid FCM priority downgrades.
- Alternative (post-MVP): encrypt event content with a per-device key inside the payload to skip the fetch.

  2. **Post-MVP: self-build.** Each deployer builds the apps with their own bundle ID and keys. Most private, highest effort.

Decision: relay only for MVP.

## 7. Client apps

Native apps are preferred because background location is the core of the product and cross-platform frameworks are fragile here.

- **iOS (Swift/SwiftUI):** CoreLocation with significant-change and region monitoring, "Always" permission onboarding, background modes, APNs. Adaptive accuracy: high while moving, low while stationary.
- **Android (Kotlin/Compose):** foreground service with persistent notification, background location permission flow, OEM battery-optimization guidance, FCM (UnifiedPush post-MVP).
- **Both:** offline queue with batch upload, device token auth, battery and permission-state reporting, diagnostics screen ("why am I not updating?").
- API contract defined with OpenAPI. Generate client models for Swift and Kotlin.

## 8. Data model (sketch)

- `users(id, name, role, ...)`
- `circles(id, name)` (single household in MVP)
- `memberships(user_id, circle_id)`
- `devices(id, user_id, platform, token_hash, push_provider, push_target, last_seen)`
- `positions(id, device_id, ts, lat, lon, accuracy, speed, battery, source)`
- `places(id, circle_id, name, lat, lon, radius_m)`
- `events(id, user_id, place_id, type, ts)`
- Retention job prunes positions beyond the configured window.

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
| Push credentials for open source | Relay or self-build model (section 6) |
| Geofence flapping | Hysteresis and accuracy thresholds |
| App store review and distribution | TestFlight, F-Droid, sideload; or self-build |
| Two native apps to maintain | Keep apps thin; logic on server; OpenAPI contract |
| Relay is a single point of failure for push | Keep it stateless and tiny; document self-build later |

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
