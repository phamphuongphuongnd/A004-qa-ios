// NOT COMPILED YET (written on Windows): first build is the iOS CI run of the coordinator.
import CryptoKit
import Darwin
import ExpoModulesCore
import Foundation
import Network

/** Home network for the JS side (src/net). Same contract as the Kotlin module; every long job has a JS-made id. */
public class TVBeamNetModule: Module {
  private let queue = DispatchQueue(label: "tvbeam-net")
  private let workers = DispatchQueue(label: "tvbeam-net.work", attributes: .concurrent)
  private let monitor = NWPathMonitor(requiredInterfaceType: .wifi)
  private let lock = NSLock()
  private var link: LanLink?
  private var searches: [Int: SsdpSearch] = [:]
  private var browses: [Int: MdnsBrowse] = [:]
  private var requests: [Int: URLSessionDataTask] = [:]
  private var early: Set<String> = []
  private lazy var session: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.allowsCellularAccess = false
    c.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    c.httpMaximumConnectionsPerHost = 4
    return URLSession(configuration: c)
  }()

  public func definition() -> ModuleDefinition {
    Name("TVBeamNet")
    Events("onWifiChange", "onSsdp", "onMdns")

    OnCreate {
      self.link = LanLink.current(gateway: nil)
      self.monitor.pathUpdateHandler = { [weak self] path in
        guard let self else { return }
        var gateway: String?
        for case .hostPort(let host, _) in path.gateways { if case .ipv4(let a) = host { gateway = "\(a)" } }
        let next = path.status == .satisfied ? LanLink.current(gateway: gateway) : nil
        self.lock.lock()
        let changed = next != self.link
        self.link = next
        self.lock.unlock()
        if changed { self.sendEvent("onWifiChange", Self.describe(next)) }
      }
      self.monitor.start(queue: self.queue)
    }

    OnDestroy {
      self.monitor.cancel()
      self.locked { self.searches.values.forEach { $0.stop() } }
      self.locked { Array(self.browses.values) }.forEach { $0.stop() }
      self.session.invalidateAndCancel()
    }

    Function("wifi") { () -> [String: Any] in Self.describe(self.locked { self.link }) }

    AsyncFunction("localNetworkAllowed") { (promise: Promise) in
      LocalNetworkCheck.run(on: self.queue) { promise.resolve($0) }
    }

    /** Needs the multicast entitlement (docs/adr/0002): JS does not call it without. */
    AsyncFunction("ssdpSearch") { (id: Int, targets: [String], host: String?, promise: Promise) in
      guard let link = self.locked({ self.link }) else {
        return promise.reject("ERR_NO_WIFI", "not on Wi-Fi")
      }
      let search = SsdpSearch(ip: link.ip, targets: targets, host: host)
      self.locked {
        self.searches[id] = search
        if self.early.remove("ssdp\(id)") != nil { search.stop() }
      }
      self.workers.async {
        let error = search.run { text, ip in self.sendEvent("onSsdp", ["id": id, "text": text, "ip": ip]) }
        self.locked { self.searches[id] = nil }
        if error == 0 {
          promise.resolve(nil)
        } else {
          // Without the entitlement, or when the user said no, iOS answers "No route to host" or EPERM.
          let refused = error == EPERM || error == EACCES || error == EHOSTUNREACH
          promise.reject(refused ? "ERR_LOCAL_NETWORK" : "ERR_SSDP", String(cString: strerror(error)))
        }
      }
    }
    Function("ssdpStop") { (id: Int) in
      self.locked { if let s = self.searches[id] { s.stop() } else { self.early.insert("ssdp\(id)") } }
    }

    /** The type must be listed in NSBonjourServices (plugins/withIosNetwork.js). */
    AsyncFunction("mdnsBrowse") { (id: Int, type: String, promise: Promise) in
      let browse = MdnsBrowse(
        type: type, queue: self.queue,
        onFound: { self.sendEvent("onMdns", ["id": id, "service": $0]) },
        onEnd: { error in
          self.locked { self.browses[id] = nil }
          if let error { promise.reject("ERR_MDNS", error) } else { promise.resolve(nil) }
        })
      let stopped = self.locked { () -> Bool in
        self.browses[id] = browse
        return self.early.remove("mdns\(id)") != nil
      }
      if stopped { browse.stop() } else { browse.start() }
    }
    Function("mdnsStop") { (id: Int) in
      let browse = self.locked { () -> MdnsBrowse? in
        if self.browses[id] == nil { self.early.insert("mdns\(id)") }
        return self.browses[id]
      }
      browse?.stop()
    }

    /** Bytes: HTTP status (2 bytes, big-endian) then the body. */
    AsyncFunction("http") {
      (id: Int, method: String, url: String, headers: [String: String], body: String?, timeoutMs: Int, promise: Promise) in
      guard let target = URL(string: url), target.scheme?.lowercased() == "http" else {
        return promise.reject("ERR_UNREACHABLE", "not an http address")
      }
      var request = URLRequest(url: target, timeoutInterval: Double(timeoutMs) / 1000)
      request.httpMethod = method
      request.httpBody = body?.data(using: .utf8)
      request.setValue("iOS UPnP/1.0 TVBeam/1.0", forHTTPHeaderField: "User-Agent")
      request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
      headers.forEach { request.setValue($1, forHTTPHeaderField: $0) }
      let task = self.session.dataTask(with: request) { data, response, error in
        self.locked { self.requests[id] = nil }
        if let error = error as? URLError {
          let code: String
          switch error.code {
          case .timedOut: code = "ERR_TIMEOUT"
          case .cannotConnectToHost: code = "ERR_REFUSED"
          default: code = "ERR_UNREACHABLE"
          }
          return promise.reject(code, error.localizedDescription)
        }
        guard let http = response as? HTTPURLResponse else { return promise.reject("ERR_UNREACHABLE", "no answer") }
        var out = Data([UInt8(http.statusCode >> 8), UInt8(http.statusCode & 0xff)])
        out.append(data ?? Data())
        promise.resolve(out)
      }
      let aborted = self.locked { () -> Bool in
        self.requests[id] = task
        return self.early.remove("http\(id)") != nil
      }
      task.resume()
      if aborted { task.cancel() }
    }
    Function("httpAbort") { (id: Int) in
      self.locked { if let t = self.requests[id] { t.cancel() } else { self.early.insert("http\(id)") } }
    }
  }

  @discardableResult
  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  private static func describe(_ link: LanLink?) -> [String: Any] {
    guard let link else { return ["connected": false] }
    return ["connected": true, "ip": link.ip, "prefix": link.prefix, "networkId": link.id]
  }
}

/** No network name on purpose: reading it needs the location permission. See Lan.kt for what `id` means. */
struct LanLink: Equatable {
  let ip: String
  let prefix: Int
  let id: String

  static func current(gateway: String?) -> LanLink? {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0 else { return nil }
    defer { freeifaddrs(list) }
    var at = list
    while let p = at {
      defer { at = p.pointee.ifa_next }
      guard String(cString: p.pointee.ifa_name) == "en0", let a = p.pointee.ifa_addr, let m = p.pointee.ifa_netmask,
        a.pointee.sa_family == UInt8(AF_INET)
      else { continue }
      let address = a.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
      let mask = m.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
      if address >> 16 == 0xa9fe { continue }
      let ip = [24, 16, 8, 0].map { String((address >> UInt32($0)) & 0xff) }.joined(separator: ".")
      let digest = SHA256.hash(data: Data("\(address & mask)/\(mask)".utf8))
      // The router address comes later than the first answer, so it is left out: an id that changes by itself would end
      // a running cast.
      return LanLink(ip: ip, prefix: mask.nonzeroBitCount, id: digest.prefix(8).map { String(format: "%02x", $0) }.joined())
    }
    return nil
  }
}

/** Plain sockets: answers to M-SEARCH are unicast to our port, which NWConnectionGroup does not hand over reliably. */
final class SsdpSearch {
  private let ip: String
  private let targets: [String]
  private let host: String
  private let lock = NSLock()
  private var stopFlag = false
  private var stopped: Bool { lock.lock(); defer { lock.unlock() }; return stopFlag }

  init(ip: String, targets: [String], host: String?) {
    self.ip = ip
    self.targets = targets
    self.host = host ?? "239.255.255.250"
  }

  func stop() { lock.lock(); stopFlag = true; lock.unlock() }

  /** Blocks until `stop()`. Returns 0 or errno. */
  func run(_ onAnswer: (String, String) -> Void) -> Int32 {
    let s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
    guard s >= 0 else { return errno }
    defer { close(s) }
    var wait = timeval(tv_sec: 0, tv_usec: 100_000)
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
    var me = in_addr()
    inet_pton(AF_INET, ip, &me)
    setsockopt(s, IPPROTO_IP, IP_MULTICAST_IF, &me, socklen_t(MemoryLayout<in_addr>.size))
    var to = sockaddr_in()
    to.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    to.sin_family = sa_family_t(AF_INET)
    to.sin_port = UInt16(1900).bigEndian
    inet_pton(AF_INET, host, &to.sin_addr)

    let started = DispatchTime.now().uptimeNanoseconds
    var rounds = 0
    var buffer = [UInt8](repeating: 0, count: 8192)
    while !stopped {
      let elapsed = Int((DispatchTime.now().uptimeNanoseconds - started) / 1_000_000)
      if elapsed >= (rounds < 3 ? rounds * 400 : rounds < 10 ? 800 + (rounds - 2) * 1200 : 9200 + (rounds - 9) * 3000) {
        for t in targets {
          let m = Array("M-SEARCH * HTTP/1.1\r\nHOST: \(host):1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: \(t)\r\n\r\n".utf8)
          let sent = withUnsafePointer(to: &to) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { sendto(s, m, m.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
          }
          if sent < 0 && rounds == 0 { return errno }
        }
        rounds += 1
      }
      var from = sockaddr_in()
      var size = socklen_t(MemoryLayout<sockaddr_in>.size)
      let n = withUnsafeMutablePointer(to: &from) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { recvfrom(s, &buffer, buffer.count, 0, $0, &size) }
      }
      if n <= 0 { continue }
      var name = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
      inet_ntop(AF_INET, &from.sin_addr, &name, socklen_t(INET_ADDRSTRLEN))
      onAnswer(String(decoding: buffer[0..<n], as: UTF8.self), String(cString: name))
    }
    return 0
  }
}

/** NWBrowser finds names only; a short connection gives the address and port. */
final class MdnsBrowse {
  private let type: String
  private let queue: DispatchQueue
  private let onFound: ([String: Any]) -> Void
  private let onEnd: (String?) -> Void
  private let browser: NWBrowser
  private var connections: [NWConnection] = []
  private var ended = false

  init(type: String, queue: DispatchQueue, onFound: @escaping ([String: Any]) -> Void, onEnd: @escaping (String?) -> Void) {
    self.type = type
    self.queue = queue
    self.onFound = onFound
    self.onEnd = onEnd
    let p = NWParameters()
    p.includePeerToPeer = false
    browser = NWBrowser(for: .bonjourWithTXTRecord(type: type, domain: nil), using: p)
  }

  func start() {
    browser.stateUpdateHandler = { [weak self] state in
      if case .failed(let e) = state { self?.finish("\(e)") }
    }
    browser.browseResultsChangedHandler = { [weak self] _, changes in
      for c in changes {
        if case .added(let r) = c { self?.resolve(r) }
        if case .changed(_, let r, _) = c { self?.resolve(r) }
      }
    }
    browser.start(queue: queue)
  }

  func stop() { queue.async { self.finish(nil) } }

  private func finish(_ error: String?) {
    if ended { return }
    ended = true
    browser.cancel()
    connections.forEach { $0.cancel() }
    connections = []
    onEnd(error)
  }

  private func resolve(_ result: NWBrowser.Result) {
    guard !ended, case .service(let name, _, _, _) = result.endpoint else { return }
    var txt: [String: String] = [:]
    if case .bonjour(let record) = result.metadata { txt = record.dictionary }
    let p = NWParameters.tcp
    (p.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options)?.version = .v4
    let c = NWConnection(to: result.endpoint, using: p)
    connections.append(c)
    c.stateUpdateHandler = { [weak self, weak c] state in
      guard let self, let c else { return }
      switch state {
      case .ready:
        if case .hostPort(.ipv4(let a), let port)? = c.currentPath?.remoteEndpoint, !self.ended {
          let ip = "\(a)".components(separatedBy: "%")[0]
          self.onFound(["name": name, "type": self.type, "ip": ip, "port": Int(port.rawValue), "txt": txt])
        }
        c.cancel()
      case .failed, .waiting: c.cancel()
      case .cancelled: self.connections.removeAll { $0 === c }
      default: break
      }
    }
    c.start(queue: queue)
  }
}

/**
 * iOS has no question "is the local network allowed?": a Bonjour browse says PolicyDenied when the user refused.
 * Anything else, such as the system question still on screen, counts as allowed.
 */
enum LocalNetworkCheck {
  static func run(on queue: DispatchQueue, _ done: @escaping (Bool) -> Void) {
    let browser = NWBrowser(for: .bonjour(type: "_googlecast._tcp", domain: nil), using: NWParameters())
    var finished = false
    let finish = { (allowed: Bool) in
      if finished { return }
      finished = true
      browser.cancel()
      done(allowed)
    }
    browser.stateUpdateHandler = { state in
      switch state {
      case .waiting(let e), .failed(let e):
        if case .dns(let code) = e, code == DNSServiceErrorType(kDNSServiceErr_PolicyDenied) { finish(false) }
      default: break
      }
    }
    browser.browseResultsChangedHandler = { results, _ in if !results.isEmpty { finish(true) } }
    browser.start(queue: queue)
    queue.asyncAfter(deadline: .now() + 1.5) { finish(true) }
  }
}
