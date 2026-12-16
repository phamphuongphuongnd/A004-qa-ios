package com.mandaglobalvn.tvbeam.smb

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import javax.net.SocketFactory

/** Sockets on the Wi-Fi network (mobile data may be the default when the Wi-Fi has no internet), 5 s to connect. */
class WifiSockets(context: Context) : SocketFactory() {
  private val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

  private fun wifi(): Network? {
    @Suppress("DEPRECATION")
    return manager.allNetworks.firstOrNull { n ->
      val c = manager.getNetworkCapabilities(n)
      c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) &&
        (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
    }
  }

  override fun createSocket(host: String, port: Int): Socket {
    val network = wifi()
    return open(network, network?.getByName(host) ?: InetAddress.getByName(host), port)
  }
  override fun createSocket(host: InetAddress, port: Int): Socket = open(wifi(), host, port)
  override fun createSocket(host: String, port: Int, local: InetAddress?, localPort: Int) = createSocket(host, port)
  override fun createSocket(host: InetAddress, port: Int, local: InetAddress?, localPort: Int) = createSocket(host, port)
  override fun createSocket(): Socket = Socket()

  private fun open(network: Network?, address: InetAddress, port: Int): Socket {
    val s = Socket()
    try {
      network?.bindSocket(s)
      s.tcpNoDelay = true
      s.connect(InetSocketAddress(address, port), 5000)
      return s
    } catch (e: Exception) {
      s.close()
      throw e
    }
  }
}
