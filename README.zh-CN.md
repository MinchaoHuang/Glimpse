<p align="center">
  <img src="assets/logo/glimpse-icon-1024.png" width="96" alt="Glimpse 应用图标">
</p>

<h1 align="center">Glimpse</h1>

<p align="center"><a href="README.md">English</a> · <b>中文</b></p>

Glimpse 是面向 Mentra Live 智能眼镜的 Android / iOS 应用。它每 30 秒请求眼镜拍一张照片，保留画面有新内容的照片（关键帧），用手机本地运行的视觉语言模型（VLM）为每张关键帧生成描述，再把一天的关键帧整理成简短的生活日志。照片、描述和日志都只保存在手机上。

Glimpse 是研究原型。口袋模式（锁屏后继续采集）是试验功能。

- [准备](#准备)
- [安装到 Android](#安装到-android)
- [安装到 iOS](#安装到-ios)
- [使用方法](#使用方法)
- [口袋模式（试验功能）](#口袋模式试验功能)
- [常见问题](#常见问题)
- [隐私](#隐私)
- [开发说明](#开发说明)
- [许可证](#许可证)

## 准备

- **Mentra Live 眼镜**，眼镜软件版本须与 `@mentra/bluetooth-sdk` 0.1.21-beta.5 匹配。首次连接前请按 Mentra 的说明更新眼镜软件。
- **手机**：Android 9 及以上，或 iOS 15.5 及以上的 iPhone。Glimpse 通过蓝牙连接眼镜，必须使用真机，模拟器无法连接。
- **用于编译的电脑**：
  - Android：macOS、Windows 或 Linux，安装 Node.js 22 和 Android Studio（提供 Android SDK 和 JDK 17）。把 `ANDROID_HOME` 设为 Android Studio › Settings › Android SDK 中显示的 SDK 目录。
  - iOS：一台 Mac，安装 Node.js 22、Xcode 和 CocoaPods（`brew install cocoapods`），并准备一个 Apple ID。
- **可选（用于描述和日志）**：一个 GGUF 格式的视觉模型及与之配套的 `mmproj` 文件。已测试 SmolVLM2-500M（Q8_0，两个文件合计约 550 MB）：
  - [SmolVLM2-500M-Video-Instruct-Q8_0.gguf](https://huggingface.co/ggml-org/SmolVLM2-500M-Video-Instruct-GGUF/resolve/main/SmolVLM2-500M-Video-Instruct-Q8_0.gguf)
  - [mmproj-SmolVLM2-500M-Video-Instruct-Q8_0.gguf](https://huggingface.co/ggml-org/SmolVLM2-500M-Video-Instruct-GGUF/resolve/main/mmproj-SmolVLM2-500M-Video-Instruct-Q8_0.gguf)

Glimpse 使用原生模块（Mentra 蓝牙 SDK 和 llama.rn），Expo Go 无法运行。两个平台都要安装用本仓库编译出的安装包。先获取代码并安装依赖：

```bash
git clone https://github.com/MinchaoHuang/Glimpse.git
cd Glimpse
npm install
```

以下步骤编译的是 Release 包。Release 包内含应用的 JS 代码，安装后可脱离电脑独立运行。

## 安装到 Android

### 方式 A：通过 USB 直接安装

1. 在手机上打开**开发者选项**：在“设置 › 关于手机”中连续点击“版本号”7 次（三星手机在“关于手机 › 软件信息”中）。然后在开发者选项中打开 **USB 调试**。
2. 用数据线连接手机，在手机上允许 USB 调试。`adb devices` 应能列出这台手机。
3. 编译并安装：

   ```bash
   npx expo run:android --variant release
   ```

   该命令会生成 `android/` 工程、编译 Glimpse 并安装到已连接的手机上。

### 方式 B：编译 APK 文件，再传到手机

```bash
npx expo prebuild --platform android
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a   # Windows 下用 gradlew.bat
```

APK 位于 `android/app/build/outputs/apk/release/app-release.apk`。通过网盘、邮件、Quick Share 或 `adb install -r` 传到手机，在“文件”中点开安装；系统询问时，允许该来源“安装未知应用”。

### 说明

- Release 包使用 `android/app/debug.keystore` 中的调试证书签名，包名为 `com.example.mentraautocapture`。这是侧载安装包，不能上架 Google Play，安装后不会过期。
- **更新时直接覆盖安装新版本。** 关键帧、日志和已导入的模型都会保留。卸载会清空这些数据。

## 安装到 iOS

自己编译的 iOS 应用要通过装有 Xcode 的 Mac 安装到 iPhone。应用能用多久取决于 Apple 账号类型：

| Apple 账号 | 安装方式 | 有效期 |
| --- | --- | --- |
| 免费 Apple ID（个人团队） | 从 Xcode 安装，iPhone 需连接 Mac | 7 天，到期后从 Mac 重新安装 |
| 付费 Apple Developer Program | 从 Xcode 安装，或通过 TestFlight 安装（无需电脑） | Xcode 安装 1 年；每个 TestFlight 版本 90 天 |

1. **确定 bundle ID。** `app.json` 中的 `ios.bundleIdentifier` 是 `com.minchaohuang.mentrakeyframes`，已注册在维护者的 Apple 团队下。用自己的 Apple ID 签名时，请改成自己的 ID，例如 `com.yourname.glimpse`。
2. **生成 Xcode 工程：**

   ```bash
   NODE_ENV=production npx expo prebuild --platform ios --clean
   cd ios && pod install && cd ..
   ```

3. **配置签名。** 用 Xcode 打开 `ios/Glimpse.xcworkspace`。在 Xcode › Settings › Accounts 中登录 Apple ID。选中 **Glimpse** target › **Signing & Capabilities**，勾选 *Automatically manage signing* 并选择你的团队。
4. **切换到 Release。** 选择 Product › Scheme › Edit Scheme…，在 **Run** 中把 *Build Configuration* 设为 **Release**。Debug 包要从 Mac 上的 Metro 加载 JS，离开电脑无法启动。
5. **准备 iPhone。** 用数据线连接 Mac，解锁手机并点“信任”。iOS 16 及以上需打开“设置 › 隐私与安全性 › **开发者模式**”，按提示重启。iPhone 连过一次 Xcode 后才会出现这个开关。
6. **安装。** 在 Xcode 窗口顶部选择你的 iPhone 作为运行目标，点 Run（⌘R）。Xcode 会安装并打开 Glimpse。
7. **信任开发者（仅免费 Apple ID）。** 如果 iPhone 提示“未受信任的开发者”，打开“设置 › 通用 › VPN 与设备管理”，点你的 Apple ID，再点“信任”。

完成以上设置后，也可以在终端用 `npx expo run:ios --device --configuration Release` 编译并安装。

### 说明

- **免费 Apple ID：** 7 天后应用无法打开。连接 iPhone，从 Xcode 再运行一次即可，关键帧和日志都会保留。个人团队不支持 llama.rn 的扩展内存权限，`app.json` 已将其关闭（`enableEntitlements: false`），因此模型需要适应 iPhone 给应用的默认内存上限。
- **付费账号与 TestFlight：** 选择 Product › Archive，再点 Distribute App › App Store Connect，然后在 App Store Connect 中添加测试员。测试员在 TestFlight 应用中安装 Glimpse。
- 覆盖安装新版本会保留数据。从 iPhone 上删除应用会清空关键帧、日志和已导入的模型。

## 使用方法

Glimpse 只有一个可滚动的页面，从上到下依次是：**1 · 连接眼镜**、**2 · 自动采集**、**口袋采集**、**3 · 结构化描述**、**4 · 生活日志**、**5 · 数据管理**，最下方是**最近关键帧**。

### 语言

应用默认英文。点屏幕顶部的 **中文** 切换到中文，点 **English** 切回英文，选择会被记住。下文的按钮名称以中文界面为准。语言设置作用于界面、应用内提示、日期显示，以及新生成的描述和日志；切换不会中断采集或重新加载模型。查看用另一种语言保存的日志时，会显示一份明确标注的预览；再点一次 **生成并保存当日日志** 即可保存当前语言的版本。系统权限弹窗和系统文件选择器仍跟随手机系统语言。

### 开始前

- 给眼镜充电并开机。
- 让眼镜断开其他手机或应用（例如 Mentra 自己的 App）的连接。眼镜被其他设备连接时，Glimpse 扫描不到。

### 1 · 连接眼镜

1. 把眼镜放在手机旁边，点 **扫描 Mentra Live**。
2. 首次使用时允许权限：Android 会请求定位和“附近设备”权限；iOS 会请求蓝牙权限，开始采集时还会请求“本地网络”权限。扫描约需 10 秒，期间请保持应用在前台。
3. 在列表中点你的眼镜。卡片显示 **Mentra Live 已就绪** 和眼镜电量，即表示连接成功。
4. 可选：要用 Wi-Fi 传照片，填入网络名称和密码，点 **让眼镜连接 Wi-Fi**，并让手机连在同一网络上。眼镜与手机在同一 Wi-Fi 时传输最快；否则照片经蓝牙传输，每张需要几秒。

### 2 · 自动采集

1. 点 **开始自动采集**。Glimpse 每 30 秒请求眼镜拍一张照片。
2. 每张照片到达后立即检查：清晰且与上一张关键帧有明显差异的照片会保留，模糊或重复的照片会删除。计数显示 **已收到**、**已保留**、**已丢弃** 和 **错误**。
3. 结束时点 **停止采集**。Glimpse 会处理完当前这张照片再停止。

自动采集期间请保持应用在前台、屏幕常亮；锁屏或切换到其他应用会停止采集。要把手机放进口袋采集，请使用[口袋模式](#口袋模式试验功能)。

卡片上的两个开关：

- **为新照片记录手机 GPS**：为每张新照片记录手机位置。拒绝定位权限时照片仍会采集，定位标为缺失。
- **强制 BLE 传输（用于联调）**：所有照片都经蓝牙传输。

30 秒是目标间隔。每一轮要等照片传到手机并检查完毕，传输慢时间隔会变长。卡片会显示最近一轮的耗时。

### 3 · 结构化描述（可选）

手机上的 VLM 为每张关键帧生成一条结构化记录：从固定列表中选出的地点和活动、最多五个物品，以及画面中是否有人。没有模型也能采集，关键帧会留待加载模型后再描述。

1. 把模型 `.gguf` 文件和配套的 `mmproj` `.gguf` 文件传到手机上。iPhone 可用 AirDrop 或存到“文件” App；Android 放在“下载”目录即可。
2. 点 **选择模型 GGUF** 选模型文件，再点 **选择 mmproj** 选配套的 mmproj 文件。Glimpse 会把两个文件复制到应用自己的存储空间，手机需要预留相应的空间。重启后会自动恢复这次的选择。
3. 点 **加载本地 VLM**，加载可能需要几十秒。
4. 打开 **自动处理待描述照片** 后，新关键帧保存后会自动描述。**补做 / 重试描述（N）** 处理待描述或描述失败的关键帧，**暂停补做描述** 可随时暂停。

其他选项：

- **GPU 加速（重新加载后生效）**：iPhone 默认开启，Android 默认关闭。下次加载模型时生效。
- **VLM 二次筛选（额外推理）**：让模型再复核一次候选关键帧，每轮采集会变慢。
- **卸载模型，恢复仅采集**：释放手机内存。

小模型可能误判活动、人数和物品，请结合照片核对描述。

### 4 · 生活日志

生成日志需要先加载模型，并且当天的关键帧已完成描述。

1. 按 `YYYY-MM-DD` 格式填写日期，默认是今天（按手机时区）。
2. 点 **生成并保存当日日志**。Glimpse 把相邻的同类场景合并为事件，为每段事件写一段摘要，然后保存日志。点 **取消日志生成** 可中止，不会保存部分结果。
3. 最上方是 **当日概览**。每段事件显示记录时段和最多 3 张代表照片，点 **查看全部 N 张关联照片** 可展开其余照片。

事件的记录时段表示这些照片覆盖的时间范围，不代表活动在这段时间内一直持续。

### 最近关键帧

页面底部按时间倒序列出已保存的关键帧。点照片可查看大图，以及拍摄时间、GPS 和描述。**显示更多照片** 可逐批展开更早的照片。

要删除照片，点 **选择照片**，勾选要删的照片（**全选** 包含尚未展开的照片），再点 **删除所选**。删除会同时清除对应的描述和引用这些照片的已保存日志，且无法撤销。

### 5 · 数据管理

- **导出 JSON**：导出描述、GPS 和当前日志。Android 会让你选择导出目录；iPhone 会打开系统分享面板。
- **导出照片 + JSON**（仅 Android）：同时把照片复制到导出目录。

关键帧达到 10,000 张或手机剩余空间不足 256 MB 时，Glimpse 停止保存新关键帧。导出并删除旧照片即可腾出空间。

## 口袋模式（试验功能）

口袋模式在手机锁屏、放进口袋后继续采集，用眼镜上的动作键开始和停止。口袋模式下不记录 GPS，也不运行模型。

1. 连接眼镜，等待 **Mentra Live 已就绪**。停止自动采集，并暂停补做描述。
2. 在 **口袋采集** 卡片中点 **启用口袋模式**。
   - **Android**：允许通知。Glimpse 会运行带常驻通知的后台服务。已加载的模型会被卸载，模型文件和选择仍保留。
   - **iPhone**：允许定位（“使用 App 期间”）。Glimpse 靠低精度定位保持运行，状态栏会显示定位箭头。位置不会被保存。
3. 首次启用时，短按一次眼镜动作键完成绑定，这一次不拍照。
4. 卡片显示 **已就绪，短按开始采集** 后，短按动作键开始采集，手机振动一次。
5. 锁屏，把手机放进口袋。再次短按停止（手机振动两次），之后可再次短按开始。两次按键间隔小于 1.2 秒时，后一次会被忽略。
6. 用完后点 **退出口袋模式**（Android 也可以在常驻通知中操作）。Glimpse 会尝试恢复眼镜原来的按键行为。
7. **仅 Android**：点 **处理后台照片**。Android 在采集时先保存原图，这一步才做筛选，每张原图检查完后即删除。iPhone 在照片到达时就完成筛选。

之后可加载模型，为新的关键帧补做描述并生成日志。

限制：

- 每次连续采集最多 12 小时。口袋模式连续 2 小时没有采集会自动退出，避免忘记关闭时持续耗电。
- 上滑关闭应用或眼镜断连会结束口袋模式；在 iPhone 上关闭定位权限也会结束。
- Android 最多保存 2,000 张或 1 GB 待处理原图，剩余空间低于 512 MB 时停止。
- 眼镜电量最先耗尽。在一次 42 分钟、经蓝牙传输的 iPhone 测试中，眼镜每小时耗电约 44%（满电约可用 2 小时），手机耗电不到 5%。
- 部分 Android 厂商的省电策略仍可能终止后台服务。

Android 上如果口袋模式因故障停止：先关闭并重启眼镜，需要时重新连接，再点 **重置口袋采集故障**。

## 常见问题

| 问题 | 处理方法 |
| --- | --- |
| 扫描不到眼镜 | 确认眼镜已开机、靠近手机，且已断开其他手机和应用的连接。在系统设置中允许相关权限后重新扫描。 |
| **采集故障：请重启应用** | 对眼镜的调用超时。彻底关闭 Glimpse 后重新打开，再连接眼镜。 |
| 提示相机请求无响应 | 先重启眼镜，再重新采集。 |
| 加载模型时提示“视觉模型初始化失败” | 模型与 mmproj 不配套。请选择该模型对应的 mmproj。 |
| 描述失败 | 点 **补做 / 重试描述**。 |
| iPhone 上的应用打不开 | 免费 Apple ID 签名的应用 7 天后失效，从 Xcode 重新运行即可。 |
| 提示“请安装更新后的……版本以使用口袋模式” | 已安装的版本不含口袋模式，请重新编译安装。 |
| 照片传得慢 | 让眼镜和手机连接同一个 Wi-Fi。 |

## 隐私

- 照片、描述、GPS 和日志只保存在手机上。Glimpse 不使用服务器，模型也在手机本地运行。
- Mentra SDK 的匿名使用分析已在 `app.json` 中关闭。
- 导出的数据只会写入你选择的目录或应用。

## 开发说明

### 架构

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

“每 30 秒一张”是目标采样间隔，没有硬实时保证。每轮要等拍照、传输、筛选和保存完成；描述由独立队列处理。启用 VLM 二次筛选时，每轮还要等待该推理。如果一轮超过 30 秒，下一轮会立刻接续，请求之间不会重叠。眼镜和手机在同一可达 Wi-Fi 网络时传输最快；直传失败时 SDK 可回退到 BLE，但吞吐会下降。

### 已实现

- Mentra 蓝牙 SDK 扫描、连接，以及眼镜到手机的照片直传。
- 普通采集和口袋模式的目标间隔都是 30 秒；使用串行背压，相机请求绝不重叠。
- 32×24 灰度/直方图变化检测和模糊过滤。
- 可选的 `llama.rn` 本地 VLM 二次筛选（默认关闭）；没有 VLM 时自动使用轻量视觉筛选。
- 关键帧先保存，再由独立 worker 描述；待处理/失败状态持久化，支持旧照片补做与重试。结构化描述返回从固定列表中选出的 `place`、`activity` 和最多五个 `objects`；`peopleVisible` 由物品推出。提示词和选项列表在 `src/core/sceneRecord.ts`。旧版本保存的描述仍可读取。
- 可选前台 GPS，按拍照请求时刻关联，标记定位缺失、过旧和精度不足。
- 本地事件级生活日志：合并相邻同类场景，选择 1–3 张代表照片，可展开全部关联照片。模型只写摘要，时间和照片关联由程序管理。
- 模型和 mmproj 导入应用持久目录，重启后自动恢复选择。
- 关键帧永久保存在应用 Documents 下；普通采集的非关键帧立即删除。
- Android：JSON/照片目录导出、删除及容量保护，按系统版本请求权限，眼镜 Wi-Fi 配置，强制 BLE 联调开关。
- 语言设置（English / 中文）切换界面、应用内提示、日期显示和新日志，不重启采集，也不重新加载模型。代码中的英文字符串是源文本，中文翻译在 `src/i18n/zh.ts`。

### 关键帧筛选参数

参数位于 `src/core/captureConfig.ts`：采集间隔 `CAPTURE_INTERVAL_MS` 和筛选参数 `PIPELINE_OPTIONS`，前台采集与口袋导入共用。

- `noveltyThreshold: 0.18`：越高保留越少。
- `minimumSharpness: 0.002`：模糊阈值。
- `maxGapMs: 120000`：距上一张关键帧超过 2 分钟后，保留下一张通过清晰度检查的帧；模糊帧不会被强制保留。它必须是采集间隔的数倍，否则每张清晰帧都会被强制保留、去重失效；也必须小于日志的 5 分钟事件间隔，否则长时间的静止场景会被拆成多个事件。`npm test` 中的 `captureConfig.test.ts` 会检查这两点，并核对口袋模式的原生间隔与前台一致。

### 日志分段

事件日志按时间、场景、物品及可用的 GPS 合并相邻观察，模型无需逐张列出照片编号。连续的场景变化会分段，短暂转头后回到原场景可合并；超过 5 分钟的记录空白不跨越。每段只向模型提供简短的聚合观察，代表照片最多 3 张，全部关联照片可展开。占位描述不写入正文。模型未返回所选语言的有效摘要时，使用“按观察整理”的回退摘要；取消操作不保存部分日志。当日概览由观察直接整理，不额外调用模型。

这些分段阈值是原型启发式，尚未验证事件召回率。时间只表示记录覆盖范围；输出格式正确不保证描述内容正确。v2 日志保留全部事件来源引用，删除非代表来源照片也会删除关联日志；仍可读取旧的 v1 日志。

### Android 口袋模式实现

口袋模式需要包含原生服务的新安装包，不能只热更新旧 APK 的 JS。原生实现位于 `plugins/pocket-capture/android/`。Expo 插件 `plugins/withPocketCapture.js` 注册服务与桥接，Gradle 的 `preBuild` 会把这些源文件同步到生成的 Android 工程（也可手动运行 `npm run sync:pocket-native`）。

- 原始照片与元数据保存在独立的 `files/mentra-pocket-inbox/`，不会与 JS 关键帧索引并发写入。收到匹配请求的照片后先提交文件，再等 SDK 终态；不确定的终态不会自动重拍。
- 12 小时单次上限和 2 小时空闲上限定义在 `PocketPolicy.java`，唤醒锁会随之续期。12 小时是安全上限，正常情况下电量、发热或断连会先结束采集。
- 手机没有可用的局域网地址时使用 BLE。更换网络、断连、存储错误或相机超时都可能使服务停止。
- 不自动重连，重启或进程被回收后不自动恢复采集。异常退出会保留故障标记；重置时先恢复旧的按键模式，再解除锁定。
- 停止时会等当前照片收尾，不再重新启动相机。处理后台照片时使用相同的清晰度/变化筛选，关键帧保存后才删除对应原图。切到后台会暂停处理，重新处理可续接，不会重复保存已入库的照片。
- 原生状态日志：`adb logcat -v time -s PocketCapture`。

### iOS 口袋模式实现

iOS 没有 Android 那样的前台服务，锁屏后几秒内就会挂起应用。iOS 口袋模式改用**后台定位保活**：启用时开始最低精度（公里级）的持续定位，iOS 因此不会挂起应用，原有的 JS 采集循环、蓝牙连接和手机上的照片接收服务在锁屏后继续工作。定位结果不使用、不保存。

- 原生部分是 `modules/pocket-keep-alive/`（仅 iOS 的 Expo 本地模块），负责定位保活、读取手机电量和温控等级、查询手机当前 Wi-Fi 地址、追加写入运行日志。`app.json` 打开了 `UIBackgroundModes: location, bluetooth-central`。改动后需要运行 `npx expo prebuild --platform ios` 和 `pod install`，再重新编译。
- 按键规则、12 小时 / 2 小时上限和停止原因与 Android 相同：`src/core/pocketPolicy.ts` 是 `PocketPolicy.java` 的 TypeScript 版本，测试会检查两边常量一致。逻辑在 `src/hooks/useIosPocket.ts`。
- 照片到达后立即做关键帧筛选并保存，第 2 张卡片的已收到 / 已保留 / 已丢弃计数会实时更新。
- 每张照片的上传地址按当时的网络重新计算（`src/core/photoRoute.ts`）：手机有 Wi-Fi 或个人热点时使用该地址；强制 BLE 或手机没有 Wi-Fi 时使用 `127.0.0.1`，由手机上的 SDK 蓝牙中转把照片交给本机接收服务。因此途中离开 Wi-Fi 不会导致上传失败。开始采集那一刻手机必须有任意网络地址（Wi-Fi 或蜂窝数据），飞行模式下照片接收服务无法启动。
- 如果锁屏后出现大段空档，把 `PocketKeepAliveModule.swift` 里的定位精度调高后重测。

### 续航测试与运行日志

每次口袋采集都会生成一个 `.jsonl` 运行日志：每张照片到达时立即写入一行（请求和到达时间、照片大小、传输方式、手机电量/温度/温控等级、眼镜电量），最后一行记录停止原因和时长。崩溃或没电时，已写入的数据仍在。iOS 日志额外包含 `platform: "ios"` 以及每张照片的 `kept` 和 `reason`；iOS 不提供手机温度，只有温控等级。日志记录请求的传输方式和传输耗时；SDK 的回执不含实际走 Wi-Fi 还是 BLE 回退的信息。

Android 日志位于 `Android/data/com.example.mentraautocapture/files/pocket-runs/`。手机（或已解锁的 iPhone）连接电脑后：

```bash
npm run pull:pocket-runs                              # Android → 项目根目录的 pocket-runs/（已在 .gitignore 中）
npm run pull:pocket-runs:ios                          # iPhone → pocket-runs/；连着多台 iPhone 时设 IOS_DEVICE=<名称或 UDID>
npm run summarize:pocket-run -- pocket-runs/*.jsonl   # 时长、停止原因、照片数、实际间隔、传输耗时、每小时电量消耗、最高温度
```

真机验收顺序：

1. 先测 1–2 分钟：绑定、短按开始、锁屏、短按停止，确认计数增加，退出后可处理并查看照片。
2. iPhone 上锁屏跑 30 分钟：`summarize` 中的 interval 和 long gaps 应一直接近 30 秒，说明 iOS 没有在锁屏后挂起应用。
3. 长时间测试：眼镜和手机充满电，断开 USB（充电会掩盖功耗），开始后锁屏，一直跑到它自己停下。
4. 分别测试 Wi-Fi 和强制 BLE，以及断开眼镜、传输中按停止、退出后再次启用、应用被系统终止后恢复。发生相机超时后，必须先重启眼镜再复测。

JVM/TypeScript 测试不能代替这一真机验收。

### 开发调试包

```bash
npx expo prebuild
npx expo run:ios       # 或：npx expo run:android
```

调试包运行时要从电脑上的 Metro 加载 JS，手机离开电脑就无法启动。

### 命令行编译 Release 包

Android APK：

```bash
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
cp app/build/outputs/apk/release/app-release.apk ../dist/MentraKeyframes-release.apk
```

iOS：

```bash
NODE_ENV=production npx expo prebuild --platform ios --clean   # 当前配置兼容个人团队，不启用扩展内存权限
cd ios && pod install
# 已签名（需先在 Xcode › Settings › Accounts 登录 Apple ID）：
xcodebuild -workspace Glimpse.xcworkspace -scheme Glimpse \
  -configuration Release -destination 'generic/platform=iOS' \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=<你的 Team ID> CODE_SIGN_STYLE=Automatic IPHONEOS_DEPLOYMENT_TARGET=15.5 build
# 仅验证能编译（不签名，不能直接安装）：
xcodebuild -workspace Glimpse.xcworkspace -scheme Glimpse \
  -configuration Release -destination 'generic/platform=iOS' \
  IPHONEOS_DEPLOYMENT_TARGET=15.5 CODE_SIGNING_ALLOWED=NO build
```

### 本地 VLM 配置

可使用任何 llama.cpp 支持的量化视觉模型 GGUF，前提是有与它严格配套的 `mmproj` GGUF，且能放进手机内存；请先验证它与当前 llama.rn 的兼容性。Android 默认 CPU 推理；可切换 GPU 后重新加载，但需要真机验证。

也可以在编译环境中指定模型路径：

```bash
EXPO_PUBLIC_VLM_MODEL_URI=file:///path/in/app/model.gguf \
EXPO_PUBLIC_VLM_MMPROJ_URI=file:///path/in/app/mmproj.gguf \
npx expo run:ios
```

文件必须位于手机可访问的本地 URI，电脑上的路径对真机无效。

### 测试

```bash
npm run typecheck
npm test
npm run test:pocket-native
npx expo config --type public
```

蓝牙、相机、手机接收器和端侧 VLM 必须在真实手机上做最终验证；模拟器不能代表真实的 BLE 路径。

### 功耗与待验证事项

- 持续亮相机指示灯、频繁拍照、Wi-Fi/BLE 传输和 VLM 都会显著耗电并使设备发热。
- 普通采集仅在前台运行；口袋模式的原图有上文所述的容量限制。
- 全天后台采集、自动恢复、筛选的事件召回率和模型的事实准确性尚未验证。

### 参考资料

- [Mentra Bluetooth SDK Quickstart](https://docs.mentraglass.com/bluetooth-sdk/quickstart)
- [Mentra React Native / Expo setup](https://docs.mentraglass.com/bluetooth-sdk/react-native-expo)
- [Mentra camera and direct-phone capture](https://docs.mentraglass.com/bluetooth-sdk/camera-streaming)
- [llama.rn multimodal usage](https://github.com/mybigday/llama.rn#multimodal-vision--audio)

若改用 Mentra 的 3.1 beta SDK，需要同时替换依赖并更新眼镜软件，只改 npm 版本不够。Android 16 KB page-size 插件按 Mentra 官方 Starter Kit 的同名配置整理。应用图标源文件在 `assets/logo/`。

## 许可证

Glimpse 以 [MIT 许可证](LICENSE) 发布。
