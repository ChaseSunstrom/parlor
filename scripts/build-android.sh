#!/usr/bin/env bash
# Build Parlor's Android APK (Capacitor shell bundling app/static, with android/native's code, manifest and icons) in Docker -> dist/parlor.apk
# Usage: scripts/build-android.sh [--clean | --debug]
#   --clean also drops the Gradle cache volume; --debug makes android/android/app/build/outputs/apk/debug/app-debug.apk to try
#   things out: signed with a key of its own (android/.debug-key), never the kept one, and dist/ stays as it is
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
kind=release keys=/gradle/android
if [ "${1:-}" = "--debug" ]; then kind=debug keys=/work/.debug-key; fi

nice -n 19 docker build -t "$img" android

# www and the native project are build artifacts: regenerated from pinned versions every time
rm -rf android/www android/android
if [ "$kind" = release ]; then rm -rf dist; mkdir -p dist; fi
mkdir -p android/www
cp -r app/static/. android/www/
# the page's half of the app (js/android.js): only here, before the script that starts the page
page=android/www/index.html
sed -i 's|<script src="js/home.js"></script>|<script src="js/android.js"></script>\n&|' "$page"
grep -q 'js/android.js' "$page" || sed -i 's|</body>|<script src="js/android.js"></script>\n&|' "$page"
grep -q 'js/android.js' "$page" || fail "js/android.js isn't in the page"

# the build's version: the code only ever goes up (Android refuses an install over a higher one), the name says which commit
code=$(date +%s)
version="$(date +%Y.%m.%d)-$(git rev-parse --short HEAD 2>/dev/null || echo dev)"

run() { # run <shell script> inside the build image as the caller
  # the signing key lives in the Gradle volume, so a rebuilt APK installs over the last one (--clean makes a new key,
  # and a phone then has to uninstall the app first: Android only updates an app with the key it was installed with)
  nice -n 19 docker run --rm --cpus 4 -u "$(id -u):$(id -g)" -e HOME=/tmp -e ANDROID_USER_HOME="$keys" -e KIND="$kind" \
    -e VERSION_CODE="$code" -e VERSION_NAME="$version" \
    -v "$root/android":/work -v "$vol":/gradle "$img" bash -euo pipefail -c "$1"
}

# shellcheck disable=SC2016  # the script is meant to expand inside the container
run '
npm ci --no-audit --no-fund
npx cap add android
# the code, manifest, colours and icons of Parlor, in place of the sample ones Capacitor writes
main=android/app/src/main
rm -rf $main/res/drawable* $main/res/mipmap*
cp native/*.java $main/java/org/parlor/app/
cp native/AndroidManifest.xml $main/
cp -r native/res/. $main/res/
mkdir -p $main/res/mipmap-xxxhdpi android/app/src/test/java/org/parlor/app
cp www/icon-192.png $main/res/mipmap-xxxhdpi/ic_launcher.png   # Android 7, which has no adaptive icons
cp native/test/*.java android/app/src/test/java/org/parlor/app/
npx cap sync android
# the version the server reports and the app compares (/api/app/android)
g=android/app/build.gradle
sed -i -E "s/versionCode [0-9]+/versionCode $VERSION_CODE/; s/versionName \"[^\"]*\"/versionName \"$VERSION_NAME\"/" "$g"
grep -q "versionCode $VERSION_CODE" "$g"
grep -q "versionName \"$VERSION_NAME\"" "$g"
cd android
if [ "$KIND" = debug ]; then exec ./gradlew --no-daemon -Dorg.gradle.workers.max=2 testDebugUnitTest assembleDebug; fi
./gradlew --no-daemon -Dorg.gradle.workers.max=4 testReleaseUnitTest assembleRelease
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

if [ "$kind" = debug ]; then
  apk=android/android/app/build/outputs/apk/debug/app-debug.apk
  [ -f "$apk" ] || fail "no apk"
  ls -l "$apk"
  echo "RESULT: ok (debug)"
  exit 0
fi
apk=android/android/app/build/outputs/apk/release/parlor.apk
[ -f "$apk" ] || fail "no apk"
cp "$apk" dist/parlor.apk
printf '{"version": "%s", "code": %s}\n' "$version" "$code" > dist/parlor.json  # copy both into the data folder's apps/ (docs/devices.md)

# check the APK itself, inside the image
check=$(nice -n 19 docker run --rm -v "$root/dist":/dist:ro "$img" bash -euo pipefail -c '
aapt2 dump badging /dist/parlor.apk | grep -E "^package:|uses-permission: name=.android.permission.(INTERNET|FOREGROUND_SERVICE_MEDIA_PLAYBACK).|leanback-launchable-activity"
aapt2 dump resources /dist/parlor.apk | grep -o "drawable/ic_launcher_monochrome" | sort -u
unzip -p /dist/parlor.apk assets/public/index.html | grep -o "js/android.js"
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
grep -q "ic_launcher_monochrome" <<<"$check" || fail "Parlor's icon"
grep -q "js/android.js" <<<"$check" || fail "the page's half of the app"
grep -q "leanback-launchable-activity" <<<"$check" || fail "Android TV launcher"
grep -Eq 'usesCleartextTraffic.*=(true|\(type 0x12\)0xffffffff)' <<<"$check" || fail "cleartext"

ls -l dist/parlor.apk
echo "RESULT: ok"
