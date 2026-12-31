package com.spacefleet.mobileupload

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.Collections
import java.util.UUID

/** Our copies of other apps' files, each alone in a folder under [root] so that it keeps its own name. */
internal class FileCopies(private val root: File) {
    /** Folders made since the app started: their file may still be on its way in, or in no import yet. */
    private val fresh = Collections.synchronizedSet(HashSet<File>())

    fun add(name: String, open: () -> InputStream): File {
        val folder = File(root, UUID.randomUUID().toString())
        val target = File(folder, name.replace('/', '_'))
        // Before the folder is there: [deleteUnused] runs at the same moment when a share started the app.
        fresh.add(folder)
        try {
            if (!folder.mkdirs()) throw IOException("copy_failed")
            open().use { from -> target.outputStream().use { from.copyTo(it, 1 shl 16) } }
        } catch (error: Exception) {
            delete(target)
            throw error
        }
        return target
    }

    /** Deletes one copy; a file that is not ours stays. */
    fun delete(copy: File) {
        val folder = copy.parentFile?.takeIf { it.parentFile == root } ?: return
        fresh.remove(folder)
        folder.deleteRecursively()
    }

    /** Deletes the copies an earlier run of the app left, except the [needed] ones. */
    fun deleteUnused(needed: Set<File>) {
        val folders = root.listFiles() ?: return
        // Asked after the listing: a copy started in between is then not in the list.
        val inUse = synchronized(fresh) { fresh + needed.mapNotNull { it.parentFile } }
        folders.forEach { if (it !in inUse) it.deleteRecursively() }
    }
}
