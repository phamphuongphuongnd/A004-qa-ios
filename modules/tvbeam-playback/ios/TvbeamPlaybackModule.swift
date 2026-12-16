// NOT COMPILED YET (written on Windows): first build is the iOS CI run of the coordinator.
import ExpoModulesCore
import MediaPlayer
import Photos
import UIKit

struct NowPlayingRecord: Record {
  @Field var title: String = ""
  @Field var subtitle: String = ""
  @Field var artworkUri: String?
  @Field var playing: Bool = false
  @Field var positionMs: Double = 0
  @Field var durationMs: Double?
  @Field var canSeek: Bool = false
  @Field var hasPrevious: Bool = false
  @Field var hasNext: Bool = false
  /// The phone's server dies when the app is frozen: the screen stays on. Not needed for AirPlay.
  @Field var keepAwake: Bool = true
}

/**
 * iPhone half of src/playback (product.md §3.8): lock screen and Control Center for AirPlay and background music, and
 * a screen that stays on while casting from this phone.
 *
 * iOS shows Now Playing only for an app that plays sound itself. During Cast, DLNA and browser casting without
 * background music nothing appears there, and no silent sound is played to force it: App Review rejects that.
 * Volume buttons are left alone (App Review again); Cast handles them in its own SDK.
 */
public final class TvbeamPlaybackModule: Module {
  private var active = false
  private var playing = false
  private var targets: [(MPRemoteCommand, Any)] = []
  private var artworkUri: String?
  private var artwork: MPMediaItemArtwork?
  private var download: URLSessionDataTask?

  public func definition() -> ModuleDefinition {
    Name("TvbeamPlayback")
    Events("onCommand", "onVolumeKey")

    OnDestroy {
      DispatchQueue.main.async { self.stop() }
    }

    // The texts of Android's notification buttons are not needed here.
    AsyncFunction("start") { (info: NowPlayingRecord, _: [String: String]) -> Bool in
      if !self.active {
        self.active = true
        self.listen()
      }
      self.show(info)
      return true
    }.runOnQueue(.main)

    AsyncFunction("update") { (info: NowPlayingRecord) in
      if self.active { self.show(info) }
    }.runOnQueue(.main)

    AsyncFunction("stop") {
      self.stop()
    }.runOnQueue(.main)

    Function("setVolumeKeys") { (_: Bool) in }
  }

  // Everything below runs on the main thread.

  private func stop() {
    guard active else { return }
    active = false
    UIApplication.shared.isIdleTimerDisabled = false
    for (command, token) in targets { command.removeTarget(token) }
    targets = []
    download?.cancel()
    download = nil
    artwork = nil
    artworkUri = nil
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
  }

  private func listen() {
    let center = MPRemoteCommandCenter.shared()
    on(center.playCommand) { _ in ["type": "play"] }
    on(center.pauseCommand) { _ in ["type": "pause"] }
    on(center.togglePlayPauseCommand) { [weak self] _ in ["type": self?.playing == true ? "pause" : "play"] }
    on(center.nextTrackCommand) { _ in ["type": "next"] }
    on(center.previousTrackCommand) { _ in ["type": "previous"] }
    on(center.stopCommand) { _ in ["type": "stop"] }
    on(center.changePlaybackPositionCommand) { event in
      guard let seek = event as? MPChangePlaybackPositionCommandEvent else { return nil }
      return ["type": "seek", "positionMs": seek.positionTime * 1000]
    }
  }

  private func on(_ command: MPRemoteCommand, _ event: @escaping (MPRemoteCommandEvent) -> [String: Any]?) {
    let token = command.addTarget { [weak self] received in
      guard let self, let body = event(received) else { return .commandFailed }
      self.sendEvent("onCommand", body)
      return .success
    }
    targets.append((command, token))
  }

  private func show(_ info: NowPlayingRecord) {
    playing = info.playing
    UIApplication.shared.isIdleTimerDisabled = info.keepAwake
    let center = MPRemoteCommandCenter.shared()
    center.nextTrackCommand.isEnabled = info.hasNext
    center.previousTrackCommand.isEnabled = info.hasPrevious
    center.changePlaybackPositionCommand.isEnabled = info.canSeek && info.durationMs != nil

    if info.artworkUri != artworkUri { loadArtwork(info.artworkUri) }
    var now: [String: Any] = [
      MPMediaItemPropertyTitle: info.title,
      MPMediaItemPropertyArtist: info.subtitle,
      MPNowPlayingInfoPropertyPlaybackRate: info.playing ? 1.0 : 0.0,
    ]
    if let duration = info.durationMs, duration > 0 {
      now[MPMediaItemPropertyPlaybackDuration] = duration / 1000
      now[MPNowPlayingInfoPropertyElapsedPlaybackTime] = info.positionMs / 1000
    }
    if let artwork { now[MPMediaItemPropertyArtwork] = artwork }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = now
    MPNowPlayingInfoCenter.default().playbackState = info.playing ? .playing : .paused
  }

  // MARK: - Artwork: only the last one asked for counts, a missing one is no error

  private static let side: CGFloat = 512

  private func loadArtwork(_ uri: String?) {
    download?.cancel()
    download = nil
    artwork = nil
    artworkUri = uri
    guard let uri else { return }
    if uri.hasPrefix("ph://") {
      let id = String(uri.dropFirst("ph://".count))
      guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { return }
      let options = PHImageRequestOptions()
      options.deliveryMode = .highQualityFormat // one answer only
      options.isNetworkAccessAllowed = false
      let size = CGSize(width: Self.side, height: Self.side)
      PHImageManager.default().requestImage(for: asset, targetSize: size, contentMode: .aspectFit, options: options) { [weak self] image, _ in
        self?.setArtwork(image, for: uri)
      }
      return
    }
    guard let url = URL(string: uri), url.isFileURL || url.scheme == "http" || url.scheme == "https" else { return }
    if url.isFileURL {
      DispatchQueue.global(qos: .utility).async { [weak self] in
        let image = UIImage(contentsOfFile: url.path)
        self?.setArtwork(image, for: uri)
      }
      return
    }
    var request = URLRequest(url: url, timeoutInterval: 5)
    request.allowsCellularAccess = false
    let task = URLSession.shared.dataTask(with: request) { [weak self] data, _, _ in
      self?.setArtwork(data.flatMap(UIImage.init(data:)), for: uri)
    }
    download = task
    task.resume()
  }

  private func setArtwork(_ full: UIImage?, for uri: String) {
    guard let full else { return }
    let scale = min(1, Self.side / max(full.size.width, full.size.height, 1))
    let size = CGSize(width: full.size.width * scale, height: full.size.height * scale)
    full.prepareThumbnail(of: size) { small in
      DispatchQueue.main.async { [weak self] in
        guard let self, self.active, self.artworkUri == uri else { return }
        let image = small ?? full
        self.artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPMediaItemPropertyArtwork] = self.artwork
      }
    }
  }
}
