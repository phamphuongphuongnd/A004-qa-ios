package com.mandaglobalvn.tvbeam.server

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.BindException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/** One file a TV may fetch. Either [text] or [uri] is set. */
class Published(
  val id: String,
  val mime: String,
  val uri: String? = null,
  val sizeHint: Long = -1,
  val text: ByteArray? = null,
  val headers: Map<String, String> = emptyMap(),
) {
  /** Over all requests since it was published. */
  val bytesSent = AtomicLong()
  internal val seen = Coverage()
}

/** Which parts of a file went out, over any number of Range requests. */
internal class Coverage {
  private val parts = ArrayList<LongArray>() // [from, to), sorted, never touching

  @Synchronized fun add(from: Long, to: Long) {
    var a = from
    var b = to
    var i = 0
    while (i < parts.size && parts[i][1] < a) i++
    while (i < parts.size && parts[i][0] <= b) {
      a = minOf(a, parts[i][0])
      b = maxOf(b, parts[i][1])
      parts.removeAt(i)
    }
    parts.add(i, longArrayOf(a, b))
  }

  @Synchronized fun isWhole(size: Long) = size == 0L || (parts.size == 1 && parts[0][0] == 0L && parts[0][1] >= size)
}

/**
 * The phone's LAN server (docs/adr/0001). No Android classes here, so the unit tests run the real thing over sockets.
 * - Listens on ONE address, the Wi-Fi one. Only `/<token>/<id>/<any name>` of something published answers; the rest is
 *   404, whatever the path looks like, so there is nothing to traverse or list.
 * - A TV hanging up half way is normal (seek, next item), never an error.
 * - Android ends every socket on an address that goes away, the listening one too, even when the same address is back a
 *   second later (netd, SockDiag::destroySockets). The port is then opened again, with the same token and files: links
 *   given out before keep working.
 * - The page for a TV's browser has a short path (`/k7mq`) because people type it; it exists only while a page is open,
 *   and whoever keeps guessing is locked out.
 */
class LanHttpServer(
  val address: InetAddress,
  private val token: String,
  private val listener: Listener,
  private val openSource: (String) -> ByteSource = ByteSources::open,
  /** Opens one port, or throws. The tests put a socket here that the "system" can take away. */
  private val listenOn: (InetAddress, Int) -> ServerSocket = ::listenOn,
) {
  interface Listener {
    /** [done]: the TV now has the whole file, in one piece or in many. A TV that hangs up half way reports false. */
    fun onFetch(id: String, bytesSent: Long, done: Boolean)
    /** `page` is the number given to [openPage]: events of a page that was just replaced can still be on their way. */
    fun onPageOpen(page: Int, ip: String)
    fun onPageMessage(page: Int, json: String)
    fun onPageClose(page: Int)
    /** Another app took the port while the Wi-Fi was away: every link given out is dead, though the files are still here. */
    fun onPortChange(port: Int)
  }

  private class Page(val id: Int, val path: String, val html: ByteArray, val busyHtml: ByteArray) {
    var screen: Screen? = null
  }

  /** The browser that holds the event stream. Writes go through one thread: a slow TV must not block the caller. */
  private class Screen(val ip: String, val socket: Socket, val out: OutputStream) {
    /** A TV switched off at the wall never says goodbye; see [isHeld]. */
    @Volatile var lastSeen = System.nanoTime()
  }

  private val published = ConcurrentHashMap<String, Published>()
  /** Everything to close when casting stops: client sockets, opened files, upstream connections. */
  private val open = ConcurrentHashMap.newKeySet<Closeable>()
  private val threadNumber = AtomicInteger()
  private val pool = Executors.newCachedThreadPool { r -> Thread(r, "tvbeam-http-${threadNumber.incrementAndGet()}").apply { isDaemon = true } }
  private val pageWriter = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "tvbeam-page").apply { isDaemon = true } }
  private val pageLock = Any()
  private var page: Page? = null
  @Volatile private var stopped = false
  @Volatile private var server: ServerSocket = firstPort()

  @Volatile var port: Int = server.localPort
    private set
  private val hostHeader get() = "${address.hostAddress}:$port"
  /** Guards [hurry]: ends the wait between two tries to open the port again. */
  private val gate = Object()
  private var hurry = false

  init {
    pool.execute(::acceptLoop)
    pageWriter.scheduleWithFixedDelay({ currentScreen()?.let { write(it, ": keep-alive\n\n") } }, PING_SECONDS, PING_SECONDS, TimeUnit.SECONDS)
  }

  fun publish(file: Published) {
    published[file.id] = file
  }

  fun unpublish(id: String) {
    published.remove(id)
  }

  /** [code]: what people type after the port, lower case. Replaces any earlier page, whose screen sees its stream close.
   *  [busyHtml] is what a second screen gets. */
  fun openPage(id: Int, code: String, html: String, busyHtml: String? = null) {
    closePage()
    synchronized(pageLock) { page = Page(id, "/$code", html.toByteArray(), busyHtml?.toByteArray() ?: OTHER_SCREEN) }
  }

  fun sendToPage(json: String) {
    val screen = currentScreen() ?: return // now, not on the writer thread: the page may be closed right after
    if (!stopped) pageWriter.execute { write(screen, "data: $json\n\n") }
  }

  fun closePage() {
    val screen = synchronized(pageLock) {
      val s = page?.screen
      page = null
      s
    }
    // After what is already queued, so a last "casting ended" message still arrives.
    if (screen != null && !stopped) pageWriter.execute { screen.socket.closeQuietly() }
  }

  /** Closes the port, every connection and every file. True when all threads were gone within [timeoutMs]. */
  fun stop(timeoutMs: Long = 1500): Boolean {
    if (stopped) return true
    stopped = true
    server.closeQuietly()
    tryNow()
    pageWriter.shutdown()
    // A short grace for the page's last message; the port is closed already.
    pageWriter.awaitTermination(200, TimeUnit.MILLISECONDS)
    pageWriter.shutdownNow()
    pool.shutdownNow()
    val deadline = System.nanoTime() + timeoutMs * 1_000_000
    do {
      // Again and again: a request that was just opening its file when we looked adds it a moment later.
      open.forEach { it.closeQuietly() }
      if (pool.awaitTermination(50, TimeUnit.MILLISECONDS)) break
    } while (System.nanoTime() < deadline)
    published.clear()
    synchronized(pageLock) { page = null }
    return pool.isTerminated
  }

  /**
   * Whether a TV could connect now; asked with a real connection, because the system does not say when it took the port
   * away. When it did, opens the port again, for at most [timeoutMs]. Not for the main thread.
   */
  fun ensureListening(timeoutMs: Long = 3000): Boolean {
    val deadline = System.nanoTime() + timeoutMs * 1_000_000
    while (!stopped) {
      val asked = server
      if (accepts()) return true
      asked.closeQuietly() // also ends an accept() that did not notice
      tryNow()
      if (System.nanoTime() > deadline) return false
      try {
        Thread.sleep(50)
      } catch (_: InterruptedException) {
        return false
      }
    }
    return false
  }

  private fun accepts() = try {
    Socket().use { it.connect(InetSocketAddress(address, port), 1000) }
    true
  } catch (_: IOException) {
    false
  }

  // ---------------------------------------------------------------- connections

  private fun firstPort(): ServerSocket {
    for (port in FIRST_PORT until FIRST_PORT + 10) {
      try {
        return listenOn(address, port)
      } catch (_: BindException) {
        // taken by another app
      }
    }
    return listenOn(address, 0)
  }

  /** The port people typed and links carry, or another one when an app took it meanwhile. null: the address is not back. */
  private fun samePort(): ServerSocket? {
    fun again() = try { listenOn(address, port) } catch (_: IOException) { null }
    again()?.let { return it }
    val other = try {
      listenOn(address, 0).closeQuietly() // refused too: not the port, the address is missing
      firstPort()
    } catch (_: IOException) {
      return null
    }
    // The address may have come back between the two tries: then the old port is free after all.
    val same = again() ?: return other
    other.closeQuietly()
    return same
  }

  private fun tryNow() = synchronized(gate) {
    hurry = true
    gate.notifyAll()
  }

  /** Waits for the address, less and less often: a phone may be out of Wi-Fi for hours. */
  private fun listenAgain() {
    server.closeQuietly()
    var pause = FIRST_PAUSE_MS
    while (!stopped) {
      val next = samePort()
      if (next != null) {
        server = next
        if (stopped) next.closeQuietly() // stop() closed the one before
        if (next.localPort != port) {
          port = next.localPort
          if (!stopped) listener.onPortChange(port)
        }
        return
      }
      synchronized(gate) {
        if (!hurry) gate.wait(pause)
        pause = if (hurry) FIRST_PAUSE_MS else minOf(pause * 2, LAST_PAUSE_MS)
        hurry = false
      }
    }
  }

  private fun acceptLoop() {
    try {
      acceptUntilStopped()
    } catch (_: InterruptedException) {
      // stop(): an exception that leaves this thread would end the app
    }
  }

  private fun acceptUntilStopped() {
    var failures = 0
    while (!stopped) {
      val listening = server
      val socket = try {
        listening.accept()
      } catch (_: IOException) {
        if (stopped) return
        if (listening.isClosed || ++failures >= LOST_AFTER) {
          failures = 0
          listenAgain()
        } else {
          Thread.sleep(50) // maybe out of file descriptors: let running requests finish
        }
        continue
      }
      failures = 0
      open.add(socket)
      try {
        pool.execute { handle(socket) }
      } catch (_: RuntimeException) { // shutting down
        drop(socket)
      }
    }
  }

  private fun handle(socket: Socket) {
    try {
      if (open.size > MAX_OPEN) return
      socket.tcpNoDelay = true
      socket.soTimeout = HEADER_TIMEOUT_MS
      val input = BufferedInputStream(socket.getInputStream())
      val out = socket.getOutputStream()
      val request = readRequest(input) ?: return
      route(request, input, out, socket)
      // Close in two steps: a straight close with unread input makes the kernel throw away what is still on its way.
      out.flush()
      socket.shutdownOutput()
    } catch (_: IOException) {
      // The TV hung up, or casting stopped.
    } finally {
      drop(socket)
    }
  }

  private fun drop(c: Closeable) {
    open.remove(c)
    c.closeQuietly()
  }

  private class Request(val method: String, val path: String, val headers: Map<String, String>)

  private fun readRequest(input: InputStream): Request? {
    val deadline = System.nanoTime() + HEADER_TIMEOUT_MS * 1_000_000L
    val raw = ByteArrayOutputStream(512)
    var newlines = 0
    while (newlines < 2) {
      val c = input.read()
      if (c < 0 || raw.size() >= MAX_HEADER_BYTES || System.nanoTime() > deadline) return null
      raw.write(c)
      if (c == '\n'.code) newlines++ else if (c != '\r'.code) newlines = 0
    }
    val lines = raw.toString("ISO-8859-1").split('\n').map { it.trimEnd('\r') }
    val parts = lines[0].split(' ').filter { it.isNotEmpty() }
    if (parts.size < 2) return null
    val headers = HashMap<String, String>()
    for (line in lines.drop(1)) {
      val colon = line.indexOf(':')
      if (colon > 0) headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
    }
    var target = parts[1]
    if (target.startsWith("http://", ignoreCase = true)) target = "/" + target.substring(7).substringAfter('/', "")
    return Request(parts[0].uppercase(), target.substringBefore('?').substringBefore('#'), headers)
  }

  private fun route(request: Request, input: InputStream, out: OutputStream, socket: Socket) {
    val segments = request.path.split('/')
    if (PAGE_PATH.matches(request.path)) return pageRoute(request, input, out, socket)
    val file = if (segments.size == 4 && segments[0].isEmpty() && sameToken(segments[1])) published[segments[2]] else null
    when {
      file == null -> respond(out, request, 404, "Not Found", "text/plain", NOT_FOUND, CORS)
      request.method == "OPTIONS" -> respond(out, request, 204, "No Content", null, null, CORS + PREFLIGHT)
      request.method != "GET" && request.method != "HEAD" ->
        respond(out, request, 405, "Method Not Allowed", "text/plain", "GET or HEAD only".toByteArray(), CORS + "Allow: GET, HEAD, OPTIONS\r\n")
      file.text != null -> sendSource(request, file, MemorySource(file.text), out)
      file.uri!!.startsWith("http://", true) || file.uri.startsWith("https://", true) -> relay(request, file, out)
      else -> {
        val source = try {
          openSource(file.uri)
        } catch (e: Exception) { // SecurityException too: the user took the permission back
          val gone = e is FileNotFoundException || e is SecurityException
          return respond(out, request, if (gone) 404 else 502, if (gone) "Not Found" else "Bad Gateway", "text/plain", NOT_FOUND, CORS)
        }
        open.add(source)
        try {
          sendSource(request, file, source, out)
        } finally {
          drop(source)
        }
      }
    }
  }

  /** Same time for every wrong token. */
  private fun sameToken(given: String) = MessageDigest.isEqual(given.toByteArray(), token.toByteArray())

  // ---------------------------------------------------------------- files

  private fun sendSource(request: Request, file: Published, source: ByteSource, out: OutputStream) {
    val size = if (source.size >= 0) source.size else file.sizeHint
    val range = if (size >= 0) parseRange(request.headers["range"], size) else RangeResult.Whole
    val extra = CORS + customHeaders(file)
    if (range == RangeResult.Unsatisfiable) {
      return respond(out, request, 416, "Range Not Satisfiable", null, ByteArray(0), extra + "Content-Range: bytes */$size\r\n")
    }
    val first = (range as? RangeResult.Part)?.first ?: 0L
    val length = if (range is RangeResult.Part) range.last - range.first + 1 else size
    val head = StringBuilder(if (range is RangeResult.Part) "HTTP/1.1 206 Partial Content\r\n" else "HTTP/1.1 200 OK\r\n")
    head.append("Content-Type: ").append(headerText(file.mime)).append("\r\n")
    if (length >= 0) head.append("Content-Length: ").append(length).append("\r\nAccept-Ranges: bytes\r\n")
    else head.append("Accept-Ranges: none\r\n")
    if (range is RangeResult.Part) head.append("Content-Range: bytes ${range.first}-${range.last}/$size\r\n")
    head.append(extra).append("Connection: close\r\n\r\n")
    out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
    if (request.method == "HEAD") return
    val counter = Counter(file, first, size)
    try {
      val buffer = ByteArray(BUFFER)
      var position = first
      var left = if (length >= 0) length else Long.MAX_VALUE
      while (left > 0) {
        val n = source.read(position, buffer, 0, minOf(left, BUFFER.toLong()).toInt())
        if (n < 0) {
          counter.reachedEnd()
          break
        }
        out.write(buffer, 0, n)
        position += n
        left -= n
        counter.add(n)
      }
    } finally {
      counter.done()
    }
  }

  /** Media servers (NAS): the TV's Range goes up as it came, the answer comes back as it is, the URL is never re-encoded. */
  private fun relay(request: Request, file: Published, out: OutputStream) {
    var upstream = connect(file.uri!!, request.method, request.headers["range"])
    val closer = Closeable { upstream.disconnect() }
    open.add(closer)
    var answered = false
    try {
      var status = upstream.responseCode
      var rangeProbe = false
      if (request.method == "HEAD" && status >= 400) {
        // Some NAS refuse HEAD: ask for the first byte and read the size from Content-Range.
        upstream.disconnect()
        upstream = connect(file.uri, "GET", "bytes=0-0")
        status = upstream.responseCode
        rangeProbe = status == 206
      }
      if (status >= 400 && status != 416) {
        val gone = status == 404 || status == 410
        return respond(out, request, if (gone) 404 else 502, if (gone) "Not Found" else "Bad Gateway", "text/plain", NOT_FOUND, CORS)
      }
      val contentRange = upstream.getHeaderField("Content-Range")
      var length = upstream.getHeaderField("Content-Length")?.trim()?.toLongOrNull()
      if (rangeProbe) {
        length = contentRange?.substringAfterLast('/')?.trim()?.toLongOrNull()
        status = 200
      }
      val head = StringBuilder(
        when (status) {
          206 -> "HTTP/1.1 206 Partial Content\r\n"
          416 -> "HTTP/1.1 416 Range Not Satisfiable\r\n"
          else -> "HTTP/1.1 200 OK\r\n"
        },
      )
      if (status == 416) length = 0 else head.append("Content-Type: ").append(headerText(file.mime)).append("\r\n")
      if (length != null) head.append("Content-Length: ").append(length).append("\r\n")
      if (contentRange != null && !rangeProbe) head.append("Content-Range: ").append(headerText(contentRange)).append("\r\n")
      val ranges = status == 206 || rangeProbe || upstream.getHeaderField("Accept-Ranges")?.contains("bytes", true) == true
      head.append(if (ranges) "Accept-Ranges: bytes\r\n" else "Accept-Ranges: none\r\n")
      head.append(CORS).append(customHeaders(file)).append("Connection: close\r\n\r\n")
      answered = true
      out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
      if (request.method == "HEAD" || status == 416) return
      val whole = if (status == 206) contentRange?.substringAfterLast('/')?.trim()?.toLongOrNull() else length
      val from = if (status == 206) contentRange?.substringAfter(' ')?.substringBefore('-')?.trim()?.toLongOrNull() else 0L
      val counter = Counter(file, from ?: 0L, whole ?: -1)
      try {
        val buffer = ByteArray(BUFFER)
        val body = upstream.inputStream
        while (true) {
          val n = body.read(buffer)
          if (n < 0) {
            counter.reachedEnd()
            break
          }
          out.write(buffer, 0, n)
          counter.add(n)
        }
      } finally {
        counter.done()
      }
    } catch (e: IOException) {
      // Media server off or too slow: say so instead of hanging up, unless the answer had already started.
      if (answered || stopped) throw e
      respond(out, request, 502, "Bad Gateway", "text/plain", NOT_FOUND, CORS)
    } finally {
      drop(closer)
    }
  }

  private fun connect(url: String, method: String, range: String?) = Upstream.open(url).apply {
    requestMethod = method
    connectTimeout = UPSTREAM_TIMEOUT_MS
    readTimeout = UPSTREAM_TIMEOUT_MS
    useCaches = false
    setRequestProperty("Accept-Encoding", "identity") // a gzipped answer would break Content-Length and Range
    if (range != null) setRequestProperty("Range", range)
  }

  /** Tells JS how far the TV got: at once for the first bytes, then at most every half second, then at the end. */
  private inner class Counter(private val file: Published, private val first: Long, private val size: Long) {
    private var lastReport = 0L
    private var position = first
    private var knownSize = size

    fun reachedEnd() {
      if (size < 0 && first == 0L) knownSize = position
    }

    fun add(n: Int) {
      position += n
      val total = file.bytesSent.addAndGet(n.toLong())
      val now = System.nanoTime()
      if (lastReport != 0L && now - lastReport < REPORT_EVERY_NS) return
      lastReport = now
      listener.onFetch(file.id, total, false)
    }

    fun done() {
      if (position > first) file.seen.add(first, position)
      if (!stopped) listener.onFetch(file.id, file.bytesSent.get(), knownSize >= 0 && file.seen.isWhole(knownSize))
    }
  }

  // ---------------------------------------------------------------- the page opened in a TV's browser

  /**
   * GET /<code> (the page), GET /<code>/events (server-sent events), POST /<code>/send (one JSON message). Same-origin only and no
   * CORS here: the stream carries file links with the token, so another web site open on the same network must not be
   * able to read it, not even through a host name that points at the phone (Host check).
   */
  private fun pageRoute(request: Request, input: InputStream, out: OutputStream, socket: Socket) {
    val ip = socket.inetAddress.hostAddress ?: ""
    val origin = request.headers["origin"]
    val foreign = request.headers["host"] != hostHeader || (origin != null && origin != "http://$hostHeader")
    val current = synchronized(pageLock) { page }
    if (current == null || foreign) return respond(out, request, 404, "Not Found", "text/plain", NOT_FOUND, "")
    if (guesses.isLockedOut(ip)) return respond(out, request, 429, "Too Many Requests", "text/plain", TOO_MANY, "Retry-After: 60\r\n")
    val path = request.path.lowercase().trimEnd('/') // some TV keyboards start with a capital
    if (path != current.path && !path.startsWith(current.path + "/")) {
      guesses.wrong(ip)
      return respond(out, request, 404, "Not Found", "text/plain", NOT_FOUND, "")
    }
    val part = path.removePrefix(current.path)
    val taken = synchronized(pageLock) { current.screen?.let { it.ip != ip && isHeld(it) } ?: false }
    when {
      part == "" && (request.method == "GET" || request.method == "HEAD") ->
        respond(out, request, 200, "OK", "text/html; charset=utf-8", if (taken) current.busyHtml else current.html, "Cache-Control: no-store\r\n")
      taken -> respond(out, request, 409, "Conflict", "text/plain", NOT_FOUND, "")
      part == "/events" && request.method == "GET" -> pageEvents(current, ip, input, out, socket)
      part == "/send" && request.method == "POST" -> {
        val length = request.headers["content-length"]?.toIntOrNull() ?: -1
        if (length !in 0..MAX_MESSAGE_BYTES) return respond(out, request, 413, "Content Too Large", "text/plain", NOT_FOUND, "")
        val body = ByteArray(length)
        var got = 0
        while (got < length) {
          val n = input.read(body, got, length - got)
          if (n < 0) return
          got += n
        }
        val connected = synchronized(pageLock) {
          val screen = current.screen?.takeIf { page === current && it.ip == ip }
          screen?.lastSeen = System.nanoTime()
          screen != null
        }
        if (connected) listener.onPageMessage(current.id, String(body, Charsets.UTF_8))
        respond(out, request, if (connected) 204 else 409, if (connected) "No Content" else "Conflict", null, null, "")
      }
      else -> respond(out, request, 404, "Not Found", "text/plain", NOT_FOUND, "")
    }
  }

  private val guesses = Guesses()

  private fun pageEvents(current: Page, ip: String, input: InputStream, out: OutputStream, socket: Socket) {
    out.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nretry: 1000\n\n".toByteArray())
    val screen = Screen(ip, socket, out)
    val previous = synchronized(pageLock) {
      if (page !== current) return
      val p = current.screen
      current.screen = screen
      p
    }
    previous?.socket?.closeQuietly() // the same TV reloaded the page, or the old one went silent
    if (previous != null && previous.ip != ip) listener.onPageClose(current.id)
    listener.onPageOpen(current.id, ip)
    try {
      socket.soTimeout = 0
      while (input.read() >= 0) { /* nothing to read: this waits for the browser to leave */ }
    } catch (_: IOException) {
      // left
    } finally {
      val wasCurrent = synchronized(pageLock) {
        (current.screen === screen).also { if (it) current.screen = null }
      }
      if (wasCurrent && !stopped) listener.onPageClose(current.id)
    }
  }

  /** A page posts at least every 10 s; after 30 s of silence another screen may take its place. */
  private fun isHeld(screen: Screen) = System.nanoTime() - screen.lastSeen < SCREEN_SILENT_NS

  private fun currentScreen() = synchronized(pageLock) { page?.screen }

  private fun write(screen: Screen, event: String) {
    try {
      screen.out.write(event.toByteArray())
      screen.out.flush()
    } catch (_: IOException) {
      screen.socket.closeQuietly() // its reader thread then reports onPageClose
    }
  }

  // ---------------------------------------------------------------- small answers

  private fun respond(out: OutputStream, request: Request, code: Int, reason: String, mime: String?, body: ByteArray?, extra: String) {
    val head = StringBuilder("HTTP/1.1 $code $reason\r\n")
    if (mime != null) head.append("Content-Type: $mime\r\n")
    if (body != null) head.append("Content-Length: ${body.size}\r\n")
    head.append(extra).append("Connection: close\r\n\r\n")
    out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
    if (body != null && request.method != "HEAD") out.write(body)
  }

  private fun customHeaders(file: Published) =
    file.headers.entries.joinToString("") { "${headerText(it.key)}: ${headerText(it.value)}\r\n" }

  /** No line breaks: a file name or a NAS answer must not be able to add headers. */
  private fun headerText(value: String) = value.replace(Regex("[\\r\\n\\u0000]"), " ")

  /** Four characters are short enough to try out: ten misses in a minute and this address waits a minute. */
  private class Guesses {
    private class Misses(var count: Int, var since: Long)
    private val misses = HashMap<String, Misses>()

    @Synchronized fun isLockedOut(ip: String): Boolean {
      val m = misses[ip] ?: return false
      if (System.nanoTime() - m.since > WINDOW_NS) misses.remove(ip)
      return misses.containsKey(ip) && m.count >= ALLOWED
    }

    @Synchronized fun wrong(ip: String) {
      val m = misses.getOrPut(ip) { Misses(0, System.nanoTime()) }
      m.count++
      if (m.count == ALLOWED) m.since = System.nanoTime()
    }

    private companion object {
      const val ALLOWED = 10
      const val WINDOW_NS = 60_000_000_000L
    }
  }

  private class MemorySource(private val bytes: ByteArray) : ByteSource {
    override val size = bytes.size.toLong()
    override fun read(position: Long, buffer: ByteArray, offset: Int, length: Int): Int {
      if (position >= size) return -1
      val n = minOf(length.toLong(), size - position).toInt()
      System.arraycopy(bytes, position.toInt(), buffer, offset, n)
      return n
    }
    override fun close() {}
  }

  companion object {
    /** Always the same port when it is free, so the address people type changes as little as possible. */
    const val FIRST_PORT = 8090
    /** One segment without a dot (not favicon.ico), alone or with the page's two endpoints. */
    private val PAGE_PATH = Regex("^/[^/.]+(/|/events|/send)?$", RegexOption.IGNORE_CASE)
    private val TOO_MANY = "Too many wrong addresses. Wait a minute, then type the address shown on the phone.".toByteArray()
    private const val BUFFER = 128 * 1024
    private const val MAX_HEADER_BYTES = 16 * 1024
    private const val MAX_MESSAGE_BYTES = 64 * 1024
    private const val HEADER_TIMEOUT_MS = 10_000
    private const val UPSTREAM_TIMEOUT_MS = 15_000
    private const val MAX_OPEN = 128
    private const val LOST_AFTER = 3
    private const val FIRST_PAUSE_MS = 100L
    private const val LAST_PAUSE_MS = 5_000L
    private const val PING_SECONDS = 10L
    private const val SCREEN_SILENT_NS = 30_000_000_000L
    private const val REPORT_EVERY_NS = 500_000_000L
    private val NOT_FOUND = "Not found".toByteArray()
    private val OTHER_SCREEN = (
      "<!doctype html><meta charset=\"utf-8\"><title>TVBeam</title>" +
        "<body style=\"background:#000;color:#fff;font:32px sans-serif;text-align:center;padding-top:40vh\">" +
        "Another screen is already connected."
      ).toByteArray()
    private const val CORS =
      "Access-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n"
    private const val PREFLIGHT =
      "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type, Accept-Encoding\r\n" +
        "Access-Control-Allow-Private-Network: true\r\nAccess-Control-Max-Age: 600\r\n"

    private fun listenOn(address: InetAddress, port: Int): ServerSocket {
      val socket = ServerSocket()
      try {
        socket.reuseAddress = true // our own port, just closed, is free at once
        socket.bind(InetSocketAddress(address, port), 50)
        return socket
      } catch (e: IOException) {
        socket.closeQuietly()
        throw e
      }
    }
  }
}

internal fun Closeable.closeQuietly() {
  try {
    close()
  } catch (_: Exception) {
    // closing is best effort
  }
}
