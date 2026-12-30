package com.spacefleet.audioplayback

import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingSimpleBasePlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/**
 * A recorded book as the system sees it (DODO-LISTEN-02): its chapters are the playlist, so the notification, the lock
 * screen, the headphones and a car show and change chapters, while [sound] plays the stored files.
 */
@UnstableApi
class RecordingPlayer(val sound: ExoPlayer) : ForwardingSimpleBasePlayer(sound) {
    private val main = Handler(Looper.getMainLooper())
    private var recording: Recording? = null
    private var chapters: List<SimpleBasePlayer.MediaItemData> = emptyList()
    private var shownChapter = 0

    /** Hears of each change of [sound], and every second while it plays. */
    var heard: ((isTick: Boolean) -> Unit)? = null

    private val tick = object : Runnable {
        override fun run() {
            if (!sound.isPlaying) return
            recording?.let { if (it.chapterAt(positionMs(it)) != shownChapter) invalidateState() }
            heard?.invoke(true)
            main.postDelayed(this, TICK_MS)
        }
    }

    init {
        sound.addListener(object : Player.Listener {
            override fun onEvents(player: Player, events: Player.Events) {
                heard?.invoke(false)
                main.removeCallbacks(tick)
                if (sound.isPlaying) main.postDelayed(tick, TICK_MS)
            }
        })
    }

    /** Plays [files] as [recording]; [cards] is what the system shows for each chapter. */
    fun open(recording: Recording, cards: List<MediaItem>, files: List<MediaItem>, from: Recording.Point, rate: Float, volume: Float) {
        this.recording = recording
        chapters = cards.mapIndexed { index, card ->
            SimpleBasePlayer.MediaItemData.Builder(card.mediaId)
                .setMediaItem(card)
                .setMediaMetadata(card.mediaMetadata)
                .setDurationUs(recording.chapterDurationMs(index) * 1000)
                .setIsSeekable(true)
                .build()
        }
        // Speech: another app's short sound pauses it instead of covering it.
        sound.setAudioAttributes(
            AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(),
            /* handleAudioFocus= */ true,
        )
        sound.setPlaybackSpeed(rate)
        sound.volume = volume
        sound.setMediaItems(files, from.part, from.positionMs)
        sound.prepare()
        sound.play()
    }

    fun close() {
        recording = null
        sound.stop()
        sound.clearMediaItems()
    }

    private fun positionMs(recording: Recording) = recording.positionAt(sound.currentMediaItemIndex, sound.currentPosition)

    override fun getState(): State {
        val state = super.getState()
        val recording = recording ?: return state
        val chapter = recording.chapterAt(positionMs(recording))
        shownChapter = chapter
        val startMs = recording.chapterStartMs(chapter)
        val lengthMs = recording.chapterDurationMs(chapter)
        val inChapter = { ms: Long -> (ms - startMs).coerceIn(0, lengthMs) }
        val built = state.buildUpon()
            .setPlaylist(chapters)
            .setCurrentMediaItemIndex(chapter)
            .setContentPositionMs(SimpleBasePlayer.PositionSupplier { inChapter(positionMs(recording)) })
            .setContentBufferedPositionMs(
                SimpleBasePlayer.PositionSupplier { inChapter(recording.positionAt(sound.currentMediaItemIndex, sound.bufferedPosition)) },
            )
            .setAvailableCommands(
                state.availableCommands.buildUpon()
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                    .addIf(Player.COMMAND_SEEK_TO_NEXT, chapter < chapters.lastIndex)
                    .addIf(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, chapter < chapters.lastIndex)
                    .build(),
            )
        // The files' own steps are nothing to the system; a jump is, told as a moment of the chapter.
        if (state.hasPositionDiscontinuity) {
            if (state.positionDiscontinuityReason == Player.DISCONTINUITY_REASON_SEEK) {
                built.setPositionDiscontinuity(Player.DISCONTINUITY_REASON_SEEK, inChapter(positionMs(recording)))
            } else {
                built.clearPositionDiscontinuity()
            }
        }
        return built.build()
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        val recording = recording ?: return super.handleSeek(mediaItemIndex, positionMs, seekCommand)
        val toMs = when {
            // A few seconds back or forward may lead into another chapter.
            seekCommand == Player.COMMAND_SEEK_BACK -> positionMs(recording) - sound.seekBackIncrement
            seekCommand == Player.COMMAND_SEEK_FORWARD -> positionMs(recording) + sound.seekForwardIncrement
            mediaItemIndex == C.INDEX_UNSET -> return Futures.immediateVoidFuture()
            else -> recording.chapterStartMs(mediaItemIndex) + if (positionMs == C.TIME_UNSET) 0 else positionMs
        }
        val point = recording.pointAt(toMs)
        sound.seekTo(point.part, point.positionMs)
        return Futures.immediateVoidFuture()
    }

    private companion object {
        const val TICK_MS = 1_000L
    }
}
