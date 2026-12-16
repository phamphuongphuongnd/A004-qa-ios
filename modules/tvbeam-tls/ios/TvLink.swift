// NOT COMPILED YET (written on Windows): first build is the iOS CI run of the coordinator.
import CryptoKit
import Foundation
import Network
import Security

struct LinkError: Error { let code: String }

/**
 * One TCP or TLS connection to one TV. TVs sign their own certificate, so no authority can vouch for it: the certificate
 * seen while the user approves the pairing is kept (its SHA-256), and from then on only that one is accepted. This holds
 * for this connection only; the rest of the app keeps the system's rules (no ATS exception).
 */
final class TvLink {
  private let queue = DispatchQueue(label: "tvbeam-tls")
  private var connection: NWConnection?
  private var opened: ((Result<Data, LinkError>) -> Void)?
  private var certificate = Data()
  private var certificateChanged = false
  private var closed = false

  func open(host: String, port: UInt16, tls: Bool, pin: String?, identity: SecIdentity?, timeoutMs: Int, done: @escaping (Result<Data, LinkError>) -> Void) {
    queue.async {
      if self.closed { return done(.failure(LinkError(code: "ERR_CLOSED"))) }
      let tcp = NWProtocolTCP.Options()
      tcp.noDelay = true
      let parameters = NWParameters(tls: tls ? self.tlsOptions(pin: pin, identity: identity) : nil, tcp: tcp)
      parameters.prohibitedInterfaceTypes = [.cellular]
      let connection = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port)!, using: parameters)
      self.connection = connection
      self.opened = done
      connection.stateUpdateHandler = { [weak self] state in self?.changed(state) }
      connection.start(queue: self.queue)
      self.queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) { [weak self] in self?.fail("ERR_TIMEOUT") }
    }
  }

  private func tlsOptions(pin: String?, identity: SecIdentity?) -> NWProtocolTLS.Options {
    let options = NWProtocolTLS.Options()
    let security = options.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(security, .TLSv12)
    if let identity, let local = sec_identity_create(identity) { sec_protocol_options_set_local_identity(security, local) }
    sec_protocol_options_set_verify_block(
      security,
      { [weak self] _, trust, complete in
        let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate]
        guard let self, let first = chain?.first else { return complete(false) }
        let der = SecCertificateCopyData(first) as Data
        let print = SHA256.hash(data: der).map { String(format: "%02x", $0) }.joined()
        self.certificate = der
        self.certificateChanged = pin != nil && pin!.lowercased() != print
        complete(!self.certificateChanged)
      }, queue)
    return options
  }

  private func changed(_ state: NWConnection.State) {
    switch state {
    case .ready:
      opened?(.success(certificate))
      opened = nil
    case .waiting(let error), .failed(let error):
      // "Waiting" = refused or no route for now. Trying again later is the job of src/remotes/manager.ts.
      fail(certificateChanged ? "ERR_CERT_CHANGED" : Self.code(of: error))
    default: break
    }
  }

  private func fail(_ code: String) {
    guard let done = opened else { return }
    opened = nil
    connection?.cancel()
    done(.failure(LinkError(code: code)))
  }

  private static func code(of error: NWError) -> String {
    switch error {
    case .posix(.ECONNREFUSED): return "ERR_REFUSED"
    case .posix(.ETIMEDOUT): return "ERR_TIMEOUT"
    case .tls: return "ERR_TLS"
    default: return "ERR_UNREACHABLE"
    }
  }

  /** Empty = the connection ended. */
  func read(_ done: @escaping (Data) -> Void) {
    queue.async {
      guard let connection = self.connection, !self.closed else { return done(Data()) }
      connection.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) { data, _, _, _ in done(data ?? Data()) }
    }
  }

  func write(_ bytes: Data, _ done: @escaping (Bool) -> Void) {
    queue.async {
      guard let connection = self.connection, !self.closed else { return done(false) }
      connection.send(content: bytes, completion: .contentProcessed { done($0 == nil) })
    }
  }

  func close() {
    queue.async {
      self.closed = true
      self.fail("ERR_CLOSED")
      self.connection?.cancel()
    }
  }
}
