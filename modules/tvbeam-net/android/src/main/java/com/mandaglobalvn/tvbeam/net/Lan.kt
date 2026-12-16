package com.mandaglobalvn.tvbeam.net

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import java.net.Inet4Address
import java.security.MessageDigest

/** The home network the phone is on: Wi-Fi, or a cable on a docked tablet. Never mobile data, never a VPN. */
data class LanLink(val network: Network, val ip: String, val prefix: Int, val id: String?)

/**
 * Follows the Wi-Fi network. No location permission, so no network name: `id` is a digest of the router address, the
 * subnet and the domain. The same Wi-Fi after a short drop gives the same id (Android's own handle would not), and two
 * names of one router count as one network, which is right: the TV is still reachable. Null until the router is known:
 * Android reports a new connection in pieces, and an id made from half of them would look like another network.
 */
class Lan(context: Context, private val onChange: (LanLink?) -> Unit) {
  private val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
  private val links = LinkedHashMap<Network, LanLink>()

  @Volatile
  var current: LanLink? = null
    private set

  private val callback = object : ConnectivityManager.NetworkCallback() {
    override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) = put(network, properties)
    override fun onLost(network: Network) {
      synchronized(links) { links.remove(network) }
      publish()
    }
  }

  fun start() {
    // Callbacks arrive a moment later; the first question must already get the right answer.
    @Suppress("DEPRECATION")
    for (n in manager.allNetworks) {
      val c = manager.getNetworkCapabilities(n) ?: continue
      val local = c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
      if (local && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) manager.getLinkProperties(n)?.let { put(n, it) }
    }
    val request = NetworkRequest.Builder()
      .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
      .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
      .build()
    manager.registerNetworkCallback(request, callback)
  }

  fun stop() {
    runCatching { manager.unregisterNetworkCallback(callback) }
  }

  private fun put(network: Network, p: LinkProperties) {
    val address = p.linkAddresses.firstOrNull { it.address is Inet4Address && !it.address.isLinkLocalAddress }
    synchronized(links) {
      if (address == null) links.remove(network)
      else links[network] = LanLink(network, address.address.hostAddress ?: "", address.prefixLength, idOf(p, address.address as Inet4Address, address.prefixLength))
    }
    publish()
  }

  private fun publish() {
    val next = synchronized(links) { links.values.firstOrNull() }
    val before = current
    if (next == before) return
    current = next
    onChange(next)
  }

  private fun idOf(p: LinkProperties, ip: Inet4Address, prefix: Int): String? {
    val gateway = p.routes.firstOrNull { it.isDefaultRoute && it.gateway is Inet4Address }?.gateway?.hostAddress ?: return null
    val subnet = ip.address.fold(0L) { a, b -> (a shl 8) or (b.toLong() and 0xff) } shr (32 - prefix)
    val digest = MessageDigest.getInstance("SHA-256").digest("$gateway|$subnet/$prefix|${p.domains}".toByteArray())
    return digest.take(8).joinToString("") { "%02x".format(it) }
  }
}
