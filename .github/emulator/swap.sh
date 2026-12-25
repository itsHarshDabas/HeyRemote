set -euo pipefail
# Puts a new JavaScript bundle into the app.apk that is there, which saves the half hour of a native build.
T=$(mktemp -d); mkdir -p $T/apk/assets
(cd app && npx expo export:embed --platform android --dev false --minify false --reset-cache --entry-file node_modules/expo-router/entry.js --bundle-output $T/js --assets-dest $T/res
 node_modules/hermes-compiler/hermesc/linux64-bin/hermesc -w -emit-binary -max-diagnostic-width=80 -O -out $T/apk/assets/index.android.bundle $T/js)
ls -la $T/apk/assets
[ "${1:-}" = "try" ] && exit
unzip -v app.apk assets/index.android.bundle
APK=$PWD/app.apk; (cd $T/apk && zip -0 -q $APK assets/index.android.bundle)
B=$(ls -d $ANDROID_HOME/build-tools/* | sort -V | tail -1)
$B/zipalign -f -P 16 4 app.apk $T/a.apk
keytool -genkeypair -keystore $T/k -storepass android -alias k -keyalg RSA -dname CN=k -validity 99 2>/dev/null
$B/apksigner sign --ks $T/k --ks-pass pass:android --out app.apk $T/a.apk
unzip -v app.apk assets/index.android.bundle
