package com.mandaglobalvn.tvbeam.net

import android.content.Context
import android.content.pm.PackageManager
import android.net.nsd.NsdManager
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** Home network for the JS side (src/net). Every long job has a JS-made id, so it can be stopped. */
class TVBeamNetModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext) { "no context" }
  private val threads = Executors.newCachedThreadPool { r -> Thread(r, "tvbeam-net").apply { isDaemon = true } }
  private val searches = ConcurrentHashMap<Int, SsdpSearch>()
  private val browses = ConcurrentHashMap<Int, MdnsBrowse>()
  private val requests = ConcurrentHashMap<Int, HttpURLConnection>()
  /** Stopped before the job reached its thread: JS calls `…Stop` synchronously, the start goes through a queue. */
  private val early = ConcurrentHashMap.newKeySet<String>()
  private lateinit var lan: Lan
  private lateinit var multicast: MulticastHold

  override fun definition() = ModuleDefinition {
    Name("TVBeamNet")
    Events("onWifiChange", "onSsdp", "onMdns")

    OnCreate {
      multicast = MulticastHold(context)
      lan = Lan(context) { sendEvent("onWifiChange", wifi(it)) }
      lan.start()
    }
    OnDestroy {
      lan.stop()
      searches.values.forEach { it.stop() }
      browses.values.forEach { it.stop() }
      requests.values.forEach { it.disconnect() }
      threads.shutdown()
    }

    Function("wifi") { wifi(lan.current) }

    AsyncFunction("localNetworkAllowed") { promise: Promise ->
      threads.execute { promise.resolve(localNetworkAllowed()) }
    }

    /** Resolves when `ssdpStop(id)` is called; rejects ERR_NO_WIFI / ERR_LOCAL_NETWORK / ERR_SSDP. */
    AsyncFunction("ssdpSearch") { id: Int, targets: List<String>, host: String?, promise: Promise ->
      val link = lan.current ?: return@AsyncFunction promise.reject(CodedException("ERR_NO_WIFI", "not on Wi-Fi", null))
      val search = SsdpSearch(link, targets, host)
      searches[id] = search
      if (early.remove("ssdp$id")) search.stop()
      threads.execute {
        try {
          multicast.during {
            search.run { bytes, ip -> sendEvent("onSsdp", mapOf("id" to id, "text" to bytes.toString(Charsets.UTF_8), "ip" to ip)) }
          }
          promise.resolve(null)
        } catch (e: Exception) {
          promise.reject(CodedException(if (SsdpSearch.isPermission(e)) "ERR_LOCAL_NETWORK" else "ERR_SSDP", e.message, e))
        } finally {
          searches.remove(id)
        }
      }
    }
    Function("ssdpStop") { id: Int ->
      if (searches[id]?.stop() == null) {
        early.add("ssdp$id")
        // The search may have come up between the two looks, after it had already looked at `early`: a stop lost here would
        // leave it running, and the multicast lock held, until the process dies.
        searches[id]?.stop()
      }
      Unit
    }

    AsyncFunction("mdnsBrowse") { id: Int, type: String, promise: Promise ->
      multicast.acquire()
      val browse = MdnsBrowse(
        context.getSystemService(Context.NSD_SERVICE) as NsdManager,
        type,
        onFound = { sendEvent("onMdns", mapOf("id" to id, "service" to it)) },
        onEnd = { error ->
          multicast.release()
          browses.remove(id)
          if (error == null) promise.resolve(null) else promise.reject(CodedException("ERR_MDNS", "NSD error $error", null))
        },
      )
      browses[id] = browse
      if (early.remove("mdns$id")) browse.stop()
      // A start that throws never calls `onEnd`: without this the lock taken above would stay held until the process dies.
      else try { browse.start() } catch (e: Exception) { browse.fail() }
    }
    Function("mdnsStop") { id: Int ->
      if (browses[id]?.stop() == null) {
        early.add("mdns$id")
        browses[id]?.stop()
      }
      Unit
    }

    /** Bytes: HTTP status (2 bytes, big-endian) then the body. The deadline for the whole exchange is kept in JS. */
    AsyncFunction("http") { id: Int, method: String, url: String, headers: Map<String, String>, body: String?, timeoutMs: Int, promise: Promise ->
      threads.execute {
        try {
          promise.resolve(http(id, method, url, headers, body, timeoutMs))
        } catch (e: Exception) {
          val code = when (e) {
            is SocketTimeoutException -> "ERR_TIMEOUT"
            // The platform leaves the reason out of its message; "no route" is the only other one.
            is ConnectException -> if (generateSequence<Throwable>(e) { it.cause }.any { it.toString().contains("UNREACH") }) "ERR_UNREACHABLE" else "ERR_REFUSED"
            else -> "ERR_UNREACHABLE"
          }
          promise.reject(CodedException(code, e.message, e))
        } finally {
          requests.remove(id)
        }
      }
    }
    Function("httpAbort") { id: Int ->
      requests[id]?.let { c -> threads.execute { c.disconnect() } } ?: run { early.add("http$id"); Unit }
    }
  }

  private fun wifi(link: LanLink?): Map<String, Any?> =
    if (link == null) mapOf("connected" to false)
    else buildMap {
      put("connected", true)
      put("ip", link.ip)
      put("prefix", link.prefix)
      link.id?.let { put("networkId", it) } // left out, not null: JS compares with undefined
      link.open?.let { put("open", it) }
    }

  /**
   * Android 17 refuses the LAN without saying so: TCP hangs, UDP gives EPERM. Not asking the permission is right while
   * the app targets 36 (product.md §6), so the answer comes from really sending one packet that nobody will answer.
   */
  private fun localNetworkAllowed(): Boolean {
    if (Build.VERSION.SDK_INT < 36) return true
    if (Build.VERSION.SDK_INT >= 37 && context.applicationInfo.targetSdkVersion >= 37 &&
      context.checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") != PackageManager.PERMISSION_GRANTED
    ) return false
    val link = lan.current ?: return true
    val probe = SsdpSearch(link, listOf("uuid:00000000-0000-0000-0000-000000000000"), null)
    threads.execute { Thread.sleep(150); probe.stop() }
    return try {
      probe.run { _, _ -> }
      true
    } catch (e: IOException) {
      !SsdpSearch.isPermission(e)
    }
  }

  private fun http(id: Int, method: String, url: String, headers: Map<String, String>, body: String?, timeoutMs: Int): ByteArray {
    val target = URL(url)
    if (target.protocol != "http") throw IOException("only http")
    val c = (lan.current?.network?.openConnection(target) ?: target.openConnection()) as HttpURLConnection
    requests[id] = c
    if (early.remove("http$id")) throw IOException("aborted")
    try {
      c.requestMethod = method
      c.connectTimeout = timeoutMs
      c.readTimeout = timeoutMs
      c.useCaches = false
      c.setRequestProperty("Connection", "close")
      c.setRequestProperty("User-Agent", "Android/${Build.VERSION.RELEASE} UPnP/1.0 TVBeam/1.0")
      // The platform adds gzip by itself and some TVs then answer with something it cannot read.
      c.setRequestProperty("Accept-Encoding", "identity")
      headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
      if (body != null) {
        val bytes = body.toByteArray()
        c.doOutput = true
        c.setFixedLengthStreamingMode(bytes.size)
        c.outputStream.use { it.write(bytes) }
      }
      val status = c.responseCode
      val out = ByteArrayOutputStream()
      out.write(status shr 8)
      out.write(status and 0xff)
      val input = if (status >= 400) c.errorStream else c.inputStream
      input?.use {
        val buffer = ByteArray(16384)
        while (true) {
          val n = it.read(buffer)
          if (n < 0) break
          out.write(buffer, 0, n)
          if (out.size() > MAX_BODY) throw IOException("answer too large")
        }
      }
      return out.toByteArray()
    } finally {
      c.disconnect()
    }
  }

  private companion object {
    const val MAX_BODY = 16 * 1024 * 1024
  }
}
