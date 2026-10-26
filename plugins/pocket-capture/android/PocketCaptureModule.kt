package com.example.mentraautocapture.pocket

import android.content.Intent
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.*
import com.facebook.react.ReactPackage
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.UUID
import com.mentra.bluetoothsdk.*
import kotlinx.coroutines.*

class PocketCaptureModule(private val react: ReactApplicationContext) : ReactContextBaseJavaModule(react) {
    private val io = Executors.newSingleThreadExecutor()
    private val owner = UUID.randomUUID().toString()
    private val recoveryScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    companion object {
        @Volatile var importing = false; @Volatile var starting = false; @Volatile var foreground = false
        private var importToken: String? = null
        private var importOwner: String? = null
        private var foregroundToken: String? = null
        private var foregroundOwner: String? = null
    }
    override fun getName() = "PocketCapture"
    @ReactMethod fun status(promise: Promise) {
        promise.resolve(PocketCaptureService.snapshot(react).put("starting", starting).put("importing", importing).toString())
    }
    @ReactMethod fun enable(language: String, transfer: String, promise: Promise) {
        if (react.lifecycleState != com.facebook.react.common.LifecycleState.RESUMED) { promise.reject("foreground", "Open the app before enabling pocket mode"); return }
        synchronized(PocketCaptureModule::class.java) {
            if (foreground || importing || starting || PocketCaptureService.instance != null) { promise.reject("busy", "Pocket capture is busy"); return }
            if (PocketCaptureService.prefs(react).getBoolean("unsafe", false)) { promise.reject("fault", "Restart glasses, then reset the pocket fault"); return }
            starting = true
        }
        try {
            ContextCompat.startForegroundService(react, Intent(react, PocketCaptureService::class.java)
                .setAction(PocketCaptureService.ENABLE)
                .putExtra("language", language).putExtra("transfer", transfer))
            promise.resolve(null)
        } catch (error: Exception) { starting = false; promise.reject("start", error) }
    }
    @ReactMethod fun disable(promise: Promise) {
        react.runOnUiQueueThread { PocketCaptureService.instance?.shutdown(); promise.resolve(null) }
    }
    @ReactMethod fun toggle(promise: Promise) {
        react.runOnUiQueueThread {
            val service = PocketCaptureService.instance
            if (service == null) promise.reject("inactive", "Enable pocket mode first")
            else { service.onStartCommand(Intent().setAction(PocketCaptureService.TOGGLE), 0, 0); promise.resolve(null) }
        }
    }
    @ReactMethod fun resetFault(promise: Promise) {
        if (react.lifecycleState != com.facebook.react.common.LifecycleState.RESUMED) { promise.reject("foreground", "Open the app before resetting the capture fault"); return }
        synchronized(PocketCaptureModule::class.java) {
            if (foreground || starting || PocketCaptureService.instance != null || importing) { promise.reject("busy", "Exit pocket mode first"); return }
            starting = true
        }
        recoveryScope.launch {
            var sdk: MentraBluetoothSdk? = null
            try {
                val settings = PocketCaptureService.prefs(react)
                if (settings.getBoolean("gallery_restore_pending", false)) {
                    val recoverySdk = MentraBluetoothSdk.create(react,
                        MentraBluetoothSdkConfig(analytics = BluetoothSdkAnalyticsConfig.disabled()), object : MentraBluetoothSdkListener {})
                    sdk = recoverySdk
                    check(recoverySdk.getGlasses().connected && recoverySdk.getGlasses().ready) { "Reconnect glasses before resetting the capture fault" }
                    withTimeout(20_000) { recoverySdk.setGalleryModeEnabled(settings.getBoolean("gallery_original", true)) }
                }
                settings.edit().putBoolean("unsafe", false).putBoolean("gallery_restore_pending", false).putString("button", "")
                    .putString("message", "Pocket mode is off").commit()
                promise.resolve(null)
            } catch (error: Exception) { promise.reject("reset", error) }
            finally { sdk?.close(); starting = false }
        }
    }
    @ReactMethod fun beginImport(promise: Promise) {
        val token = UUID.randomUUID().toString()
        synchronized(PocketCaptureModule::class.java) {
            if (foreground || starting || PocketCaptureService.instance != null || importing) { promise.reject("busy", "Exit pocket mode before processing photos"); return }
            importing = true
            importToken = token; importOwner = owner
        }
        io.execute {
            try { promise.resolve(JSONObject().put("token", token).put("photos", org.json.JSONArray(PocketInbox(react).list())).toString()) }
            catch (error: Exception) {
                synchronized(PocketCaptureModule::class.java) { if (importToken == token) { importing = false; importToken = null; importOwner = null } }
                promise.reject("inbox", error)
            }
        }
    }
    @ReactMethod fun acknowledge(token: String, id: String, promise: Promise) {
        io.execute {
            try {
                synchronized(PocketCaptureModule::class.java) {
                    check(importing && importToken == token && PocketCaptureService.instance == null)
                    PocketInbox(react).ack(id)
                }
                promise.resolve(null)
            }
            catch (error: Exception) { promise.reject("ack", error) }
        }
    }
    @ReactMethod fun endImport(token: String, promise: Promise) {
        synchronized(PocketCaptureModule::class.java) {
            if (importToken == token) { importing = false; importToken = null; importOwner = null }
        }
        promise.resolve(null)
    }
    @ReactMethod fun acquireForeground(promise: Promise) {
        synchronized(PocketCaptureModule::class.java) {
            if (foreground || starting || importing || PocketCaptureService.instance != null || PocketCaptureService.prefs(react).getBoolean("unsafe", false)) {
                promise.reject("busy", "Exit pocket mode or reset the capture fault before starting"); return
            }
            foreground = true
            foregroundToken = UUID.randomUUID().toString(); foregroundOwner = owner
            PocketCaptureService.prefs(react).edit().putBoolean("unsafe", true)
                .putString("message", "Previous capture was interrupted. Restart glasses before resetting.").commit()
            promise.resolve(foregroundToken)
        }
    }
    @ReactMethod fun releaseForeground(token: String, safe: Boolean, promise: Promise) {
        synchronized(PocketCaptureModule::class.java) {
            if (foreground && foregroundToken == token) {
                foreground = false; foregroundToken = null; foregroundOwner = null
                PocketCaptureService.prefs(react).edit().putBoolean("unsafe", !safe)
                    .putString("message", if (safe) "Pocket mode is off" else "Previous capture was interrupted. Restart glasses before resetting.").commit()
            }
            promise.resolve(null)
        }
    }
    override fun invalidate() {
        synchronized(PocketCaptureModule::class.java) {
            if (foregroundOwner == owner) { foreground = false; foregroundToken = null; foregroundOwner = null }
            if (importOwner == owner) { importing = false; importToken = null; importOwner = null }
        }
        recoveryScope.cancel(); io.shutdown(); super.invalidate()
    }
}

class PocketCapturePackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(PocketCaptureModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
