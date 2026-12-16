import ExpoModulesCore

/// Reads any item's file for src/media: random access and TV-sized photos (Kotlin twin: TvbeamFilesModule.kt).
public final class TvbeamFilesModule: Module {
  private final class Reader {
    let source: ByteSource
    /// A source serves one read at a time; JS may ask for several.
    let lock = NSLock()
    init(_ source: ByteSource) { self.source = source }
  }

  private let lock = NSLock()
  private var readers: [Int: Reader] = [:]
  private var lastId = 0
  /// Reads wait for disk or network: not on the queue every Expo module shares.
  private let queue = DispatchQueue(label: "tvbeam.files", qos: .userInitiated, attributes: .concurrent)

  public func definition() -> ModuleDefinition {
    Name("TvbeamFiles")

    AsyncFunction("open") { (uri: String) -> [String: Any] in
      let source: ByteSource
      do {
        source = try ByteSources.open(uri)
      } catch SourceError.gone {
        throw Self.gone(uri)
      } catch {
        throw Self.failed(error)
      }
      self.lock.lock()
      defer { self.lock.unlock() }
      self.lastId += 1
      self.readers[self.lastId] = Reader(source)
      return ["id": self.lastId, "size": Double(source.size)]
    }.runOnQueue(queue)

    /// Fewer bytes than asked = the end of the file.
    AsyncFunction("read") { (id: Int, position: Double, length: Int) -> Data in
      self.lock.lock()
      let found = self.readers[id]
      self.lock.unlock()
      guard let reader = found else { throw Self.failed(SourceError.failed("closed")) }
      reader.lock.lock()
      defer { reader.lock.unlock() }
      var bytes = [UInt8](repeating: 0, count: length)
      var got = 0
      do {
        while got < length {
          let n = try bytes.withUnsafeMutableBytes { raw in
            try reader.source.read(at: Int64(position) + Int64(got), into: raw.baseAddress! + got, count: length - got)
          }
          if n <= 0 { break }
          got += n
        }
      } catch {
        throw Self.failed(error)
      }
      return Data(bytes[0..<got])
    }.runOnQueue(queue)

    AsyncFunction("close") { (id: Int) in
      self.lock.lock()
      let reader = self.readers.removeValue(forKey: id)
      self.lock.unlock()
      reader?.source.close()
    }.runOnQueue(queue)

    /// Writes `<cache>/tv-photos/<name>.jpg`; src/media/photo.ts gives the name and deletes the file.
    AsyncFunction("renderPhoto") { (uri: String, name: String, width: Int, height: Int, turn: Int) -> [String: Any] in
      let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      let target = caches.appendingPathComponent("tv-photos", isDirectory: true).appendingPathComponent("\(name).jpg")
      do {
        let size = try PhotoRenderer.render(uri: uri, boxWidth: width, boxHeight: height, turn: turn, to: target)
        return ["uri": target.absoluteString, "width": size.width, "height": size.height]
      } catch SourceError.gone {
        throw Self.gone(uri)
      } catch {
        throw Self.failed(error)
      }
    }.runOnQueue(queue)
  }

  static func gone(_ uri: String) -> Exception {
    Exception(name: "FileGone", description: "Cannot open \(uri)", code: "ERR_FILE_GONE")
  }
  static func failed(_ error: Error) -> Exception {
    Exception(name: "FileRead", description: "\(error)", code: "ERR_FILE_READ")
  }
}
