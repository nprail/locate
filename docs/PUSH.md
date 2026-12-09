# Push notifications

MVP delivery is APNs (iOS) and FCM (Android) **through a project-run relay** that holds the Apple
and Google credentials. Your server never needs them.

## The relay

The relay lives in [`relay/`](../relay/README.md): about 300 lines, no dependencies, stateless. Run your own
(it needs your Apple `.p8` key and/or Firebase service account) and set `PUSH_RELAY_URL` on your server.

**Status.** The relay is tested against mock APNs and FCM servers; delivery to a real device has not been verified yet.
The iOS app is wired up (token registration and the notification extension). The Android app is **not** wired up for FCM
yet and gets its alerts from its live connection instead. The project does not run a hosted relay yet, so official
store builds would need one.

## What goes over the wire

The server sends the relay only what it needs to wake a device. No names, places or coordinates:

```
POST {PUSH_RELAY_URL}/v1/push
Authorization: Bearer {PUSH_RELAY_KEY}      (if configured)
Content-Type: application/json

{ "notifications": [
    { "provider": "apns" | "fcm",
      "target":   "<device push token>",
      "event_id": "<opaque uuid>",
      "title":    "Hearth Locate",          // generic fallback text
      "body":     "New activity" } ] }
```

The relay replies `2xx` with an optional body `{ "invalid_targets": ["<token>", ...] }`.
Targets listed there are forgotten by the server. Any failure is logged and ignored: push is
best-effort and never fails the request that caused it.

## What the apps do with it

- **iOS:** the relay sends an alert push with `mutable-content: 1` using the fallback text and
  the `event_id` as a **top-level key** of the APNs payload (beside `aps`, not inside it), which is where the
  extension reads it. A Notification Service Extension calls `GET /v1/events/{event_id}` with the
  device token and rewrites the title/body. If the fetch fails, the generic text is shown.
- **Android (not implemented yet):** the relay sends a high-priority FCM *data* message, and the app is meant to fetch
  the event and build the notification locally (always showing one, to avoid FCM priority downgrades). Today the app
  builds its notifications from its live connection instead.

Event text is built client-side from `type`, `user_id` (look up in `/v1/members`) and `place_name`.

## Registering a device

After the OS issues a push token, the app calls:

```
PATCH /v1/devices/me
{ "push_provider": "apns", "push_target": "<token>" }
```

Send `null` for both to unregister.

## Who gets notified

| Event | Recipients |
|---|---|
| `arrive`, `leave` | everyone except the person |
| `stale`, `permission_revoked` | everyone except the person |
| `paused`, `resumed` by a **child** | admins |
| `paused`, `resumed` by an adult | nobody (visible in the app and timeline) |

Events older than 15 minutes (replayed from an offline queue) are recorded but not pushed.

## Adding another provider

Implement `PushProvider` in `server/src/push.ts` (`send(messages) → invalid targets`) and select it in
`createPushProvider`. ntfy/UnifiedPush and self-built APNs/FCM are planned this way.

## Without a relay

Leave `PUSH_RELAY_URL` unset. The server logs and drops pushes; the web app and apps still get
live updates over the WebSocket while open.
