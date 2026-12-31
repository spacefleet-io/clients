package com.spacefleet.mobileupload

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.AtomicFile
import android.util.Base64
import android.util.Log
import androidx.savedstate.SavedStateRegistryOwner
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.common.LifecycleState
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.modules.blob.BlobModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream

/**
 * The native half of `@space/mobile-upload`: picking files, reading and sealing them, and building the frames the storage
 * tunnel sends. A file's bytes stay on this side: passing them through JS costs close to a second per megabyte.
 */
class SpaceUploadModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val sources = SourceFiles(context)
    private val records = File(context.noBackupFilesDir, "space-upload/records")
    private val workers = Executors.newFixedThreadPool(4)
    /** One thread, so records reach the disk in the order they were written. */
    private val recordWriter = Executors.newSingleThreadExecutor()
    /** Sealed pieces on their way out, by handle; JS frees each one once the server has it. */
    private val sealed = ConcurrentHashMap<String, ByteArray>()
    /** Compressed libraries being opened, by handle. */
    private val inflating = ConcurrentHashMap<String, Inflating>()
    private var picking: Pair<Int, Promise>? = null
    /** Shares that came while the app was open and that JS has not taken yet. */
    private val laterShares = mutableListOf<Intent>()
    private var serviceShown = false

    private val activityEvents = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            val (code, promise) = picking ?: return
            if (code != requestCode) return
            picking = null
            val uris = if (resultCode == Activity.RESULT_OK) data?.let(::urisOf).orEmpty() else emptyList()
            if (uris.isEmpty()) promise.resolve(null)
            else run(promise) { filesToJs(if (code == PICK_FOLDER) sources.folder(uris.first()) else sources.picked(uris)) }
        }

        override fun onNewIntent(intent: Intent) {
            if (!isShare(intent)) return
            laterShares += intent
            if (context.hasActiveReactInstance()) {
                context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(SHARED_EVENT, null)
            }
        }
    }

    init {
        context.addActivityEventListener(activityEvents)
    }

    override fun getName() = "SpaceUpload"

    override fun invalidate() {
        context.removeActivityEventListener(activityEvents)
        workers.shutdown()
        recordWriter.shutdown()
        sealed.clear()
        inflating.clear()
        onUiThread { if (serviceShown) UploadService.stop(context) }
        super.invalidate()
    }

    private fun run(promise: Promise, work: () -> Any?) = workers.execute { settle(promise, work) }

    /** React Native refuses a bridged method that returns a value, and `runOnUiThread` does. */
    private fun onUiThread(work: () -> Unit) {
        UiThreadUtil.runOnUiThread(work)
    }

    private fun settle(promise: Promise, work: () -> Any?) {
        try {
            promise.resolve(work())
        } catch (error: Exception) {
            Log.w(TAG, "upload.native_failed", error)
            promise.reject("upload_native_failed", messageOf(error), error)
        }
    }

    /** A file that does not open is told by the system's error code: the exception's own message names the file. */
    private fun messageOf(error: Exception): String = when (error) {
        is FileNotFoundException -> OPEN_FAILED.find(error.message.orEmpty())?.groupValues?.get(1) ?: "file_unreadable"
        else -> error.message ?: error.javaClass.simpleName
    }

    // --- picking and receiving files ---

    /** Resolves `[{uri, name, size, relativePath}]`, or null when the user picked nothing. */
    @ReactMethod
    fun pickFiles(mimeTypes: ReadableArray, promise: Promise) {
        val types = Array(mimeTypes.size()) { mimeTypes.getString(it) }
        pick(
            PICK_FILES,
            Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, types).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true),
            promise,
        )
    }

    @ReactMethod
    fun pickFolder(promise: Promise) = pick(PICK_FOLDER, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), promise)

    private fun pick(code: Int, intent: Intent, promise: Promise) = onUiThread {
        val activity = context.currentActivity
        if (activity == null || picking != null) {
            promise.reject("upload_pick_unavailable", "upload_pick_unavailable")
            return@onUiThread
        }
        picking = code to promise
        try {
            activity.startActivityForResult(
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), code)
        } catch (error: RuntimeException) {
            picking = null
            promise.reject("upload_pick_unavailable", error)
        }
    }

    /** The files other apps shared to this one, once: resolves null when nothing new was shared. */
    @ReactMethod
    fun takeSharedFiles(promise: Promise) = onUiThread {
        val uris = (listOfNotNull(takeLaunchShare()) + laterShares).flatMap(::urisOf).distinct()
        laterShares.clear()
        if (uris.isEmpty()) promise.resolve(null) else run(promise) { filesToJs(sources.shared(uris)) }
    }

    /**
     * The share that started the app: the activity's own intent. Android hands that same intent to the activity again
     * when it brings back an app it had closed, so that it was taken is kept in the activity's saved state.
     */
    private fun takeLaunchShare(): Intent? {
        val activity = context.currentActivity ?: return null
        val share = activity.intent?.takeIf { isShare(it) && it.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0 } ?: return null
        val state = (activity as SavedStateRegistryOwner).savedStateRegistry
        if (state.getSavedStateProvider(TAKEN) != null) return null
        state.registerSavedStateProvider(TAKEN) { Bundle() }
        return share.takeIf { state.consumeRestoredStateForKey(TAKEN) == null }
    }

    private fun isShare(intent: Intent) = intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE

    @Suppress("DEPRECATION")
    private fun urisOf(intent: Intent): List<Uri> {
        val clip = intent.clipData?.let { clip -> (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri } }.orEmpty()
        val extra = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> listOfNotNull(intent.data)
        }
        // Another app must not make this one read its own private files through a share.
        return (clip + extra).distinct().filter { it.scheme == "content" && it.authority?.startsWith(context.packageName) != true }
    }

    private fun filesToJs(files: List<SourceFile>) = Arguments.createArray().apply {
        for (file in files) pushMap(Arguments.createMap().apply {
            putString("uri", file.uri.toString())
            putString("name", file.name)
            putDouble("size", file.size.toDouble())
            putString("relativePath", file.relativePath)
        })
    }

    @ReactMethod
    fun releaseFile(uri: String, promise: Promise) = run(promise) { sources.release(Uri.parse(uri)); null }

    @ReactMethod
    fun releaseUnusedFiles(needed: ReadableArray, promise: Promise) {
        val keep = (0 until needed.size()).mapNotNullTo(HashSet()) { needed.getString(it) }
        run(promise) { sources.releaseUnused(keep); null }
    }

    // --- compressing the library ---

    /** One part of a raw DEFLATE stream; every part but the `last` ends on a whole byte and leaves the stream open. */
    @ReactMethod
    fun deflateRaw(base64: String, last: Boolean, promise: Promise) = run(promise) {
        val deflater = Deflater(LIBRARY_COMPRESSION_LEVEL, true)
        try {
            val out = ByteArrayOutputStream()
            DeflaterOutputStream(out, deflater, 1 shl 16, true).run {
                write(Base64.decode(base64, Base64.DEFAULT))
                if (last) finish() else flush()
            }
            Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } finally {
            deflater.end()
        }
    }

    /** Keeps a whole raw DEFLATE stream here to be opened a part at a time; resolves its handle. */
    @ReactMethod
    fun inflateStart(base64: String, promise: Promise) = run(promise) {
        val handle = UUID.randomUUID().toString()
        inflating[handle] = Inflating(Base64.decode(base64, Base64.DEFAULT))
        handle
    }

    /** The next opened part, or null after the last one; a stream that is damaged or cut short rejects. */
    @ReactMethod
    fun inflateNext(handle: String, promise: Promise) = run(promise) {
        val stream = inflating[handle] ?: throw IllegalStateException("inflate_stream_gone")
        val part = try {
            stream.next(INFLATED_PART_BYTES)
        } catch (error: Exception) {
            inflating.remove(handle)?.close()
            throw error
        }
        if (part == null) inflating.remove(handle)?.close()
        part
    }

    private class Inflating(deflated: ByteArray) {
        private val inflater = Inflater(true)
        private val stream = InflaterInputStream(deflated.inputStream(), inflater, 1 shl 16)

        fun next(size: Int): String? {
            val part = ByteArray(size)
            var filled = 0
            while (filled < size) {
                val read = stream.read(part, filled, size - filled)
                if (read < 0) break
                filled += read
            }
            return if (filled == 0) null else Base64.encodeToString(part, 0, filled, Base64.NO_WRAP)
        }

        fun close() = inflater.end()
    }

    // --- reading and sealing ---

    @ReactMethod
    fun readRange(uri: String, offset: Double, length: Double, promise: Promise) = run(promise) {
        val bytes = ByteBuffer.allocate(length.toInt())
        sources.read(Uri.parse(uri), offset.toLong(), bytes)
        Base64.encodeToString(bytes.array(), Base64.NO_WRAP)
    }

    /** SHA-256 of a whole file, in lowercase hex. */
    @ReactMethod
    fun hashFile(uri: String, promise: Promise) = run(promise) {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(1 shl 18)
        sources.open(Uri.parse(uri)) { stream ->
            while (true) {
                val read = stream.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        hex(digest.digest())
    }

    /** Seals one range of a file as one SFV1 object and keeps it here; resolves its handle and size. */
    @ReactMethod
    fun sealRange(uri: String, offset: Double, length: Double, maxPadding: Double, libraryKeyBase64: String, promise: Promise) = run(promise) {
        val bytes = Sfv1.seal(Base64.decode(libraryKeyBase64, Base64.DEFAULT), length.toInt(), maxPadding.toInt()) {
            sources.read(Uri.parse(uri), offset.toLong(), it)
        }
        val handle = UUID.randomUUID().toString()
        sealed[handle] = bytes
        Arguments.createMap().apply {
            putString("handle", handle)
            putInt("size", bytes.size)
        }
    }

    private fun sealedBytes(handle: String) = sealed[handle] ?: throw IllegalStateException("sealed_piece_gone")

    @ReactMethod
    fun readSealed(handle: String, offset: Double, length: Double, promise: Promise) = run(promise) {
        Base64.encodeToString(sealedBytes(handle), offset.toInt(), length.toInt(), Base64.NO_WRAP)
    }

    @ReactMethod
    fun freeSealed(handle: String) {
        sealed.remove(handle)
    }

    /**
     * One storage-tunnel `upload.data` message ("SFV1" | u32 metadata length | metadata JSON | bytes) from a slice of a
     * sealed piece, parked in React Native's blob store so that `WebSocket.send` never sees the bytes in JS.
     */
    @ReactMethod
    fun buildUploadFrame(handle: String, offset: Double, length: Double, uploadId: String, seq: Double, promise: Promise) = run(promise) {
        val blobs = context.getNativeModule(BlobModule::class.java) ?: throw IllegalStateException("blob_module_unavailable")
        val bytes = sealedBytes(handle)
        val checksum = MessageDigest.getInstance("SHA-256").run {
            update(bytes, offset.toInt(), length.toInt())
            hex(digest())
        }
        val frame = JSONObject()
            .put("kind", "upload.data").put("uploadId", uploadId).put("seq", seq.toInt())
            .put("checksum", "sha256:$checksum").put("ciphertextLength", length.toInt())
        val metadata = JSONObject().put("frame", frame).toString().toByteArray()
        val message = ByteBuffer.allocate(8 + metadata.size + length.toInt())
        message.put("SFV1".toByteArray()).putInt(metadata.size).put(metadata).put(bytes, offset.toInt(), length.toInt())
        Arguments.createMap().apply {
            putString("blobId", blobs.store(message.array()))
            putInt("size", message.capacity())
        }
    }

    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

    // --- the queue's records ---

    @ReactMethod
    fun listRecords(promise: Promise) = recordWriter.execute {
        settle(promise) {
            Arguments.createArray().apply {
                records.listFiles { file -> file.name.endsWith(".json") }?.forEach { pushString(String(AtomicFile(it).readFully())) }
            }
        }
    }

    @ReactMethod
    fun writeRecord(key: String, value: String, promise: Promise) = recordWriter.execute {
        settle(promise) {
            records.mkdirs()
            val file = AtomicFile(File(records, "$key.json"))
            val stream = file.startWrite()
            try {
                stream.write(value.toByteArray())
                file.finishWrite(stream)
            } catch (error: Exception) {
                file.failWrite(stream)
                throw error
            }
            null
        }
    }

    @ReactMethod
    fun removeRecord(key: String, promise: Promise) = recordWriter.execute {
        settle(promise) { AtomicFile(File(records, "$key.json")).delete(); null }
    }

    // --- in the background ---

    /** Shows or updates the progress notification that keeps the upload going in the background; a negative percent is "unknown". */
    @ReactMethod
    fun showUploading(channel: String, title: String, text: String, percent: Double) = onUiThread {
        val intent = UploadService.intent(context, channel, title, text, percent.toInt())
        if (serviceShown && !UploadService.timeUsedUp) return@onUiThread UploadService.update(context, intent)
        // Android renews the background time when the user opens the app: only then is a stopped service worth restarting.
        if (serviceShown && context.lifecycleState != LifecycleState.RESUMED) return@onUiThread
        try {
            UploadService.timeUsedUp = false
            UploadService.start(context, intent)
            if (serviceShown) return@onUiThread
            serviceShown = true
            // React Native stops JS timers in the background unless a headless task runs; JS ends it in `hideUploading`.
            HeadlessJsTaskContext.getInstance(context).startTask(HeadlessJsTaskConfig(KEEP_ALIVE_TASK, Arguments.createMap(), 0, true))
        } catch (error: RuntimeException) {
            // Not allowed from the background: the upload goes on while the app is in front.
            Log.w(TAG, "upload.service_not_started", error)
        }
    }

    @ReactMethod
    fun hideUploading() = onUiThread {
        if (serviceShown) UploadService.stop(context)
        serviceShown = false
    }

    @ReactMethod
    fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) = Unit

    @ReactMethod
    fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Double) = Unit

    companion object {
        private const val TAG = "SpaceUpload"
        /** The level every app compresses the library at (LIB-FMT-07). */
        private const val LIBRARY_COMPRESSION_LEVEL = 6
        private const val INFLATED_PART_BYTES = 2 * 1024 * 1024
        private const val PICK_FILES = 7411
        private const val PICK_FOLDER = 7412
        private const val TAKEN = "com.spacefleet.mobileupload.TAKEN"
        private val OPEN_FAILED = Regex("failed: (E[A-Z]+) \\(")
        const val SHARED_EVENT = "SpaceUploadShared"
        const val KEEP_ALIVE_TASK = "SpaceUploadKeepAlive"
    }
}
