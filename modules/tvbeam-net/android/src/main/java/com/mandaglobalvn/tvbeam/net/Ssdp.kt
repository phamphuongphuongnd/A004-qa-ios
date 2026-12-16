package com.mandaglobalvn.tvbeam.net

import android.content.Context
import android.net.wifi.WifiManager
import android.os.SystemClock
import android.system.ErrnoException
import android.system.OsConstants
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.SocketTimeoutException

/** Wi-Fi drops multicast to save power unless an app holds this. Held only while a search runs. */
class MulticastHold(context: Context) {
  private val lock = (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
    .createMulticastLock("tvbeam-search").apply { setReferenceCounted(true) }

  fun <T> during(work: () -> T): T {
    lock.acquire()
    try {
      return work()
    } finally {
      lock.release()
    }
  }
  fun acquire() = lock.acquire()
  fun release() = lock.release()
}

/** One M-SEARCH round that goes on until `stop()`: answers come back to our own port, whatever asks for them. */
class SsdpSearch(private val link: LanLink, private val targets: List<String>, private val host: String?) {
  @Volatile
  private var stopped = false
  private var socket: DatagramSocket? = null

  fun stop() {
    stopped = true
    synchronized(this) { socket?.close() }
  }

  /** Blocks. Throws when the first packet cannot leave. */
  fun run(onAnswer: (text: ByteArray, ip: String) -> Unit) {
    val s = DatagramSocket(InetSocketAddress(link.ip, 0))
    synchronized(this) {
      if (stopped) return s.close()
      socket = s
    }
    s.use {
      link.network.bindSocket(s)
      s.soTimeout = 100
      val to = InetAddress.getByName(host ?: GROUP)
      val started = SystemClock.elapsedRealtime()
      var rounds = 0
      val buffer = ByteArray(8192)
      while (!stopped) {
        // UDP gets lost, and bad Wi-Fi holds packets for seconds (A13: 1 to 6 s, whole rounds missed). Three times in the
        // first second, then every 1.2 s while somebody looks at the list (10 s), then every 3 s. One socket for all of
        // them, so a late answer still counts.
        val due = when {
          rounds < 3 -> rounds * 400L
          rounds < 10 -> 800L + (rounds - 2) * 1200L
          else -> 9200L + (rounds - 9) * 3000L
        }
        if (SystemClock.elapsedRealtime() - started >= due) {
          for (t in targets) {
            val m = "M-SEARCH * HTTP/1.1\r\nHOST: ${to.hostAddress}:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: $t\r\n\r\n".toByteArray()
            try {
              s.send(DatagramPacket(m, m.size, to, 1900))
            } catch (e: IOException) {
              if (stopped) return
              if (rounds == 0 || isPermission(e)) throw e
            }
          }
          rounds++
        }
        val packet = DatagramPacket(buffer, buffer.size)
        try {
          s.receive(packet)
        } catch (e: SocketTimeoutException) {
          continue
        } catch (e: IOException) {
          if (stopped) return
          throw e
        }
        onAnswer(packet.data.copyOf(packet.length), packet.address.hostAddress ?: continue)
      }
    }
  }

  companion object {
    const val GROUP = "239.255.255.250"

    fun isPermission(e: Throwable?): Boolean {
      var at = e
      while (at != null) {
        if (at is ErrnoException && (at.errno == OsConstants.EPERM || at.errno == OsConstants.EACCES)) return true
        if (at.message?.contains("EPERM") == true) return true
        at = at.cause
      }
      return false
    }
  }
}
