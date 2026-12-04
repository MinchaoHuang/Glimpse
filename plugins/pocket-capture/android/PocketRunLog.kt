package com.example.mentraautocapture.pocket

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.util.Log
import com.mentra.bluetoothsdk.GlassesBatteryState
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Endurance log for one continuous pocket capture run, one JSON object per line ("start", one "photo" per
 * received photo, "end"). Each line is appended as it happens, so a run cut short by a crash or a dead battery
 * keeps everything up to that point. Stored in Android/data/<package>/files/pocket-runs so `adb pull` works on
 * release builds. Logging must never interrupt capture, so every failure here is only logged to logcat.
 */
class PocketRunLog private constructor(private val context: Context, private val file: File) {
    companion object {
        fun open(context: Context, session: String): PocketRunLog? = try {
            val dir = File(context.getExternalFilesDir(null) ?: context.filesDir, "pocket-runs").apply { mkdirs() }
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
            PocketRunLog(context, File(dir, "$stamp-${session.takeLast(8)}.jsonl"))
        } catch (error: Exception) { Log.w("PocketCapture", "Run log unavailable", error); null }
    }

    fun write(event: String, glasses: GlassesBatteryState?, fields: JSONObject = JSONObject()) {
        try {
            fields.put("event", event).put("t", System.currentTimeMillis())
            context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.let { battery ->
                val level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
                if (level >= 0 && scale > 0) fields.put("phoneBattery", level * 100 / scale)
                fields.put("phoneCharging", battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0)
                val tenths = battery.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
                if (tenths != Int.MIN_VALUE) fields.put("phoneTempC", tenths / 10.0)
            }
            if (Build.VERSION.SDK_INT >= 29) {
                fields.put("phoneThermal", (context.getSystemService(Context.POWER_SERVICE) as PowerManager).currentThermalStatus)
            }
            glasses?.let { state ->
                state.level?.let { fields.put("glassesBattery", it) }
                fields.put("glassesCharging", state.charging)
            }
            FileOutputStream(file, true).use { it.write((fields.toString() + "\n").toByteArray()) }
        } catch (error: Exception) { Log.w("PocketCapture", "Run log write failed", error) }
    }
}
