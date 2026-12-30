package com.spacefleet.mpvplayback.mpv

import android.content.Context
import android.media.AudioAttributes
import android.os.Handler
import android.util.Log
import com.spacefleet.mediasession.MediaAudioFocus
import `is`.xyz.mpv.MPVLib

/**
 * Audio focus for the mpv player (PLAY-FOCUS-01): hands mpv's state to the shared [MediaAudioFocus]. Parrot's phone
 * player gets the same behaviour from Media3's ExoPlayer (`handleAudioFocus = true`, `setHandleAudioBecomingNoisy`);
 * libmpv has none of its own.
 *
 * Pausing and resuming set mpv's `pause` property, the same path as the player's own pause button
 * (`MpvControl.setPaused`), so the JS snapshot, the player controls and the OS media card (PLAY-OSMEDIA-01) all show
 * the pause. mpv calls from its observer thread, [MediaAudioFocus] wants [mainHandler]'s.
 */
class MpvAudioFocus(context: Context, private val mainHandler: Handler) : MPVLib.EventObserver {
  private val focus = MediaAudioFocus(
    context,
    mainHandler,
    AudioAttributes.CONTENT_TYPE_MOVIE,
    // A "can duck" loss: the system lowers the volume itself, no pause for a notification sound.
    pauseWhenDucked = false,
    ::setPause,
  )

  override fun eventProperty(property: String) = Unit
  override fun eventProperty(property: String, value: Long) = Unit
  override fun eventProperty(property: String, value: String) = Unit
  override fun eventProperty(property: String, value: Double) = Unit

  override fun eventProperty(property: String, value: Boolean) {
    if (property == "pause") mainHandler.post { focus.onPauseChanged(value) }
  }

  override fun event(eventId: Int) {
    when (eventId) {
      MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED -> mainHandler.post { focus.onLoaded() }
      MPVLib.MpvEvent.MPV_EVENT_END_FILE, MPVLib.MpvEvent.MPV_EVENT_IDLE -> mainHandler.post { focus.onEnded() }
    }
  }

  /** Main thread (engine teardown). */
  fun release() = focus.release()

  private fun setPause(paused: Boolean) {
    // The core may already be gone at teardown.
    runCatching { MpvGuard.setPropertyBoolean("pause", paused) }
      .onFailure { Log.w("MpvAudioFocus", "focus.set_pause failed: ${it.message}") }
  }
}
