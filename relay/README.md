# CirclePin push relay

A tiny stateless service that holds the Apple and Google push credentials so self-hosted CirclePin servers don't need
their own. A server sends it an opaque wake-up (`event_id` plus generic text); the relay turns that into an APNs or
FCM push. **No names, places or coordinates pass through it**, and it never logs or stores tokens, event ids or text.
The wire contract is in [docs/PUSH.md](../docs/PUSH.md).

Zero runtime dependencies: Node's `http`, `http2` and `crypto`, plus `fetch`.

## Run it

```bash
cp relay/.env.example relay/.env      # fill in, see below
npm run dev -w relay                  # or: docker build -f relay/Dockerfile -t circlepin-relay . && docker run --env-file relay/.env -p 8081:8081 circlepin-relay
```

It speaks plain HTTP like the main server, so put it behind the same kind of proxy or tunnel for HTTPS.
Then point a CirclePin server at it: `PUSH_RELAY_URL=https://relay.example.com` and `PUSH_RELAY_KEY=<one of RELAY_KEYS>`.

| Variable | Meaning |
|---|---|
| `PORT` | Listen port. Default `8081`. |
| `RELAY_KEYS` | Comma-separated bearer keys that servers may use. **Set this on any relay reachable from the internet.** Empty = open. |
| `RATE_PER_MINUTE` | Requests per minute per key (per IP if no keys). Default `600`. |
| `APNS_KEY` / `APNS_KEY_FILE` | The `.p8` signing key (PEM text, or a path). Enables iOS. |
| `APNS_KEY_ID`, `APNS_TEAM_ID` | From your Apple developer account. |
| `APNS_TOPIC` | The app's bundle id, e.g. `app.circlepin.CirclePin`. |
| `APNS_ENV` | `production`, `sandbox` or `auto` (default). Xcode debug builds get *sandbox* tokens, TestFlight/App Store builds get *production* ones. `auto` tries production, then sandbox. |
| `FCM_SERVICE_ACCOUNT` / `FCM_SERVICE_ACCOUNT_FILE` | Firebase service-account JSON (text, or a path). Enables Android. |

A provider you don't configure is simply unavailable: its notifications are reported back as `failed`.

## Getting the credentials

**APNs.** Apple Developer → Certificates, Identifiers & Profiles → Keys → **+**, tick *Apple Push Notifications service
(APNs)*, download the `.p8` once (that's `APNS_KEY`), and note the Key ID. The Team ID is on the Membership page.
The app needs the *Push Notifications* capability (already in `ios/App/CirclePin.entitlements`).

**FCM.** Firebase console → Project settings → Service accounts → *Generate new private key*. Use the JSON as
`FCM_SERVICE_ACCOUNT`. (The Android app needs the matching client values at build time, see [android/README.md](../android/README.md#push-fcm).)

## API

```
POST /v1/push
Authorization: Bearer <RELAY_KEYS entry>
{ "notifications": [ { "provider": "apns"|"fcm", "target": "<token>", "event_id": "<uuid>", "title": "…", "body": "…" } ] }

200 { "sent": 1, "failed": 0, "invalid_targets": ["<dead token>", …] }
```

- Up to 500 notifications and 256 KB per request. `401` bad key, `400` malformed, `429` rate limited.
- `invalid_targets`: tokens the provider says are permanently dead (unregistered, wrong format, wrong environment).
  The CirclePin server forgets them. `failed`: transient trouble (provider down, bad relay credentials); not retried.
- `GET /healthz` → `{ ok, apns, fcm }` says which providers are configured.

What gets sent: APNs gets an alert with `mutable-content: 1` and `event_id` beside `aps`; FCM gets a high-priority
**data-only** message (`event_id`, `title`, `body`).

## Tests

`npm test -w relay` runs the relay against mock APNs (HTTP/2) and FCM servers. Real delivery needs real credentials
and a real device, so it is not part of the automated tests.
