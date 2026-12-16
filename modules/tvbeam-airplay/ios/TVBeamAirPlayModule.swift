// NOT COMPILED YET (written on Windows): first build is the iOS CI run of the coordinator.
import AVFoundation
import ExpoModulesCore
import Photos
import UIKit

struct AirPlayLoadRecord: Record {
  @Field var id: Int = 0
  @Field var uri: String = ""
  @Field var startMs: Double = 0
  @Field var video: Bool = true
}

/// Plays a file of this phone on the AirPlay receiver iOS is connected to (src/targets/airplay). The list of receivers is
/// Apple's own: AVRoutePickerView, shown by JS with expo-video's `VideoAirPlayButton`.
/// Now Playing on the lock screen belongs to modules/tvbeam-playback.
public final class TVBeamAirPlayModule: Module {
  private var player: AirPlayPlayer?
  private var observers: [NSObjectProtocol] = []
  private var lastActive = false

  public func definition() -> ModuleDefinition {
    Name("TVBeamAirPlay")
    Events("onRoute", "onStatus")

    OnCreate {
      self.lastActive = Self.output() != nil
      let center = NotificationCenter.default
      self.observers = [
        center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
          self?.routeChanged(note)
        },
        center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
          self?.player?.interrupted(note)
        },
      ]
    }

    OnDestroy {
      self.observers.forEach { NotificationCenter.default.removeObserver($0) }
      DispatchQueue.main.async { self.player?.release() }
    }

    Function("route") { () -> [String: Any] in Self.describe(Self.output()) }

    AsyncFunction("load") { (request: AirPlayLoadRecord, promise: Promise) in
      let player = self.player ?? AirPlayPlayer { [weak self] in self?.sendEvent("onStatus", $0) }
      self.player = player
      player.load(request, promise)
    }.runOnQueue(.main)

    AsyncFunction("play") { () -> Void in self.player?.play() }.runOnQueue(.main)
    AsyncFunction("pause") { () -> Void in self.player?.pause() }.runOnQueue(.main)
    AsyncFunction("stop") { () -> Void in self.player?.stop() }.runOnQueue(.main)

    AsyncFunction("seek") { (positionMs: Double, promise: Promise) in
      guard let player = self.player else { return promise.resolve(false) }
      player.seek(positionMs) { promise.resolve($0) }
    }.runOnQueue(.main)

    AsyncFunction("release") {
      self.player?.release()
      self.player = nil
    }.runOnQueue(.main)
  }

  // MARK: - Route

  private static func output() -> AVAudioSessionPortDescription? {
    AVAudioSession.sharedInstance().currentRoute.outputs.first { $0.portType == .airPlay }
  }

  private static func describe(_ output: AVAudioSessionPortDescription?) -> [String: Any] {
    guard let output else { return ["active": false] }
    return ["active": true, "name": output.portName]
  }

  private func routeChanged(_ note: Notification) {
    let output = Self.output()
    let was = lastActive
    lastActive = output != nil
    if output == nil {
      guard was else { return }
      // First of all: the film must not go on from the phone's own speaker.
      player?.pause()
      let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt ?? 0
      let gone = AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable
      sendEvent("onRoute", ["active": false, "reason": gone ? "gone" : "chosen"])
    } else {
      sendEvent("onRoute", Self.describe(output))
    }
  }
}

/// One AVPlayer, one file at a time. Everything here runs on the main thread.
final class AirPlayPlayer {
  private let player = AVPlayer()
  private let emit: ([String: Any]) -> Void
  /// The player needs a layer in a window to be taken for a video player; one point, invisible.
  private let host = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
  private let layer = AVPlayerLayer()
  private var id = 0
  private var waiting: Promise?
  private var itemObservation: NSKeyValueObservation?
  private var stateObservation: NSKeyValueObservation?
  private var endObservers: [NSObjectProtocol] = []
  private var ticks: Any?
  private var ended = false
  private var resumeAfterInterruption = false

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
    player.allowsExternalPlayback = true
    player.usesExternalPlaybackWhileExternalScreenIsActive = true
    player.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
    layer.player = player
    host.alpha = 0.01
    host.isUserInteractionEnabled = false
    host.layer.addSublayer(layer)
    layer.frame = host.bounds
    stateObservation = player.observe(\.timeControlStatus) { [weak self] _, _ in
      DispatchQueue.main.async { self?.report() }
    }
    ticks = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 10), queue: .main) { [weak self] _ in
      self?.report()
    }
  }

  func load(_ request: AirPlayLoadRecord, _ promise: Promise) {
    waiting?.resolve(nil) // replaced
    waiting = promise
    id = request.id
    ended = false
    resumeAfterInterruption = false
    forgetItem()
    player.replaceCurrentItem(with: nil)
    let wanted = request.id
    PhoneFile.asset(request.uri) { [weak self] asset in
      DispatchQueue.main.async {
        guard let self, self.id == wanted else { return }
        guard let asset else { return self.finishLoad("ERR_GONE:0") }
        self.start(asset, request)
      }
    }
  }

  private func start(_ asset: AVAsset, _ request: AirPlayLoadRecord) {
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playback, mode: request.video ? .moviePlayback : .default)
      try session.setActive(true)
    } catch {
      return finishLoad(Self.describe(error))
    }
    if host.window == nil { Self.window()?.addSubview(host) }
    let item = AVPlayerItem(asset: asset)
    itemObservation = item.observe(\.status) { [weak self] item, _ in
      DispatchQueue.main.async { self?.statusChanged(item, request) }
    }
    let center = NotificationCenter.default
    endObservers = [
      center.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
        self?.ended = true
        self?.send("finished")
      },
      center.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: item, queue: .main) { [weak self] note in
        let error = note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
        self?.ended = true
        self?.send("failed", error: error.map(Self.describe))
      },
    ]
    player.replaceCurrentItem(with: item)
  }

  private func statusChanged(_ item: AVPlayerItem, _ request: AirPlayLoadRecord) {
    guard item === player.currentItem, id == request.id, waiting != nil else {
      // It opened, and broke later.
      if item === player.currentItem, item.status == .failed, !ended {
        ended = true
        send("failed", error: item.error.map(Self.describe))
      }
      return
    }
    switch item.status {
    case .failed:
      finishLoad(item.error.map(Self.describe) ?? "unknown:0")
    case .readyToPlay:
      if request.video { chooseSubtitles(item, request.id) }
      guard request.startMs > 0 else { return begin() }
      player.seek(to: Self.time(request.startMs), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
        DispatchQueue.main.async {
          if self?.id == request.id { self?.begin() }
        }
      }
    default:
      break
    }
  }

  private func begin() {
    player.play()
    finishLoad(nil)
    report()
  }

  private func finishLoad(_ error: String?) {
    let promise = waiting
    waiting = nil
    if let error {
      ended = true
      promise?.reject("ERR_AIRPLAY", error)
    } else {
      promise?.resolve(nil)
    }
  }

  /// product.md §3.5: the only text subtitle inside the film is turned on; with several, iOS's own caption settings decide.
  private func chooseSubtitles(_ item: AVPlayerItem, _ wanted: Int) {
    Task { @MainActor [weak self] in
      guard let group = try? await item.asset.loadMediaSelectionGroup(for: .legible), let self, self.id == wanted else { return }
      let options = AVMediaSelectionGroup.mediaSelectionOptions(from: group.options, withoutMediaCharacteristics: [.containsOnlyForcedSubtitles])
      if options.count == 1 { item.select(options[0], in: group) }
    }
  }

  func play() {
    guard player.currentItem != nil, !ended else { return }
    try? AVAudioSession.sharedInstance().setActive(true)
    player.play()
  }

  func pause() {
    resumeAfterInterruption = false
    player.pause()
  }

  func seek(_ ms: Double, _ done: @escaping (Bool) -> Void) {
    player.seek(to: Self.time(ms), toleranceBefore: CMTime(seconds: 0.5, preferredTimescale: 600), toleranceAfter: .zero) { [weak self] finished in
      DispatchQueue.main.async {
        if finished { self?.report() }
        done(finished)
      }
    }
  }

  func stop() {
    waiting?.resolve(nil)
    waiting = nil
    id = 0
    ended = true
    forgetItem()
    player.pause()
    player.replaceCurrentItem(with: nil)
  }

  func release() {
    stop()
    if let ticks { player.removeTimeObserver(ticks) }
    ticks = nil
    stateObservation = nil
    host.removeFromSuperview()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  /// A phone call pauses the player; iOS says afterwards whether to go on.
  func interrupted(_ note: Notification) {
    guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
      let type = AVAudioSession.InterruptionType(rawValue: raw)
    else { return }
    if type == .began {
      resumeAfterInterruption = player.currentItem != nil && !ended && player.timeControlStatus != .paused
    } else if resumeAfterInterruption {
      resumeAfterInterruption = false
      let options = AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
      if options.contains(.shouldResume) { play() }
    }
  }

  private func forgetItem() {
    itemObservation = nil
    endObservers.forEach { NotificationCenter.default.removeObserver($0) }
    endObservers = []
  }

  // MARK: - Status

  private func report() {
    guard id > 0, waiting == nil, !ended, player.currentItem != nil else { return }
    switch player.timeControlStatus {
    case .playing: send("playing")
    case .waitingToPlayAtSpecifiedRate: send("buffering")
    default: send("paused")
    }
  }

  private func send(_ state: String, error: String? = nil) {
    var body: [String: Any] = [
      "id": id, "player": state, "positionMs": Self.ms(player.currentTime()) ?? 0, "external": player.isExternalPlaybackActive,
    ]
    if let duration = player.currentItem.flatMap({ Self.ms($0.duration) }) { body["durationMs"] = duration }
    if let error { body["error"] = error }
    emit(body)
  }

  private static func time(_ ms: Double) -> CMTime { CMTime(value: CMTimeValue(ms), timescale: 1000) }
  private static func ms(_ time: CMTime) -> Double? { time.isNumeric ? max(0, (time.seconds * 1000).rounded()) : nil }

  /// `domain:code`; AVFoundation often hides the real reason one level down.
  private static func describe(_ error: Error) -> String {
    let e = error as NSError
    if e.domain == AVFoundationErrorDomain, e.code == AVError.unknown.rawValue, let inner = e.userInfo[NSUnderlyingErrorKey] as? NSError {
      return "\(e.domain):\(e.code) \(inner.domain):\(inner.code)"
    }
    return "\(e.domain):\(e.code)"
  }

  private static func window() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first
  }
}

enum PhoneFile {
  /// nil = the file is gone. Photos may call back on any thread, and downloads from iCloud first when it has to.
  static func asset(_ uri: String, _ done: @escaping (AVAsset?) -> Void) {
    guard uri.hasPrefix("ph://") else {
      guard let url = URL(string: uri) else { return done(nil) }
      if url.isFileURL, !FileManager.default.isReadableFile(atPath: url.path) { return done(nil) }
      return done(AVURLAsset(url: url))
    }
    let id = String(uri.dropFirst("ph://".count))
    guard let found = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject, found.mediaType == .video else { return done(nil) }
    let options = PHVideoRequestOptions()
    // As in modules/tvbeam-server: .current of an edited or slow-motion video is a composition, which AirPlay cannot hand over.
    options.version = .original
    options.deliveryMode = .highQualityFormat
    options.isNetworkAccessAllowed = true
    PHImageManager.default().requestAVAsset(forVideo: found, options: options) { asset, _, _ in done(asset) }
  }
}
