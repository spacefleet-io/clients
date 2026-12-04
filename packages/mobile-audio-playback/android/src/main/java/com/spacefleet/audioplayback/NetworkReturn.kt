package com.spacefleet.audioplayback

/**
 * When the phone's network comes back (PAR-PLAY-12): a song that could not load while offline is loaded again then, so
 * the queue goes on by itself. Fed the default network's callbacks by network handle; a return is a validated network
 * after none, or another validated network than the last one (Wi-Fi to mobile data). Capability updates of the same
 * validated network (signal strength) are not returns, so they never load the song again in a loop. The first seconds
 * after a return the network is not settled (the storage gateway answers late, a fetch started offline is still
 * failing): a song that fails with a network error then is loaded again once more ([settling]). Pure: the player service
 * feeds it, with `SystemClock.elapsedRealtime()` times.
 */
class NetworkReturn {
    private var current: Long? = null
    /** Whether any network change was seen: the first validated network when the service starts is not a return to settle. */
    private var seen = false
    private var returnedAtMs: Long? = null
    private var settleSpent = false

    /** The default network `network` is validated (reaches the internet) at `nowMs`; true when that is a return. */
    fun validated(network: Long, nowMs: Long): Boolean {
        val back = current != network
        if (back && seen) {
            returnedAtMs = nowMs
            settleSpent = false
        }
        seen = true
        current = network
        return back
    }

    /** The default network `network` no longer reaches the internet. */
    fun unvalidated(network: Long) = lost(network)

    /** The default network `network` is gone. */
    fun lost(network: Long) {
        seen = true
        if (current == network) {
            current = null
            returnedAtMs = null
        }
    }

    /**
     * Whether a song the player stopped on with `errorCode` at `nowMs` loads again now: a network error within
     * [SETTLE_MS] of a return, once per return, so it never loops. Offline it waits for the return instead.
     */
    fun settling(errorCode: Int?, nowMs: Long): Boolean {
        val at = returnedAtMs ?: return false
        if (!retries(errorCode) || settleSpent || current == null || nowMs - at > SETTLE_MS) return false
        settleSpent = true
        return true
    }

    companion object {
        /** How long after a return the network counts as settling. */
        const val SETTLE_MS = 30_000L

        /** Whether a player stopped on `errorCode` (a Media3 PlaybackException code) loads again on a return: IO errors only. */
        fun retries(errorCode: Int?): Boolean = errorCode != null && errorCode in 2000..2999
    }
}
