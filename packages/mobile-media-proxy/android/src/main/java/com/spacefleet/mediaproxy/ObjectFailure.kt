package com.spacefleet.mediaproxy

import java.io.IOException
import java.security.GeneralSecurityException

/**
 * PLAY-END-01: an object the player asked for and did not get, as JS logs it (a warning, a Bugsink report with error
 * reports on): a fixed [reason] code and the gateway's own status when it answered one. Never the error text, which
 * carries the object key. iOS twin: `ObjectFailure.swift`.
 */
data class ObjectFailure(val reason: String, val upstreamStatus: Int?) {
  companion object {
    /** Null for a refusal the app already shows the viewer (free playback refused, profile required): not a fault. */
    fun of(error: Throwable): ObjectFailure? = when {
      error is TunnelRefusedException || error.message == "profile_required" -> null
      error is TunnelHttpException -> ObjectFailure("upstream_status", error.code)
      error is GeneralSecurityException -> ObjectFailure("decrypt_failed", null)
      error is IOException -> ObjectFailure("network", null)
      else -> ObjectFailure("unknown", null)
    }
  }
}
