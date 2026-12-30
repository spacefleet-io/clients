package com.spacefleet.audioplayback

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * @req DODO-LISTEN-02[dodo]
 *
 * The system's card and the headphones follow the chapters while the player holds the stored files. Here a chapter runs
 * over the end of the first file, and the first chapter starts after an opening without a title.
 */
class RecordingTest {
    private val recording = Recording(
        partStartsMs = listOf(0, 10_000),
        chapterStartsMs = listOf(500, 4_000, 13_000),
        durationMs = 20_000,
    )

    @Test
    fun aMomentOfAFileIsAMomentOfTheRecording() {
        assertEquals(0, recording.positionAt(0, 0))
        assertEquals(12_500, recording.positionAt(1, 2_500))
        // A file that turns out longer than its header said ends where the next one starts.
        assertEquals(10_000, recording.positionAt(0, 10_400))
        assertEquals(20_000, recording.positionAt(1, 10_400))
    }

    @Test
    fun aMomentOfTheRecordingIsFoundInItsFile() {
        assertEquals(Recording.Point(0, 9_999), recording.pointAt(9_999))
        assertEquals(Recording.Point(1, 0), recording.pointAt(10_000))
        assertEquals(Recording.Point(1, 3_000), recording.pointAt(13_000))
        assertEquals(Recording.Point(0, 0), recording.pointAt(-5))
        assertEquals(Recording.Point(1, 10_000), recording.pointAt(99_000))
    }

    @Test
    fun whatComesBeforeTheFirstChapterBelongsToIt() {
        assertEquals(0, recording.chapterAt(0))
        assertEquals(0, recording.chapterAt(3_999))
        assertEquals(1, recording.chapterAt(4_000))
        assertEquals(1, recording.chapterAt(12_999))
        assertEquals(2, recording.chapterAt(20_000))
        assertEquals(0, recording.chapterStartMs(0))
        assertEquals(4_000, recording.chapterDurationMs(0))
        assertEquals(9_000, recording.chapterDurationMs(1))
        assertEquals(7_000, recording.chapterDurationMs(2))
    }
}
