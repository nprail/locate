# Releasing to TestFlight and Google Play

Releases are built and uploaded by [fastlane](https://fastlane.tools) (`fastlane/Fastfile`) from a GitHub Actions
workflow (`.github/workflows/release.yml`). Push a tag like `v1.2.0` and both apps are built, signed and uploaded:

```bash
git tag v1.2.0 && git push origin v1.2.0
```

You can also run the **Release** workflow by hand (Actions tab) and pick a platform and version.

- **iOS** goes to **TestFlight**. Promote a build to the App Store from App Store Connect when you are ready.
- **Android** goes to Google Play's **internal testing** track. Promote it with `bundle exec fastlane android release`
  (or from the Play Console).
- The version name is the tag; the build number is the minutes since 1970, so it always increases and is the same on both
  platforms. Nothing in the repo needs editing for a release.

## One-time setup

Most of it is scripted. The parts that only you can do (they involve your Apple and Google accounts, or legal forms)
are marked **You**.

### Apple (iOS)

1. **You:** join the [Apple Developer Program](https://developer.apple.com/programs/). Note your Team ID.
2. **You:** in [App Store Connect](https://appstoreconnect.apple.com) → Users and Access → Integrations → App Store
   Connect API, create a key with the **Admin** role (Xcode needs it to create and fetch signing certificates).
   Download the `.p8` (you can only do this once) and note the **Key ID** and **Issuer ID**.
3. Run the script. It stores the key as GitHub secrets, registers both App IDs (`app.circlepin.CirclePin` with Push
   Notifications, and `app.circlepin.CirclePin.NotificationService`) and creates the app in App Store Connect. Apple only
   lets a person, not an API key, create the app, so fastlane asks for your Apple ID and two-factor code once:

   ```bash
   scripts/release-setup.sh ios ~/Downloads/AuthKey_XXXXXXXXXX.p8 <key-id> <issuer-id>
   ```

   If the name "CirclePin" is already taken in the App Store, set `APP_STORE_NAME` first (the name on the phone's home
   screen is separate and stays "CirclePin").
4. If you build with a team other than the one in the Xcode project, add its Team ID as the `APPLE_TEAM_ID` secret.
5. Push the store listing text (description, keywords, URLs, categories):

   ```bash
   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_BASE64=$(base64 < AuthKey_XXXX.p8) bundle exec fastlane ios metadata
   ```

   Edit the text in `fastlane/metadata/ios/` first. For App Review, which needs a working server, also set
   `REVIEW_FIRST_NAME`, `REVIEW_LAST_NAME`, `REVIEW_EMAIL`, `REVIEW_PHONE`, `REVIEW_DEMO_USER` and `REVIEW_DEMO_PASSWORD`.
6. **You, in App Store Connect:** answer App Privacy (location, linked to the user, not used for tracking, stored on the
   user's own server), the age rating, screenshots, and pick a build, then submit for review. Apple has no API for the
   privacy and age rating questions. The export compliance question is answered for you
   (`ITSAppUsesNonExemptEncryption` is `false`: the app only uses HTTPS).

### Google Play (Android)

1. **You:** create a [Google Play developer account](https://play.google.com/console/signup).
2. Run the script. It creates the upload key (or keeps the one the repository already has), a Google Cloud service
   account with the Play API enabled, and saves everything as GitHub secrets. It needs
   [`gcloud`](https://cloud.google.com/sdk/docs/install) logged in to a Google Cloud project you own:

   ```bash
   scripts/release-setup.sh android --project <your-gcp-project-id>
   ```

   **Back up `~/.circlepin/`** if the script created it. Android only updates an app signed with the same key.
3. **You, in the Play Console:** Users and permissions → invite the service account e-mail the script prints, with
   "Release apps to testing tracks". Google has no API for this.
4. **You, in the Play Console:** Create app (name CirclePin, package `app.circlepin`). Then fill in the forms Google
   requires: privacy policy URL (`https://www.noahprail.com/locate/privacy/`), data safety (precise and approximate
   location, collected and shared with the user's own server, encrypted in transit), content rating, target audience,
   and the **foreground service location** declaration. These have no API either.
5. Push the store listing (text, icon, feature graphic):

   ```bash
   PLAY_SERVICE_ACCOUNT_JSON="$(cat key.json)" bundle exec fastlane android metadata
   ```

   `scripts/store-assets.sh` regenerates the icon and feature graphic from the logo. Add phone screenshots in the
   Console: the ones in `docs/screenshots` are too tall for Google's 2:1 limit.
6. The first upload of a brand new app can only be a draft. Set the repository variable `PLAY_RELEASE_STATUS` to
   `draft` (Settings → Secrets and variables → Actions → Variables), tag a release, and publish it from the Console.
   Remove the variable afterwards. If Google insists that the very first bundle is uploaded by hand, build one with
   `./gradlew :app:bundleRelease` in `android/` and upload `app-release.aab` in the Console; later releases use the pipeline.

### Check what is configured

```bash
scripts/release-setup.sh check
```

## Secrets

| Secret | For | What |
|---|---|---|
| `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_BASE64` | iOS | App Store Connect API key (the `.p8`, base64) |
| `APPLE_TEAM_ID` | iOS, optional | Only for a team other than the one in the Xcode project |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Android | Upload key, see [Android](../android/README.md#release-builds) |
| `PLAY_SERVICE_ACCOUNT_JSON` | Android | The service account key (the JSON itself) |
| `FIREBASE_*` | Android, optional | Push, see [Push notifications](PUSH.md) |

Signing needs no certificates in the repo: Xcode creates and fetches the distribution certificate and profiles with
the API key (cloud signing), and Google re-signs Android bundles with its own app signing key.

## Local runs

```bash
bundle install
export CIRCLEPIN_VERSION_NAME=1.2.0
ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_BASE64=… bundle exec fastlane ios beta
PLAY_SERVICE_ACCOUNT_JSON="$(cat key.json)" CIRCLEPIN_KEYSTORE=… bundle exec fastlane android beta
bundle exec fastlane lanes      # everything it can do
```
