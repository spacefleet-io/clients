package com.spacefleet.audioplayback

import android.net.Uri
import android.system.ErrnoException
import android.util.Base64
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** The native half of src/opusCopy.ts: one song at a time, on its own thread, into the app's cache folder. */
class OpusCopyModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val worker = Executors.newSingleThreadExecutor()
    private val folder = File(context.cacheDir, "opus-copies")
    private val cancelled = ConcurrentHashMap.newKeySet<String>()
    @Volatile private var closed = false

    init {
        // Copies an earlier run of the app left behind when it was killed.
        worker.execute { folder.deleteRecursively() }
    }

    override fun getName() = NAME

    override fun invalidate() {
        closed = true
        worker.shutdown()
        super.invalidate()
    }

    @ReactMethod
    fun encode(job: String, uri: String, tagsBase64: String, bitrateKbps: Double, promise: Promise) = worker.execute {
        val file = File(folder, "${UUID.randomUUID()}.opus")
        try {
            folder.mkdirs()
            val started = System.nanoTime()
            val samples = file.outputStream().buffered().use { out ->
                OpusCopyEncoder(context) { closed || job in cancelled }
                    .encode(Uri.parse(uri), Base64.decode(tagsBase64, Base64.DEFAULT), (bitrateKbps * 1000).toInt(), out)
            }
            Log.i(TAG, "opus.copy.made samples=$samples bytes=${file.length()} ms=${(System.nanoTime() - started) / 1_000_000}")
            promise.resolve(Arguments.createMap().apply {
                putString("uri", Uri.fromFile(file).toString())
                putDouble("sizeBytes", file.length().toDouble())
                putDouble("samples", samples.toDouble())
            })
        } catch (error: Exception) {
            file.delete()
            Log.w(TAG, "opus.copy.failed", error)
            // The message of a file that does not open names the file.
            val message = error.message.takeUnless { error is FileNotFoundException }
            promise.reject(codeOf(error), message ?: error.javaClass.simpleName, error)
        } finally {
            cancelled.remove(job)
        }
    }

    @ReactMethod
    fun cancel(job: String, promise: Promise) {
        cancelled.add(job)
        promise.resolve(null)
    }

    @ReactMethod
    fun discard(uri: String, promise: Promise) = worker.execute {
        File(Uri.parse(uri).path.orEmpty()).takeIf { it.parentFile == folder }?.delete()
        promise.resolve(null)
    }

    /** A file that cannot be read or written may work later; anything else is a song this phone cannot copy. */
    private fun codeOf(error: Exception): String = when {
        error is CancellationException -> "opus_copy_cancelled"
        error is SecurityException || generateSequence<Throwable>(error) { it.cause }.any { it is ErrnoException } -> "opus_copy_io"
        else -> "opus_copy_unsupported"
    }

    companion object {
        const val NAME = "OpusCopy"
        private const val TAG = "OpusCopy"
    }
}
