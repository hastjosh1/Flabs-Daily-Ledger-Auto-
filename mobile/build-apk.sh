#!/bin/bash
# Build the Daily Ledger Android debug APK.
# Re-bundles the latest DailyLedger.html, then assembles the APK and copies it
# to mobile/DailyLedger-debug.apk for easy sideloading.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"

# Build with Android Studio's bundled JDK 21 (the Homebrew JDK 26 breaks the
# Android build). Override by exporting JAVA_HOME / ANDROID_HOME yourself.
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

echo "Bundling latest DailyLedger.html into the app assets..."
mkdir -p "$DIR/app/src/main/assets"
cp "$ROOT/DailyLedger.html" "$DIR/app/src/main/assets/DailyLedger.html"

echo "Building debug APK (JAVA_HOME=$JAVA_HOME)..."
cd "$DIR"
./gradlew :app:assembleDebug

OUT="$DIR/app/build/outputs/apk/debug/app-debug.apk"
cp "$OUT" "$DIR/DailyLedger-debug.apk"
echo ""
echo "Done ->  mobile/DailyLedger-debug.apk"
echo "Copy it to the phone and open it to install (allow 'install unknown apps')."
