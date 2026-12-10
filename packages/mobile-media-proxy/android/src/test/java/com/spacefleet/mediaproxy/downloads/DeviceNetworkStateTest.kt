package com.spacefleet.mediaproxy.downloads

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @req OFFL-NET-01[badger-mobile]
 * @req OFFL-NET-01[parrot]
 *
 * Chris 2026-12-10 (Pixel, train): a weak link read as "online" because the device signal only asked whether an
 * interface was attached. The default-network watcher now also reports whether Android validated the link, and pushes
 * every change at once so the apps' reachability tracker re-checks the server without waiting for the 3 s poll.
 */
class DeviceNetworkStateTest {
  private fun json(state: DeviceNetworkState) = JSONObject(state.snapshotJson())

  @Test
  fun `starts with no network`() {
    val state = DeviceNetworkState()
    assertEquals("none", json(state).getString("networkType"))
    assertFalse(json(state).getBoolean("validated"))
  }

  @Test
  fun `reports the type and validation of the default network and only changes count`() {
    val state = DeviceNetworkState()
    assertTrue(state.capabilities(1L, "cellular", validated = false))
    assertEquals("cellular", json(state).getString("networkType"))
    assertFalse(json(state).getBoolean("validated"))
    // Same again (Android repeats capability callbacks for bandwidth changes): not a change.
    assertFalse(state.capabilities(1L, "cellular", validated = false))
    // Android validates the link: a change.
    assertTrue(state.capabilities(1L, "cellular", validated = true))
    assertTrue(json(state).getBoolean("validated"))
    // Validation lost on the same link (captive or half-dead): a change.
    assertTrue(state.capabilities(1L, "cellular", validated = false))
    assertFalse(json(state).getBoolean("validated"))
  }

  @Test
  fun `a new default network replaces the old one`() {
    val state = DeviceNetworkState()
    state.capabilities(1L, "cellular", validated = true)
    assertTrue(state.capabilities(2L, "wifi", validated = false))
    assertEquals("wifi", json(state).getString("networkType"))
    // The old network going away afterwards does not drop the new one.
    assertFalse(state.lost(1L))
    assertEquals("wifi", json(state).getString("networkType"))
  }

  @Test
  fun `losing the default network goes to none`() {
    val state = DeviceNetworkState()
    state.capabilities(3L, "wifi", validated = true)
    assertTrue(state.lost(3L))
    assertEquals("none", json(state).getString("networkType"))
    assertFalse(json(state).getBoolean("validated"))
    assertNull(state.currentNetworkId)
    // Lost twice: no second change.
    assertFalse(state.lost(3L))
  }

  @Test
  fun `a rapid on off on train sequence reports each real change once`() {
    val state = DeviceNetworkState()
    val seen = mutableListOf<String>()
    val steps = listOf(
      { state.capabilities(1L, "cellular", false) },
      { state.capabilities(1L, "cellular", false) },
      { state.lost(1L) },
      { state.lost(1L) },
      { state.capabilities(2L, "cellular", true) },
      { state.capabilities(2L, "cellular", true) },
      { state.capabilities(2L, "cellular", false) },
      { state.lost(2L) },
      { state.capabilities(3L, "wifi", true) },
    )
    for (step in steps) if (step()) seen += state.snapshotJson()
    assertEquals(6, seen.size)
    assertEquals("wifi", JSONObject(seen.last()).getString("networkType"))
    assertTrue(JSONObject(seen.last()).getBoolean("validated"))
  }

  // Chris's Pixel 2026-12-10 14:23:55: an always-on VPN stayed the default network after cellular dropped, with
  // no underlying network. The engine logged `type=other` and both apps read ONLINE while the phone was offline.
  @Test
  fun `a VPN with no underlying network is no network`() {
    assertEquals("none", DeviceNetworkState.networkTypeOf(wifi = false, ethernet = false, cellular = false, vpn = true, validated = false))
  }

  @Test
  fun `a VPN over a real link reports that link`() {
    // Android 10+: the VPN network carries the transports of its underlying networks.
    assertEquals("cellular", DeviceNetworkState.networkTypeOf(wifi = false, ethernet = false, cellular = true, vpn = true, validated = false))
    assertEquals("wifi", DeviceNetworkState.networkTypeOf(wifi = true, ethernet = false, cellular = false, vpn = true, validated = true))
    // A validated VPN over a transport we do not name (USB, Bluetooth tethering) still counts.
    assertEquals("other", DeviceNetworkState.networkTypeOf(wifi = false, ethernet = false, cellular = false, vpn = true, validated = true))
  }

  @Test
  fun `plain transports keep their names whether or not validated`() {
    // Unvalidated cellular (Pixel 14:24:55-14:26:35) is attached; validation only hints, the server probe decides.
    assertEquals("cellular", DeviceNetworkState.networkTypeOf(wifi = false, ethernet = false, cellular = true, vpn = false, validated = false))
    assertEquals("ethernet", DeviceNetworkState.networkTypeOf(wifi = false, ethernet = true, cellular = false, vpn = false, validated = false))
    assertEquals("other", DeviceNetworkState.networkTypeOf(wifi = false, ethernet = false, cellular = false, vpn = false, validated = false))
  }
}
