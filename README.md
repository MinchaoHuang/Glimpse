<p align="center">
  <img src="assets/logo/glimpse-icon-1024.png" width="96" alt="Glimpse app icon">
</p>

<h1 align="center">Glimpse</h1>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">中文</a></p>

Glimpse is an Android and iOS app for Mentra Live smart glasses. It asks the glasses for a photo every 30 seconds and keeps the photos that show something new (keyframes). A vision-language model (VLM) running on the phone describes each keyframe, and Glimpse groups a day of keyframes into a short journal. Photos, descriptions and journals stay on the phone.

Glimpse is a research prototype. Pocket mode, which captures with the phone locked, is experimental.

- [What you need](#what-you-need)
- [Install on Android](#install-on-android)
- [Install on iOS](#install-on-ios)
- [Using Glimpse](#using-glimpse)
- [Pocket mode (experimental)](#pocket-mode-experimental)
- [Troubleshooting](#troubleshooting)
- [Privacy](#privacy)
- [Developer notes](#developer-notes)
- [License](#license)

## What you need

- **Mentra Live glasses** running glasses software that matches `@mentra/bluetooth-sdk` 0.1.21-beta.5. Update the glasses with Mentra's instructions before the first connection.
- **A phone**: Android 9 or later, or an iPhone on iOS 15.5 or later. Glimpse talks to the glasses over Bluetooth, so emulators and simulators can't be used.
- **A computer to build the app**:
  - Android: macOS, Windows or Linux with Node.js 22 and Android Studio (for the Android SDK and JDK 17). Set `ANDROID_HOME` to the SDK folder shown in Android Studio › Settings › Android SDK.
  - iOS: a Mac with Node.js 22, Xcode and CocoaPods (`brew install cocoapods`), and an Apple ID.
- **Optional, for descriptions and journals**: a vision model in GGUF format and its matching `mmproj` file. Glimpse has been tested with SmolVLM2-500M (Q8_0, about 550 MB for the pair):
  - [SmolVLM2-500M-Video-Instruct-Q8_0.gguf](https://huggingface.co/ggml-org/SmolVLM2-500M-Video-Instruct-GGUF/resolve/main/SmolVLM2-500M-Video-Instruct-Q8_0.gguf)
  - [mmproj-SmolVLM2-500M-Video-Instruct-Q8_0.gguf](https://huggingface.co/ggml-org/SmolVLM2-500M-Video-Instruct-GGUF/resolve/main/mmproj-SmolVLM2-500M-Video-Instruct-Q8_0.gguf)

Glimpse uses native modules (the Mentra Bluetooth SDK and llama.rn), so Expo Go can't run it. On both platforms you install a build made from this repository. Get the code and its dependencies first:

```bash
git clone https://github.com/MinchaoHuang/Glimpse.git
cd Glimpse
npm install
```

The steps below make release builds. A release build contains the app's JavaScript, so the installed app runs on its own, away from the computer.

## Install on Android

### Option A: install over USB

1. On the phone, turn on **Developer options**: tap *Build number* seven times in Settings › About phone (on Samsung phones it is under About phone › Software information). Then turn on **USB debugging** in Developer options.
2. Connect the phone by USB and accept the *Allow USB debugging* prompt. `adb devices` should list the phone.
3. Build and install:

   ```bash
   npx expo run:android --variant release
   ```

   This generates the `android/` project, builds Glimpse and installs it on the connected phone.

### Option B: build an APK file and copy it to the phone

```bash
npx expo prebuild --platform android
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a   # Windows: gradlew.bat
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`. Send it to the phone by cloud drive, email, Quick Share or `adb install -r`, open it in the Files app, and allow *Install unknown apps* for that source when Android asks.

### Notes

- Release builds are signed with the debug key in `android/app/debug.keystore`, and the package name is `com.example.mentraautocapture`. The APK is for sideloading: it can't be published on Google Play, and it doesn't expire.
- **To update, install the new build over the old one.** Keyframes, journals and imported models are kept. Uninstalling deletes them.

## Install on iOS

Apps you build yourself are installed on an iPhone from a Mac with Xcode. How long the app keeps working depends on your Apple account:

| Apple account | How you install | How long the app works |
| --- | --- | --- |
| Free Apple ID (Personal Team) | From Xcode, with the iPhone connected to the Mac | 7 days, then reinstall from the Mac |
| Apple Developer Program (paid) | From Xcode, or through TestFlight with no computer | 1 year from Xcode; 90 days per TestFlight build |

1. **Choose a bundle ID.** `app.json` sets `ios.bundleIdentifier` to `com.minchaohuang.mentrakeyframes`, which belongs to the maintainer's Apple team. If you sign with your own Apple ID, change it to an ID of your own, such as `com.yourname.glimpse`.
2. **Generate the Xcode project:**

   ```bash
   NODE_ENV=production npx expo prebuild --platform ios --clean
   cd ios && pod install && cd ..
   ```

3. **Set up signing.** Open `ios/Glimpse.xcworkspace` in Xcode. Add your Apple ID in Xcode › Settings › Accounts. Select the **Glimpse** target › **Signing & Capabilities**, tick *Automatically manage signing* and choose your team.
4. **Switch to Release.** Choose Product › Scheme › Edit Scheme…, select **Run** and set *Build Configuration* to **Release**. A Debug build loads its JavaScript from the Metro server on the Mac and won't start without it.
5. **Prepare the iPhone.** Connect it by USB, unlock it and tap *Trust*. On iOS 16 and later, turn on Settings › Privacy & Security › **Developer Mode** and restart when asked. The switch appears after the iPhone has been connected to Xcode once.
6. **Install.** Pick your iPhone as the run destination at the top of the Xcode window and press Run (⌘R). Xcode installs Glimpse and opens it.
7. **Trust the developer (free Apple ID only).** If the iPhone says *Untrusted Developer*, open Settings › General › VPN & Device Management, tap your Apple ID and tap *Trust*.

After this setup, `npx expo run:ios --device --configuration Release` builds and installs from the terminal.

### Notes

- **Free Apple ID:** after 7 days the app stops opening. Connect the iPhone and run Glimpse from Xcode again; your keyframes and journals are kept. `app.json` turns off llama.rn's extended-memory entitlement (`enableEntitlements: false`) because a Personal Team can't use it, so the model has to fit in the default memory an iPhone gives an app.
- **Paid account and TestFlight:** choose Product › Archive, then Distribute App › App Store Connect, and add testers in App Store Connect. Testers install Glimpse from the TestFlight app.
- Installing a new build over the old one keeps your data. Deleting the app from the iPhone deletes its keyframes, journals and imported models.

## Using Glimpse

Glimpse is one scrolling screen of cards: **1 · Connect glasses**, **2 · Auto capture**, **Pocket capture**, **3 · Scene descriptions**, **4 · Daily journal**, **5 · Data management**, and **Recent keyframes** at the bottom.

### Language

Glimpse starts in English. Tap **中文** at the top of the screen to switch to Chinese, or **English** to switch back; the choice is saved. The language applies to the interface, messages, dates, and to new descriptions and journals. Switching doesn't stop capture or reload the model. A journal saved in the other language is shown as a labelled preview; tap **Generate and save journal** again to save it in the current language. System permission prompts and the file picker follow the phone's system language.

### Before you start

- Charge the glasses and turn them on.
- Disconnect the glasses from any other phone or app, such as Mentra's own app. Glimpse can't find glasses that are connected elsewhere.

### 1 · Connect glasses

1. Keep the glasses next to the phone and tap **Scan for Mentra Live**.
2. Allow the permissions the first time. Android asks for location and *Nearby devices*. iOS asks for Bluetooth, and for *Local Network* when capture starts. Keep the app open while it scans (about 10 seconds).
3. Tap your glasses in the list. When the card shows **Mentra Live is ready** and the glasses battery level, you're connected.
4. Optional: to send photos over Wi-Fi, enter a network name and password and tap **Connect glasses to Wi-Fi**, then keep the phone on the same network. Photos transfer fastest over shared Wi-Fi. Without it they come over Bluetooth, which takes a few seconds per photo.

### 2 · Auto capture

1. Tap **Start auto capture**. Glimpse asks the glasses for a photo every 30 seconds.
2. Each photo is checked when it arrives. Sharp photos that differ from the last keyframe are kept; blurry and repeated photos are deleted. The counters show **Received**, **Kept**, **Discarded** and **Errors**.
3. Tap **Stop capture** when you're done. Glimpse finishes the current photo, then stops.

Keep the app open with the screen on: auto capture stops when the phone locks or you switch to another app. To capture with the phone in your pocket, use [pocket mode](#pocket-mode-experimental).

Two switches on this card:

- **Attach phone GPS to new photos** saves the phone's location with each new photo. Photos are still captured if you deny location access.
- **Force BLE transfer (testing)** sends every photo over Bluetooth.

30 seconds is a target. Each cycle waits until the photo has arrived and been checked, so a slow transfer makes the gap longer. The card shows how long the last cycle took.

### 3 · Scene descriptions (optional)

A VLM on the phone writes a short record for each keyframe: a place and an activity, each chosen from a fixed list, up to five objects, and whether people are visible. Capture works without a model; keyframes wait until one is loaded.

1. Copy the model `.gguf` file and its `mmproj` `.gguf` file to the phone. On an iPhone, AirDrop them or save them to the Files app. On Android, put them in Downloads.
2. Tap **Select model GGUF** and pick the model file, then tap **Select mmproj** and pick the matching mmproj file. Glimpse copies both into its own storage, so the phone needs free space for the copies. The pair is remembered after restarts.
3. Tap **Load local VLM**. Loading can take tens of seconds.
4. With **Auto-describe saved photos** on, new keyframes are described as they're saved. **Describe / retry (N)** describes keyframes that are waiting or failed, and **Pause descriptions** stops.

Other controls:

- **GPU acceleration (reload model)** is on by default on iPhone and off on Android. It takes effect the next time you load the model.
- **VLM filtering (extra inference)** asks the model to double-check each candidate keyframe. Each capture cycle gets slower.
- **Unload model** frees the phone's memory.

Small models can get activities, people and objects wrong. Check the descriptions against the photos.

### 4 · Daily journal

The journal needs a loaded model and described keyframes for the day.

1. Enter the date as `YYYY-MM-DD`. It starts at today, in the phone's time zone.
2. Tap **Generate and save journal**. Glimpse groups neighbouring similar scenes into events, writes a short summary for each, and saves the journal. **Cancel generation** stops without saving.
3. The **Day overview** is at the top. Each event shows its time range and up to 3 representative photos; tap **View all N source photos** to see the rest.

An event's time range covers the photos in it; it doesn't mean the activity went on without a break.

### Recent keyframes

The list at the bottom shows saved keyframes, newest first. Tap a photo to see it full size with its time, GPS and description. **Show more photos** loads older ones.

To delete photos, tap **Select photos**, tick the ones you want (**Select all** includes photos not shown yet), and tap **Delete selected**. This also deletes their descriptions and any saved journal that uses them, and it can't be undone.

### 5 · Data management

- **Export JSON** exports descriptions, GPS and the current journal. Android asks for a folder; iPhone opens the share sheet.
- **Export photos + JSON** (Android only) also copies the photos into the folder.

Glimpse stops saving new keyframes at 10,000 photos or when less than 256 MB of storage is free. Export and delete old photos to make room.

## Pocket mode (experimental)

Pocket mode keeps capturing with the phone locked in your pocket. You start and stop it with the action button on the glasses. GPS and the model are off in pocket mode.

1. Connect the glasses and wait for **Mentra Live is ready**. Stop auto capture and pause descriptions.
2. In the **Pocket capture** card, tap **Enable pocket mode**.
   - **Android:** allow notifications. Glimpse runs a background service with a notification. A loaded model is unloaded; the model files stay selected.
   - **iPhone:** allow location access *While Using the App*. Glimpse keeps itself running with low-accuracy location, shown as the arrow in the status bar. Locations are not saved.
3. The first time, short-press the glasses action button once to bind it. This press takes no photo.
4. When the card reads **Ready. Short press to start**, short-press the button. The phone vibrates once and capture starts.
5. Lock the phone and put it away. Short-press again to stop (the phone vibrates twice), and again to restart. Presses less than 1.2 seconds apart are ignored.
6. When you're done, tap **Exit pocket mode** (on Android it is also in the notification). Glimpse tries to restore the glasses' usual button behaviour.
7. **Android only:** tap **Process pocket photos**. Android saves raw photos during capture and filters them in this step, deleting each raw photo once it has been checked. On iPhone, photos are filtered as they arrive.

Then load the model to describe the new keyframes and generate a journal.

Limits:

- A run stops after 12 hours. Pocket mode exits after 2 hours without capturing, so a forgotten session doesn't keep draining the battery.
- Swiping the app away or losing the glasses connection ends pocket mode. On iPhone, turning off location access also ends it.
- Android holds at most 2,000 raw photos or 1 GB waiting to be processed, and stops when less than 512 MB of storage is free.
- The glasses battery runs out first. In a 42-minute iPhone test over Bluetooth, the glasses used about 44% of their battery per hour (about 2 hours from full) and the phone used under 5%.
- Some Android phone makers' power-saving features can still stop the service.

If pocket mode stops with a fault on Android, power the glasses off and on, reconnect if needed, then tap **Reset pocket fault**.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Scan finds no glasses | Check that the glasses are on, close to the phone, and disconnected from other phones and apps. Allow the permissions in the phone's Settings, then scan again. |
| **Capture error: restart app** | A call to the glasses timed out. Close Glimpse fully, open it again and reconnect. |
| *Camera request timed out* | Restart the glasses before capturing again. |
| *Vision initialization failed* when loading a model | The model and mmproj files aren't a matching pair. Select the mmproj made for that model. |
| A description failed | Tap **Describe / retry**. |
| The iPhone app won't open | With a free Apple ID the app expires after 7 days. Run it from Xcode again. |
| *Install the updated … build to use pocket mode* | The installed build predates pocket mode. Build and install again. |
| Photos arrive slowly | Put the glasses and the phone on the same Wi-Fi network. |

## Privacy

- Photos, descriptions, GPS and journals stay on the phone. Glimpse uses no server, and the model runs on the phone.
- The Mentra SDK's anonymous usage analytics are turned off in `app.json`.
- Exports go only to the folder or app you choose.

## Developer notes

### Architecture

```text
Mentra Live camera
      │ requestPhoto (best-effort every 30s)
      ▼
MentraPhotoReceiver on phone
      │ local JPEG
      ▼
visual novelty + blur gate ── reject ──> delete
      │ candidate
      ▼
optional llama.rn VLM ─────── reject ──> delete
      │ keep
      ▼
Documents/mentra-keyframes + index.json
      │ independent local VLM description worker
      ▼
structured scene record + optional phone GPS
      │ local event grouping + compact per-event summaries
      ▼
journal draft + evidence photos → JSON/photo export
```

"One photo every 30 seconds" is a target sampling interval, with no hard real-time guarantee. Each cycle waits for the photo to be taken, transferred, filtered and saved; descriptions run in their own queue. With the optional VLM filter on, each cycle also waits for that inference. If one cycle takes longer than 30 seconds, the next starts right away, and requests never overlap. Transfer is fastest when the glasses and the phone are on the same reachable Wi-Fi network. When the direct transfer fails, the SDK can fall back to BLE at lower throughput.

### What is implemented

- Mentra Bluetooth SDK scanning, connection, and direct photo transfer from the glasses to the phone.
- A 30-second target interval for both auto capture and pocket mode, with serial backpressure: camera requests never overlap.
- 32×24 grayscale and histogram change detection plus a blur filter.
- An optional `llama.rn` local VLM second-pass filter (off by default). Without a VLM, Glimpse uses the lightweight visual filter.
- Keyframes are saved first and described by a separate worker. Pending and failed states are persisted, so older photos can be described or retried later. Structured descriptions return `place` and `activity` from fixed lists and up to five `objects`; `peopleVisible` is derived from the objects. The prompt and the lists are in `src/core/sceneRecord.ts`. Descriptions saved by the first version still load.
- Optional foreground GPS, matched to the time of each photo request. Missing, stale and inaccurate fixes are marked.
- A local event-level journal: neighbouring similar scenes are merged, 1–3 representative photos are chosen, and all linked photos can be expanded. The model writes only the summaries; the code manages times and photo links.
- Model and mmproj files are imported into the app's persistent folder, and the selection is restored after a restart.
- Keyframes are kept permanently under the app's Documents folder. Non-keyframes from auto capture are deleted immediately.
- Android: JSON and photo-folder export, deletion, storage limits, version-specific permission requests, glasses Wi-Fi setup, and a forced-BLE switch for testing.
- The language setting (English / 中文) changes the interface, in-app messages, dates and new journals without restarting capture or reloading the model. English strings in the code are the source; Chinese translations are in `src/i18n/zh.ts`.

### Keyframe filter parameters

The parameters are in `src/core/captureConfig.ts`: the capture interval `CAPTURE_INTERVAL_MS` and the filter settings `PIPELINE_OPTIONS`, shared by auto capture and pocket import.

- `noveltyThreshold: 0.18`: higher keeps fewer photos.
- `minimumSharpness: 0.002`: the blur threshold.
- `maxGapMs: 120000`: more than 2 minutes after the last keyframe, the next photo that passes the sharpness check is kept. Blurry photos are never forced in. This value must be several times the capture interval, or every sharp photo is forced in and de-duplication stops working. It must also stay below the journal's 5-minute event gap, or a long still scene is split into several events. `captureConfig.test.ts` in `npm test` checks both, and checks that pocket mode's native interval matches auto capture.

### Journal grouping

The event journal merges neighbouring observations by time, scene, objects and GPS when available; the model no longer lists photo numbers one by one. A run of scene changes starts new events; a short glance away that returns to the same scene can be merged; gaps of more than 5 minutes are never bridged. For each event the model gets only a short aggregated observation, with up to 3 representative photos; all linked photos can be expanded. Placeholder descriptions are left out of the text. If the model doesn't return a valid summary in the selected language, Glimpse uses an "Observation summary" fallback. Cancelling saves nothing. The day overview is built from the observations without another model call.

These grouping thresholds are prototype heuristics and have not been validated for event recall. Times show the span covered by the record, and a well-formed output doesn't guarantee correct content. v2 journals keep every source reference, so deleting a non-representative source photo also deletes the journals that use it. Older v1 journals can still be read.

### Android pocket mode internals

Pocket mode needs a native build that includes the pocket service; a JS-only update of an older APK is not enough. The native code is in `plugins/pocket-capture/android/`. The Expo plugin `plugins/withPocketCapture.js` registers the service and the bridge, and Gradle's `preBuild` syncs these sources into the generated Android project (`npm run sync:pocket-native` does the same by hand).

- Raw photos and their metadata go to a separate `files/mentra-pocket-inbox/` folder, so they are never written at the same time as the JS keyframe index. When a photo matching a request arrives, the file is committed first, then the SDK's final status is awaited. An uncertain final status never triggers an automatic retake.
- The 12-hour run limit and the 2-hour idle limit are defined in `PocketPolicy.java`, and the wake lock is renewed to match. 12 hours is a safety ceiling; normally battery, heat or disconnection ends a run first.
- When the phone has no usable local network address, transfer uses BLE. Changing networks, disconnection, storage errors or a camera timeout can stop the service.
- There is no automatic reconnection, and capture doesn't resume after a reboot or after the process is killed. An abnormal exit leaves a fault flag. Reset restores the old button mode first, then releases the lock.
- Stopping waits for the current photo to finish without restarting the camera. Processing pocket photos uses the same sharpness and change filter; a raw photo is deleted only after its keyframe is saved. Moving the app to the background pauses processing, and processing again resumes without saving any photo twice.
- Native status logs: `adb logcat -v time -s PocketCapture`.

### iOS pocket mode internals

iOS has no foreground service like Android's and suspends an app within seconds of locking. iOS pocket mode uses **background location keep-alive** instead: while it is on, the app runs continuous location updates at the lowest (kilometre-level) accuracy, so iOS doesn't suspend it, and the existing JS capture loop, the Bluetooth connection and the photo receiver keep working with the phone locked. The location results are neither used nor saved.

- The native part is the iOS-only Expo local module in `modules/pocket-keep-alive/`. It handles the location keep-alive, reads the phone's battery and thermal state, looks up the phone's current Wi-Fi address, and appends to the run log. `app.json` turns on `UIBackgroundModes: location, bluetooth-central`. After changing it, run `npx expo prebuild --platform ios` and `pod install`, then build again.
- The button rules, the 12-hour and 2-hour limits and the stop reasons match Android: `src/core/pocketPolicy.ts` is the TypeScript version of `PocketPolicy.java`, and a test checks that their constants match. The logic is in `src/hooks/useIosPocket.ts`.
- Photos are filtered and saved as keyframes as soon as they arrive, and the Received / Kept / Discarded counts on card 2 update live.
- The upload address is recomputed for each photo from the current network (`src/core/photoRoute.ts`). When the phone has Wi-Fi or a personal hotspot, that address is used. With forced BLE, or when the phone has no Wi-Fi, it uses `127.0.0.1`, and the SDK's Bluetooth relay on the phone hands the photo to the local receiver. Leaving Wi-Fi mid-run therefore doesn't break uploads. The phone needs some network address (Wi-Fi or cellular) at the moment capture starts; in airplane mode the photo receiver can't start.
- If long gaps appear after locking, raise the location accuracy in `PocketKeepAliveModule.swift` and test again.

### Endurance tests and run logs

Each pocket run writes a `.jsonl` log. Every photo gets a line as it arrives (request and arrival times, photo size, transfer mode, phone battery, temperature and thermal level, glasses battery), and the last line records the stop reason and duration. Data written before a crash or a dead battery is kept. On iOS the log also has `platform: "ios"` and each photo's `kept` and `reason`; iOS reports only the thermal level, with no phone temperature. The log records the requested transfer mode and the transfer time; the SDK's receipt doesn't say whether Wi-Fi or the BLE fallback was actually used.

Android logs are in `Android/data/com.example.mentraautocapture/files/pocket-runs/`. With the phone (or an unlocked iPhone) connected:

```bash
npm run pull:pocket-runs                              # Android → pocket-runs/ (git-ignored)
npm run pull:pocket-runs:ios                          # iPhone → pocket-runs/; set IOS_DEVICE=<name or UDID> if several are connected
npm run summarize:pocket-run -- pocket-runs/*.jsonl   # duration, stop reason, photo count, real interval, transfer time, battery per hour, peak temperature
```

Test order on a real device:

1. A 1–2 minute run: bind, short-press to start, lock, short-press to stop. Check that the count rises, and that the photos can be processed and viewed after exiting.
2. On iPhone, a 30-minute locked run: the interval and long gaps in `summarize` should stay near 30 seconds, showing that iOS didn't suspend the app.
3. A long run: charge the glasses and phone fully, unplug USB (charging hides the power draw), start, lock, and let it run until it stops by itself.
4. Wi-Fi and forced BLE separately; disconnecting the glasses; pressing stop mid-transfer; enabling again after exiting; recovery after the system kills the app. After a camera timeout, restart the glasses before testing again.

JVM and TypeScript tests can't replace this real-device check.

### Development builds

```bash
npx expo prebuild
npx expo run:ios       # or: npx expo run:android
```

Debug builds load their JavaScript from Metro on the computer and won't start away from it.

### Command-line release builds

Android APK:

```bash
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
cp app/build/outputs/apk/release/app-release.apk ../dist/MentraKeyframes-release.apk
```

iOS:

```bash
NODE_ENV=production npx expo prebuild --platform ios --clean   # works with a Personal Team; no extended-memory entitlement
cd ios && pod install
# Signed (sign in under Xcode › Settings › Accounts first):
xcodebuild -workspace Glimpse.xcworkspace -scheme Glimpse \
  -configuration Release -destination 'generic/platform=iOS' \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=<your Team ID> CODE_SIGN_STYLE=Automatic IPHONEOS_DEPLOYMENT_TARGET=15.5 build
# Compile check only (unsigned; can't be installed):
xcodebuild -workspace Glimpse.xcworkspace -scheme Glimpse \
  -configuration Release -destination 'generic/platform=iOS' \
  IPHONEOS_DEPLOYMENT_TARGET=15.5 CODE_SIGNING_ALLOWED=NO build
```

### Local VLM settings

Any llama.cpp-supported quantized vision model in GGUF works if it has a strictly matching `mmproj` GGUF and fits in the phone's memory; check compatibility with the current llama.rn first. Android uses CPU inference by default; GPU can be switched on and the model reloaded, but needs real-device testing.

Model paths can also be set at build time:

```bash
EXPO_PUBLIC_VLM_MODEL_URI=file:///path/in/app/model.gguf \
EXPO_PUBLIC_VLM_MMPROJ_URI=file:///path/in/app/mmproj.gguf \
npx expo run:ios
```

The files must be at a local URI the phone can reach; paths on the computer don't work on a real phone.

### Tests

```bash
npm run typecheck
npm test
npm run test:pocket-native
npx expo config --type public
```

Bluetooth, the camera, the phone receiver and the on-device VLM need final checks on a real phone. Simulators don't represent the real BLE path.

### Power and open questions

- Keeping the camera light on, frequent photos, Wi-Fi/BLE transfer and the VLM all use significant power and heat the devices.
- Auto capture runs only in the foreground. Pocket raw photos have the limits listed above.
- All-day background capture, automatic recovery, the filter's event recall and the model's factual accuracy have not been validated yet.

### References

- [Mentra Bluetooth SDK Quickstart](https://docs.mentraglass.com/bluetooth-sdk/quickstart)
- [Mentra React Native / Expo setup](https://docs.mentraglass.com/bluetooth-sdk/react-native-expo)
- [Mentra camera and direct-phone capture](https://docs.mentraglass.com/bluetooth-sdk/camera-streaming)
- [llama.rn multimodal usage](https://github.com/mybigday/llama.rn#multimodal-vision--audio)

To use Mentra's 3.1 beta SDK, replace the dependency and update the glasses software together; changing the npm version alone is not enough. The Android 16 KB page-size plugin follows the same setting in Mentra's official Starter Kit. The app icon sources are in `assets/logo/`.

## License

Glimpse is released under the [MIT License](LICENSE).
