import ExpoModulesCore
import UIKit

struct PublishedFile: Record {
  @Field var id: String = ""
  @Field var mime: String = ""
  @Field var uri: String?
  @Field var sizeBytes: Double?
  @Field var text: String?
  @Field var headers: [String: String] = [:]
}

/// Thin: the server itself is LanHttpServer; URLs, the token and who listens are in src/server.
public final class TvbeamServerModule: Module, LanHttpServerListener {
  private let lock = NSLock()
  private var running: LanHttpServer?
  private var server: LanHttpServer? {
    get {
      lock.lock()
      defer { lock.unlock() }
      return running
    }
    set {
      lock.lock()
      defer { lock.unlock() }
      running = newValue
    }
  }
  private var foreground: NSObjectProtocol?
  /// start() and stop() may take a second: not on the queue every Expo module shares.
  private let queue = DispatchQueue(label: "tvbeam.server", qos: .userInitiated)

  public func definition() -> ModuleDefinition {
    Name("TvbeamServer")
    Events("onFetch", "onPage", "onPort")

    OnCreate {
      self.foreground = NotificationCenter.default.addObserver(
        forName: UIApplication.willEnterForegroundNotification, object: nil, queue: nil
      ) { [weak self] _ in
        self?.queue.async { self?.server?.listenAgain() }
      }
    }

    Function("lanIp") { () -> String? in
      return lanAddress()
    }

    AsyncFunction("start") { (token: String) -> [String: Any]? in
      self.server?.stop()
      self.server = nil
      guard let ip = lanAddress() else { return nil }
      let started = try LanHttpServer(ip: ip, token: token, listener: self)
      self.server = started
      return ["ip": ip, "port": Int(started.port)]
    }.runOnQueue(queue)

    /// The port TVs can connect to now, opened again if the system had closed it; nil = no server, or no way to open it.
    AsyncFunction("check") { () -> Int? in
      guard let server = self.server, server.ensureListening() else { return nil }
      return Int(server.port)
    }.runOnQueue(queue)

    AsyncFunction("stop") { () -> Bool in
      let old = self.server
      self.server = nil
      return old?.stop() ?? true
    }.runOnQueue(queue)

    Function("publish") { (file: PublishedFile) in
      self.server?.publish(
        Published(
          id: file.id, mime: file.mime, uri: file.uri, sizeHint: file.sizeBytes.map { Int64($0) } ?? -1,
          text: file.text.map { Data($0.utf8) }, headers: file.headers))
    }
    Function("unpublish") { (id: String) in
      self.server?.unpublish(id)
    }

    Function("openPage") { (id: Int, code: String, html: String, busyHtml: String?) in
      self.server?.openPage(id: id, code: code, html: html, busyHtml: busyHtml)
    }
    Function("sendToPage") { (json: String) in
      self.server?.sendToPage(json)
    }
    Function("closePage") {
      self.server?.closePage()
    }

    OnDestroy {
      if let observer = self.foreground { NotificationCenter.default.removeObserver(observer) }
      let old = self.server
      self.server = nil
      DispatchQueue.global().async { old?.stop() }
    }
  }

  func onFetch(id: String, bytesSent: Int64, done: Bool) {
    sendEvent("onFetch", ["id": id, "bytesSent": Double(bytesSent), "done": done])
  }
  func onPageOpen(page: Int, ip: String) { sendEvent("onPage", ["page": page, "type": "open", "ip": ip]) }
  func onPageMessage(page: Int, json: String) { sendEvent("onPage", ["page": page, "type": "message", "json": json]) }
  func onPageClose(page: Int) { sendEvent("onPage", ["page": page, "type": "close"]) }
  func onPortChange(_ port: UInt16) { sendEvent("onPort", ["port": Int(port)]) }
}

/// Wi-Fi (en0), then cables and adapters (en1…), then this phone's own hotspot (bridge100). Never mobile data or a VPN.
func lanAddress() -> String? {
  var list: UnsafeMutablePointer<ifaddrs>?
  guard getifaddrs(&list) == 0 else { return nil }
  defer { freeifaddrs(list) }
  var best: (rank: Int, ip: String)?
  var next = list
  while let item = next {
    let entry = item.pointee
    next = entry.ifa_next
    let up = Int32(IFF_UP | IFF_RUNNING)
    guard let address = entry.ifa_addr, address.pointee.sa_family == sa_family_t(AF_INET),
      (Int32(bitPattern: entry.ifa_flags) & up) == up
    else { continue }
    let name = String(cString: entry.ifa_name)
    let rank = name == "en0" ? 0 : name.hasPrefix("en") ? 1 : name.hasPrefix("bridge") ? 2 : -1
    guard rank >= 0 else { continue }
    var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
    let status = getnameinfo(address, socklen_t(address.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST)
    let ip = String(cString: text)
    guard status == 0, !ip.hasPrefix("169.254.") else { continue }
    if best == nil || rank < best!.rank { best = (rank, ip) }
  }
  return best?.ip
}
