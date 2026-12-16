import AVFoundation
import ExpoModulesCore
import MediaPlayer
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

    AsyncFunction("list") { (q: LibraryQuery) -> [String: Any] in
      let rows = self.library.list(kind: q.kind, sort: q.sort, by: q.by, group: q.group, search: q.search)
      let from = min(max(0, q.offset), rows.count)
      let to = min(from + min(max(0, q.limit), 5000), rows.count)
      return ["total": rows.count, "items": rows[from..<to].map { $0.describe(folder: nil) }]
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
        self.queue.async { promise.resolve(urls.map { describeFile($0, details: urls.count <= 50) }) }
      }
      self.picking = picking
      picker.delegate = picking
      screen.present(picker, animated: true)
    }.runOnQueue(.main)

    AsyncFunction("describe") { (uris: [String]) -> [[String: Any?]] in
      return uris.compactMap { URL(string: $0) }.map { describeFile($0, details: uris.count <= 50) }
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

/// Name, size, length, and a bookmark so that the file still opens after the app was closed (`kept`).
private func describeFile(_ url: URL, details: Bool) -> [String: Any?] {
  // Access stays on until the app ends: the file may be cast at any time from now on.
  let scoped = url.startAccessingSecurityScopedResource()
  var kept = true
  do { try FileBookmarks.save(url) } catch { kept = false }
  let facts = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .contentModificationDateKey, .localizedNameKey])
  var entry: [String: Any?] = [
    "uri": url.absoluteString, "name": url.lastPathComponent, "mime": facts?.contentType?.preferredMIMEType,
    "sizeBytes": facts?.fileSize.map { Double($0) }, "date": facts?.contentModificationDate.map { $0.timeIntervalSince1970 * 1000 },
    "kept": kept && (scoped || url.path.hasPrefix(NSHomeDirectory())),
  ]
  let type = facts?.contentType
  if details, let type, type.conforms(to: .audiovisualContent) {
    let seconds = CMTimeGetSeconds(AVURLAsset(url: url).duration)
    if seconds.isFinite && seconds > 0 { entry["durationMs"] = seconds * 1000 }
  }
  return entry
}
