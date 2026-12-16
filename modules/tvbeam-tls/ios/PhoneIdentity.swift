// NOT COMPILED YET (written on Windows): first build is the iOS CI run of the coordinator.
import Foundation
import Security

/**
 * The phone's own certificate for Android TV (Remote v2 knows a paired phone by it). Made on this phone, once; the private
 * key stays in the Keychain of this device and is never handed to JS. iOS has no call to make a certificate, so the few
 * DER fields are written here (the same layout as qa/mocks/cert.js, which jest checks).
 */
enum PhoneIdentity {
  private static let tag = Data("com.mandaglobalvn.tvbeam.remote.v1".utf8)
  private static let label = "TVBeam remote"
  private static let lock = NSLock()

  struct Failure: Error { let status: OSStatus }

  static func certificate() throws -> Data {
    var certificate: SecCertificate?
    let status = SecIdentityCopyCertificate(try identity(), &certificate)
    guard status == errSecSuccess, let certificate else { throw Failure(status: status) }
    return SecCertificateCopyData(certificate) as Data
  }

  static func identity() throws -> SecIdentity {
    lock.lock()
    defer { lock.unlock() }
    if let known = find() { return known }
    try create()
    guard let made = find() else { throw Failure(status: errSecItemNotFound) }
    return made
  }

  private static func find() -> SecIdentity? {
    let query: [CFString: Any] = [
      kSecClass: kSecClassIdentity, kSecAttrApplicationTag: tag, kSecReturnRef: true, kSecMatchLimit: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let item else { return nil }
    return (item as! SecIdentity)
  }

  private static func create() throws {
    // Half of an earlier attempt would make two keys answer the same question.
    SecItemDelete([kSecClass: kSecClassKey, kSecAttrApplicationTag: tag] as CFDictionary)
    SecItemDelete([kSecClass: kSecClassCertificate, kSecAttrLabel: label] as CFDictionary)
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeRSA,
      kSecAttrKeySizeInBits: 2048,
      kSecPrivateKeyAttrs: [
        kSecAttrIsPermanent: true,
        kSecAttrApplicationTag: tag,
        kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      ] as [CFString: Any],
    ]
    var error: Unmanaged<CFError>?
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error), let publicKey = SecKeyCopyPublicKey(key),
      let pkcs1 = SecKeyCopyExternalRepresentation(publicKey, &error) as Data?
    else { throw error?.takeRetainedValue() ?? Failure(status: errSecParam) as Error }

    let body = Der.certificateBody(publicKey: pkcs1, commonName: "TVBeam")
    guard let signature = SecKeyCreateSignature(key, .rsaSignatureMessagePKCS1v15SHA256, body as CFData, &error) as Data?
    else { throw error?.takeRetainedValue() ?? Failure(status: errSecParam) as Error }
    let der = Der.sequence(body + Der.sha256WithRsa + Der.bitString(signature))
    guard let certificate = SecCertificateCreateWithData(nil, der as CFData) else { throw Failure(status: errSecDecode) }
    let status = SecItemAdd(
      [
        kSecClass: kSecClassCertificate, kSecValueRef: certificate, kSecAttrLabel: label,
        kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      ] as CFDictionary, nil)
    guard status == errSecSuccess || status == errSecDuplicateItem else { throw Failure(status: status) }
  }
}

/** Just enough ASN.1 DER for one self-signed RSA certificate. */
enum Der {
  static func tagged(_ tag: UInt8, _ content: Data) -> Data {
    var out = Data([tag])
    if content.count < 0x80 {
      out.append(UInt8(content.count))
    } else {
      let length = withUnsafeBytes(of: UInt32(content.count).bigEndian) { Data($0) }.drop { $0 == 0 }
      out.append(0x80 | UInt8(length.count))
      out.append(contentsOf: length)
    }
    return out + content
  }
  static func sequence(_ content: Data) -> Data { tagged(0x30, content) }
  static func bitString(_ content: Data) -> Data { tagged(0x03, Data([0]) + content) }

  static let sha256WithRsa = sequence(Data([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b, 0x05, 0x00]))
  static let rsaEncryption = sequence(Data([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]))

  static func certificateBody(publicKey pkcs1: Data, commonName: String) -> Data {
    let name = sequence(tagged(0x31, sequence(Data([0x06, 0x03, 0x55, 0x04, 0x03]) + tagged(0x0c, Data(commonName.utf8)))))
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(identifier: "UTC")
    format.dateFormat = "yyyyMMddHHmmss'Z'"
    let day: TimeInterval = 86_400
    // UTCTime ends in 2049; GeneralizedTime from 2050 on.
    func time(_ date: Date) -> Data {
      let text = format.string(from: date)
      return text >= "2050" ? tagged(0x18, Data(text.utf8)) : tagged(0x17, Data(text.dropFirst(2).utf8))
    }
    let validity = sequence(time(Date(timeIntervalSinceNow: -day)) + time(Date(timeIntervalSinceNow: 30 * 365 * day)))
    let serial = withUnsafeBytes(of: UInt64(Date().timeIntervalSince1970 * 1000).bigEndian) { Data($0) }.drop { $0 == 0 }
    return sequence(
      Data([0xa0, 0x03, 0x02, 0x01, 0x02])  // version 3
        + tagged(0x02, Data(serial))
        + sha256WithRsa + name + validity + name
        + sequence(rsaEncryption + bitString(pkcs1)))
  }
}
