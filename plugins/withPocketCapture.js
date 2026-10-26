const {withAndroidManifest, withMainApplication, withAppBuildGradle, withDangerousMod} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');
module.exports = function withPocketCapture(config) {
  config = withAndroidManifest(config, mod => {
    const manifest = mod.modResults.manifest;
    manifest['uses-permission'] ||= [];
    for (const permission of ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_CONNECTED_DEVICE', 'WAKE_LOCK', 'VIBRATE']) {
      const name = `android.permission.${permission}`;
      if (!manifest['uses-permission'].some(p => p.$['android:name'] === name)) manifest['uses-permission'].push({$: {'android:name': name}});
    }
    const app = manifest.application[0]; app.service ||= [];
    const name = 'com.example.mentraautocapture.pocket.PocketCaptureService';
    if (!app.service.some(s => s.$['android:name'] === name)) app.service.push({$: {
      'android:name': name, 'android:exported': 'false', 'android:foregroundServiceType': 'connectedDevice', 'android:stopWithTask': 'false',
    }});
    return mod;
  });
  config = withMainApplication(config, mod => {
    const line = 'add(com.example.mentraautocapture.pocket.PocketCapturePackage())';
    if (!mod.modResults.contents.includes(line)) {
      const marker = 'PackageList(this).packages.apply {';
      if (!mod.modResults.contents.includes(marker)) throw new Error('Pocket capture: unsupported MainApplication layout');
      mod.modResults.contents = mod.modResults.contents.replace(marker, `${marker}\n          ${line}`);
    }
    return mod;
  });
  config = withAppBuildGradle(config, mod => {
    if (!mod.modResults.contents.includes('// Pocket capture dependencies')) mod.modResults.contents += '\n// Pocket capture dependencies\ndependencies {\n    implementation project(":mentra-bluetooth-sdk")\n    implementation "org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1"\n}\n';
    if (!mod.modResults.contents.includes('// Sync tracked pocket sources')) mod.modResults.contents += '\n// Sync tracked pocket sources\ntasks.register("syncPocketCapture", Copy) {\n    from(new File(rootProject.projectDir.parentFile, "plugins/pocket-capture/android"))\n    include "*.kt", "*.java"\n    into "src/main/java/com/example/mentraautocapture/pocket"\n}\ntasks.named("preBuild").configure { dependsOn("syncPocketCapture") }\n';
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const dest = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/com/example/mentraautocapture/pocket');
    fs.mkdirSync(dest, {recursive: true});
    for (const name of fs.readdirSync(path.join(__dirname, 'pocket-capture/android')).filter(name => /\.(kt|java)$/.test(name))) {
      fs.copyFileSync(path.join(__dirname, 'pocket-capture/android', name), path.join(dest, name));
    }
    return mod;
  }]);
};
