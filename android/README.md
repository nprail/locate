# Hearth Locate for Android

Kotlin + Jetpack Compose app (Android 8.0+, API 26) that shares this phone's location with your Hearth
server and shows the family map. Dependencies: Compose, OkHttp (HTTP + WebSocket), MapLibre Native (vector map),
ZXing (invite QR scanner). No Google Play Services, Firebase, analytics, or other tracking SDKs.

## Build and run

Needs Android Studio (or the Android SDK) and JDK 17.

```bash
cd android
./gradlew :app:assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:testDebugUnitTest    # model parsing, invite links, event text
./gradlew :app:installDebug         # to a connected phone or emulator
```

Or open the `android/` folder in Android Studio and press Run.

**Server address.** Real servers need HTTPS (see [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)); type
`family.example.com` and the app adds `https://`. **Debug builds also allow plain HTTP** so you can test locally:
on the emulator a server running on your computer is `http://10.0.2.2:8080`; on a phone use your computer's LAN
address. Release builds refuse cleartext traffic.

**Emulator location.** Extended controls (⋯) → Location, or `adb emu geo fix <lon> <lat>`
(note: longitude first).

## What it does

- **Onboarding:** server address → sign in, or join with an invite (paste the link or code, or just tap an
  invite link on the phone: `https://host/join/inv_…` opens the app) → permission steps.
- **Permissions:** location while in use → "Allow all the time" (Android requires the separate step) → notifications
  → battery. Each step shows its state; nothing is required to look around.
- **Location:** a **foreground service** with a persistent notification ("Sharing your location"). It follows your
  paused flag and restarts after reboot or app update. Plain `LocationManager`, no Play Services:
  - *Moving* (> 1 m/s): GPS every 10 s.
  - *Still for 3 min*: network and GPS at most once a minute and only after 50 m of movement, uploading only after moving 30 m or every 10 min.
  - Also listens passively, so fixes requested by other apps are free.
- **Upload:** every fix goes to a persisted queue (`filesDir/position-queue.json`), sent oldest-first in batches of
  200 to `POST /v1/positions`. Retries with backoff, flushes when the network returns, drops batches the server
  rejects permanently (4xx), signs out on 401, and stops and clears when the server says the user is paused.
- **Sharing is always visible:** the notification, plus a banner on the map and Me tab that says what's wrong when
  sharing isn't working.
- **Diagnostics** ("why am I not updating?"): permission level, precise vs approximate, phone location switch, whether
  updates are running, last fix and which provider, battery saver, battery optimization, notifications, live
  connection, queue size, last upload and error, recent log. Shortcuts to the right system settings page.
- **Alerts:** the service keeps the `/v1/live` WebSocket open and posts a local notification for arrive/leave,
  stale and permission-revoked events about other people (and a child's pause, for admins). Quiet while the app is on
  screen; backlog older than 15 minutes is ignored.
- **Map:** MapLibre vector map using the server's `MAP_STYLE_URL` (OpenFreeMap Positron by default, same as the web
  app), place circles and labels, member avatars, a card strip, and a 24-hour trail per person.
- **Places:** Me → Places lists them for everyone; admins can add, move, resize and delete (tap the map, radius slider,
  or use current location).
- **Join:** the invite screen can scan the invite QR code with the camera (asks for camera permission only then).

Credentials are kept in app-private storage; the token is encrypted with an Android Keystore key.

## Push (FCM) is not wired up

The spec calls for FCM data messages through a push relay. The relay is built ([relay/](../relay/README.md)) and
supports FCM, but the Android app doesn't use it yet: that needs a Firebase project and a `google-services.json`
tied to whoever signs the app, and nobody hosts a project relay for store builds. Until then, alerts
come from the live connection while the foreground service runs (which is whenever you're signed in with location
permission), so a normal phone gets them. They would be missed only if the OS kills the process.

To add FCM later: add the Firebase Messaging dependency and `google-services.json`, extend
`FirebaseMessagingService`, send the token with `PATCH /v1/devices/me` (`push_provider: "fcm"`, `push_target`), and on
a message call `GET /v1/events/{event_id}` then `Notifier.maybeNotify`. See [docs/PUSH.md](../docs/PUSH.md).

## Layout

```
app/src/main/kotlin/app/hearthlocate/
  HearthApp.kt          Application: creates Core, channels, MapLibre
  HearthMap.kt          The one MapLibre map composable (places, members, trail, draft circle)
  PlacesScreen.kt       Places list + admin editor
  Core.kt               Shared state: credentials, sign-in/out, pause, authenticated API calls
  Api.kt                OkHttp wrapper, ApiError, Vault (Keystore-encrypted token)
  Models.kt             API types + org.json parsing, event text, invite-link parser
  Store.kt              Members/places/events/settings kept fresh over the WebSocket (auto-reconnect)
  UploadQueue.kt        Offline queue
  LocationService.kt    Foreground service, adaptive location updates
  Notifier.kt           Notification channels, local event alerts
  Sys.kt                Reads of permission/battery state
  BootReceiver.kt       Resume sharing after reboot
  MainActivity.kt       Root, tabs, invite deep links
  Onboarding.kt  Permissions.kt  MapScreen.kt  ActivityScreen.kt  MeScreen.kt (+ Diagnostics)  Ui.kt
app/src/test/           JVM unit tests
```

## Notes and limits

- Android 12+ forbids starting a location foreground service from the background unless "Allow all the time" is
  granted. After a reboot sharing therefore resumes only with that permission; Diagnostics shows when it doesn't.
- Invite QR scanning uses ZXing (no Google services). It builds and is wired up, but the camera flow has not been
  tested because the emulator has no camera. You can also scan the QR with the phone's camera app; the link opens
  Hearth Locate.
- Release signing and store distribution (Play, F-Droid, sideload) are not set up.
