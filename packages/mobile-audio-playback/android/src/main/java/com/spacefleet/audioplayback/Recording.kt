package com.spacefleet.audioplayback

/**
 * Where the stored files and the chapters of one recording lie (DODO-LISTEN-02). The player holds the files; the system
 * and the listener see the chapters, which may start or end in the middle of a file.
 *
 * Both lists are in order and hold at least one entry; the first file starts at 0.
 */
class Recording(
    private val partStartsMs: List<Long>,
    private val chapterStartsMs: List<Long>,
    val durationMs: Long,
) {
    data class Point(val part: Int, val positionMs: Long)

    fun positionAt(part: Int, positionMs: Long): Long =
        (partStartsMs[part] + positionMs).coerceAtMost(partStartsMs.getOrElse(part + 1) { durationMs })

    fun pointAt(positionMs: Long): Point {
        val inside = positionMs.coerceIn(0, durationMs)
        val part = partStartsMs.indexOfLast { it <= inside }.coerceAtLeast(0)
        return Point(part, inside - partStartsMs[part])
    }

    /** What comes before the first chapter belongs to it. */
    fun chapterAt(positionMs: Long): Int = chapterStartsMs.indexOfLast { it <= positionMs }.coerceAtLeast(0)

    fun chapterStartMs(chapter: Int): Long = if (chapter == 0) 0 else chapterStartsMs[chapter]

    fun chapterDurationMs(chapter: Int): Long = chapterStartsMs.getOrElse(chapter + 1) { durationMs } - chapterStartMs(chapter)
}
