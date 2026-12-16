package com.mandaglobalvn.tvbeam.tls

import android.annotation.SuppressLint
import android.content.Context
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import javax.net.ssl.KeyManager
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

/** The TV shows another certificate than the one kept when it was paired. */
class CertificateChanged : CertificateException("the TV's certificate changed")

fun sha256Hex(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

/**
 * Trust for ONE connection to ONE TV. TVs sign their own certificate, so no authority can vouch for it: the certificate
 * seen while the user approves the pairing is kept (its SHA-256), and from then on only that one is accepted. Never
 * installed app-wide; the rest of the app keeps the system's rules.
 */
@SuppressLint("CustomX509TrustManager")
private class TvTrust(private val pin: String?) : X509TrustManager {
  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
    val certificate = chain?.firstOrNull() ?: throw CertificateException("no certificate")
    if (pin != null && !pin.equals(sha256Hex(certificate.encoded), ignoreCase = true)) throw CertificateChanged()
  }

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = throw CertificateException("not a server")
  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

/** One TCP or TLS connection. `read` and `write` block; `close` can come from any thread and ends both. */
class TvLink {
  @Volatile private var socket: Socket? = null
  /** The TCP connection under `socket`. */
  @Volatile private var base: Socket? = null
  @Volatile private var closed = false
  private val writer: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "tvbeam-tls-write").apply { isDaemon = true } }
  private val buffer = ByteArray(16 * 1024)

  /** Returns the TV's certificate, null without TLS. */
  fun open(context: Context, host: String, port: Int, tls: Boolean, pin: String?, identity: Boolean, timeoutMs: Int): X509Certificate? {
    val address = HomeNetwork.address(host)
    val plain = HomeNetwork.networkFor(context, address)?.socketFactory?.createSocket() ?: Socket()
    base = plain
    hold(plain)
    plain.tcpNoDelay = true
    plain.connect(InetSocketAddress(address, port), timeoutMs)
    if (!tls) return null
    val keys: Array<KeyManager>? = if (identity) arrayOf(PhoneIdentity.keyManager()) else null
    val factory = SSLContext.getInstance("TLS").apply { init(keys, arrayOf(TvTrust(pin)), SecureRandom()) }.socketFactory
    val secure = factory.createSocket(plain, host, port, true) as SSLSocket
    hold(secure)
    secure.soTimeout = timeoutMs
    secure.startHandshake()
    secure.soTimeout = 0
    return secure.session.peerCertificates.first() as X509Certificate
  }

  private fun hold(s: Socket) {
    socket = s
    if (closed) {
      runCatching { s.close() }
      throw IOException("closed")
    }
  }

  /** The next bytes, null at the end. */
  fun read(): ByteArray? {
    val n = (socket ?: throw IOException("not open")).getInputStream().read(buffer)
    return if (n < 0) null else buffer.copyOf(n)
  }

  fun write(bytes: ByteArray, done: (Exception?) -> Unit) {
    try {
      writer.execute {
        done(
          try {
            val out = (socket ?: throw IOException("not open")).getOutputStream()
            out.write(bytes)
            out.flush()
            null
          } catch (e: Exception) {
            e
          },
        )
      }
    } catch (e: RejectedExecutionException) {
      done(IOException("closed"))
    }
  }

  fun close() {
    closed = true
    writer.shutdown()
    val s = socket ?: return
    // TLS says goodbye first, and can wait behind a write that hangs: after one second the connection is cut under it.
    val polite = Thread({ runCatching { s.close() } }, "tvbeam-tls-close").apply { isDaemon = true; start() }
    Thread({ polite.join(1000); runCatching { base?.close() } }, "tvbeam-tls-cut").apply { isDaemon = true; start() }
  }
}
