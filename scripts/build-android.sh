#!/usr/bin/env bash
# Build Parlor's Android APK (Capacitor shell bundling app/static, with android/native's WebView client) in Docker -> dist/parlor.apk
# Usage: scripts/build-android.sh [--clean]   (--clean also drops the Gradle cache volume)
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
img=parlor-android-build:1
vol=parlor-android-gradle
pkg=org.parlor.app
cd "$root"

fail() { echo "check failed: $*" >&2; exit 1; }
# shellcheck disable=SC2154  # rc is set inside the trap string
trap 'rc=$?; [ "$rc" -eq 0 ] || echo "RESULT: FAIL (exit $rc)"' EXIT

if [ "${1:-}" = "--clean" ]; then docker volume rm -f "$vol" >/dev/null; fi

nice -n 19 docker build -t "$img" android

# www and the native project are build artifacts: regenerated from pinned versions every time
rm -rf android/www android/android dist
mkdir -p android/www dist
cp -r app/static/. android/www/

# the build's version: the code only ever goes up (Android refuses an install over a higher one), the name says which commit
code=$(date +%s)
version="$(date +%Y.%m.%d)-$(git rev-parse --short HEAD 2>/dev/null || echo dev)"

run() { # run <shell script> inside the build image as the caller
  # the signing key lives in the Gradle volume, so a rebuilt APK installs over the last one (--clean makes a new key,
  # and a phone then has to uninstall the app first: Android only updates an app with the key it was installed with)
  nice -n 19 docker run --rm --cpus 4 -u "$(id -u):$(id -g)" -e HOME=/tmp -e ANDROID_USER_HOME=/gradle/android \
    -e VERSION_CODE="$code" -e VERSION_NAME="$version" \
    -v "$root/android":/work -v "$vol":/gradle "$img" bash -euo pipefail -c "$1"
}

# shellcheck disable=SC2016  # the script is meant to expand inside the container
run '
npm ci --no-audit --no-fund
npx cap add android
cp native/*.java android/app/src/main/java/org/parlor/app/   # the WebView client that passes requests on to the server
m=android/app/src/main/AndroidManifest.xml
sed -i "s|<application|<application android:usesCleartextTraffic=\"true\"|" "$m"
grep -q usesCleartextTraffic "$m"
# Android 14 and later: the media notification (lock-screen controls, playing on in the background) is a media foreground service
sed -i "s|<uses-permission android:name=\"android.permission.INTERNET\" />|&\n    <uses-permission android:name=\"android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK\" />|" "$m"
grep -q FOREGROUND_SERVICE_MEDIA_PLAYBACK "$m"
# Android TV: listed in its launcher with a banner, and no touchscreen needed (it opens on the TV mode there)
cp -r native/res/. android/app/src/main/res/
sed -i "s|<application|<application android:banner=\"@drawable/banner\"|" "$m"
sed -i "s|<category android:name=\"android.intent.category.LAUNCHER\" />|&\n                <category android:name=\"android.intent.category.LEANBACK_LAUNCHER\" />|" "$m"
sed -i "s|<uses-permission android:name=\"android.permission.INTERNET\" />|&\n    <uses-feature android:name=\"android.software.leanback\" android:required=\"false\" />\n    <uses-feature android:name=\"android.hardware.touchscreen\" android:required=\"false\" />|" "$m"
grep -q LEANBACK_LAUNCHER "$m"
npx cap sync android
# the version the server reports and the app compares (/api/app/android)
g=android/app/build.gradle
sed -i -E "s/versionCode [0-9]+/versionCode $VERSION_CODE/; s/versionName \"[^\"]*\"/versionName \"$VERSION_NAME\"/" "$g"
grep -q "versionCode $VERSION_CODE" "$g"
grep -q "versionName \"$VERSION_NAME\"" "$g"
cd android
./gradlew --no-daemon -Dorg.gradle.workers.max=4 assembleRelease
# a release build comes out unsigned: align it, then sign it with the key kept in the Gradle volume. That key is the one
# an earlier debug build was signed with when there is one (so phones that have the app update in place), else a new one.
ks=/gradle/parlor.jks
if [ ! -f "$ks" ]; then
  if [ -f "$ANDROID_USER_HOME/debug.keystore" ]; then cp "$ANDROID_USER_HOME/debug.keystore" "$ks"
  else keytool -genkeypair -keystore "$ks" -alias androiddebugkey -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 36500 -dname "CN=Parlor"; fi
fi
out=app/build/outputs/apk/release
zipalign -f -p 4 "$out/app-release-unsigned.apk" "$out/aligned.apk"
apksigner sign --ks "$ks" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out "$out/parlor.apk" "$out/aligned.apk"
apksigner verify "$out/parlor.apk"
'

apk=android/android/app/build/outputs/apk/release/parlor.apk
[ -f "$apk" ] || fail "no apk"
cp "$apk" dist/parlor.apk
printf '{"version": "%s", "code": %s}\n' "$version" "$code" > dist/parlor.json  # copy both into the data folder's apps/ (docs/devices.md)

# check the APK itself, inside the image
check=$(nice -n 19 docker run --rm -v "$root/dist":/dist:ro "$img" bash -euo pipefail -c '
aapt2 dump badging /dist/parlor.apk | grep -E "^package:|uses-permission: name=.android.permission.(INTERNET|FOREGROUND_SERVICE_MEDIA_PLAYBACK).|leanback-launchable-activity"
aapt2 dump xmltree --file AndroidManifest.xml /dist/parlor.apk | grep -E "usesCleartextTraffic"
apksigner verify -v --print-certs /dist/parlor.apk | grep -E "^Verified using|certificate DN"
! aapt2 dump xmltree --file AndroidManifest.xml /dist/parlor.apk | grep -q debuggable || echo "DEBUGGABLE"
')
echo "$check"
grep -q "versionCode='$code' versionName='$version'" <<<"$check" || fail "version"
grep -q "DEBUGGABLE" <<<"$check" && fail "a debuggable build is not a release"
grep -q "Verified using v2 scheme.*true" <<<"$check" || fail "signature"
grep -q "package: name='$pkg'" <<<"$check" || fail "package"
grep -q "android.permission.INTERNET" <<<"$check" || fail "INTERNET"
grep -q "FOREGROUND_SERVICE_MEDIA_PLAYBACK" <<<"$check" || fail "media playback service"
grep -q "leanback-launchable-activity" <<<"$check" || fail "Android TV launcher"
grep -Eq 'usesCleartextTraffic.*=(true|\(type 0x12\)0xffffffff)' <<<"$check" || fail "cleartext"

ls -l dist/parlor.apk
echo "RESULT: ok"
