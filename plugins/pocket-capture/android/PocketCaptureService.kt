package com.example.mentraautocapture.pocket

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.ToneGenerator
import android.net.wifi.WifiManager
import android.os.*
import android.util.Log
import com.example.mentraautocapture.MainActivity
import com.mentra.bluetoothsdk.*
import com.mentra.bluetoothsdk.photoreceiver.*
import kotlinx.coroutines.*
import org.json.JSONObject
import java.io.File
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.UUID

/** All capture and button handling runs natively, including while JS is suspended. */
class PocketCaptureService : Service() {
    companion object {
        @Volatile var instance: PocketCaptureService? = null
        const val CHANNEL = "mentra-pocket"
        const val NOTICE = 2201
        const val STOP = "pocket.stop"
        const val TOGGLE = "pocket.toggle"
        const val ENABLE = "pocket.enable"
        const val CAPTURE_INTERVAL_MS = 30_000L
        /** Extra wake-lock time past each limit, so the limit check itself always gets to run. */
        const val WAKE_MARGIN_MS = 2 * 60_000L
        fun prefs(context: Context) = context.getSharedPreferences("pocket-capture", MODE_PRIVATE)
        fun snapshot(context: Context): JSONObject = instance?.state() ?: JSONObject()
            .put("active", false).put("phase", if (PocketCaptureModule.foreground) "foreground" else if (prefs(context).getBoolean("unsafe", false)) "faulted" else "off")
            .put("message", if (PocketCaptureModule.foreground) "Foreground capture is active" else prefs(context).getString("message", "Pocket mode is off"))
            .put("saved", prefs(context).getInt("saved", 0)).put("buttonId", prefs(context).getString("button", ""))
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val policy = PocketPolicy()
    private lateinit var sdk: MentraBluetoothSdk
    private lateinit var inbox: PocketInbox
    private var server: LocalPhotoUploadServer? = null
    private var loop: Job? = null
    private var setup: Job? = null
    private var shuttingDown = false
    private var firstFault: String? = null
    private var restoreGallery = true
    private var message = "Preparing pocket mode"
    @Volatile private var saved = 0
    private var transfer = "auto"
    private var language = "en"
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null
    private val receiveLock = Any()
    private var pendingId: String? = null
    private var receivedFile: File? = null
    private var upload: CompletableDeferred<Pair<File, Long>>? = null
    /** When pocket mode last became idle (enabled, or a capture run ended); drives the idle exit. */
    private var idleSince = 0L
    private var pendingSession = ""
    private var pendingRequested = 0L
    private var notificationMessage = "Preparing pocket mode"

    override fun onBind(intent: Intent?) = null
    override fun onCreate() {
        super.onCreate()
        instance = this
        PocketCaptureModule.starting = false
        inbox = PocketInbox(this)
        sdk = MentraBluetoothSdk.create(this, MentraBluetoothSdkConfig(analytics = BluetoothSdkAnalyticsConfig.disabled()),
            object : MentraBluetoothSdkListener {
                override fun onButtonPress(event: ButtonPressEvent) {
                    if (shuttingDown) return
                    val old = policy.phase
                    val changed = policy.press(event.buttonId, event.pressType, event.timestamp ?: 0, SystemClock.elapsedRealtime())
                    if (old == PocketPolicy.Phase.BINDING && policy.phase == PocketPolicy.Phase.ARMED) {
                        prefs(this@PocketCaptureService).edit().putString("button", policy.button).apply()
                        report("Ready. Short press to start", "已就绪，短按开始采集"); feedback(false)
                    } else if (changed && policy.phase == PocketPolicy.Phase.CAPTURING) beginCapture()
                    else if (changed && policy.phase == PocketPolicy.Phase.STOPPING) report("Finishing the current photo", "正在保存最后一张照片")
                }
                override fun onGlassesChanged(glasses: GlassesRuntimeState) {
                    if (!glasses.connected && policy.phase != PocketPolicy.Phase.OFF && !shuttingDown) {
                        fault(IllegalStateException("Glasses disconnected"))
                        shutdown()
                    }
                }
            })
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) {
            if (policy.phase == PocketPolicy.Phase.OFF) stopSelf() else shutdown()
            return START_NOT_STICKY
        }
        if (intent?.action == TOGGLE) {
            if (policy.phase == PocketPolicy.Phase.OFF) { stopSelf(); return START_NOT_STICKY }
            if (policy.phase == PocketPolicy.Phase.ARMED) { policy.phase = PocketPolicy.Phase.CAPTURING; beginCapture() }
            else if (policy.phase == PocketPolicy.Phase.CAPTURING) { policy.phase = PocketPolicy.Phase.STOPPING; report("Finishing the current photo", "正在保存最后一张照片") }
            return START_NOT_STICKY
        }
        // No automatic restart after process death, and no implicit re-arming.
        if (intent?.action != ENABLE || shuttingDown) { if (policy.phase == PocketPolicy.Phase.OFF) stopSelf(); return START_NOT_STICKY }
        if (policy.phase != PocketPolicy.Phase.OFF) return START_NOT_STICKY
        language = intent?.getStringExtra("language") ?: "en"
        transfer = if (intent?.getStringExtra("transfer") == "ble") "ble" else "auto"
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Pocket capture / 口袋采集", NotificationManager.IMPORTANCE_LOW))
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        else startForeground(NOTICE, notification())
        policy.phase = PocketPolicy.Phase.PREPARING
        idleSince = SystemClock.elapsedRealtime()
        setup = scope.launch {
            try {
                check(!prefs(this@PocketCaptureService).getBoolean("unsafe", false)) { "Restart the glasses and reset the pocket fault first" }
                check(sdk.getGlasses().connected && sdk.getGlasses().ready) { "Glasses must be connected and ready" }
                check((sdk.getGlasses() as? GlassesRuntimeState.Connected)?.device?.deviceModel == DeviceModel.MENTRA_LIVE) { "Pocket mode requires Mentra Live" }
                val settings = prefs(this@PocketCaptureService)
                restoreGallery = if (settings.getBoolean("gallery_restore_pending", false)) settings.getBoolean("gallery_original", true)
                    else sdk.getState().sdk.galleryMode.enabled
                // Persist before changing hardware, so process death cannot silently re-arm.
                prefs(this@PocketCaptureService).edit().putBoolean("unsafe", true)
                    .putBoolean("gallery_original", restoreGallery).putBoolean("gallery_restore_pending", true)
                    .putString("message", "Pocket mode was interrupted. Restart glasses before resetting.").commit()
                wake = (getSystemService(POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Mentra:Pocket").apply {
                    setReferenceCounted(false)
                }
                holdWake(PocketPolicy.IDLE_LIMIT_MS)
                withTimeout(20_000) { sdk.setGalleryModeEnabled(false) }
                check(!shuttingDown)
                @Suppress("DEPRECATION")
                wifi = (applicationContext.getSystemService(WIFI_SERVICE) as WifiManager).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Mentra:Pocket").apply {
                    setReferenceCounted(false); acquire()
                }
                server = LocalPhotoUploadServer(this@PocketCaptureService, {}, ::onUpload).also { it.start(0) }
                policy.button = prefs(this@PocketCaptureService).getString("button", "") ?: ""
                policy.phase = if (policy.button.isEmpty()) PocketPolicy.Phase.BINDING else PocketPolicy.Phase.ARMED
                report(if (policy.button.isEmpty()) "Press the glasses action button once to bind (no capture)" else "Ready. Short press to start",
                    if (policy.button.isEmpty()) "请短按眼镜动作键完成绑定（不会拍照）" else "已就绪，短按开始采集")
                scope.launch {
                    while (!shuttingDown) {
                        delay(2000)
                        if (PocketPolicy.idleExpired(policy.phase, idleSince, SystemClock.elapsedRealtime())) {
                            report("Pocket mode expired. Enable it again in the app", "口袋模式已到期，请在应用中重新启用"); feedback(false); shutdown()
                        }
                    }
                }
            } catch (error: Exception) { fault(error); shutdown() }
        }
        return START_NOT_STICKY
    }
    private fun host(): String {
        if (transfer == "ble") return "127.0.0.1"
        val interfaces = NetworkInterface.getNetworkInterfaces().toList().filter {
            it.isUp && !it.isLoopback && listOf("wlan", "ap", "swlan", "p2p", "eth").any { prefix -> it.name.startsWith(prefix) }
        }.sortedBy { if (it.name.startsWith("wlan")) 0 else 1 }
        return interfaces.flatMap { it.inetAddresses.toList() }.filterIsInstance<Inet4Address>()
            .firstOrNull { !it.isLoopbackAddress && !it.isLinkLocalAddress && it.isSiteLocalAddress }?.hostAddress ?: "127.0.0.1"
    }
    private fun onUpload(photo: PhotoUpload) {
        synchronized(receiveLock) {
            if (photo.requestId != pendingId || pendingId == null || photo.byteCount <= 0 || photo.byteCount > 20_000_000 || upload?.isCompleted != false) {
                if (photo.photoFile != receivedFile) photo.photoFile.delete()
                return
            }
            receivedFile = photo.photoFile
            val received = System.currentTimeMillis()
            try {
                // Persist the matched photo before acknowledging upload, even if
                // the later terminal Bluetooth response is lost or times out.
                inbox.save(photo.photoFile, pendingId!!, pendingSession, pendingRequested, received)
                saved++
                prefs(this).edit().putInt("saved", saved).apply()
                upload!!.complete(photo.photoFile to received)
            } catch (error: Exception) { upload!!.completeExceptionally(error) }
        }
    }
    private fun glassesBattery() = (sdk.getGlasses() as? GlassesRuntimeState.Connected)?.battery
    /** The lock is not reference-counted, so each call replaces the previous timeout. */
    private fun holdWake(ms: Long) { wake?.acquire(ms + WAKE_MARGIN_MS) }
    private fun beginCapture() {
        if (loop?.isActive == true || shuttingDown) return
        saved = 0
        prefs(this).edit().putInt("saved", 0).apply()
        val session = "pocket-session-${UUID.randomUUID()}"
        val began = SystemClock.elapsedRealtime()
        holdWake(PocketPolicy.RUN_LIMIT_MS)
        val runLog = PocketRunLog.open(this, session)
        runLog?.write("start", glassesBattery(), JSONObject().put("session", session).put("transfer", transfer)
            .put("intervalMs", CAPTURE_INTERVAL_MS).put("runLimitMs", PocketPolicy.RUN_LIMIT_MS))
        feedback(true); report("Capturing. Short press to stop", "采集中，短按停止")
        loop = scope.launch {
            var limitReached = false
            try {
                while (policy.phase == PocketPolicy.Phase.CAPTURING && !shuttingDown) {
                    if (PocketPolicy.runLimitReached(began, SystemClock.elapsedRealtime())) {
                        limitReached = true
                        report("12-hour limit reached. Capture stopped", "已达到 12 小时上限，采集停止"); break
                    }
                    check(sdk.getGlasses().ready) { "Glasses are not ready" }
                    check(withContext(Dispatchers.IO) { inbox.capacity() }) { "Pocket storage limit reached. Process saved photos first." }
                    val id = "pocket-${UUID.randomUUID()}"
                    val requested = System.currentTimeMillis()
                    val cycle = SystemClock.elapsedRealtime()
                    val waiter = CompletableDeferred<Pair<File, Long>>()
                    synchronized(receiveLock) { pendingId = id; pendingSession = session; pendingRequested = requested; receivedFile = null; upload = waiter }
                    val address = host()
                    val method = if (address == "127.0.0.1") "ble" else transfer
                    val url = "http://$address:${server!!.activePort}/upload"
                    LocalPhotoReceiverRegistry.register(url)
                    try {
                        val (photo, received) = withTimeout(45_000) {
                            sdk.requestPhoto(PhotoRequest(requestId = id, size = PhotoSize.MEDIUM,
                                webhookUrl = url, compress = PhotoCompression.MEDIUM, save = false, sound = false, transferMethod = method))
                            waiter.await()
                        }
                        runLog?.write("photo", glassesBattery(), JSONObject().put("requestId", id).put("requestedAt", requested)
                            .put("receivedAt", received).put("bytes", photo.length()).put("method", method).put("saved", saved))
                        report(if (policy.phase == PocketPolicy.Phase.STOPPING) "Finishing the current photo" else "Capturing. Short press to stop",
                            if (policy.phase == PocketPolicy.Phase.STOPPING) "正在保存最后一张照片" else "采集中，短按停止")
                    } finally {
                        synchronized(receiveLock) { pendingId = null; upload = null; receivedFile?.delete(); receivedFile = null }
                    }
                    if (policy.phase == PocketPolicy.Phase.CAPTURING && !shuttingDown) delay((CAPTURE_INTERVAL_MS - (SystemClock.elapsedRealtime() - cycle)).coerceAtLeast(0))
                }
                if (!shuttingDown) {
                    policy.phase = PocketPolicy.Phase.ARMED; feedback(false)
                    idleSince = SystemClock.elapsedRealtime(); holdWake(PocketPolicy.IDLE_LIMIT_MS)
                    if (limitReached) report("12-hour limit reached. Capture stopped", "已达到 12 小时上限，采集停止")
                    else report("Stopped. Short press to start again", "已停止，短按可再次开始")
                }
            } catch (error: Exception) { fault(error); shutdown() }
            finally {
                val reason = when {
                    limitReached -> "run limit"
                    firstFault != null -> "fault: $firstFault"
                    shuttingDown -> "pocket mode exited"
                    else -> "stopped by user"
                }
                runLog?.write("end", glassesBattery(), JSONObject().put("reason", reason)
                    .put("durationMs", SystemClock.elapsedRealtime() - began).put("photos", saved))
            }
        }
    }
    private fun fault(error: Exception) {
        // A disconnect is often followed by a timeout from the pending request; keep the original cause.
        if (firstFault == null) firstFault = error.message ?: error::class.java.simpleName
        policy.phase = PocketPolicy.Phase.FAULTED
        message = "Pocket capture stopped: ${error.message}. Restart glasses before resetting."
        notificationMessage = if (language == "zh") "口袋采集已停止：${error.message}。重启眼镜后再重置故障。" else message
        prefs(this).edit().putBoolean("unsafe", true).putString("message", message).commit()
        Log.e("PocketCapture", message, error)
        feedback(false)
    }
    fun shutdown() {
        if (shuttingDown) return
        shuttingDown = true
        val wasFaulted = policy.phase == PocketPolicy.Phase.FAULTED
        if (!wasFaulted) policy.phase = PocketPolicy.Phase.STOPPING
        scope.launch {
            // Never launch a second request while the last native request may still be active.
            setup?.join(); loop?.join()
            try {
                if (sdk.getGlasses().connected) withTimeout(20_000) { sdk.setGalleryModeEnabled(restoreGallery) }
                else throw IllegalStateException("Disconnected before restoring the glasses button")
                prefs(this@PocketCaptureService).edit().putBoolean("gallery_restore_pending", false).commit()
                if (policy.phase != PocketPolicy.Phase.FAULTED) {
                    prefs(this@PocketCaptureService).edit().putBoolean("unsafe", false)
                        .putString("message", "Pocket mode is off").commit()
                }
            } catch (error: Exception) { fault(error) }
            stopSelf()
        }
    }
    private fun report(en: String, zh: String) {
        message = en
        Log.i("PocketCapture", "phase=${policy.phase} saved=$saved $en")
        notificationMessage = if (language == "zh") zh else en
        prefs(this).edit().putString("message", message).apply()
        getSystemService(NotificationManager::class.java).notify(NOTICE, notification())
    }
    fun state(): JSONObject = JSONObject().put("active", true).put("phase", policy.phase.name.lowercase())
        .put("message", message).put("saved", saved).put("buttonId", policy.button)
    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 1, Intent(this, javaClass).setAction(STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle(if (language == "zh") "Mentra 口袋采集 · $saved 张" else "Mentra pocket capture · $saved photos")
            .setContentText(notificationMessage).setStyle(Notification.BigTextStyle().bigText(notificationMessage)).setContentIntent(open)
            .setOngoing(true).setOnlyAlertOnce(true).addAction(android.R.drawable.ic_media_pause, if (language == "zh") "退出口袋模式" else "Exit pocket mode", stop).build()
    }
    private fun feedback(started: Boolean) {
        try {
            val vibrator = getSystemService(VIBRATOR_SERVICE) as Vibrator
            vibrator.vibrate(VibrationEffect.createWaveform(if (started) longArrayOf(0, 180) else longArrayOf(0, 100, 100, 100), -1))
            val tone = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 70)
            tone.startTone(if (started) ToneGenerator.TONE_PROP_ACK else ToneGenerator.TONE_PROP_NACK, 250)
            Handler(Looper.getMainLooper()).postDelayed({ tone.release() }, 500)
        } catch (_: Exception) { }
    }
    override fun onTaskRemoved(rootIntent: Intent?) { shutdown() }
    override fun onDestroy() {
        synchronized(receiveLock) { pendingId = null; upload = null; receivedFile?.delete(); receivedFile = null }
        try { if (server != null) { server?.close(); LocalPhotoReceiverRegistry.unregister() } }
        finally {
            sdk.close(); scope.cancel()
            if (wake?.isHeld == true) wake?.release()
            if (wifi?.isHeld == true) wifi?.release()
            instance = null; PocketCaptureModule.starting = false
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}
