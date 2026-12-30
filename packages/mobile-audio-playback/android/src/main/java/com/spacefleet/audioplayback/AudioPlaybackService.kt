package com.spacefleet.audioplayback

import android.app.PendingIntent
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/**
 * The music player of a suite phone app (Parrot, PAR-PLAY-01): one ExoPlayer inside a Media3 MediaSessionService. The
 * service is what keeps music going with the app in the background, and its session drives the media notification,
 * the lock screen and headset buttons (PAR-PLAY-03). The app's JS talks to it through `AudioPlaybackModule`'s
 * MediaController, like any other controller.
 */
class AudioPlaybackService : MediaSessionService() {
    private var session: MediaSession? = null
    private var networkWatch: ConnectivityManager.NetworkCallback? = null
    private lateinit var sound: ExoPlayer

    override fun onCreate() {
        super.onCreate()
        // A raw AAC (ADTS) file has no index and no length, so ExoPlayer by default gives it no duration and cannot seek
        // in it (the bar shows --:--). Estimating both from the average frame size, as browsers do, gives it a
        // duration and seeking (PAR-FMT-01).
        val extractors = DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true)
        // ParrotRenderersFactory adds Parrot's own Apple Lossless (ALAC) decoder, which Android lacks (PAR-FMT-01), and
        // plays each song at its own even-volume gain, switched sample-exactly between songs (PAR-PLAY-03 item 2).
        val player = ExoPlayer.Builder(this, ParrotRenderersFactory(this), DefaultMediaSourceFactory(this, extractors))
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                /* handleAudioFocus= */ true,
            )
            .setHandleAudioBecomingNoisy(true)
            // The media comes from the loopback proxy, which fetches from the network: keep Wi-Fi up while playing.
            .setWakeMode(C.WAKE_MODE_NETWORK)
            // The OS card's and headset's seek-back and seek-forward step 10 seconds, like every player (PLAY-OSMEDIA-01).
            .setSeekBackIncrementMs(SEEK_STEP_MS)
            .setSeekForwardIncrementMs(SEEK_STEP_MS)
            .build()
            // Songs added with "Play next" or "Add to queue" keep their place with shuffle on (PAR-CARD-01).
            .apply { setShuffleOrder(UpNextShuffleOrder(IntArray(0))) }
        // Turning shuffle on while a queue plays draws a new order with the playing song first (PAR-PLAY-15).
        player.addListener(ShuffleRedraw(player))
        val builder = MediaSession.Builder(this, player)
        packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
            builder.setSessionActivity(
                PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
            )
        }
        session = builder.build()
        sound = player
        running = this
        watchNetwork(player)
    }

    /** The player of recorded books (DODO-LISTEN-02), which the session shows from the first one on. */
    private fun recordingPlayer(): RecordingPlayer = recordings ?: RecordingPlayer(sound).also {
        recordings = it
        session?.player = it
    }

    /**
     * A song that could not load because the network was gone (an IO error) loads again when the network comes back,
     * so the queue goes on by itself (PAR-PLAY-12): `prepare()` keeps the queue and the position, and plays only if
     * the player was meant to play, so a paused player stays paused. The app's JS sleeps in the background, so the
     * service watches the network itself. A network error in the first seconds after the return (the network was not
     * settled yet) loads the song once more, a moment later.
     */
    private fun watchNetwork(player: ExoPlayer) {
        val connectivity = getSystemService(ConnectivityManager::class.java) ?: return
        val returns = NetworkReturn()
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                val handle = network.networkHandle
                if (!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return returns.unvalidated(handle)
                if (!returns.validated(handle, SystemClock.elapsedRealtime())) return
                val error = player.playerError
                val retry = NetworkReturn.retries(error?.errorCode)
                Log.i(
                    TAG,
                    "audio.network.back network=$handle error=${error?.errorCodeName ?: "-"} retry=$retry " +
                        "play_when_ready=${player.playWhenReady} index=${player.currentMediaItemIndex} " +
                        "count=${player.mediaItemCount} position_ms=${player.currentPosition}",
                )
                if (retry) player.prepare()
            }

            override fun onLost(network: Network) {
                Log.i(TAG, "audio.network.lost network=${network.networkHandle}")
                returns.lost(network.networkHandle)
            }
        }
        val main = Handler(Looper.getMainLooper())
        player.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
                if (!returns.settling(error.errorCode, SystemClock.elapsedRealtime())) return
                Log.i(TAG, "audio.network.settle_retry error=${error.errorCodeName} index=${player.currentMediaItemIndex} position_ms=${player.currentPosition}")
                // Unless something else (the app's own retry, a new queue) cleared the error meanwhile.
                main.postDelayed({ if (player.playerError != null) player.prepare() }, SETTLE_RETRY_DELAY_MS)
            }
        })
        // Called on the main thread, where the player lives.
        connectivity.registerDefaultNetworkCallback(callback, main)
        networkWatch = callback
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    /** Swiping the app away stops the service only when nothing is playing; playing music keeps going. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = session?.player
        if (player == null || !player.playWhenReady || player.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        networkWatch?.let { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it) }
        networkWatch = null
        session?.run {
            player.release()
            release()
        }
        session = null
        running = null
        recordings = null
        super.onDestroy()
    }

    companion object {
        private const val SEEK_STEP_MS = 10_000L
        private const val SETTLE_RETRY_DELAY_MS = 2_000L
        private const val TAG = "AudioPlayback"

        private var running: AudioPlaybackService? = null

        /** Set once the running service has played a recording; main thread only. */
        var recordings: RecordingPlayer? = null
            private set

        /** Needs a running service, which a connected controller has. */
        fun openRecordings(): RecordingPlayer = checkNotNull(running) { "the audio service is not running" }.recordingPlayer()
    }
}
