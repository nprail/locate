#!/usr/bin/env bash
# One-time store setup, as automated as the stores allow. Walkthrough: docs/RELEASING.md.
#
#   scripts/release-setup.sh check                       which release secrets the GitHub repo already has
#   scripts/release-setup.sh android [--project <gcp>]   signing key + Google Play service account, saved as secrets
#   scripts/release-setup.sh ios <AuthKey.p8> <key-id> <issuer-id>
#                                                        App Store Connect API key as secrets, then registers the
#                                                        App IDs and creates the app (asks for your Apple ID)
#
# Needs: gh (logged in), and keytool + gcloud for `android`, bundler for `ios`. Secret values are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."

KEY_DIR="$HOME/.circlepin"
ALIAS=circlepin
SECRETS=(ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD PLAY_SERVICE_ACCOUNT_JSON
         ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_BASE64)

need() { command -v "$1" >/dev/null || { echo "Missing $1: $2" >&2; exit 1; }; }
have_secret() { gh secret list --json name -q '.[].name' | grep -qx "$1"; }

check() {
  need gh "https://cli.github.com"
  for s in "${SECRETS[@]}"; do
    if have_secret "$s"; then echo "  ok       $s"; else echo "  missing  $s"; fi
  done
}

android() {
  need gh "https://cli.github.com"; need gcloud "https://cloud.google.com/sdk/docs/install"
  local project=""
  [[ "${1:-}" == "--project" ]] && project="${2:?--project needs a Google Cloud project id}"
  project="${project:-$(gcloud config get-value project 2>/dev/null)}"
  [[ -n "$project" ]] || { echo "No Google Cloud project: pass --project <id> or run 'gcloud config set project <id>'" >&2; exit 1; }

  # 1. The upload key. Google Play re-signs what you upload with its own key; this one proves the upload is yours.
  # Never replace a key that is already in the repo's secrets: apps signed with the old one could not be updated.
  if have_secret ANDROID_KEYSTORE_BASE64; then
    echo "The repository already has Android signing secrets: keeping them."
  else
    mkdir -p "$KEY_DIR" && chmod 700 "$KEY_DIR"
    if [[ -f "$KEY_DIR/release.jks" ]]; then
      echo "Using the existing key in $KEY_DIR (not creating a new one)."
    else
      umask 077
      openssl rand -base64 24 | tr -d '\n' > "$KEY_DIR/password"
      keytool -genkeypair -keystore "$KEY_DIR/release.jks" -alias "$ALIAS" -keyalg RSA -keysize 4096 -validity 10000 \
        -storepass:file "$KEY_DIR/password" -keypass:file "$KEY_DIR/password" -dname "CN=CirclePin, O=CirclePin" >/dev/null
      echo "Created $KEY_DIR/release.jks and its password file. BACK THESE UP (a password manager): they are the only copy."
    fi
    base64 < "$KEY_DIR/release.jks" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64
    gh secret set ANDROID_KEYSTORE_PASSWORD < "$KEY_DIR/password"
    gh secret set ANDROID_KEY_PASSWORD < "$KEY_DIR/password"
    gh secret set ANDROID_KEY_ALIAS --body "$ALIAS"
  fi

  # 2. A service account that fastlane uses to upload to Google Play.
  local sa="circlepin-play@$project.iam.gserviceaccount.com"
  gcloud services enable androidpublisher.googleapis.com --project "$project"
  gcloud iam service-accounts describe "$sa" --project "$project" >/dev/null 2>&1 ||
    gcloud iam service-accounts create circlepin-play --display-name "CirclePin Play upload" --project "$project"
  local tmp; tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
  gcloud iam service-accounts keys create "$tmp" --iam-account "$sa" --project "$project"
  gh secret set PLAY_SERVICE_ACCOUNT_JSON < "$tmp"

  cat <<DONE

Saved the signing key and the service account key as GitHub secrets.
Two steps only you can do, because Google Play has no API for them:
  1. Play Console -> Users and permissions -> Invite new users -> $sa
     Give it "Release apps to testing tracks" (and "Release to production" if you want 'fastlane android release').
  2. Play Console -> Create app (package app.circlepin). Then run the "Release" workflow, or locally:
     PLAY_RELEASE_STATUS=draft bundle exec fastlane android beta
DONE
}

ios() {
  need gh "https://cli.github.com"; need bundle "gem install bundler"
  local p8="${1:?usage: release-setup.sh ios <AuthKey.p8> <key-id> <issuer-id>}" key_id="${2:?missing key id}" issuer="${3:?missing issuer id}"
  [[ -f "$p8" ]] || { echo "No such file: $p8" >&2; exit 1; }
  base64 < "$p8" | tr -d '\n' | gh secret set ASC_KEY_BASE64
  gh secret set ASC_KEY_ID --body "$key_id"
  gh secret set ASC_ISSUER_ID --body "$issuer"
  echo "Saved the App Store Connect key as GitHub secrets."

  # Creating the app record needs a person (Apple ID + two-factor): the API key cannot do it.
  echo "Registering the App IDs and creating the app in App Store Connect. Fastlane will ask for your Apple ID."
  bundle install --quiet
  [[ -n "${FASTLANE_USER:-}" ]] || read -r -p "Apple ID e-mail: " FASTLANE_USER
  FASTLANE_USER="$FASTLANE_USER" bundle exec fastlane ios setup
}

case "${1:-}" in
  check) check ;;
  android) shift; android "$@" ;;
  ios) shift; ios "$@" ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
