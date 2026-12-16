import Foundation
import MediaPlayer
import Photos
import UniformTypeIdentifiers

/// One file of the phone's library, as listed (Kotlin twin with the tests: LibraryIndex.kt). Times in epoch ms.
final class LibraryRow {
  let id: String
  let uri: String
  let date: Double
  let durationMs: Double
  let width: Int
  let height: Int
  let asset: PHAsset?
  let title: String?
  let artist: String?
  let album: String?
  let albumId: String?
  let locked: Bool
  /// Photos tells a file's name and size only one by one and slowly: read when shown, or when sorting and searching need them.
  private(set) lazy var file: (name: String, size: Double, mime: String?) = Self.readFile(asset, title)
  private(set) lazy var words = fold([file.name, title, artist, album].compactMap { $0 }.joined(separator: " "))
  private(set) lazy var sortName = fold(title ?? file.name)

  init(asset: PHAsset) {
    id = asset.localIdentifier
    uri = "ph://\(asset.localIdentifier)"
    date = (asset.creationDate ?? asset.modificationDate ?? .distantPast).timeIntervalSince1970 * 1000
    durationMs = asset.duration * 1000
    width = asset.pixelWidth
    height = asset.pixelHeight
    self.asset = asset
    title = nil
    artist = nil
    album = nil
    albumId = nil
    locked = false
  }

  init(track: MPMediaItem) {
    id = String(track.persistentID)
    // No link = Apple Music or not downloaded: shown dimmed, "Protected track".
    uri = track.assetURL?.absoluteString ?? ""
    locked = track.assetURL == nil || track.hasProtectedAsset
    date = track.dateAdded.timeIntervalSince1970 * 1000
    durationMs = track.playbackDuration * 1000
    width = 0
    height = 0
    asset = nil
    title = track.title
    artist = track.artist
    album = track.albumTitle
    albumId = track.albumTitle == nil ? nil : String(track.albumPersistentID)
  }

  private static func readFile(_ asset: PHAsset?, _ title: String?) -> (String, Double, String?) {
    guard let asset else { return ("\(title ?? "Track").m4a", 0, "audio/mp4") }
    let resources = PHAssetResource.assetResources(for: asset)
    let wanted: Set<PHAssetResourceType> = asset.mediaType == .video ? [.video, .fullSizeVideo] : [.photo, .fullSizePhoto]
    guard let resource = resources.first(where: { wanted.contains($0.type) }) ?? resources.first else { return ("", 0, nil) }
    let size = (resource.value(forKey: "fileSize") as? NSNumber)?.doubleValue ?? 0
    return (resource.originalFilename, size, UTType(resource.uniformTypeIdentifier)?.preferredMIMEType)
  }

  func describe(folder: String?) -> [String: Any?] {
    [
      "id": id, "uri": uri, "name": file.name, "title": title, "mime": file.mime, "sizeBytes": file.size, "date": date, "folder": folder,
      "durationMs": durationMs, "width": width, "height": height, "artist": artist, "album": album,
      "thumbUri": asset == nil ? nil : uri, "locked": locked,
    ]
  }
}

/// Photos, videos and music of the phone in pages. Without permission every list is empty.
final class PhoneLibrary: NSObject, PHPhotoLibraryChangeObserver {
  private let lock = NSLock()
  private var all: [String: [LibraryRow]] = [:]
  private var recent: [(key: String, rows: [LibraryRow])] = []
  private var observing = false

  func refresh() {
    lock.lock()
    all = [:]
    recent = []
    lock.unlock()
  }

  func photoLibraryDidChange(_ change: PHChange) { refresh() }

  func close() {
    if observing { PHPhotoLibrary.shared().unregisterChangeObserver(self) }
  }

  func list(kind: String, sort: String, by: String?, group: String?, search: String?) -> [LibraryRow] {
    lock.lock()
    defer { lock.unlock() }
    let key = [kind, sort, by ?? "", group ?? "", search ?? ""].joined(separator: "|")
    if let known = recent.first(where: { $0.key == key }) { return known.rows }
    var rows = base(kind, by, group)
    let terms = fold(search ?? "").split(separator: " ")
    if !terms.isEmpty { rows = rows.filter { row in terms.allSatisfy { row.words.contains($0) } } }
    switch sort {
    case "oldest": rows.sort { $0.date < $1.date }
    case "name": rows.sort { $0.sortName.compare($1.sortName, options: .numeric) == .orderedAscending }
    case "largest": rows.sort { $0.file.size > $1.file.size }
    default: rows.sort { $0.date > $1.date }
    }
    recent.append((key, rows))
    if recent.count > 6 { recent.removeFirst() }
    return rows
  }

  private func base(_ kind: String, _ by: String?, _ group: String?) -> [LibraryRow] {
    if kind != "audio", by == "folder", let group {
      let collections = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [group], options: nil)
      return collections.firstObject.map { assets(kind, in: $0) } ?? []
    }
    if all[kind] == nil { all[kind] = kind == "audio" ? tracks() : assets(kind, in: nil) }
    let rows = all[kind] ?? []
    guard kind == "audio", let by, let group else { return rows }
    return rows.filter { groupId($0, by) == group }
  }

  private static func options(_ kind: String) -> PHFetchOptions {
    let options = PHFetchOptions()
    let type = kind == "video" ? PHAssetMediaType.video : .image
    options.predicate = NSPredicate(format: "mediaType == %d", type.rawValue)
    options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
    return options
  }

  private func assets(_ kind: String, in collection: PHAssetCollection?) -> [LibraryRow] {
    let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    guard status == .authorized || status == .limited else { return [] }
    if !observing {
      PHPhotoLibrary.shared().register(self)
      observing = true
    }
    let options = Self.options(kind)
    let found = collection.map { PHAsset.fetchAssets(in: $0, options: options) } ?? PHAsset.fetchAssets(with: options)
    var rows: [LibraryRow] = []
    rows.reserveCapacity(found.count)
    found.enumerateObjects { asset, _, _ in rows.append(LibraryRow(asset: asset)) }
    return rows
  }

  private func tracks() -> [LibraryRow] {
    guard MPMediaLibrary.authorizationStatus() == .authorized else { return [] }
    return (MPMediaQuery.songs().items ?? []).map { LibraryRow(track: $0) }
  }

  private func groupId(_ row: LibraryRow, _ by: String) -> String {
    by == "artist" ? fold(row.artist ?? "") : row.albumId ?? ""
  }

  /// Albums of the Photos app for photos and videos; artists and albums for music.
  func groups(kind: String, by: String, search: String?) -> [[String: Any?]] {
    let terms = fold(search ?? "").split(separator: " ")
    let matches = { (name: String) in terms.allSatisfy { fold(name).contains($0) } }
    if kind != "audio" { return by == "folder" ? albums(kind).filter { matches($0["name"] as? String ?? "") } : [] }
    var order: [String] = []
    var rows: [String: [LibraryRow]] = [:]
    for row in list(kind: kind, sort: "newest", by: nil, group: nil, search: nil) {
      let id = groupId(row, by)
      if rows[id] == nil { order.append(id) }
      rows[id, default: []].append(row)
    }
    let found: [(name: String, entry: [String: Any?])] = order.compactMap { id in
      guard let members = rows[id], let first = members.first else { return nil }
      let name = (by == "artist" ? first.artist : first.album) ?? ""
      guard matches(name) else { return nil }
      let detail = by == "album" ? first.artist : nil
      return (name, ["id": id, "name": name, "detail": detail, "count": members.count, "newest": first.date, "coverUri": nil])
    }
    let sorted = found.sorted { a, b in
      if a.name.isEmpty != b.name.isEmpty { return b.name.isEmpty }
      return fold(a.name).compare(fold(b.name), options: .numeric) == .orderedAscending
    }
    return sorted.map { $0.entry }
  }

  private func albums(_ kind: String) -> [[String: Any?]] {
    let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    guard status == .authorized || status == .limited else { return [] }
    let options = Self.options(kind)
    var found: [[String: Any?]] = []
    let add = { (collection: PHAssetCollection) in
      let assets = PHAsset.fetchAssets(in: collection, options: options)
      guard let newest = assets.firstObject else { return }
      found.append([
        "id": collection.localIdentifier, "name": collection.localizedTitle ?? "", "detail": nil, "count": assets.count,
        "newest": (newest.creationDate ?? .distantPast).timeIntervalSince1970 * 1000, "coverUri": "ph://\(newest.localIdentifier)",
      ])
    }
    let smart: [PHAssetCollectionSubtype] = [.smartAlbumUserLibrary, .smartAlbumFavorites, .smartAlbumScreenshots, .smartAlbumVideos]
    for subtype in smart where !(subtype == .smartAlbumVideos && kind == "photo") {
      PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: subtype, options: nil).enumerateObjects { c, _, _ in add(c) }
    }
    PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil).enumerateObjects { c, _, _ in add(c) }
    return found
  }

}

/// Lower case without accents: "Kỳ nghỉ Đà Lạt" → "ky nghi da lat".
func fold(_ text: String) -> String {
  text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil).replacingOccurrences(of: "đ", with: "d")
}
