// NOT COMPILED YET (written on Windows): first build is the iOS CI run of the coordinator.
import Darwin
import Foundation

/** The only addresses this module talks to: a dotted IPv4 address of a private or link-local network. No names, no DNS. */
enum HomeNetwork {
  static func bytes(of host: String) -> [UInt8]? {
    let parts = host.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 4 else { return nil }
    let bytes = parts.compactMap { p in p.allSatisfy { $0.isASCII && $0.isNumber } ? UInt8(p) : nil }
    return bytes.count == 4 ? bytes : nil
  }

  static func isHome(_ host: String) -> Bool {
    guard let b = bytes(of: host) else { return false }
    return b[0] == 10 || (b[0] == 172 && (16...31).contains(b[1])) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254)
  }

  /**
   * Wake-on-LAN. The broadcast needs the multicast entitlement (docs/adr/0002); without it only the packet sent to the
   * TV's own address leaves, which works while the router still remembers where that address is.
   */
  static func wake(macs: [String], host: String) throws {
    guard let ip = bytes(of: host) else { return }
    let fd = socket(AF_INET, SOCK_DGRAM, 0)
    guard fd >= 0 else { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
    defer { Darwin.close(fd) }
    var on: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &on, socklen_t(MemoryLayout<Int32>.size))
    var sent = false
    for _ in 0..<3 {
      for mac in macs {
        let hex = Array(mac.filter(\.isHexDigit))
        guard hex.count == 12 else { continue }
        let address = (0..<6).compactMap { UInt8(String(hex[$0 * 2...$0 * 2 + 1]), radix: 16) }
        let packet = [UInt8](repeating: 0xff, count: 6) + Array(repeating: address, count: 16).flatMap { $0 }
        for target in [[255, 255, 255, 255], ip] {
          var to = sockaddr_in()
          to.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
          to.sin_family = sa_family_t(AF_INET)
          to.sin_port = in_port_t(9).bigEndian
          to.sin_addr.s_addr = target.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }
          let n = withUnsafePointer(to: &to) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
              sendto(fd, packet, packet.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
          }
          if n == packet.count { sent = true }
        }
      }
      usleep(100_000)
    }
    if !sent { throw NSError(domain: NSPOSIXErrorDomain, code: Int(EHOSTUNREACH)) }
  }
}
