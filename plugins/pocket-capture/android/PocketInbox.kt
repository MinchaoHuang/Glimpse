package com.example.mentraautocapture.pocket

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/** Immutable per-photo commits. Never writes the JS keyframe index. */
class PocketInbox(context: Context) {
    val root = File(context.filesDir, "mentra-pocket-inbox").apply { mkdirs() }
    @Synchronized fun capacity(): Boolean {
        val photos = root.listFiles().orEmpty().filter { it.extension == "jpg" || it.extension == "part" }
        return PocketPolicy.hasCapacity(photos.size, photos.sumOf { it.length() }, root.usableSpace)
    }
    @Synchronized fun save(source: File, id: String, session: String, requested: Long, received: Long) {
        require(id.matches(Regex("pocket-[a-zA-Z0-9-]+")))
        check(capacity()) { "Pocket storage limit reached. Process saved photos first." }
        check(source.length() in 1..20_000_000) { "Invalid photo size" }
        check(root.listFiles().orEmpty().sumOf { it.length() } + source.length() <= 1024L * 1024 * 1024) { "Pocket storage limit reached. Process saved photos first." }
        val photo = File(root, "$id.jpg")
        check(!photo.exists()) { "Duplicate pocket photo" }
        val metadata = JSONObject().put("requestId", id).put("sessionId", session)
            .put("requestedAt", requested).put("receivedAt", received).put("fileUri", Uri.fromFile(photo).toString())
            .put("byteCount", source.length()).put("timestampSource", "phone-request")
        val temp = File(root, "$id.json.tmp")
        FileOutputStream(temp).use { it.write(metadata.toString().toByteArray()); it.fd.sync() }
        val pending = File(root, "$id.part")
        FileOutputStream(pending).use { output -> source.inputStream().use { it.copyTo(output) }; output.fd.sync() }
        check(pending.length() == source.length() && pending.renameTo(photo)) { "Could not commit photo" }
        check(temp.renameTo(File(root, "$id.json"))) { "Could not commit metadata" }
    }
    @Synchronized fun list(): List<JSONObject> {
        // Recover complete image+metadata pairs if the process stopped between
        // the two renames. Incomplete data is preserved for explicit recovery.
        root.listFiles().orEmpty().filter { it.name.endsWith(".json.tmp") }.forEach { temp ->
            val data = JSONObject(temp.readText())
            val id = data.getString("requestId")
            require(id.matches(Regex("pocket-[a-zA-Z0-9-]+")))
            val photo = File(root, "$id.jpg")
            val partial = File(root, "$id.part")
            val expected = data.getLong("byteCount")
            if (!photo.exists() && partial.length() == expected && expected > 0) check(partial.renameTo(photo))
            check(photo.length() == expected && expected > 0) { "Unfinished pocket photo found. Data kept; recovery needed." }
            check(temp.renameTo(File(root, "$id.json")))
        }
        return root.listFiles().orEmpty().filter { it.extension == "json" }
            .map { JSONObject(it.readText()) }.sortedBy { it.getLong("requestedAt") }
    }
    @Synchronized fun ack(id: String) {
        require(id.matches(Regex("pocket-[a-zA-Z0-9-]+")))
        // Delete photo first: on interruption the next import recognizes an already
        // committed keyframe, then completes this acknowledgment idempotently.
        val photo = File(root, "$id.jpg")
        check(!photo.exists() || photo.delete()) { "Could not remove processed photo" }
        val metadata = File(root, "$id.json")
        check(!metadata.exists() || metadata.delete()) { "Could not remove processed metadata" }
    }
}
