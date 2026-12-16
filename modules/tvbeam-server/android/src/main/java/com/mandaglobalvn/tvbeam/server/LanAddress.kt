package com.mandaglobalvn.tvbeam.server

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface

/**
 * The address TVs can reach: Wi-Fi first, then a cable (tablet dock, TV box), then this phone's own hotspot, which
 * Android does not list as a network. Never mobile data and never a VPN (a VPN over Wi-Fi also says it is Wi-Fi).
 */
internal object LanAddress {
  private val HOTSPOT = Regex("^(ap|swlan|softap|wlan|ap_br_).*")

  fun find(context: Context): InetAddress? = best(context)?.second ?: hotspot()

  /** null on this phone's own hotspot: the default route then works. */
  fun network(context: Context): Network? = best(context)?.first

  @Suppress("DEPRECATION") // allNetworks: the replacement is a callback, and this is a question asked once
  private fun best(context: Context): Pair<Network, InetAddress>? {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val candidates = manager.allNetworks.mapNotNull { network ->
      val caps = manager.getNetworkCapabilities(network) ?: return@mapNotNull null
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return@mapNotNull null
      val rank = when {
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> 0
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> 1
        else -> return@mapNotNull null
      }
      val ip = manager.getLinkProperties(network)?.linkAddresses?.map { it.address }?.firstOrNull(::usable)
      ip?.let { rank to (network to it) }
    }
    return candidates.minByOrNull { it.first }?.second
  }

  private fun hotspot(): InetAddress? = try {
    NetworkInterface.getNetworkInterfaces().asSequence()
      .filter { it.isUp && HOTSPOT.matches(it.name) }
      .flatMap { it.inetAddresses.asSequence() }
      .firstOrNull { usable(it) && it.isSiteLocalAddress }
  } catch (_: java.net.SocketException) {
    null
  }

  private fun usable(a: InetAddress) = a is Inet4Address && !a.isLoopbackAddress && !a.isLinkLocalAddress
}
