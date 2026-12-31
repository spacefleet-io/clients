package com.spacefleet.mobileupload

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream

/**
 * @req PAR-UP-17
 * @req DODO-ADD-01
 * @bugfix @regression-proof
 *
 * Issue #9116: files shared to a closed app were refused. The app starts, copies them, and at the same moment deletes
 * the copies no import needs: the folder still being filled went with them.
 */
class FileCopiesTest {
    @get:Rule
    val temporary = TemporaryFolder()
    private val root get() = File(temporary.root, "copies")

    private fun bytes(text: String): InputStream = ByteArrayInputStream(text.toByteArray())
    private fun log(step: String, detail: Any?) = println("[PAR-UP-17 FileCopiesTest] $step $detail")

    @Test
    fun aCopyStillBeingMadeSurvivesTheClearUp() {
        val copies = FileCopies(root)
        val copy = copies.add("book.epub") {
            copies.deleteUnused(emptySet())
            bytes("a book")
        }
        log("copied", copy.exists())
        assertEquals("a book", copy.readText())
        copies.deleteUnused(emptySet())
        assertTrue("a finished copy in no import yet stays too", copy.exists())
    }

    @Test
    fun onlyTheNeededCopiesOfAnEarlierRunStay() {
        val earlier = FileCopies(root)
        val needed = earlier.add("needed.epub") { bytes("1") }
        val left = earlier.add("left.epub") { bytes("2") }

        FileCopies(root).deleteUnused(setOf(needed))
        log("after_restart", root.list()?.size)
        assertTrue(needed.exists())
        assertFalse(left.parentFile!!.exists())
    }

    @Test
    fun aFileThatCannotBeReadLeavesNothingBehind() {
        val copies = FileCopies(root)
        assertThrows(IOException::class.java) { copies.add("gone.epub") { throw IOException("file_unreadable") } }
        assertEquals(0, root.list()?.size)
    }

    @Test
    fun deletingLeavesAFileOutsideTheCopiesAlone() {
        val copies = FileCopies(root)
        val foreign = temporary.newFile("foreign.epub")
        val copy = copies.add("a/b.epub") { bytes("3") }
        assertEquals("a_b.epub", copy.name)

        copies.delete(foreign)
        copies.delete(copy)
        assertTrue(foreign.exists())
        assertFalse(copy.parentFile!!.exists())
    }
}
