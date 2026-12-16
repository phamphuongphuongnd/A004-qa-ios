package com.mandaglobalvn.tvbeam.tls

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.io.IOException
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress

/** The only addresses this module talks to: a dotted IPv4 address of a private or link-local network. No names, no DNS. */
object HomeNetwork {
  private val DOTTED = Regex("""(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})""")

  fun bytesOf(host: String): ByteArray? {
    val parts = DOTTED.matchEntire(host)?.groupValues?.drop(1)?.map { it.toInt() } ?: return null
    if (parts.any { it > 255 }) return null
    return ByteArray(4) { parts[it].toByte() }
  }

  fun isHome(b: ByteArray): Boolean {
    val first = b[0].toInt() and 0xff
    val second = b[1].toInt() and 0xff
    return first == 10 || (first == 172 && second in 16..31) || (first == 192 && second == 168) || (first == 169 && second == 254)
  }

  fun address(host: String): InetAddress {
    val bytes = bytesOf(host)?.takeIf(::isHome) ?: throw SecurityException("not a home network address")
    return InetAddress.getByAddress(bytes)
  }

  /**
   * The Wi-Fi (or cable) network that holds `target`: without it Android sends the traffic over mobile data when the
   * Wi-Fi has no internet. null = none (the TV is on this phone's own hotspot): the system's choice is right then.
   */
  fun networkFor(context: Context, target: InetAddress): Network? {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    var any: Network? = null
    @Suppress("DEPRECATION")
    for (n in manager.allNetworks) {
      val c = manager.getNetworkCapabilities(n) ?: continue
      val local = c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
      if (!local || !c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) continue
      val mine = manager.getLinkProperties(n)?.linkAddresses.orEmpty().filter { it.address is Inet4Address }
      if (mine.any { sameSubnet(it.address.address, target.address, it.prefixLength) }) return n
      if (any == null) any = n
    }
    return any
  }

  private fun sameSubnet(a: ByteArray, b: ByteArray, prefix: Int): Boolean =
    (0 until prefix).all { i -> (a[i / 8].toInt() xor b[i / 8].toInt()) and (0x80 shr (i % 8)) == 0 }

  /** Wake-on-LAN, three times, to the whole subnet and to the TV's last address (some routers drop the broadcast). */
  fun wake(context: Context, macs: List<String>, host: String) {
    val target = address(host)
    val network = networkFor(context, target)
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val broadcast = network?.let { manager.getLinkProperties(it) }?.linkAddresses.orEmpty()
      .firstOrNull { it.address is Inet4Address && it.prefixLength in 1..31 }
      ?.let { link ->
        val b = link.address.address
        InetAddress.getByAddress(ByteArray(4) { i ->
          val mask = if (link.prefixLength >= (i + 1) * 8) 0 else 0xff shr maxOf(0, link.prefixLength - i * 8)
          (b[i].toInt() or mask).toByte()
        })
      }
    java.net.DatagramSocket().use { socket ->
      socket.broadcast = true
      network?.bindSocket(socket)
      var sent = false
      var failure: IOException? = null
      repeat(3) {
        for (mac in macs) {
          val hex = mac.filter { it.isLetterOrDigit() }
          val address = runCatching { ByteArray(6) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16).toByte() } }.getOrNull() ?: continue
          if (hex.length != 12) continue
          val packet = ByteArray(102) { i -> if (i < 6) 0xff.toByte() else address[(i - 6) % 6] }
          for (to in listOfNotNull(broadcast, target)) {
            try {
              socket.send(DatagramPacket(packet, packet.size, to, 9))
              sent = true
            } catch (e: IOException) {
              failure = e
            }
          }
        }
        Thread.sleep(100)
      }
      if (!sent) failure?.let { throw it }
    }
  }
}
