package com.spacefleet.mediasession

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.util.Log

/**
 * Android audio focus and `ACTION_AUDIO_BECOMING_NOISY` for a player that has none of its own: mpv (PLAY-FOCUS-01) and
 * the system's voices (DODO-SPEAK-05). The decisions are [AudioFocusPolicy]'s; [setPaused] carries out its pauses and
 * resumes, and the player reports them back through [onPauseChanged] like the user's own.
 *
 * With [pauseWhenDucked] a short sound over the player (a navigation prompt) pauses it instead of lowering it, as
 * spoken words need. Main thread only.
 */
class MediaAudioFocus(
  context: Context,
  private val mainHandler: Handler,
  contentType: Int,
  private val pauseWhenDucked: Boolean,
  private val setPaused: (Boolean) -> Unit,
) {
  private val appContext = context.applicationContext
  private val audioManager = appContext.getSystemService(AudioManager::class.java)
  private val policy = AudioFocusPolicy()
  private var released = false

  private val focusRequest: AudioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
    .setAudioAttributes(
      AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(contentType).build(),
    )
    .setWillPauseWhenDucked(pauseWhenDucked)
    .setOnAudioFocusChangeListener({ change -> onFocusChange(change) }, mainHandler)
    .build()

  private val noisyReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action != AudioManager.ACTION_AUDIO_BECOMING_NOISY) return
      mainHandler.post {
        if (released) return@post
        Log.i(TAG, "focus.becoming_noisy playing=${policy.playing}")
        apply(policy.onBecomingNoisy())
      }
    }
  }

  fun onPauseChanged(paused: Boolean) {
    if (!released) apply(policy.onPauseChanged(paused))
  }

  fun onLoaded() {
    if (!released) apply(policy.onLoaded())
  }

  fun onEnded() {
    if (!released) apply(policy.onEnded())
  }

  /** Player closed: gives the focus back and stops listening. */
  fun release() {
    if (released) return
    apply(policy.onRelease())
    released = true
    Log.i(TAG, "focus.released")
  }

  private fun onFocusChange(change: Int) {
    if (released) return
    val mapped = when (change) {
      AudioManager.AUDIOFOCUS_GAIN -> AudioFocusPolicy.Change.GAIN
      AudioManager.AUDIOFOCUS_LOSS -> AudioFocusPolicy.Change.LOSS
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> AudioFocusPolicy.Change.LOSS_TRANSIENT
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK ->
        if (pauseWhenDucked) AudioFocusPolicy.Change.LOSS_TRANSIENT else AudioFocusPolicy.Change.LOSS_TRANSIENT_CAN_DUCK
      else -> return
    }
    Log.i(TAG, "focus.change $mapped playing=${policy.playing} pausedByFocusLoss=${policy.pausedByFocusLoss}")
    apply(policy.onFocusChange(mapped))
  }

  private fun apply(effects: List<AudioFocusPolicy.Effect>) {
    for (effect in effects) {
      when (effect) {
        AudioFocusPolicy.Effect.REQUEST_FOCUS -> {
          val result = audioManager.requestAudioFocus(focusRequest)
          Log.i(TAG, "focus.request result=$result")
          apply(policy.onRequestResult(result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED))
        }
        AudioFocusPolicy.Effect.ABANDON_FOCUS -> {
          audioManager.abandonAudioFocusRequest(focusRequest)
          Log.i(TAG, "focus.abandon")
        }
        AudioFocusPolicy.Effect.PAUSE -> pause(true)
        AudioFocusPolicy.Effect.RESUME -> pause(false)
        AudioFocusPolicy.Effect.REGISTER_NOISY ->
          appContext.registerReceiver(noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        AudioFocusPolicy.Effect.UNREGISTER_NOISY ->
          runCatching { appContext.unregisterReceiver(noisyReceiver) }
      }
    }
  }

  private fun pause(paused: Boolean) {
    Log.i(TAG, "focus.${if (paused) "pause" else "resume"}")
    setPaused(paused)
  }

  private companion object {
    const val TAG = "MediaAudioFocus"
  }
}
