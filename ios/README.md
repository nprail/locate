# CirclePin for iOS

SwiftUI app (iOS 17+) that shares this phone's location with your CirclePin server and shows the family map.
No third-party dependencies. MapKit for maps.

<p>
<img src="../docs/screenshots/ios-map.png" width="220">
<img src="../docs/screenshots/ios-activity.png" width="220">
<img src="../docs/screenshots/ios-me.png" width="220">
<img src="../docs/screenshots/ios-diagnostics.png" width="220">
</p>

## Build and run

Open `ios/CirclePin.xcodeproj` in Xcode 16 or newer. It's a plain Xcode project: source folders
(`App`, `Shared`, `NotificationService`, `Tests`) are folder-synced, so new Swift files you add on disk or in Xcode
are picked up automatically.

```bash
open ios/CirclePin.xcodeproj
```

**Simulator:** pick an iPhone simulator and Run. No signing needed. In the app enter your server
(`http://localhost:8080` works in debug builds: `NSAllowsLocalNetworking` is set), then sign in or paste an invite link.
Set a fake position with Simulator → Features → Location, or `xcrun simctl location booted set 45.52,-122.67`.

**Device:** pick your team under Signing & Capabilities for both the app and `NotificationService` targets, and Run. Real servers need
HTTPS (see [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)). Change the bundle IDs
(`app.circlepin.CirclePin`, `…NotificationService`) and the keychain group if you fork.

```bash
xcodebuild test -project CirclePin.xcodeproj -scheme CirclePin \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro' CODE_SIGNING_ALLOWED=NO
```

## What it does

- **Onboarding:** server URL → sign in or join with an invite (link, pasted text, or QR) → permissions
  (When In Use, then Always, then notifications).
- **Location:** significant-change + visits + standard updates, with accuracy that rises while moving
  (> 1 m/s) and drops when still. Region monitoring for up to 18 places wakes the app on entering or leaving.
  The background-location indicator (blue pill) is off. Auto-pauses sharing if permission is lost.
- **Upload:** every fix goes to a persisted queue (`Application Support`), sent in batches of 200 to
  `POST /v1/positions`. Retries with backoff, flushes when the network returns, drops batches the server rejects
  permanently (4xx), signs out on 401, and clears while paused.
- **Places:** Me → Places lists them for everyone; admins can add, move, resize and delete (tap the map, radius slider,
  or use current location).
- **Profile photo:** Me tab → Add photo (system photo picker, no permission prompt). The app crops to a square and
  shrinks it to 256 px before upload. Photos are fetched with the bearer token and cached by `avatar_at`.
- **Trips:** tap a person on the map for their recent trips, or "All trips" for the full list. A trip shows a route map,
  distance, time and speeds. The server detects trips; the app only displays them. Someone on a trip reads "On a trip".
- **Smooth markers:** between fixes, a person's marker glides along their heading and speed instead of jumping, braking
  to a stop and holding back through turns ([docs/API.md](../docs/API.md#smooth-markers)). Display only. While moving the
  app asks for a fresh fix if none arrives for 12 s, so a stop reaches other maps quickly.
- **Sharing is always visible:** a banner on the map and Me tab says sharing, paused, or why it isn't working.
- **Diagnostics** ("why am I not updating?"): permission, precise location, updates running, last fix and accuracy,
  Low Power Mode, Background App Refresh, notifications, push registration, live connection, queue size, recent log.
- **Push:** registers the APNs token with `PATCH /v1/devices/me`. The notification extension reads `event_id`,
  fetches the event and members, and writes the real text. See [docs/PUSH.md](../docs/PUSH.md).

## Layout

```
Shared/                  Used by app and extension
  Models.swift           Codable API types; JSON coders (snake_case, ISO8601)
  APIClient.swift        Tiny async URLSession wrapper
  Credentials.swift      Keychain (shared access group, falls back to the app's own when unsigned)
  EventText.swift        "Noah arrived at Home" from an event
NotificationService/     Notification Service Extension
App/
  AppModel.swift         Session, sign-in, pause, push registration, sharing state
  Store.swift            Live members/places/events over WebSocket, auto-reconnect
  LocationService.swift  CoreLocation, geofence regions, diagnostics log
  UploadQueue.swift      Offline queue
  *View.swift            Screens
Tests/                   Model decoding, invite parsing, event text
```

## Not verified

Checked in the simulator: build, unit tests, sign-in, permissions flow, live map, simulated drive producing
arrive/leave events, pause/resume, places (create, edit), diagnostics. **Not verified:** push on a real device (the
relay exists, but delivery needs an Apple APNs key), QR scanning (no camera in the simulator), and background wakeups on hardware.
