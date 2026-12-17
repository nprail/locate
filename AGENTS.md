# Instructions for agents

CirclePin is a self-hosted family location sharing app. Read [README.md](README.md) for the overview and
[SPEC.md](SPEC.md) for what the MVP must do.

## The rule: ship features on every client at once

CirclePin has **three clients of one API**: the web app (`web/`), iOS (`ios/`) and Android (`android/`).
**A feature change is not done until it works on all three.** When you add or change user-facing behaviour
(a screen, a setting, an alert, an API field the UI shows), make the change in iOS, Android and web in the same piece
of work, and keep them behaviourally the same: same flows, same wording, same permission rules (for example, only
admins can edit places on every client).

Skip a platform only when the feature is genuinely specific to it, such as:
- iOS: Notification Service Extension, APNs registration, Apple Maps, Xcode project settings.
- Android: foreground service, OEM battery guidance, FCM, Gradle and manifest changes.
- Web: admin-only pages that don't belong on a phone, browser-only layout.

When you do skip one, say so in your summary and why. If you can't finish a platform (no device, missing
credentials), say exactly what is missing and what you did verify. Never leave a platform quietly behind.

Order of work for a cross-platform feature:
1. Server first, if the API changes: route, migration, tests, then [docs/API.md](docs/API.md) and
   [docs/openapi.yaml](docs/openapi.yaml). The clients should not need server changes after this.
2. Web, iOS and Android next, then run each one and look at it.
3. Docs: the README of each client you touched, and `docs/` if behaviour changed.

## Principles

- Keep it simple and DRY. Don't over-abstract. Document what you build.
- Logic belongs on the server; the apps stay thin.
- Privacy: no analytics, no third-party SDKs that phone home. Push payloads carry no names, places or coordinates.
- Don't invent behaviour per platform. If the web does something one way, mirror it unless the platform demands otherwise.

## Layout

| Path | What |
|---|---|
| `server/` | Fastify + Postgres API. Tests in `server/test`. |
| `web/` | React + Tailwind + MapLibre SPA, served by the server in production. |
| `ios/` | SwiftUI, a plain Xcode project (no XcodeGen). Folder-synced groups: new files are picked up automatically. |
| `android/` | Kotlin + Compose, MapLibre Native. |
| `relay/` | Push relay for APNs and FCM. |
| `docs/` | API, deployment, push. |

## Commands

```bash
npm test                      # server and relay tests (needs Postgres, see below)
npm run typecheck             # server, web, relay
npm run build                 # server, web, relay
npm run docs:dev               # docs site (docmd) with live reload; docs:build writes site/
bundle exec fastlane lanes    # store releases (TestFlight, Google Play); see docs/RELEASING.md
npm run format                # Prettier: single quotes, no semicolons (format:check to verify)

cd ios && xcodebuild -project CirclePin.xcodeproj -scheme CirclePin \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro' test
cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug     # needs JDK 17
```

## CI

GitHub Actions in `.github/workflows/`: `ci.yml` (format, typecheck, tests against Postgres, build; also run by
`docker.yml` before publishing), `docker.yml` (server and relay images to GHCR on `main` and `v*` tags), `android.yml`
and `ios.yml` (build the apps, only when `android/` or `ios/` change), `release.yml` (fastlane: TestFlight and Google Play on `v*`
tags), `docs.yml` (Pages). Keep them green: run the
commands under "Commands" locally first.

## Docs site

The docs site is built with [docmd](https://docmd.io) and published to GitHub Pages by `.github/workflows/docs.yml`
(repo Settings → Pages → Source: "GitHub Actions"). It is served at `https://www.noahprail.com/locate/`, a project site under
the account's custom domain; the workflow sets `DOCS_URL` and `DOCS_BASE` for that. It has no pages of its own: `scripts/docs-sync.mjs` assembles it from
`README.md` (home), `docs/*.md`, and the iOS, Android and relay READMEs into `docs-build/` (generated, gitignored).
Edit those source files, never `docs-build/`. To add a page, add it to the `pages` map in the script and to
`navigation` in `docmd.config.js`. Keep links between docs relative; the script rewrites them for the site.

## Gotchas

- **Node 24.7+ is required** (`crypto.argon2` for password hashing). `.tool-versions` pins it for asdf; the Dockerfiles and CI use Node 24.
- **Tests use their own database** (`hearth_test`) and drop its schema on every run. Never point them at the dev or
  demo database. The test helper refuses names without "test".
- **Demo server:** `npm run dev:server`, then `npm run seed:demo -w server` on an empty database (users `noah`, `jen`,
  password `demo-password`). Rebuild the web app and **restart the server** after web changes: it caches `index.html`.
- **Real devices** reach the demo server by LAN address, not `localhost`. The Android emulator uses `http://10.0.2.2:8080`.
  A server address typed without a scheme in the apps defaults to `https`.
- **Map style** comes from the server (`MAP_STYLE_URL`, a MapLibre style) and is used by web and Android. iOS uses Apple Maps.
- **Android emulator + adb:** if `adb devices` shows nothing, another adb server may own the default port. Check for a
  running `adb -L tcp:<port>` and use `ADB_SERVER_SOCKET`. Pass `-s <serial>` when a real phone is also attached.
- **Simulators are slow to react:** wait a couple of seconds between taps and screenshots.
- Git: **no AI co-author tags** (`Co-Authored-By: Claude …` or similar) and no "generated with" lines in commit messages or
  PR descriptions.
- Don't put secrets (APNs keys, Firebase service accounts, `.env`) in the repo. `relay/.env` and key files are gitignored.

## Before you say it's done

- Code is formatted (`npm run format`); Prettier covers the TypeScript projects, not Swift or Kotlin.
- Tests and typecheck pass; the touched clients build.
- You ran the feature on each client you changed (simulator, emulator, browser) and looked at it. Say which you
  actually ran.
- Be honest about what is untested, especially anything needing real push credentials or physical hardware.
