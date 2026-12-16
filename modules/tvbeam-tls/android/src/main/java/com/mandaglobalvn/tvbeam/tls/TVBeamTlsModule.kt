package com.mandaglobalvn.tvbeam.tls

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Connections to TVs for src/remotes (src/remotes/link/native.ts). JS makes the ids. Nothing about what is sent is ever
 * logged: it can be text the user typed, a pairing code or a token.
 */
class TVBeamTlsModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext) { "no context" }
  private val threads = Executors.newCachedThreadPool { r -> Thread(r, "tvbeam-tls").apply { isDaemon = true } }
  private val links = ConcurrentHashMap<Int, TvLink>()
  /** Closed before `open` reached its thread: `close` is synchronous, `open` goes through a queue. */
  private val early = ConcurrentHashMap.newKeySet<Int>()

  override fun definition() = ModuleDefinition {
    Name("TVBeamTls")

    OnDestroy {
      links.values.forEach { it.close() }
      links.clear()
      threads.shutdown()
    }

    /** Resolves with the TV's certificate (DER; empty without TLS). `pin` null only while pairing. */
    AsyncFunction("open") { id: Int, host: String, port: Int, tls: Boolean, pin: String?, identity: Boolean, timeoutMs: Int, promise: Promise ->
      val link = TvLink()
      links[id] = link
      if (early.remove(id)) link.close()
      threads.execute {
        try {
          promise.resolve(link.open(context, host, port, tls, pin, identity, timeoutMs)?.encoded ?: ByteArray(0))
        } catch (e: Exception) {
          links.remove(id)
          link.close()
          promise.reject(CodedException(codeOf(e), e.javaClass.simpleName, e))
        }
      }
    }

    /** Resolves with the next bytes; empty = the connection ended. */
    AsyncFunction("read") { id: Int, promise: Promise ->
      val link = links[id] ?: return@AsyncFunction promise.resolve(ByteArray(0))
      threads.execute { promise.resolve(runCatching { link.read() }.getOrNull() ?: ByteArray(0)) }
    }

    /** Resolves once the phone has handed the bytes to the network: later and later when the TV does not keep up. */
    AsyncFunction("write") { id: Int, bytes: ByteArray, promise: Promise ->
      val link = links[id] ?: return@AsyncFunction promise.reject(CodedException("ERR_CLOSED", "closed", null))
      link.write(bytes) { e -> if (e == null) promise.resolve(null) else promise.reject(CodedException("ERR_CLOSED", "closed", e)) }
    }

    /** Once per id, and not after `open` failed. */
    Function("close") { id: Int -> links.remove(id)?.close() ?: run { early.add(id); Unit } }

    /** This phone's certificate (DER), made on first use. */
    AsyncFunction("identity") { promise: Promise ->
      threads.execute {
        try {
          promise.resolve(PhoneIdentity.certificate().encoded)
        } catch (e: Exception) {
          promise.reject(CodedException("ERR_IDENTITY", e.javaClass.simpleName, e))
        }
      }
    }

    AsyncFunction("wake") { macs: List<String>, host: String, promise: Promise ->
      threads.execute {
        try {
          HomeNetwork.wake(context, macs, host)
          promise.resolve(null)
        } catch (e: Exception) {
          promise.reject(CodedException(codeOf(e), e.javaClass.simpleName, e))
        }
      }
    }
  }

  private fun codeOf(e: Exception): String {
    val causes = generateSequence<Throwable>(e) { it.cause }.take(8).toList()
    return when {
      causes.any { it is CertificateChanged } -> "ERR_CERT_CHANGED"
      causes.any { it is SecurityException } -> "ERR_NOT_HOME"
      e is SocketTimeoutException -> "ERR_TIMEOUT"
      e is ConnectException && causes.any { it.toString().contains("ECONNREFUSED") } -> "ERR_REFUSED"
      e is javax.net.ssl.SSLException -> "ERR_TLS"
      else -> "ERR_UNREACHABLE"
    }
  }
}
