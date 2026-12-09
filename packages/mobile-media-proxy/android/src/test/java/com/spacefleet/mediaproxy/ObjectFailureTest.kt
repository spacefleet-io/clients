package com.spacefleet.mediaproxy

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * @req PLAY-END-01
 * A piece the player asked the proxy for and did not get is the cause of an early end: JS logs it as a warning with a
 * code and the gateway's status only (never the error text, which carries the object key). A refusal the app already
 * shows the viewer is not a fault.
 */
class ObjectFailureTest {
  @Test fun gatewayStatusIsKeptAsUpstreamStatus() {
    assertEquals(ObjectFailure("upstream_status", 404), ObjectFailure.of(TunnelHttpException(404, "tunnel_download_failed: 404 key=secret code=-")))
  }

  @Test fun ioFailureIsNetwork() {
    assertEquals(ObjectFailure("network", null), ObjectFailure.of(java.io.IOException("unexpected end of stream on secret")))
  }

  @Test fun decryptFailureIsCoded() {
    assertEquals(ObjectFailure("decrypt_failed", null), ObjectFailure.of(javax.crypto.AEADBadTagException("Tag mismatch")))
  }

  @Test fun anythingElseIsUnknown() {
    assertEquals(ObjectFailure("unknown", null), ObjectFailure.of(IllegalStateException("spool_entry_gone: secret")))
  }

  @Test fun refusalsTheViewerSeesAreNotFaults() {
    assertNull(ObjectFailure.of(TunnelRefusedException(503, "free_playback_refused")))
    assertNull(ObjectFailure.of(IllegalStateException("profile_required")))
  }
}
