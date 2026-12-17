import AVFoundation
import ExpoModulesCore
import MediaPlayer
import Photos
import UIKit
import UniformTypeIdentifiers

struct LibraryQuery: Record {
  @Field var kind: String = "photo"
  @Field var sort: String = "newest"
  /// folder · artist · album
  @Field var by: String?
  @Field var group: String?
  @Field var search: String?
  @Field var offset: Int = 0
  @Field var limit: Int = 60
}

/// The phone's photos, videos and music, and files from the system's picker (src/sources). Shares come through the share
/// extension of expo-share-intent, so `takeShare` is empty here.
public final class TvbeamLibraryModule: Module {
  private let library = PhoneLibrary()
  private var picking: FilePicking?
  /// Reading thousands of names takes seconds: not on the queue every Expo module shares.
  private let queue = DispatchQueue(label: "tvbeam.library", qos: .userInitiated)

  public func definition() -> ModuleDefinition {
    Name("TvbeamLibrary")
    Events("onShare")

    AsyncFunction("list") { (q: LibraryQuery) -> [String: Any?] in
      let rows = self.library.list(kind: q.kind, sort: q.sort, by: q.by, group: q.group, search: q.search)
      let from = min(max(0, q.offset), rows.count)
      let to = min(from + min(max(0, q.limit), 5000), rows.count)
      let length: Double? = q.offset == 0 ? rows.reduce(0) { $0 + $1.durationMs } : nil
      return ["total": rows.count, "durationMs": length, "items": rows[from..<to].map { $0.describe(folder: nil) }]
    }.runOnQueue(queue)

    AsyncFunction("groups") { (kind: String, by: String, search: String?) -> [[String: Any?]] in
      return self.library.groups(kind: kind, by: by, search: search)
    }.runOnQueue(queue)

    Function("refresh") {
      self.library.refresh()
    }

    AsyncFunction("musicAccess") { (ask: Bool, promise: Promise) in
      let answer = { (status: MPMediaLibraryAuthorizationStatus) in
        promise.resolve(status == .authorized ? "all" : status == .notDetermined ? "ask" : "blocked")
      }
      if ask {
        MPMediaLibrary.requestAuthorization { answer($0) }
      } else {
        answer(MPMediaLibrary.authorizationStatus())
      }
    }

    AsyncFunction("pickFiles") { (types: [String], promise: Promise) in
      guard let screen = self.appContext?.utilities?.currentViewController() else {
        promise.resolve([[String: Any?]]())
        return
      }
      let wanted = types.compactMap { mime -> UTType? in
        switch mime {
        case "image/*": return .image
        case "video/*": return .movie
        case "audio/*": return .audio
        default: return UTType(mimeType: mime)
        }
      }
      // MKV, AVI and the like have no type of their own on iOS unless an app declares one.
      let more = ["mkv", "avi", "flv", "wmv", "ts", "flac", "ogg"].compactMap { UTType(filenameExtension: $0) }
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: wanted + more, asCopy: false)
      picker.allowsMultipleSelection = true
      let picking = FilePicking { urls in
        self.picking = nil
        self.queue.async { describeFiles(urls, promise) }
      }
      self.picking = picking
      picker.delegate = picking
      screen.present(picker, animated: true)
    }.runOnQueue(.main)

    AsyncFunction("describe") { (uris: [String], promise: Promise) in
      describeFiles(uris.compactMap { URL(string: $0) }, promise)
    }.runOnQueue(queue)

    /// `yes` · `gone` · `unknown`, without reading the file: an iCloud photo or video is NOT downloaded to look at it.
    AsyncFunction("exists") { (uri: String) -> String in
      switch uri.prefix(while: { $0 != ":" }).lowercased() {
      case "ph":
        // With "selected photos" only, an asset outside the selection looks missing: not told.
        guard PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized else { return "unknown" }
        return ByteSources.photoAsset(uri) == nil ? "gone" : "yes"
      case "file":
        guard let url = URL(string: uri) else { return "unknown" }
        if FileManager.default.fileExists(atPath: url.path) { return "yes" }
        // Picked in Files in an earlier run: the bookmark finds it, also when it has moved; it fails when it is deleted.
        return FileBookmarks.resolve(uri) == nil ? "gone" : "yes"
      default:
        return "unknown"
      }
    }.runOnQueue(queue)

    AsyncFunction("release") { (uri: String) in
      FileBookmarks.forget(uri)
    }.runOnQueue(queue)

    AsyncFunction("takeShare") { () -> [[String: Any?]] in
      return []
    }

    OnDestroy {
      self.library.close()
    }
  }
}

/// Keeps the picker's delegate alive until the user has chosen.
private final class FilePicking: NSObject, UIDocumentPickerDelegate {
  private let done: ([URL]) -> Void
  init(done: @escaping ([URL]) -> Void) { self.done = done }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(urls) }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done([]) }
}

/// Call it on the library's queue, where the disk may be waited for. Only the lengths are read later, without holding any
/// thread: a film still in iCloud takes its time. More than 50 files: no lengths.
private func describeFiles(_ urls: [URL], _ promise: Promise) {
  let files = urls.map { describeFile($0) }
  guard urls.count <= 50, files.contains(where: { $0.playable }) else {
    promise.resolve(files.map { $0.entry })
    return
  }
  Task {
    var entries: [[String: Any?]] = []
    for (url, file) in zip(urls, files) {
      var entry = file.entry
      if file.playable, let length = await lengthMs(url) { entry["durationMs"] = length }
      entries.append(entry)
    }
    promise.resolve(entries)
  }
}

/// nil when the file is broken, is of a kind iOS cannot read (MKV…), or has no end.
private func lengthMs(_ url: URL) async -> Double? {
  guard let duration = try? await AVURLAsset(url: url).load(.duration) else { return nil }
  let seconds = CMTimeGetSeconds(duration)
  return seconds.isFinite && seconds > 0 ? seconds * 1000 : nil
}

/// Name, size, and a bookmark so that the file still opens after the app was closed (`kept`). `playable` = may have a length.
private func describeFile(_ url: URL) -> (entry: [String: Any?], playable: Bool) {
  // Access stays on until the app ends: the file may be cast at any time from now on.
  let scoped = url.startAccessingSecurityScopedResource()
  var kept = true
  do { try FileBookmarks.save(url) } catch { kept = false }
  let facts = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .contentModificationDateKey, .localizedNameKey])
  let entry: [String: Any?] = [
    "uri": url.absoluteString, "name": url.lastPathComponent, "mime": facts?.contentType?.preferredMIMEType,
    "sizeBytes": facts?.fileSize.map { Double($0) }, "date": facts?.contentModificationDate.map { $0.timeIntervalSince1970 * 1000 },
    "kept": kept && (scoped || url.path.hasPrefix(NSHomeDirectory())),
  ]
  return (entry, facts?.contentType?.conforms(to: .audiovisualContent) ?? false)
}
