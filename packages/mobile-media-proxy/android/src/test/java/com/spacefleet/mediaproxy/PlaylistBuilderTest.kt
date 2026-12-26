package com.spacefleet.mediaproxy

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * FFmpeg takes the film's start from the first packet it reads: with the audio listed first, an audio pick near the start
 * drops the film's first keyframe and the picture jumps to the next one (#8033).
 *
 * @req PLAY-TRACK-14[badger-mobile,badger-tv]
 */
class PlaylistBuilderTest {
  private fun track(prefix: String) = HlsTrack("$prefix/init", null, listOf(HlsSegment("$prefix/0", 10.0, null)))

  @Test
  fun listsTheVideoBeforeTheAudio() {
    val session = HlsSession(
      id = "s1",
      mode = "vod",
      videos = listOf(HlsVideoVariant("v1080", "1080p", 6000, 1920, 1080, track("v1080"))),
      audio = listOf(
        HlsAudioVariant("en", "en", "English", true, track("en")),
        HlsAudioVariant("fr", "fr", "French", false, track("fr")),
      ),
    )
    val master = PlaylistBuilder.buildMasterPlaylist(session, "http://127.0.0.1:1")
    println("master playlist:\n$master")
    val urls = Regex("""(video|audio)-\w+(?=\.m3u8)""").findAll(master).map { it.value }.toList()
    assertEquals(listOf("video-v1080", "audio-en", "audio-fr"), urls)
  }
}
