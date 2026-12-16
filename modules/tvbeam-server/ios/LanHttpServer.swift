import Foundation

/// What to send for a Range header (Kotlin twin, with the tests: RangeHeader.kt).
enum RangeResult: Equatable {
  case whole
  case part(first: Int64, last: Int64)
  case unsatisfiable
}

func parseRange(_ header: String?, size: Int64) -> RangeResult {
  guard let header else { return .whole }
  let text = header.filter { !$0.isWhitespace }.lowercased()
  guard text.hasPrefix("bytes=") else { return .whole }
  let ends = text.dropFirst(6).components(separatedBy: "-")
  guard ends.count == 2, ends.allSatisfy({ $0.allSatisfy { ("0"..."9").contains($0) } }) else { return .whole }
  if ends[0].isEmpty && ends[1].isEmpty { return .whole }
  if ends[0].isEmpty {
    let count = Int64(ends[1]) ?? Int64.max
    if count == 0 || size == 0 { return .unsatisfiable }
    return .part(first: max(0, size - count), last: size - 1)
  }
  guard let first = Int64(ends[0]) else { return .unsatisfiable }
  let last = ends[1].isEmpty ? Int64.max : (Int64(ends[1]) ?? Int64.max)
  if last < first { return .whole }
  if first >= size { return .unsatisfiable }
  return .part(first: first, last: min(last, size - 1))
}

final class Published {
  let id: String
  let mime: String
  let uri: String?
  let sizeHint: Int64
  let text: Data?
  let headers: [String: String]
  private let lock = NSLock()
  private var sent: Int64 = 0

  init(id: String, mime: String, uri: String?, sizeHint: Int64, text: Data?, headers: [String: String]) {
    self.id = id
    self.mime = mime
    self.uri = uri
    self.sizeHint = sizeHint
    self.text = text
    self.headers = headers
  }

  /// Adds to the bytes sent over all requests and returns the total.
  func add(_ n: Int) -> Int64 {
    lock.lock()
    defer { lock.unlock() }
    sent += Int64(n)
    return sent
  }

  /// Which parts went out, over any number of Range requests: [from, to), sorted, never touching.
  private var parts: [(from: Int64, to: Int64)] = []

  func cover(_ from: Int64, _ to: Int64) {
    lock.lock()
    defer { lock.unlock() }
    var whole = (from: from, to: to)
    for p in parts where p.from <= to && p.to >= from { whole = (min(whole.from, p.from), max(whole.to, p.to)) }
    parts.removeAll { $0.from <= to && $0.to >= from }
    parts.append(whole)
    parts.sort { $0.from < $1.from }
  }

  func isCovered(_ size: Int64) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return size == 0 || (parts.count == 1 && parts[0].from == 0 && parts[0].to >= size)
  }
}

/// Four characters are short enough to try out: ten misses in a minute and this address waits a minute.
private final class Guesses {
  private let lock = NSLock()
  private var misses: [String: (count: Int, since: Date)] = [:]

  func isLockedOut(_ ip: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let m = misses[ip] else { return false }
    if Date().timeIntervalSince(m.since) > 60 {
      misses[ip] = nil
      return false
    }
    return m.count >= 10
  }

  func wrong(_ ip: String) {
    lock.lock()
    defer { lock.unlock() }
    var m = misses[ip] ?? (0, Date())
    m.count += 1
    if m.count == 10 { m.since = Date() }
    misses[ip] = m
  }
}

protocol LanHttpServerListener: AnyObject {
  /// `done`: the TV now has the whole file, in one piece or in many. A TV that hangs up half way reports false.
  func onFetch(id: String, bytesSent: Int64, done: Bool)
  func onPageOpen(page: Int, ip: String)
  func onPageMessage(page: Int, json: String)
  func onPageClose(page: Int)
  func onPortChange(_ port: UInt16)
}

private struct HungUp: Error {}

/// One TCP connection, read and written by the thread that serves it. `shut()` from any thread ends both at once.
private final class Client {
  let ip: String
  private let fd: Int32
  private var buffer = [UInt8](repeating: 0, count: 4096)
  private var start = 0
  private var end = 0
  private let lock = NSLock()
  private var closed = false

  init(fd: Int32, ip: String) {
    self.fd = fd
    self.ip = ip
    var on: Int32 = 1
    let length = socklen_t(MemoryLayout<Int32>.size)
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, length)
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, length)
    setReadTimeout(10)
  }

  func setReadTimeout(_ seconds: Int) {
    var t = timeval(tv_sec: seconds, tv_usec: 0)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &t, socklen_t(MemoryLayout<timeval>.size))
  }

  /// nil when the other side left (or said nothing for too long).
  func readByte() -> UInt8? {
    if start == end {
      var n = 0
      repeat { n = recv(fd, &buffer, buffer.count, 0) } while n < 0 && errno == EINTR
      if n <= 0 { return nil }
      start = 0
      end = n
    }
    defer { start += 1 }
    return buffer[start]
  }

  func write(_ bytes: UnsafeRawPointer, _ count: Int) throws {
    var sent = 0
    while sent < count {
      let n = Darwin.send(fd, bytes + sent, count - sent, 0)
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { throw HungUp() }
      sent += n
    }
  }

  func write(_ data: Data) throws {
    if data.isEmpty { return }
    try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
      guard let base = raw.baseAddress else { return }
      try write(base, raw.count)
    }
  }

  func write(text: String) throws { try write(Data(text.utf8)) }

  func finishWriting() { shutdown(fd, SHUT_WR) }

  func shut() {
    lock.lock()
    if !closed { shutdown(fd, SHUT_RDWR) }
    lock.unlock()
  }

  /// Only the serving thread closes the descriptor, so its number is never reused under a blocked call.
  func close() {
    lock.lock()
    if !closed {
      closed = true
      Darwin.close(fd)
    }
    lock.unlock()
  }
}

/// The phone's LAN server on iPhone: same rules and same answers as LanHttpServer.kt, which has the tests.
/// iOS takes the listening socket away while the app is suspended, and may do so with the Wi-Fi: the port is then opened
/// again, as soon as the address is back, with the same token and files.
final class LanHttpServer {
  static let usualPort: UInt16 = 8090

  let ip: String
  private var openPort: UInt16 = 0
  var port: UInt16 { locked { openPort } }
  private let token: String
  private weak var listener: LanHttpServerListener?
  private let lock = NSLock()
  private var published: [String: Published] = [:]
  private var clients: [ObjectIdentifier: Client] = [:]
  private var closers: [Int: () -> Void] = [:]
  private var lastCloser = 0
  private var stopped = false
  /// The socket in use; -1 = lost or given up, the accept thread is opening the port again.
  private var listening: Int32 = -1
  /// Ends the wait between two tries to open the port again.
  private let tryNow = DispatchSemaphore(value: 0)
  private let running = DispatchGroup()
  private let pageWriter = DispatchQueue(label: "tvbeam.page")
  private var page: Page?
  private var ping: DispatchSourceTimer?

  private final class Page {
    let id: Int
    let path: String
    let html: Data
    let busyHtml: Data
    var screen: Screen?
    init(id: Int, path: String, html: Data, busyHtml: Data) {
      self.id = id
      self.path = path
      self.html = html
      self.busyHtml = busyHtml
    }
  }

  /// The browser that holds the event stream.
  private final class Screen {
    let client: Client
    var lastSeen = Date()
    init(_ client: Client) { self.client = client }
  }

  init(ip: String, token: String, listener: LanHttpServerListener) throws {
    self.ip = ip
    self.token = token
    self.listener = listener
    guard let opened = Self.firstPort(ip: ip) else { throw SourceError.failed("no free port") }
    openPort = opened.port
    listening = opened.fd
    spawn("tvbeam-accept") { self.acceptUntilStopped(opened.fd) }
    let timer = DispatchSource.makeTimerSource(queue: pageWriter)
    timer.schedule(deadline: .now() + 10, repeating: 10)
    timer.setEventHandler { [weak self] in
      guard let self, let screen = self.currentScreen() else { return }
      self.write(screen, ": keep-alive\n\n")
    }
    timer.resume()
    ping = timer
  }

  func publish(_ file: Published) { locked { published[file.id] = file } }
  func unpublish(_ id: String) { locked { published[id] = nil } }

  /// `code`: what people type after the port, lower case.
  func openPage(id: Int, code: String, html: String, busyHtml: String?) {
    closePage()
    locked { page = Page(id: id, path: "/\(code)", html: Data(html.utf8), busyHtml: busyHtml.map { Data($0.utf8) } ?? Self.otherScreen) }
  }

  func sendToPage(_ json: String) {
    guard let screen = currentScreen() else { return }
    pageWriter.async { self.write(screen, "data: \(json)\n\n") }
  }

  func closePage() {
    let screen: Screen? = locked {
      let current = page?.screen
      page = nil
      return current
    }
    // After what is already queued, so a last "casting ended" message still arrives.
    if let screen { pageWriter.async { screen.client.shut() } }
  }

  /// Back from the background: the old listening socket is dead even when it does not say so.
  func listenAgain() {
    locked { listening = -1 } // the accept thread sees this, closes the old socket and opens the port again
    tryNow.signal()
  }

  /// Whether a TV could connect now, asked with a real connection; opens the port again when not, for at most `timeout`.
  func ensureListening(timeout: TimeInterval = 3) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while !locked({ stopped }) {
      let asked = locked { listening }
      if asked >= 0 && accepts() { return true }
      locked { if listening == asked { listening = -1 } }
      tryNow.signal()
      if Date() > deadline { return false }
      Thread.sleep(forTimeInterval: 0.05)
    }
    return false
  }

  @discardableResult
  func stop(timeout: TimeInterval = 1.5) -> Bool {
    let already: Bool = locked {
      let was = stopped
      stopped = true
      return was
    }
    if already { return true }
    tryNow.signal()
    ping?.cancel()
    let lastWords = DispatchSemaphore(value: 0)
    pageWriter.async { lastWords.signal() }
    _ = lastWords.wait(timeout: .now() + 0.2)
    let deadline = Date().addingTimeInterval(timeout)
    var gone = false
    repeat {
      // Again and again: a request that was just opening its file when we looked adds it a moment later.
      let open = locked { Array(clients.values) }
      let work = locked { Array(closers.values) }
      open.forEach { $0.shut() }
      work.forEach { $0() }
      gone = running.wait(timeout: .now() + 0.05) == .success
    } while !gone && Date() < deadline
    locked {
      published = [:]
      page = nil
    }
    return gone
  }

  // MARK: - Connections

  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  private static func socketAddress(_ ip: String, _ port: UInt16) -> sockaddr_in {
    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = port.bigEndian
    inet_pton(AF_INET, ip, &address.sin_addr)
    return address
  }

  private func accepts() -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { Darwin.close(fd) }
    _ = fcntl(fd, F_SETFL, O_NONBLOCK)
    var address = Self.socketAddress(ip, port)
    let connected = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    if connected == 0 { return true }
    guard errno == EINPROGRESS else { return false }
    var waiting = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
    guard poll(&waiting, 1, 1000) > 0 else { return false }
    var failure: Int32 = 0
    var length = socklen_t(MemoryLayout<Int32>.size)
    return getsockopt(fd, SOL_SOCKET, SO_ERROR, &failure, &length) == 0 && failure == 0
  }

  private static func firstPort(ip: String) -> (fd: Int32, port: UInt16)? {
    for candidate in Array(usualPort..<(usualPort + 10)) + [0] {
      if let opened = listen(ip: ip, port: candidate) { return opened }
    }
    return nil
  }

  /// The port people typed and links carry, or another one when an app took it meanwhile. nil: the address is not back.
  private func samePort() -> (fd: Int32, port: UInt16)? {
    let wanted = port
    if let same = Self.listen(ip: ip, port: wanted) { return same }
    guard let other = Self.firstPort(ip: ip) else { return nil }
    // The address may have come back between the two tries: then the old port is free after all.
    guard let same = Self.listen(ip: ip, port: wanted) else { return other }
    Darwin.close(other.fd)
    return same
  }

  private static func listen(ip: String, port: UInt16) -> (fd: Int32, port: UInt16)? {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return nil }
    var on: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
    var address = socketAddress(ip, port)
    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    let ok: Bool = withUnsafeMutablePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { generic in
        Darwin.bind(fd, generic, length) == 0 && Darwin.listen(fd, 50) == 0 && getsockname(fd, generic, &length) == 0
      }
    }
    guard ok else {
      Darwin.close(fd)
      return nil
    }
    return (fd, UInt16(bigEndian: address.sin_port))
  }

  private func spawn(_ name: String, _ work: @escaping () -> Void) {
    running.enter()
    let group = running
    let thread = Thread {
      autoreleasepool { work() }
      group.leave()
    }
    thread.name = name
    thread.start()
  }

  private func acceptUntilStopped(_ first: Int32) {
    var fd = first
    while true {
      accept(on: fd)
      Darwin.close(fd)
      guard let next = waitForPort() else { return }
      fd = next
    }
  }

  /// Less and less often: a phone may be out of Wi-Fi for hours. nil: stopped.
  private func waitForPort() -> Int32? {
    var pause = 0.1
    while !locked({ stopped }) {
      if let next = samePort() {
        let moved: Bool = locked {
          listening = next.fd
          defer { openPort = next.port }
          return openPort != next.port
        }
        if moved { listener?.onPortChange(next.port) }
        return next.fd
      }
      let asked = tryNow.wait(timeout: .now() + pause) == .success
      pause = asked ? 0.1 : min(pause * 2, 5)
    }
    return nil
  }

  /// Returns when casting stops, when somebody asked for a new socket, or when the system took this one away.
  private func accept(on fd: Int32) {
    var failures = 0
    while locked({ !stopped && listening == fd }) {
      // Wakes up often: closing a socket from another thread does not end accept() on Darwin.
      var waiting = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
      guard poll(&waiting, 1, 100) > 0 else { continue }
      var from = sockaddr_in()
      var length = socklen_t(MemoryLayout<sockaddr_in>.size)
      let accepted: Int32 = withUnsafeMutablePointer(to: &from) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.accept(fd, $0, &length) }
      }
      guard accepted >= 0 else {
        failures += 1
        if failures >= 3 {
          locked { if listening == fd { listening = -1 } }
          return
        }
        Thread.sleep(forTimeInterval: 0.05)
        continue
      }
      failures = 0
      var text = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
      inet_ntop(AF_INET, &from.sin_addr, &text, socklen_t(INET_ADDRSTRLEN))
      let client = Client(fd: accepted, ip: String(cString: text))
      let full: Bool = locked {
        clients[ObjectIdentifier(client)] = client
        return clients.count > 64
      }
      if full {
        drop(client)
      } else {
        spawn("tvbeam-http") { self.serve(client) }
      }
    }
  }

  private func serve(_ client: Client) {
    defer { drop(client) }
    guard let request = readRequest(client) else { return }
    do {
      try route(request, client)
      client.finishWriting()
    } catch {
      // The TV hung up, or casting stopped.
    }
  }

  private func drop(_ client: Client) {
    locked { clients[ObjectIdentifier(client)] = nil }
    client.close()
  }

  private struct Request {
    let method: String
    let path: String
    let headers: [String: String]
  }

  private func readRequest(_ client: Client) -> Request? {
    let deadline = Date().addingTimeInterval(10)
    var lines: [String] = []
    var line: [UInt8] = []
    var total = 0
    while true {
      guard let c = client.readByte(), total < 16 * 1024, Date() < deadline else { return nil }
      total += 1
      if c != 10 {
        if c != 13 { line.append(c) }
        continue
      }
      if line.isEmpty { break }
      lines.append(String(decoding: line, as: UTF8.self))
      line = []
    }
    guard let parts = lines.first?.split(separator: " "), parts.count >= 2 else { return nil }
    var headers: [String: String] = [:]
    for text in lines.dropFirst() {
      guard let colon = text.firstIndex(of: ":") else { continue }
      let name = text[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
      headers[name] = text[text.index(after: colon)...].trimmingCharacters(in: .whitespaces)
    }
    var target = String(parts[1])
    if target.lowercased().hasPrefix("http://") {
      let rest = target.dropFirst(7)
      target = rest.firstIndex(of: "/").map { String(rest[$0...]) } ?? "/"
    }
    let path = String(target.prefix { $0 != "?" && $0 != "#" })
    return Request(method: parts[0].uppercased(), path: path, headers: headers)
  }

  private func route(_ request: Request, _ client: Client) throws {
    let segments = request.path.components(separatedBy: "/")
    if isPagePath(segments) { return try pageRoute(request, client) }
    let valid = segments.count == 4 && segments[0].isEmpty && sameToken(segments[1])
    guard valid, let file = locked({ published[segments[2]] }) else { return try notFound(request, client) }
    if request.method == "OPTIONS" {
      return try respond(client, request, 204, "No Content", mime: nil, body: nil, extra: Self.cors + Self.preflight)
    }
    guard request.method == "GET" || request.method == "HEAD" else {
      let extra = Self.cors + "Allow: GET, HEAD, OPTIONS\r\n"
      return try respond(client, request, 405, "Method Not Allowed", mime: "text/plain", body: Data("GET or HEAD only".utf8), extra: extra)
    }
    if let text = file.text { return try send(request, file, MemorySource(text), client) }
    let uri = file.uri ?? ""
    let lower = uri.lowercased()
    if lower.hasPrefix("http://") || lower.hasPrefix("https://") { return try relay(request, file, uri, client) }
    let source: ByteSource
    do {
      source = try ByteSources.open(uri)
    } catch SourceError.gone {
      return try notFound(request, client)
    } catch {
      return try badGateway(request, client)
    }
    try whileClosable({ source.close() }) { try send(request, file, source, client) }
  }

  /// Compares every byte, so a wrong token takes the same time wherever it differs.
  private func sameToken(_ given: String) -> Bool {
    let a = Array(given.utf8)
    let b = Array(token.utf8)
    guard a.count == b.count else { return false }
    var difference: UInt8 = 0
    for i in 0..<a.count { difference |= a[i] ^ b[i] }
    return difference == 0
  }

  private func whileClosable(_ close: @escaping () -> Void, _ work: () throws -> Void) throws {
    let key: Int = locked {
      lastCloser += 1
      closers[lastCloser] = close
      return lastCloser
    }
    defer {
      locked { closers[key] = nil }
      close()
    }
    try work()
  }

  // MARK: - Files

  private func send(_ request: Request, _ file: Published, _ source: ByteSource, _ client: Client) throws {
    let size = source.size >= 0 ? source.size : file.sizeHint
    let range = size >= 0 ? parseRange(request.headers["range"], size: size) : RangeResult.whole
    let extra = Self.cors + custom(file)
    var position: Int64 = 0
    var length = size
    var head = "HTTP/1.1 200 OK\r\n"
    switch range {
    case .unsatisfiable:
      let more = extra + "Content-Range: bytes */\(size)\r\n"
      return try respond(client, request, 416, "Range Not Satisfiable", mime: nil, body: Data(), extra: more)
    case .part(let first, let last):
      position = first
      length = last - first + 1
      head = "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes \(first)-\(last)/\(size)\r\n"
    case .whole:
      break
    }
    head += "Content-Type: \(clean(file.mime))\r\n"
    head += length >= 0 ? "Content-Length: \(length)\r\nAccept-Ranges: bytes\r\n" : "Accept-Ranges: none\r\n"
    try client.write(text: head + extra + "Connection: close\r\n\r\n")
    if request.method == "HEAD" { return }
    let counter = Counter(file: file, first: position, size: size, listener: listener)
    defer { counter.done() }
    let buffer = UnsafeMutableRawPointer.allocate(byteCount: Self.bufferSize, alignment: 16)
    defer { buffer.deallocate() }
    var left = length >= 0 ? length : Int64.max
    while left > 0 {
      let n = try source.read(at: position, into: buffer, count: Int(min(left, Int64(Self.bufferSize))))
      if n <= 0 {
        counter.reachedEnd()
        break
      }
      try client.write(buffer, n)
      position += Int64(n)
      left -= Int64(n)
      counter.add(n)
    }
  }

  /// Media servers (NAS): the TV's Range goes up as it came, the answer comes back as it is.
  private func relay(_ request: Request, _ file: Published, _ uri: String, _ client: Client) throws {
    guard let url = URL(string: uri) else { return try notFound(request, client) }
    var upstream = UpstreamStream(url: url, method: request.method, range: request.headers["range"])
    var probing = false
    let response: HTTPURLResponse
    do {
      var answer = try upstream.response()
      if request.method == "HEAD" && answer.statusCode >= 400 {
        // Some NAS refuse HEAD: ask for the first byte and read the size from Content-Range.
        upstream.close()
        upstream = UpstreamStream(url: url, method: "GET", range: "bytes=0-0")
        answer = try upstream.response()
        probing = answer.statusCode == 206
      }
      response = answer
    } catch {
      upstream.close()
      return try badGateway(request, client)
    }
    let body = upstream
    try whileClosable({ body.close() }) {
      let status = response.statusCode
      if status == 404 || status == 410 { return try notFound(request, client) }
      if status >= 400 && status != 416 { return try badGateway(request, client) }
      let contentRange = response.value(forHTTPHeaderField: "Content-Range")
      var length = response.value(forHTTPHeaderField: "Content-Length").flatMap { Int64($0) }
      if probing { length = contentRange?.components(separatedBy: "/").last.flatMap { Int64($0) } }
      let partial = status == 206 && !probing
      var head = "HTTP/1.1 200 OK\r\n"
      if status == 416 { head = "HTTP/1.1 416 Range Not Satisfiable\r\n" }
      if partial { head = "HTTP/1.1 206 Partial Content\r\n" }
      if status == 416 { length = 0 } else { head += "Content-Type: \(clean(file.mime))\r\n" }
      if let length { head += "Content-Length: \(length)\r\n" }
      if let contentRange, !probing { head += "Content-Range: \(clean(contentRange))\r\n" }
      let says = response.value(forHTTPHeaderField: "Accept-Ranges")?.lowercased().contains("bytes") ?? false
      head += partial || probing || says ? "Accept-Ranges: bytes\r\n" : "Accept-Ranges: none\r\n"
      try client.write(text: head + Self.cors + custom(file) + "Connection: close\r\n\r\n")
      if request.method == "HEAD" || status == 416 { return }
      let range = partial ? contentRange?.components(separatedBy: CharacterSet(charactersIn: " -/")) ?? [] : [] // bytes 0-9/10
      let first = partial && range.count == 4 ? Int64(range[1]) ?? 0 : 0
      let whole = partial ? (range.count == 4 ? Int64(range[3]) : nil) : length
      let counter = Counter(file: file, first: first, size: whole ?? -1, listener: listener)
      defer { counter.done() }
      while let chunk = try body.next() {
        try client.write(chunk)
        counter.add(chunk.count)
      }
      counter.reachedEnd()
    }
  }

  /// Tells JS how far the TV got: at once for the first bytes, then at most every half second, then at the end.
  private final class Counter {
    private let file: Published
    private weak var listener: LanHttpServerListener?
    private var last = Date.distantPast
    private let first: Int64
    private var position: Int64
    private var size: Int64

    init(file: Published, first: Int64, size: Int64, listener: LanHttpServerListener?) {
      self.file = file
      self.first = first
      self.position = first
      self.size = size
      self.listener = listener
    }

    func reachedEnd() {
      if size < 0 && first == 0 { size = position }
    }

    func add(_ n: Int) {
      position += Int64(n)
      let total = file.add(n)
      let now = Date()
      if now.timeIntervalSince(last) < 0.5 { return }
      last = now
      listener?.onFetch(id: file.id, bytesSent: total, done: false)
    }

    func done() {
      if position > first { file.cover(first, position) }
      listener?.onFetch(id: file.id, bytesSent: file.add(0), done: size >= 0 && file.isCovered(size))
    }
  }

  // MARK: - The page opened in a TV's browser (same rules as pageRoute in LanHttpServer.kt)

  private let guesses = Guesses()

  /// One segment without a dot (not favicon.ico), alone or with the page's two endpoints.
  private func isPagePath(_ segments: [String]) -> Bool {
    guard segments.count == 2 || segments.count == 3, segments[0].isEmpty, !segments[1].isEmpty, !segments[1].contains(".") else { return false }
    return segments.count == 2 || ["", "events", "send"].contains(segments[2].lowercased())
  }

  private func pageRoute(_ request: Request, _ client: Client) throws {
    let host = "\(ip):\(port)"
    let origin = request.headers["origin"]
    let foreign = request.headers["host"] != host || (origin != nil && origin != "http://\(host)")
    guard !foreign, let current = locked({ page }) else { return try pageAnswer(request, client, 404, "Not Found") }
    if guesses.isLockedOut(client.ip) {
      let text = Data("Too many wrong addresses. Wait a minute, then type the address shown on the phone.".utf8)
      return try respond(client, request, 429, "Too Many Requests", mime: "text/plain", body: text, extra: "Retry-After: 60\r\n")
    }
    var path = request.path.lowercased() // some TV keyboards start with a capital
    if path.hasSuffix("/") { path.removeLast() }
    guard path == current.path || path.hasPrefix(current.path + "/") else {
      guesses.wrong(client.ip)
      return try pageAnswer(request, client, 404, "Not Found")
    }
    let part = path.dropFirst(current.path.count)
    let taken: Bool = locked {
      guard let screen = current.screen else { return false }
      // A page posts at least every 10 s; after 30 s of silence another screen may take its place.
      return screen.client.ip != client.ip && Date().timeIntervalSince(screen.lastSeen) < 30
    }
    if part.isEmpty && (request.method == "GET" || request.method == "HEAD") {
      let html = taken ? current.busyHtml : current.html
      return try respond(client, request, 200, "OK", mime: "text/html; charset=utf-8", body: html, extra: "Cache-Control: no-store\r\n")
    }
    if taken { return try pageAnswer(request, client, 409, "Conflict") }
    if part == "/events" && request.method == "GET" { return try pageEvents(current, client) }
    if part == "/send" && request.method == "POST" { return try pageMessage(request, current, client) }
    try pageAnswer(request, client, 404, "Not Found")
  }

  private func pageMessage(_ request: Request, _ current: Page, _ client: Client) throws {
    let length = request.headers["content-length"].flatMap { Int($0) } ?? -1
    guard length >= 0 && length <= 64 * 1024 else { return try pageAnswer(request, client, 413, "Content Too Large") }
    var body: [UInt8] = []
    body.reserveCapacity(length)
    while body.count < length {
      guard let c = client.readByte() else { return }
      body.append(c)
    }
    let connected: Bool = locked {
      guard page === current, let screen = current.screen, screen.client.ip == client.ip else { return false }
      screen.lastSeen = Date()
      return true
    }
    guard connected else { return try pageAnswer(request, client, 409, "Conflict") }
    listener?.onPageMessage(page: current.id, json: String(decoding: body, as: UTF8.self))
    try respond(client, request, 204, "No Content", mime: nil, body: nil, extra: "")
  }

  private func pageEvents(_ current: Page, _ client: Client) throws {
    try client.write(
      text: "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nretry: 1000\n\n")
    let screen = Screen(client)
    var previous: Screen?
    let live: Bool = locked {
      guard page === current else { return false }
      previous = current.screen
      current.screen = screen
      return true
    }
    guard live else { return }
    previous?.client.shut() // the same TV reloaded the page, or the old one went silent
    if let previous, previous.client.ip != client.ip { listener?.onPageClose(page: current.id) }
    listener?.onPageOpen(page: current.id, ip: client.ip)
    client.setReadTimeout(0)
    while client.readByte() != nil {} // waits for the browser to leave
    let wasCurrent: Bool = locked {
      guard current.screen === screen else { return false }
      current.screen = nil
      return !stopped
    }
    if wasCurrent { listener?.onPageClose(page: current.id) }
  }

  private func pageAnswer(_ request: Request, _ client: Client, _ code: Int, _ reason: String) throws {
    try respond(client, request, code, reason, mime: "text/plain", body: Self.notFoundText, extra: "")
  }

  private func currentScreen() -> Screen? { locked { page?.screen } }

  private func write(_ screen: Screen, _ event: String) {
    do { try screen.client.write(text: event) } catch { screen.client.shut() }
  }

  // MARK: - Small answers

  private func respond(
    _ client: Client, _ request: Request, _ code: Int, _ reason: String, mime: String?, body: Data?, extra: String
  ) throws {
    var head = "HTTP/1.1 \(code) \(reason)\r\n"
    if let mime { head += "Content-Type: \(mime)\r\n" }
    if let body { head += "Content-Length: \(body.count)\r\n" }
    try client.write(text: head + extra + "Connection: close\r\n\r\n")
    if let body, request.method != "HEAD" { try client.write(body) }
  }

  private func notFound(_ request: Request, _ client: Client) throws {
    try respond(client, request, 404, "Not Found", mime: "text/plain", body: Self.notFoundText, extra: Self.cors)
  }

  private func badGateway(_ request: Request, _ client: Client) throws {
    try respond(client, request, 502, "Bad Gateway", mime: "text/plain", body: Self.notFoundText, extra: Self.cors)
  }

  private func custom(_ file: Published) -> String {
    file.headers.map { "\(clean($0.key)): \(clean($0.value))\r\n" }.joined()
  }

  /// No line breaks, so a value cannot add headers. By scalar: "\r\n" is ONE Character in Swift.
  private func clean(_ value: String) -> String {
    var out = String.UnicodeScalarView()
    for s in value.unicodeScalars { out.append(s == "\r" || s == "\n" || s == "\0" ? " " : s) }
    return String(out)
  }

  private static let bufferSize = 128 * 1024
  private static let notFoundText = Data("Not found".utf8)
  private static let otherScreen = Data(
    """
    <!doctype html><meta charset="utf-8"><title>TVBeam</title>\
    <body style="background:#000;color:#fff;font:32px sans-serif;text-align:center;padding-top:40vh">\
    Another screen is already connected.
    """.utf8)
  private static let cors =
    "Access-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n"
  private static let preflight =
    "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type, Accept-Encoding\r\n"
    + "Access-Control-Allow-Private-Network: true\r\nAccess-Control-Max-Age: 600\r\n"
}
