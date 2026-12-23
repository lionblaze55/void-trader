#!/bin/sh
# Build the Android APK and the single-file HTML for a release.
#
# The app is a WebView wrapper (android/smali) around the single-file build of the game, so no Android SDK
# or Gradle is needed, only:
#   - Java 11 or newer
#   - apktool 2.10+        https://github.com/iBotPeaches/Apktool/releases
#   - uber-apk-signer 1.3+ https://github.com/patrickfav/uber-apk-signer/releases
#
# Usage:
#   APKTOOL=apktool.jar SIGNER=uber-apk-signer.jar KEYSTORE=release.keystore KS_PASS=secret ./android/build.sh
#
# Output (build/): void-trader-<version>.apk and void-trader-<version>.html.
# Without KEYSTORE the APK is signed with a debug key; that is fine for testing, but an APK signed with a
# different key cannot be installed over the released app (and so cannot be offered by the updater).
set -e
cd "$(dirname "$0")/.."
: "${APKTOOL:?set APKTOOL to the apktool jar}"
: "${SIGNER:?set SIGNER to the uber-apk-signer jar}"
VER=$(sed -n "s/^  const VT_VERSION = '\(.*\)';/\1/p" game.js)
YML=$(sed -n 's/^  versionName: //p' android/apktool.yml)
[ "$VER" = "$YML" ] || { echo "version mismatch: game.js says $VER, android/apktool.yml says $YML" >&2; exit 1; }

OUT=build/android
rm -rf "$OUT" && mkdir -p "$OUT/proj/assets"
cp -r android/AndroidManifest.xml android/apktool.yml android/res android/smali "$OUT/proj/"
python3 -I tools/build_single.py . "build/void-trader-$VER.html"
cp "build/void-trader-$VER.html" "$OUT/proj/assets/index.html"
java -jar "$APKTOOL" b "$OUT/proj" -o "$OUT/unsigned.apk"
if [ -n "$KEYSTORE" ]; then
  java -jar "$SIGNER" -a "$OUT/unsigned.apk" -o "$OUT" --ks "$KEYSTORE" --ksAlias "${KS_ALIAS:-voidtrader}" \
    --ksPass "$KS_PASS" --ksKeyPass "${KEY_PASS:-$KS_PASS}"
else
  java -jar "$SIGNER" -a "$OUT/unsigned.apk" -o "$OUT"
fi
cp "$OUT"/unsigned-aligned-*signed.apk "build/void-trader-$VER.apk"
ls -la build/void-trader-"$VER".*
