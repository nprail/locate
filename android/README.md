# CirclePin for Android

Kotlin + Jetpack Compose app (Android 8.0+, API 26) that shares this phone's location with your CirclePin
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
- **Profile photo:** Me tab → Add photo (system photo picker, no permission prompt). The app crops to a square and
  shrinks it to 256 px before upload. Photos are fetched with the bearer token and cached by `avatar_at`.
- **Trips:** tap a person on the map, then Trips, for their trip list; a trip shows a route map, distance, time and
  speeds (miles in US/GB/LR/MM, else km). The server detects trips; the app only displays them.
- **Sharing is always visible:** the notification, plus a banner on the map and Me tab that says what's wrong when
  sharing isn't working.
- **Diagnostics** ("why am I not updating?"): permission level, precise vs approximate, phone location switch, whether
  updates are running, last fix and which provider, battery saver, battery optimization, notifications, live
  connection, queue size, last upload and error, recent log. Shortcuts to the right system settings page.
- **Alerts:** the service keeps the `/v1/live` WebSocket open and posts a local notification for arrive/leave,
  stale and permission-revoked events about other people (and a child's pause, for admins). Quiet while the app is on
  screen; backlog older than 15 minutes is ignored.
- **Map:** MapLibre vector map using the server's `MAP_STYLE_URL` (OpenFreeMap Positron by default, same as the web
  app), place circles and labels, member avatars, a card strip, and a 24-hour trail per person. Markers glide
  along each person's heading between fixes, braking to a stop and holding back through turns
  ([docs/API.md](../docs/API.md#smooth-markers)).
- **Places:** Me → Places lists them for everyone; admins can add, move, resize and delete (tap the map, radius slider,
  or use current location).
- **Join:** the invite screen can scan the invite QR code with the camera (asks for camera permission only then).

Credentials are kept in app-private storage; the token is encrypted with an Android Keystore key.

## Push (FCM)

Optional. Without it, alerts come from the live connection while the foreground service runs (whenever you're signed
in with location permission), and are missed only if the OS kills the process. With it, the relay can wake the app
even then ([docs/PUSH.md](../docs/PUSH.md)).

The app uses Firebase Messaging only (no analytics, no `google-services` plugin). Instead of `google-services.json`, the
Firebase client values are read from the environment at build time, like the signing key. Create a Firebase project, add
an Android app with id `app.circlepin` (or your own), and take the values from *Project settings*:

| Variable | Firebase field |
|---|---|
| `CIRCLEPIN_FIREBASE_PROJECT_ID` | Project ID |
| `CIRCLEPIN_FIREBASE_APP_ID` | App ID (`1:…:android:…`) |
| `CIRCLEPIN_FIREBASE_API_KEY` | Web API key / `current_key` |
| `CIRCLEPIN_FIREBASE_SENDER_ID` | Project number / sender ID |

Set all four (as CI secrets for the release build) and run the relay with that project's service account
(`FCM_SERVICE_ACCOUNT`, see [relay/](../relay/README.md)). If any is empty the app builds with push off.

How it works: on sign-in the app registers its FCM token with `PATCH /v1/devices/me`. The relay sends a high-priority
data message holding only an opaque `event_id`; `PushService` fetches that event and member list from your server and
builds the notification locally. If the fetch fails it shows the relay's generic text. An event delivered both over
push and the live connection shows once (the event id is the notification id). Registration problems appear in
Diagnostics. FCM needs Google Play services, so phones without them keep using the live connection.

## Layout

```
app/src/main/kotlin/app/circlepin/
  CirclePinApp.kt          Application: creates Core, channels, MapLibre
  CirclePinMap.kt          The one MapLibre map composable (places, members, trail, draft circle)
  PlacesScreen.kt       Places list + admin editor
  TripsScreen.kt        Trip list and trip detail with route map
  Avatars.kt            Profile photo fetch, cache, resize and upload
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
  CirclePin.
- Store distribution (Play, F-Droid) is not set up. Signed APKs for sideloading come from CI, see below.

## Release builds

> Publishing to Google Play (and TestFlight for iOS) is automated: see [docs/RELEASING.md](../docs/RELEASING.md). This section is the
> signing key and the GitHub Release APK.

CI (`.github/workflows/android.yml`) builds a **signed release APK** on every push to `main` that touches `android/`
(kept as a workflow artifact) and on every `v*` tag (attached to a GitHub Release). Pull requests only build debug.

### Beta channel (in-app updates)

Every push to `main` that touches `android/` also replaces a rolling **`beta` prerelease** on GitHub with the new signed
APK (`circlepin-beta.apk`) and a `beta.json` (version code, SHA-256, last commit subject). Builds from CI check that file
(Me tab → "App updates (beta)"), and **Download and install** fetches the APK, verifies its checksum and opens the system
installer. The first time, Android sends you to the "Install unknown apps" switch for CirclePin.

- Install the first beta by hand from the `beta` release, then it updates itself. It must be signed with the same key as
  every later build, so keep the keystore secrets stable.
- Opening the app checks once per launch and shows an "Install / Later" popup for a newer beta; "Later" stays quiet until a newer one is published.
- The updater is off for debug builds, for Play installs (Play updates those) and for any build without
  `CIRCLEPIN_UPDATE_URL`, which only `android.yml` sets. `release.yml` (Play) leaves it unset.
- The repo must be public (or the release assets otherwise anonymously readable).

### 1. Create a signing key (once)

```bash
keytool -genkeypair -v -keystore circlepin-release.jks -alias circlepin \
  -keyalg RSA -keysize 4096 -validity 10000
```

Pick a strong password. Press Enter at the key password prompt to use the same one (the default keystore format uses
one password for both). Then **back the file and password up somewhere safe, such as a password manager**. Android only
installs an update over an app signed with the same key, so if you lose it, everyone has to uninstall and reinstall.
Never commit it (`*.jks` is gitignored).

### 2. Add it to GitHub

In the repo: Settings → Secrets and variables → Actions → New repository secret, or with the `gh` CLI:

```bash
base64 -i circlepin-release.jks | gh secret set ANDROID_KEYSTORE_BASE64   # on Linux: base64 -w0 circlepin-release.jks
gh secret set ANDROID_KEYSTORE_PASSWORD      # the keystore password
gh secret set ANDROID_KEY_ALIAS --body circlepin
gh secret set ANDROID_KEY_PASSWORD           # the key password (same as the keystore password if you pressed Enter)
```

### 3. Release

Push to `main` for a downloadable APK on the run's page, or tag a version:

```bash
git tag v0.1.0 && git push origin v0.1.0
```

The version name comes from the tag and the version code from the CI run number, so each build can update the last.
The workflow fails with a clear message if the secrets are missing.

### Building a signed release locally

```bash
cd android
CIRCLEPIN_KEYSTORE=/path/to/circlepin-release.jks CIRCLEPIN_KEYSTORE_PASSWORD=… CIRCLEPIN_KEY_ALIAS=circlepin \
  CIRCLEPIN_KEY_PASSWORD=… ./gradlew :app:assembleRelease
```

Without those variables `assembleRelease` still works but produces an unsigned APK that phones won't install.
