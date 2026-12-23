#!/usr/bin/env bash
# Publishes the current version as a GitHub release, from a build signed on this machine.
#
#   APKTOOL=apktool.jar SIGNER=uber-apk-signer.jar KEYSTORE=void-trader-release.keystore KS_PASS=... tools/drop-release.sh
#
# 1. Builds the signed APK and the single-file HTML (android/build.sh).
# 2. Force-pushes them to the apk-drop branch with the version and the current main commit.
# 3. The "Publish APK" workflow on that branch creates the release v<version> with the changelog
#    section as notes, then rebuilds the website.
#
# Run it after the version bump is pushed to main. A version that already has a release is skipped.
# See docs/Building-and-releasing.md.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${KEYSTORE:?set KEYSTORE to the release keystore; a debug-signed APK cannot update the released app}"
version=$(sed -n "s/^  const VT_VERSION = '\(.*\)';/\1/p" game.js)
commit=$(git rev-parse HEAD)
./android/build.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/release" "$work/.github/workflows"
cp "build/void-trader-$version.apk" "build/void-trader-$version.html" "$work/release/"
echo "$version" > "$work/release/version.txt"
echo "$commit" > "$work/release/commit.txt"
cp tools/publish-apk.yml "$work/.github/workflows/publish-apk.yml"
remote=$(git remote get-url origin)
name=$(git config user.name || echo "Void Trader")
email=$(git config user.email || echo "noreply@users.noreply.github.com")
(
  cd "$work"
  git init -q -b apk-drop
  git add -A
  git -c user.name="$name" -c user.email="$email" commit -q -m "Void Trader $version (built from $commit)"
  git push -q -f "$remote" apk-drop:apk-drop
)
echo "Pushed Void Trader $version to apk-drop; the Publish APK workflow will release it."
