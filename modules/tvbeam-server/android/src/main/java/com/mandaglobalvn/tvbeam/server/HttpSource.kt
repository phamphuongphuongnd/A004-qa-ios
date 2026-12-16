package com.mandaglobalvn.tvbeam.server

import java.io.FileNotFoundException
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLConnection

/** How media servers are reached. On Android: always over the Wi-Fi (registerAndroidSources). */
internal object Upstream {
  @Volatile var connect: (URL) -> URLConnection = { it.openConnection() }
  fun open(url: String) = connect(URL(url)) as HttpURLConnection
}

/**
 * A media server's file read at any position with Range requests: for the format probe and subtitle tracks. (TVs get
 * these files through LanHttpServer.relay, which keeps one upstream request per TV request.) The URL is used as given:
 * some servers encode names twice and only know that form.
 */
class HttpSource(private val url: String) : ByteSource {
  override val size: Long
  private val ranges: Boolean
  @Volatile private var current: HttpURLConnection? = null

  init {
    val c = request(0, 1)
    val status = c.responseCode
    ranges = status == 206
    size = (if (ranges) c.getHeaderField("Content-Range")?.substringAfterLast('/') else c.getHeaderField("Content-Length"))
      ?.trim()?.toLongOrNull() ?: -1
    if (ranges) c.inputStream.use { it.readBytes() } else c.disconnect()
    when {
      status == 404 || status == 410 -> throw FileNotFoundException("HTTP $status")
      status >= 400 && status != 416 -> throw IOException("HTTP $status")
    }
  }

  override fun read(position: Long, buffer: ByteArray, offset: Int, length: Int): Int {
    if (length == 0) return 0
    if (size in 0..position) return -1
    if (!ranges && position > 0) throw IOException("The media server does not support Range")
    val c = request(position, length)
    val status = c.responseCode
    if (status == 416) return -1
    if (status != 206 && !(status == 200 && position == 0L)) throw IOException("HTTP $status")
    val input = c.inputStream
    var got = 0
    while (got < length) {
      val n = input.read(buffer, offset + got, length - got)
      if (n < 0) break
      got += n
    }
    if (status == 206) input.close() else c.disconnect()
    return if (got == 0) -1 else got
  }

  private fun request(position: Long, length: Int) = Upstream.open(url).apply {
    connectTimeout = 5_000
    readTimeout = 15_000
    useCaches = false
    setRequestProperty("Accept-Encoding", "identity")
    setRequestProperty("Range", "bytes=$position-${position + length - 1}")
    current = this
  }

  override fun close() {
    current?.disconnect()
  }
}
