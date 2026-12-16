import AVFoundation
import Foundation
import Photos

/// A file read at any position (Kotlin twin: ByteSource.kt). One instance belongs to one request; `close()` may come from
/// another thread and must make a waiting `read` fail.
public protocol ByteSource: AnyObject {
  /// Total bytes, or -1 when unknown.
  var size: Int64 { get }
  /// Bytes read into `buffer`, 0 at the end of the file.
  func read(at position: Int64, into buffer: UnsafeMutableRawPointer, count: Int) throws -> Int
  func close()
}

public enum SourceError: Error {
  case gone
  case failed(String)
}

/// URI scheme → how to read it. Another module plugs in with `ByteSources.register("smb") { uri in … }`.
public enum ByteSources {
  public typealias Opener = (String) throws -> ByteSource
  private static let lock = NSLock()
  private static var openers: [String: Opener] = [
    "file": { try openFile($0) },
    "ph": { try openAsset($0) },
    "ipod-library": { try FileSource(path: MusicExport.file(for: $0).path) },
    "http": { try HttpSource($0) },
    "https": { try HttpSource($0) },
  ]

  public static func register(_ scheme: String, opener: @escaping Opener) {
    lock.lock()
    defer { lock.unlock() }
    openers[scheme.lowercased()] = opener
  }

  public static func open(_ uri: String) throws -> ByteSource {
    let scheme = uri.prefix { $0 != ":" }.lowercased()
    lock.lock()
    let opener = openers[scheme]
    lock.unlock()
    guard let opener else { throw SourceError.gone }
    return try opener(uri)
  }

  private static func openFile(_ uri: String) throws -> ByteSource {
    guard let url = URL(string: uri), url.isFileURL else { throw SourceError.gone }
    if let plain = try? FileSource(path: url.path) { return plain }
    // Picked in Files in an earlier run: the path alone no longer opens it, the bookmark does.
    guard let scoped = FileBookmarks.resolve(uri) else { throw SourceError.gone }
    return try FileSource(path: scoped.path)
  }

  static func photoAsset(_ uri: String) -> PHAsset? {
    let id = String(uri.dropFirst("ph://".count))
    return PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject
  }

  /// Photos and videos of the phone's library; ones that live only in iCloud are downloaded first.
  private static func openAsset(_ uri: String) throws -> ByteSource {
    guard let asset = photoAsset(uri) else { throw SourceError.gone }
    let done = DispatchSemaphore(value: 0)
    if asset.mediaType == .video {
      var found: URL?
      let options = PHVideoRequestOptions()
      options.version = .original // .current of an edited or slow-motion video is a composition, not a file
      options.isNetworkAccessAllowed = true
      PHImageManager.default().requestAVAsset(forVideo: asset, options: options) { av, _, _ in
        found = (av as? AVURLAsset)?.url
        done.signal()
      }
      done.wait()
      guard let found else { throw SourceError.gone }
      return try FileSource(path: found.path)
    }
    var bytes: Data?
    let options = PHImageRequestOptions()
    options.version = .current
    options.deliveryMode = .highQualityFormat
    options.isNetworkAccessAllowed = true
    PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { data, _, _, _ in
      bytes = data
      done.signal()
    }
    done.wait()
    guard let bytes else { throw SourceError.gone }
    return MemorySource(bytes)
  }
}

final class FileSource: ByteSource {
  let size: Int64
  private let fd: Int32

  init(path: String) throws {
    let fd = Darwin.open(path, O_RDONLY | O_CLOEXEC)
    guard fd >= 0 else { throw SourceError.gone }
    var info = stat()
    guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else {
      Darwin.close(fd)
      throw SourceError.gone
    }
    self.fd = fd
    size = Int64(info.st_size)
  }

  func read(at position: Int64, into buffer: UnsafeMutableRawPointer, count: Int) throws -> Int {
    let n = pread(fd, buffer, count, off_t(position))
    if n < 0 { throw SourceError.failed("read \(errno)") }
    return n
  }

  /// Reads from a file never wait, so the descriptor can stay open until the last user lets go.
  func close() {}
  deinit { Darwin.close(fd) }
}

final class MemorySource: ByteSource {
  private let data: Data
  var size: Int64 { Int64(data.count) }
  init(_ data: Data) { self.data = data }

  func read(at position: Int64, into buffer: UnsafeMutableRawPointer, count: Int) throws -> Int {
    guard position < size, count > 0 else { return 0 }
    let n = min(count, data.count - Int(position))
    data.withUnsafeBytes { buffer.copyMemory(from: $0.baseAddress! + Int(position), byteCount: n) }
    return n
  }
  func close() {}
}

/// A media server's file, one Range request per read (Kotlin twin: HttpSource.kt).
final class HttpSource: ByteSource {
  private(set) var size: Int64 = -1
  private var ranges = false
  private let url: URL
  private let session = URLSession(configuration: .ephemeral)

  init(_ uri: String) throws {
    guard let url = URL(string: uri) else { throw SourceError.gone }
    self.url = url
    let (_, response) = try request(0, 1)
    let status = response.statusCode
    if status == 404 || status == 410 { throw SourceError.gone }
    if status >= 400 && status != 416 { throw SourceError.failed("HTTP \(status)") }
    ranges = status == 206
    let total: String? = ranges
      ? response.value(forHTTPHeaderField: "Content-Range")?.components(separatedBy: "/").last
      : response.value(forHTTPHeaderField: "Content-Length")
    size = total.flatMap { Int64($0) } ?? -1
  }

  func read(at position: Int64, into buffer: UnsafeMutableRawPointer, count: Int) throws -> Int {
    if count == 0 || (size >= 0 && position >= size) { return 0 }
    if !ranges { throw SourceError.failed("The media server does not support Range") }
    let (data, response) = try request(position, count)
    if response.statusCode == 416 { return 0 }
    guard response.statusCode == 206 else { throw SourceError.failed("HTTP \(response.statusCode)") }
    let n = min(count, data.count)
    data.copyBytes(to: buffer.assumingMemoryBound(to: UInt8.self), count: n)
    return n
  }

  private func request(_ position: Int64, _ count: Int) throws -> (Data, HTTPURLResponse) {
    let range = "bytes=\(position)-\(position + Int64(count) - 1)"
    let stream = UpstreamStream(url: url, method: "GET", range: range, session: session)
    defer { stream.close() }
    let response = try stream.response()
    var data = Data()
    // A server that ignores Range would send the whole film: only a 206 is read, and only as much as was asked.
    while response.statusCode == 206, data.count < count, let chunk = try stream.next() { data.append(chunk) }
    return (data, response)
  }

  func close() { session.invalidateAndCancel() }
}

/// One upstream request read piece by piece from an ordinary thread, never holding more than about 1 MB.
final class UpstreamStream: NSObject, URLSessionDataDelegate {
  private let condition = NSCondition()
  private var head: HTTPURLResponse?
  private var chunks: [Data] = []
  private var waiting = 0
  private var finished = false
  private var failure: Error?
  private var paused = false
  private var task: URLSessionDataTask?
  private let ownSession: URLSession?

  init(url: URL, method: String, range: String?, session: URLSession? = nil) {
    ownSession = session == nil ? URLSession(configuration: .ephemeral) : nil
    super.init()
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
    request.httpMethod = method
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    if let range { request.setValue(range, forHTTPHeaderField: "Range") }
    let task = (session ?? ownSession ?? .shared).dataTask(with: request)
    task.delegate = self
    self.task = task
    task.resume()
  }

  func response() throws -> HTTPURLResponse {
    condition.lock()
    defer { condition.unlock() }
    while head == nil && !finished { condition.wait() }
    if let head { return head }
    throw failure ?? SourceError.failed("no answer")
  }

  /// nil at the end.
  func next() throws -> Data? {
    condition.lock()
    defer { condition.unlock() }
    while chunks.isEmpty && !finished { condition.wait() }
    if chunks.isEmpty {
      if let failure { throw failure }
      return nil
    }
    let chunk = chunks.removeFirst()
    waiting -= chunk.count
    if paused && waiting < 256 * 1024 {
      paused = false
      task?.resume()
    }
    return chunk
  }

  func close() {
    task?.cancel()
    ownSession?.invalidateAndCancel()
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    condition.lock()
    head = response as? HTTPURLResponse
    condition.broadcast()
    condition.unlock()
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    condition.lock()
    chunks.append(data)
    waiting += data.count
    if !paused && waiting > 1024 * 1024 {
      paused = true
      dataTask.suspend()
    }
    condition.broadcast()
    condition.unlock()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    condition.lock()
    finished = true
    failure = error
    condition.broadcast()
    condition.unlock()
  }
}

/// Files picked in an earlier run, by the uri they had when they were picked.
enum FileBookmarks {
  private static let key = "tvbeam.fileBookmarks"
  private static let lock = NSLock()
  /// Access stays on while the app runs; the system ends it with the process.
  private static var resolved: [String: URL] = [:]

  private static var all: [String: Data] {
    get { UserDefaults.standard.dictionary(forKey: key) as? [String: Data] ?? [:] }
    set { UserDefaults.standard.set(newValue, forKey: key) }
  }

  static func save(_ url: URL) throws {
    let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
    lock.lock()
    defer { lock.unlock() }
    all[url.absoluteString] = data
  }

  static func forget(_ uri: String) {
    lock.lock()
    defer { lock.unlock() }
    all[uri] = nil
    resolved.removeValue(forKey: uri)?.stopAccessingSecurityScopedResource()
  }

  /// Where the file is now (it may have been renamed or moved), readable; nil when it is gone.
  static func resolve(_ uri: String) -> URL? {
    lock.lock()
    defer { lock.unlock() }
    if let known = resolved[uri] { return known }
    var stale = false
    guard let data = all[uri], let url = try? URL(resolvingBookmarkData: data, bookmarkDataIsStale: &stale),
      url.startAccessingSecurityScopedResource()
    else { return nil }
    resolved[uri] = url
    return url
  }
}

/// A track of the phone's music library has no readable file, only AVFoundation opens it: it is written out once as M4A.
enum MusicExport {
  private static let lock = NSLock()

  static func file(for uri: String) throws -> URL {
    lock.lock() // two requests for the same track must not export it twice
    defer { lock.unlock() }
    guard let source = URL(string: uri) else { throw SourceError.gone }
    let id = uri.filter { $0.isNumber }
    let files = FileManager.default
    let folder = files.temporaryDirectory.appendingPathComponent("tvbeam-music", isDirectory: true)
    try? files.createDirectory(at: folder, withIntermediateDirectories: true)
    let target = folder.appendingPathComponent("\(id).m4a")
    if files.fileExists(atPath: target.path) { return target }
    let part = folder.appendingPathComponent("\(id).part.m4a")
    try? files.removeItem(at: part)
    let track = AVURLAsset(url: source)
    guard let export = AVAssetExportSession(asset: track, presetName: AVAssetExportPresetAppleM4A) else { throw SourceError.gone }
    export.outputURL = part
    export.outputFileType = .m4a
    let done = DispatchSemaphore(value: 0)
    export.exportAsynchronously { done.signal() }
    done.wait()
    guard export.status == .completed else { throw SourceError.failed("export: \(String(describing: export.error))") }
    try files.moveItem(at: part, to: target)
    return target
  }
}
