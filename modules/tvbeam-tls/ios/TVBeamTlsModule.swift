// NOT COMPILED YET (written on Windows): first build is the iOS CI run of the coordinator.
import ExpoModulesCore
import Foundation

/** Same contract as the Kotlin module (src/remotes/link/native.ts). JS makes the ids; what is sent is never logged. */
public class TVBeamTlsModule: Module {
  private let work = DispatchQueue(label: "tvbeam-tls.work", attributes: .concurrent)
  private let lock = NSLock()
  private var links: [Int: TvLink] = [:]
  /** Closed before `open` ran: `close` is synchronous, `open` goes through a queue. */
  private var early: Set<Int> = []

  public func definition() -> ModuleDefinition {
    Name("TVBeamTls")

    OnDestroy {
      self.locked { Array(self.links.values) }.forEach { $0.close() }
    }

    AsyncFunction("open") {
      (id: Int, host: String, port: Int, tls: Bool, pin: String?, identity: Bool, timeoutMs: Int, promise: Promise) in
      guard HomeNetwork.isHome(host), let port = UInt16(exactly: port), port > 0 else {
        return promise.reject("ERR_NOT_HOME", "not a home network address")
      }
      let link = TvLink()
      let closed = self.locked { () -> Bool in
        self.links[id] = link
        return self.early.remove(id) != nil
      }
      if closed { link.close() }
      self.work.async {
        do {
          let mine = identity ? try PhoneIdentity.identity() : nil
          link.open(host: host, port: port, tls: tls, pin: pin, identity: mine, timeoutMs: timeoutMs) { result in
            switch result {
            case .success(let certificate): promise.resolve(certificate)
            case .failure(let error):
              self.locked { self.links[id] = nil }
              promise.reject(error.code, error.code)
            }
          }
        } catch {
          self.locked { self.links[id] = nil }
          promise.reject("ERR_IDENTITY", "\(error)")
        }
      }
    }

    AsyncFunction("read") { (id: Int, promise: Promise) in
      guard let link = self.locked({ self.links[id] }) else { return promise.resolve(Data()) }
      link.read { promise.resolve($0) }
    }

    AsyncFunction("write") { (id: Int, bytes: Data, promise: Promise) in
      guard let link = self.locked({ self.links[id] }) else { return promise.reject("ERR_CLOSED", "closed") }
      link.write(bytes) { ok in if ok { promise.resolve(nil) } else { promise.reject("ERR_CLOSED", "closed") } }
    }

    /** Once per id, and not after `open` failed. */
    Function("close") { (id: Int) in
      let link = self.locked { () -> TvLink? in
        let link = self.links.removeValue(forKey: id)
        if link == nil { self.early.insert(id) }
        return link
      }
      link?.close()
    }

    AsyncFunction("identity") { (promise: Promise) in
      self.work.async {
        do { promise.resolve(try PhoneIdentity.certificate()) } catch { promise.reject("ERR_IDENTITY", "\(error)") }
      }
    }

    AsyncFunction("wake") { (macs: [String], host: String, promise: Promise) in
      guard HomeNetwork.isHome(host) else { return promise.reject("ERR_NOT_HOME", "not a home network address") }
      self.work.async {
        do {
          try HomeNetwork.wake(macs: macs, host: host)
          promise.resolve(nil)
        } catch { promise.reject("ERR_UNREACHABLE", "\(error)") }
      }
    }
  }

  @discardableResult
  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }
}
