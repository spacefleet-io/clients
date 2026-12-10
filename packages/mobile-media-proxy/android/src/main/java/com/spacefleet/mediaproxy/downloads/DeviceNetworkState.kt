package com.spacefleet.mediaproxy.downloads

import android.net.NetworkCapabilities
import android.os.Build
import org.json.JSONObject

/**
 * The phone's default network as the apps' reachability tracker sees it (OFFL-NET-01): its type and whether Android
 * validated that it reaches the internet. Fed by [DownloadsModule]'s default-network callback; pure so it is unit-tested.
 *
 * Validation is a hint only on the JS side: a weak or captive link is attached but not validated, yet some working
 * networks never validate either, so the tracker still asks the server before calling the phone offline.
 */
class DeviceNetworkState {
  var currentNetworkId: Long? = null
    private set
  private var type = "none"
  private var validated = false

  /** The default network's capabilities changed (or a new default network). Returns true if what JS sees changed. */
  @Synchronized
  fun capabilities(networkId: Long, type: String, validated: Boolean): Boolean {
    val changed = networkId != currentNetworkId || type != this.type || validated != this.validated
    currentNetworkId = networkId
    this.type = type
    this.validated = validated
    return changed
  }

  /** A network went away. Only the current default one matters; returns true if that dropped the phone to none. */
  @Synchronized
  fun lost(networkId: Long): Boolean {
    if (networkId != currentNetworkId) return false
    currentNetworkId = null
    type = "none"
    validated = false
    return true
  }

  /** `{ networkType, validated }`, the `SpaceDeviceNetworkChanged` payload (`parseDeviceNetwork` on the JS side). */
  @Synchronized
  fun snapshotJson(): String = JSONObject().put("networkType", type).put("validated", validated).toString()

  companion object {
    /**
     * The type the apps and the download gate see. A VPN alone is no network: on Chris's Pixel (2026-12-10 14:23:55)
     * an always-on VPN stayed the default network with no underlying network after cellular dropped, and the
     * old check read it as `other`, so both apps believed they were online. On Android 10+ a VPN carries the transports
     * and validation of the networks under it, so a VPN over cellular reads `cellular`; a VPN with nothing under it is
     * neither validated nor on a known transport. A validated VPN over an unnamed transport (USB, Bluetooth) is `other`.
     */
    fun networkTypeOf(wifi: Boolean, ethernet: Boolean, cellular: Boolean, vpn: Boolean, validated: Boolean): String =
      when {
        wifi -> "wifi"
        ethernet -> "ethernet"
        cellular -> "cellular"
        vpn && !validated -> "none"
        else -> "other"
      }

    /** Android checked this network reaches the internet and it is not suspended (a hint; the server probe decides). */
    fun validatedOf(caps: NetworkCapabilities): Boolean =
      caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) &&
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_SUSPENDED))

    /** [networkTypeOf] for real capabilities; a network without NET_CAPABILITY_INTERNET is `none`. */
    fun typeOf(caps: NetworkCapabilities): String =
      if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) "none"
      else networkTypeOf(
        wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
        ethernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET),
        cellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
        vpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
        validated = validatedOf(caps),
      )
  }
}
