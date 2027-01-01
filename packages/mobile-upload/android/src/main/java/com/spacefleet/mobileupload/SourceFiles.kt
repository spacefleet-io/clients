package com.spacefleet.mobileupload

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import android.util.Log
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.util.Collections
import java.util.UUID

internal class SourceFile(val uri: Uri, val name: String, val size: Long, val relativePath: String = name)

/**
 * The files an import reads, from the pick until the last byte is sent, which may be after the app was restarted. A
 * picked file is read where it lies through a permission Android saves for us; a file shared by another app comes with a
 * permission that dies with the screen, so it is copied into the app's private storage.
 */
internal class SourceFiles(private val context: Context) {
    private val resolver get() = context.contentResolver
    private val copies = File(context.noBackupFilesDir, "space-upload/copies")

    /** Given out since the app started: they may be on a review screen, in no import yet, so [releaseUnused] skips them. */
    private val fresh = Collections.synchronizedSet(HashSet<String>())

    fun picked(uris: List<Uri>): List<SourceFile> {
        val known = resolver.persistedUriPermissions.mapTo(HashSet()) { it.uri }
        var room = PERMISSION_LIMIT - known.size
        return uris.map { uri ->
            val kept = uri in known || (room > 0 && keepPermission(uri).also { if (it) room -= 1 })
            val file = if (kept) describe(uri) else null
            (file ?: copy(uri)).also { fresh.add(it.uri.toString()) }
        }
    }

    fun shared(uris: List<Uri>): List<SourceFile> = uris.map { uri -> copy(uri).also { fresh.add(it.uri.toString()) } }

    /** Every file under a picked folder, with its path starting at the folder's own name. */
    fun folder(tree: Uri): List<SourceFile> {
        if (!keepPermission(tree)) throw IOException("folder_permission_refused")
        fresh.add(tree.toString())
        val rootId = DocumentsContract.getTreeDocumentId(tree)
        val rootName = resolver.query(DocumentsContract.buildDocumentUriUsingTree(tree, rootId), arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)
            ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "folder"
        val found = ArrayList<SourceFile>()
        val pending = ArrayDeque(listOf(rootId to rootName))
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE)
        while (pending.isNotEmpty()) {
            val (id, path) = pending.removeFirst()
            val rows = resolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, id), columns, null, null, null)
                ?: throw IOException("folder_unreadable")
            rows.use {
                while (it.moveToNext()) {
                    val child = it.getString(0)
                    val name = it.getString(1) ?: continue
                    if (name.startsWith(".")) continue
                    if (it.getString(2) == Document.MIME_TYPE_DIR) pending.add(child to "$path/$name")
                    else found.add(SourceFile(DocumentsContract.buildDocumentUriUsingTree(tree, child), name, it.getLong(3), "$path/$name"))
                }
            }
        }
        return found
    }

    fun read(uri: Uri, offset: Long, into: ByteBuffer) = open(uri) { stream ->
        val channel = stream.channel
        channel.position(offset)
        while (into.hasRemaining()) if (channel.read(into) < 0) throw IOException("short_read")
    }

    fun <T> open(uri: Uri, use: (FileInputStream) -> T): T {
        val descriptor = resolver.openFileDescriptor(uri, "r") ?: throw IOException("file_unreadable")
        return descriptor.use { FileInputStream(it.fileDescriptor).use(use) }
    }

    /** Gives back one file: our copy is deleted, a permission saved for this file alone is dropped. */
    fun release(uri: Uri) {
        fresh.remove(uri.toString())
        if (uri.scheme == "file") {
            val folder = File(uri.path ?: return).parentFile ?: return
            if (folder.parentFile == copies) folder.deleteRecursively()
        } else if (resolver.persistedUriPermissions.any { it.uri == uri }) {
            resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    /** Gives back everything an earlier run of the app left that no import in [needed] reads. */
    fun releaseUnused(needed: Set<String>) {
        val inUse = synchronized(fresh) { needed + fresh }
        copies.listFiles()?.forEach { folder ->
            if (inUse.none { it.startsWith(Uri.fromFile(folder).toString() + "/") }) folder.deleteRecursively()
        }
        resolver.persistedUriPermissions.forEach { permission ->
            val uri = permission.uri.toString()
            if (inUse.none { it == uri || it.startsWith("$uri/document/") }) {
                resolver.releasePersistableUriPermission(permission.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }
    }

    private fun keepPermission(uri: Uri) = try {
        resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        true
    } catch (error: SecurityException) {
        Log.w(TAG, "upload.permission_not_kept", error)
        false
    }

    private fun nameAndSize(uri: Uri): Pair<String, Long?> {
        if (uri.scheme != "file") {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst()) return (it.getString(0) ?: "file") to (if (it.isNull(1)) null else it.getLong(1))
            }
        }
        return (uri.lastPathSegment ?: "file") to null
    }

    /** Null when the app holding the file does not tell its size: only a copy can. */
    private fun describe(uri: Uri): SourceFile? {
        val (name, size) = nameAndSize(uri)
        return size?.let { SourceFile(uri, name, it) }
    }

    private fun copy(uri: Uri): SourceFile {
        val name = nameAndSize(uri).first.replace('/', '_')
        val folder = File(copies, UUID.randomUUID().toString())
        if (!folder.mkdirs()) throw IOException("copy_failed")
        val target = File(folder, name)
        try {
            val input = resolver.openInputStream(uri) ?: throw IOException("file_unreadable")
            input.use { from -> target.outputStream().use { from.copyTo(it, 1 shl 16) } }
        } catch (error: Exception) {
            folder.deleteRecursively()
            throw error
        }
        return SourceFile(Uri.fromFile(target), name, target.length())
    }

    companion object {
        private const val TAG = "SpaceUpload"

        /** Android silently forgets the oldest saved permissions past 512 (128 before Android 11); some are left to spare. */
        private val PERMISSION_LIMIT = if (Build.VERSION.SDK_INT >= 30) 480 else 100
    }
}
