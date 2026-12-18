package com.mandaglobalvn.tvbeam.net

import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import java.net.Inet4Address

/** One NsdManager browse. Android resolves one service at a time (older versions refuse a second), hence the queue. */
class MdnsBrowse(
  private val nsd: NsdManager,
  private val type: String,
  private val onFound: (Map<String, Any?>) -> Unit,
  private val onEnd: (error: Int?) -> Unit,
) {
  private val waiting = ArrayDeque<NsdServiceInfo>()
  private var resolving = false
  private var ended = false

  private val listener = object : NsdManager.DiscoveryListener {
    override fun onDiscoveryStarted(t: String) {
      // stop() can come before the start is confirmed, when stopServiceDiscovery has nothing to stop yet.
      if (synchronized(waiting) { ended }) runCatching { nsd.stopServiceDiscovery(this) }
    }
    override fun onDiscoveryStopped(t: String) = Unit
    override fun onStartDiscoveryFailed(t: String, code: Int) = finish(code)
    override fun onStopDiscoveryFailed(t: String, code: Int) = Unit
    override fun onServiceLost(info: NsdServiceInfo) = Unit
    override fun onServiceFound(info: NsdServiceInfo) {
      synchronized(waiting) { waiting.add(info) }
      next()
    }
  }

  fun start() = nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)

  fun stop() {
    finish(null)
    runCatching { nsd.stopServiceDiscovery(listener) }
  }

  /** `start()` threw: the browse is over, with the error. */
  fun fail() = finish(NsdManager.FAILURE_INTERNAL_ERROR)

  private fun finish(error: Int?) {
    synchronized(waiting) {
      if (ended) return
      ended = true
      waiting.clear()
    }
    onEnd(error)
  }

  @Suppress("DEPRECATION")
  private fun next() {
    val info = synchronized(waiting) {
      if (resolving || ended) return
      waiting.removeFirstOrNull()?.also { resolving = true } ?: return
    }
    val done = { synchronized(waiting) { resolving = false }; next() }
    val listener = object : NsdManager.ResolveListener {
      override fun onResolveFailed(i: NsdServiceInfo, code: Int) = done()
      override fun onServiceResolved(i: NsdServiceInfo) {
        val all = if (Build.VERSION.SDK_INT >= 34) i.hostAddresses else listOfNotNull(i.host)
        val ip = all.firstOrNull { it is Inet4Address }?.hostAddress
        if (ip != null && !synchronized(waiting) { ended }) {
          val txt = i.attributes.mapValues { (_, v) -> v?.toString(Charsets.UTF_8) ?: "" }
          onFound(mapOf("name" to i.serviceName, "type" to type, "ip" to ip, "port" to i.port, "txt" to txt))
        }
        done()
      }
    }
    runCatching { nsd.resolveService(info, listener) }.onFailure { done() }
  }
}
