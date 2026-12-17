# API

JSON over HTTP, all under `/v1`. Machine-readable contract: [openapi.yaml](openapi.yaml)
(use it to generate Swift/Kotlin models). Field names are `snake_case`; timestamps are ISO 8601 UTC.

## Conventions

- **Auth:** `Authorization: Bearer <token>`. A token belongs to one *device* (a phone or browser) and
  is revocable. Public endpoints are marked below.
- **Errors:** non-2xx responses are `{ "error": "<code>", "message": "<human text>" }`.
  Codes you'll meet: `invalid_request` (400), `unauthorized` / `bad_credentials` (401), `forbidden` (403),
  `not_found` / `invite_invalid` (404), `already_setup` / `username_taken` (409), 429 when rate limited.
- **Limits:** bodies are capped (64 KB, 1 MB for `/positions`); login/setup/invite endpoints are rate limited.
- **Roles:** `admin`, `member`, `child`. Everyone sees everyone. Admin-only endpoints return 403 otherwise.

## Getting a token

| | |
|---|---|
| `GET /v1/config` | **Public.** `{needs_setup, map_style_url}` |
| `POST /v1/setup` | **Public, once.** First-run: `{household_name, name, username, password, device}` → `201 {user, token, device_id}` |
| `POST /v1/auth/login` | **Public.** `{username, password, device}` → `{user, token, device_id}` |
| `GET /v1/invites/{token}` | **Public.** Is this invite valid? → `{role, household_name}` |
| `POST /v1/invites/{token}/accept` | **Public.** `{name, username, password, device}` → `201 {user, token, device_id}` |
| `POST /v1/auth/logout` | Revokes the calling device's token |

`device` is `{name, platform: "ios"|"android"|"web"}`. The token is shown **once**; store it in the keychain/keystore.
Invite links look like `https://host/join/inv_…`; the apps should accept the `inv_…` token (e.g. via QR or deep link)
and call the accept endpoint themselves.

## Me and my devices

| | |
|---|---|
| `GET /v1/me` | My member record (see Member below) plus `device_id` |
| `PATCH /v1/me` | `{name?, current_password?, new_password?}` |
| `PUT /v1/me/avatar` | Set my profile photo. The body is the raw image (`Content-Type: image/jpeg`, `image/png` or `image/webp`), up to 256 KB, checked by its magic bytes. Resize to about 256 px first (the apps do). `204`; the household gets a live update. |
| `DELETE /v1/me/avatar` | Remove my profile photo |
| `PUT /v1/me/sharing` | `{paused: bool}` → my Member. Pausing makes the server drop uploads. A child pausing alerts admins. |
| `PATCH /v1/devices/me` | `{name?, location_permission?: "always"\|"while_in_use"\|"denied", push_provider?, push_target?}`. Report permission changes here (even when no positions are flowing). Going from `always` to anything else alerts the household. |
| `GET /v1/devices` | My devices (`current` marks the caller) |
| `DELETE /v1/devices/{id}` | Revoke a device (admins: anyone's) |

## Sharing location

`POST /v1/positions` (phones only; web devices get 403)

```json
{ "location_permission": "always",
  "positions": [
    { "ts": "2026-12-09T16:00:00Z", "lat": 37.77, "lon": -122.41,
      "accuracy": 8, "speed": 1.2, "heading": 270, "battery": 0.82, "source": "gps" } ] }
```

- 1–500 fixes per call; `battery` is 0–1; `speed` m/s; `heading` (optional) is degrees clockwise from north, the phone's GPS course, omitted when invalid; `source` is `gps|significant|region|manual`.
- Batches are **idempotent** per `(device, ts)`: safe to retry; drain the offline queue oldest-first or in any order.
- Every fix is stored, but the server filters outliers ([how](FIX_FILTER.md)). Only accepted fixes reach the map,
  history, trips and geofences. A fix that jumps implausibly far is *held* until later fixes confirm it.
- Response `{accepted, held, rejected, paused}`: how many fixes of this batch went live, are waiting, or were dropped.
  Every fix in the batch is handled, so the phone can remove all of them from its queue. If `paused` is true, stop
  uploading until the user resumes.
- Geofence arrive/leave events are computed server-side from these fixes. The apps don't need to send region events
  (but may send them as `source: "region"` fixes).

## Reading the household

| | |
|---|---|
| `GET /v1/members` | All members with current state |
| `GET /v1/members/{id}/avatar` | A member's profile photo (`404` if none). Needs the bearer token, so fetch it with auth rather than as an `<img src>`; the response is immutable, so cache by `avatar_at` |
| `GET /v1/members/{id}/history?from&to&limit` | Positions, oldest first. Defaults: last 24 h, limit 5000 (max 20000) |
| `GET /v1/members/{id}/eta?from` | Drive time to `{id}` from `from` (a member id, default: you): `{from, to, minutes, distance_m, method}`. `method` is `route` (a self-hosted router answered) or `estimate` (straight line x 1.3, at the household's average drive speed). `404 no_location` until both have a fix. |
| `GET /v1/places` | Places |
| `GET /v1/events?limit&before&user_id` | Timeline, newest first. Page with `before=<last ts>`. |
| `GET /v1/events/{id}` | One event (what a push notification points at) |
| `GET /v1/trips?user_id&limit&before` | Trips, newest first (default 50, max 200). Page with `before=<last started_at>`. Finished and in-progress only. |
| `GET /v1/trips/{id}` | One trip plus `path`: `[[lat, lon], …]`, simplified. For an in-progress trip the path is built live. |
| `GET /v1/settings` | `{name, retention_days, trip_retention_days, stale_minutes, units}` |

**Member:**

```json
{ "id": "…", "name": "Mia", "role": "child",
  "paused_at": null,            // set while sharing is paused
  "avatar_at": null,            // when the profile photo last changed; null = no photo. Use it as the cache key
  "stale": false,               // silent longer than stale_minutes (not set while paused)
  "location_permission": "always",
  "place_ids": ["…"],           // places they're currently inside
  "trip_since": null,           // ISO time while they're on a trip, otherwise null
  "location": { "lat": 0, "lon": 0, "accuracy": 8, "speed": 1.2, "heading": 270, "battery": 0.82, "at": "…" } }  // null until first fix
```

**Event:** `{id, user_id, place_id, place_name, type, ts}` with `type` one of
`arrive | leave | paused | resumed | stale | permission_revoked`.

**Trip:**

```json
{ "id": "…", "user_id": "…", "status": "active",   // active | done
  "mode": "drive",                                   // walk | bike | drive, null until the trip has ended
  "started_at": "…", "ended_at": null,
  "distance_m": 5400, "max_speed": 9.0,              // m/s
  "start_lat": 0, "start_lon": 0, "start_place": "Home",   // place name, null if not at a place
  "end_lat": null, "end_lon": null, "end_place": null }
```

Trips are detected on the server from the position fixes the apps already send; there is nothing extra to upload
(see [How trips are detected](CONFIGURATION.md#trips)).

## Admin endpoints

| | |
|---|---|
| `POST /v1/invites` | `{role?}` → `201 {token, url, role, expires_at}`. Single use. |
| `PATCH /v1/members/{id}` | `{name?, role?}`. You can't change your own role. |
| `DELETE /v1/members/{id}` | Removes the member and all their data. You can't remove yourself. |
| `POST /v1/places` | `{name, lat, lon, radius_m}` (25–5000 m) → `201 Place` |
| `PATCH /v1/places/{id}` | any subset of the above |
| `DELETE /v1/places/{id}` | |
| `PATCH /v1/settings` | `{name?, retention_days?: 1–3650, trip_retention_days?: 1–3650 or null (forever), stale_minutes?: 5–1440, units?: "metric" or "imperial"}` |

## Smooth markers

Markers shouldn't leap from fix to fix. The web, iOS and Android maps all do the same thing, display only, from the
fixes they already get (`location` on each member, updated over the WebSocket):

- Heading is `location.heading` when the phone reported one (its GPS course); older apps send none, so it falls back to
  the bearing between the last two fixes. Speed is `location.speed`, or distance over time when it is null.
  There is no velocity (and so no projection) if the last two fixes are under 15 m apart (or within the fix's accuracy),
  more than 3 minutes apart, or the speed is under 1 m/s.
- The marker is projected along that heading until the next fix is due (1.25 times the gap between the last two, 8 to 30
  seconds). Steady speed is held, then the last 3 seconds ease to a stop rather than halting dead.
- Braking: if the last two fixes both have a speed and it fell by at least 1 m/s, the projection carries on at that
  deceleration (at most 6 m/s²) and stops when it reaches zero speed.
- Turns: if the heading changed by more than 30° between the last two fixes, or the phone's heading disagrees with the
  direction those fixes moved, the projection is cut to 2 seconds until the next fix.
- It glides toward the projection (closing about 63% of the distance per 0.8 s) rather than snapping, so a fix that
  disagrees (a stop nobody saw coming) pulls it over smoothly. A paused member is never projected.
- Phones help it along: iOS asks for a fresh fix 12 seconds after the last one while moving, and Android keeps its 10 s
  GPS fixes coming while moving even if the phone has stopped, so a stop is reported within seconds. An older app that
  doesn't do this can leave the marker up to ~350 m past a stop until its next fix.

Nothing is uploaded or stored, and the member's last known position in the API is the real fix. The code is
`web/src/motion.ts`, `ios/App/Motion.swift` and `android/.../Motion.kt`; change the constants in all three together.

## WebSocket: `GET /v1/live`

Open a WebSocket and send **one** message within 5 seconds:

```json
{ "type": "auth", "token": "hl_…" }
```

(The token is deliberately not in the URL, where proxies would log it.) On success the server sends
`{"type":"ready"}`; on failure it closes with code 4401. After `ready`, refetch anything you cache
(you may have missed messages while disconnected), then handle:

| `type` | Payload | Action |
|---|---|---|
| `member.updated` | `member` (full Member) | Replace that member |
| `members.changed` | | Refetch `/v1/members` (join, removal, role change) |
| `event.created` | `event` | Prepend to the timeline |
| `places.changed` | | Refetch `/v1/places` |
| `settings.changed` | | Refetch `/v1/settings` |
| `trip.updated` | `trip` | A trip began or ended. Update your trip list if it's showing that person. |

The server pings every 30 s. Clients send nothing else. Reconnect with a short backoff.
