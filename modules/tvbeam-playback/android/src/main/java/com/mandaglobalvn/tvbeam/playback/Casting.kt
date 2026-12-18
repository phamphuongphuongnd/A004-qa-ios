package com.mandaglobalvn.tvbeam.playback

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

/** What the notification and the lock screen show. Texts come from JS, ready to show. */
internal class NowPlaying(
  val title: String,
  val subtitle: String,
  val artworkUri: String?,
  val playing: Boolean,
  val positionMs: Long,
  /** null = no bar (photos, or not known). */
  val durationMs: Long?,
  val canSeek: Boolean,
  val hasPrevious: Boolean,
  val hasNext: Boolean,
)

internal class Labels(val channel: String, val previous: String, val play: String, val pause: String, val next: String, val stop: String)

/**
 * One casting session as the phone sees it: media session, notification, locks, and the headless JS task without which
 * React Native stops every `setTimeout` in the background (JavaTimerManager). Main thread only.
 *
 * The service is only a part of it. A service declared as `mediaPlayback` alone is taken out of the foreground after
 * 10 minutes of pause (MediaSessionRecord.TEMP_USER_ENGAGED_TIMEOUT_MS → ActiveServices
 * .notifyInactiveMediaForegroundServiceLocked) and the phone then loses the TV mid-session; adding `connectedDevice`
 * avoids that exact-match rule (CastingService.TYPES, docs/lanes/L6.md "Lỗi mở").
 * `rest` still lets go of the locks after a long pause, so a forgotten film does not hold the phone awake all night.
 */
@SuppressLint("StaticFieldLeak") // the application context
internal object Casting {
  interface Listener {
    fun onCommand(type: String, positionMs: Long? = null)
  }

  private val main = Handler(Looper.getMainLooper())
  private val artwork = Artwork()
  private var context: Context? = null
  private var listener: Listener? = null
  private var labels: Labels? = null
  /** null = not casting. The service follows this, as far as the system allows. */
  private var now: NowPlaying? = null
  private var session: MediaSession? = null
  private var service: CastingService? = null
  private var locks: Locks? = null
  /** Paused for so long that the phone may sleep again. Casting itself goes on. */
  private var resting = false
  private var task: Pair<HeadlessJsTaskContext, Int>? = null
  private var art: Bitmap? = null
  private var artUri: String? = null
  /**
   * The picture before [art], given back as soon as the media session holds the next metadata. A slideshow loads one every
   * few seconds (~0.8 MB each, native memory); left to the garbage collector, which a small Java heap seldom wakes, they
   * piled up: native heap +95 MB in 26 minutes on an emulator (Q3b-01).
   */
  private var retired: Bitmap? = null

  /** false = the app is in the background and the system said no; tried again when the app is opened. */
  fun start(context: Context, listener: Listener, labels: Labels, info: NowPlaying): Boolean {
    main.removeCallbacks(giveUp)
    main.removeCallbacks(rest)
    resting = false
    this.context = context.applicationContext
    this.listener = listener
    this.labels = labels
    now = info
    val s = session ?: MediaSession(context.applicationContext, "TVBeam").also {
      it.setCallback(callback, main)
      session = it
    }
    if (!info.playing) main.postDelayed(rest, REST_AFTER_MS)
    show(info)
    s.isActive = true
    holdTimers()
    return ensureService()
  }

  fun update(info: NowPlaying) {
    val before = now ?: return
    now = info
    if (info.playing) wakeUp(false)
    else if (before.playing) wakeUp(true)
    show(info)
    val running = service
    if (running == null || running.isDemoted) ensureService()
    else notifications()?.notify(CastingService.NOTIFICATION_ID, notification(info))
  }

  /** Leaves nothing behind: notification, media session, locks, JS task, service. */
  fun stop() {
    main.removeCallbacks(giveUp)
    main.removeCallbacks(rest)
    now = null
    listener = null
    releaseLocks()
    session?.run {
      isActive = false
      release()
    }
    session = null
    service?.leave()
    service = null
    context?.let {
      it.stopService(Intent(it, CastingService::class.java)) // asked for, but not started yet
      notifications()?.cancel(CastingService.NOTIFICATION_ID)
    }
    task?.let { (tasks, id) -> tasks.finishTask(id) }
    task = null
    artwork.cancel()
    // The session is released, the notification gone: nothing shows them any more.
    retire(art)
    art = null
    artUri = null
    dropRetired()
  }

  /** The app is open again: whatever the system refused or took away can be had back now. */
  fun onAppOpened() {
    if (now == null) return
    val running = service
    if (running == null || running.isDemoted) ensureService()
  }

  // ---------------------------------------------------------------- service

  private fun ensureService(): Boolean {
    val info = now ?: return false
    val context = context ?: return false
    val running = service ?: return CastingService.start(context) // goes on in onServiceStarted
    return running.promote(notification(info)).also { if (it) hold() }
  }

  fun onServiceStarted(started: CastingService) {
    val info = now
    if (info == null) {
      started.stopSelf() // "Stop" came first
      return
    }
    // The buttons of the notification come this way too, while all is well.
    if (service === started && !started.isDemoted) return
    if (started.promote(notification(info))) {
      service = started
      hold()
    } else {
      service = null
      started.stopSelf()
    }
  }

  fun onServiceGone(gone: CastingService) {
    if (service !== gone) return
    service = null
    // Not by us. A notification without its service would outlive the app.
    releaseLocks()
    notifications()?.cancel(CastingService.NOTIFICATION_ID)
  }

  private fun hold() {
    if (locks == null && !resting) locks = Locks(context ?: return)
  }

  /** A film forgotten on pause must not empty the battery overnight. */
  private val rest = Runnable {
    resting = true
    releaseLocks()
  }

  private fun wakeUp(thenRest: Boolean) {
    main.removeCallbacks(rest)
    resting = false
    if (service != null) hold()
    if (thenRest) main.postDelayed(rest, REST_AFTER_MS)
  }

  private fun releaseLocks() {
    locks?.release()
    locks = null
  }

  /** CPU and Wi-Fi stay awake with the screen off. */
  private class Locks(context: Context) {
    private val cpu = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tvbeam:casting").apply { setReferenceCounted(false) }
    // From Android 14 some phones turn this into LOW_LATENCY, which only works with the screen on; nothing better exists.
    @Suppress("DEPRECATION")
    private val wifi = (context.getSystemService(Context.WIFI_SERVICE) as WifiManager)
      .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tvbeam:casting").apply { setReferenceCounted(false) }

    init {
      @SuppressLint("WakelockTimeout") // a film has no known end; released in stop()
      cpu.acquire()
      wifi.acquire()
    }

    fun release() {
      if (cpu.isHeld) cpu.release()
      if (wifi.isHeld) wifi.release()
    }
  }

  // ---------------------------------------------------------------- JS timers

  /** src/playback registers the task; it never ends by itself. */
  private fun holdTimers() {
    if (task?.let { (tasks, id) -> tasks.isTaskRunning(id) } == true) return
    val react = (context as? ReactApplication)?.reactHost?.currentReactContext ?: return
    if (!react.hasActiveReactInstance()) return
    val tasks = HeadlessJsTaskContext.getInstance(react)
    task = tasks to tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
  }

  // ---------------------------------------------------------------- buttons

  private val callback = object : MediaSession.Callback() {
    override fun onPlay() = command("play")
    override fun onPause() = command("pause")
    override fun onSkipToNext() = command("next")
    override fun onSkipToPrevious() = command("previous")
    override fun onStop() = command("stop")
    override fun onSeekTo(pos: Long) = command("seek", pos)
    override fun onCustomAction(action: String, extras: Bundle?) = command(action)
  }

  fun onNotificationButton(type: String) = command(type)

  private fun command(type: String, positionMs: Long? = null) {
    if (now == null) return
    // After a long pause the system lets us back into the foreground only while it delivers this.
    if (type == "play") {
      wakeUp(true)
      onAppOpened()
    }
    listener?.onCommand(type, positionMs)
    if (type == "stop") main.postDelayed(giveUp, STOP_PATIENCE_MS)
  }

  /** "Stop" must work even when JS does not answer. */
  private val giveUp = Runnable { stop() }

  // ---------------------------------------------------------------- what is shown

  private fun show(info: NowPlaying) {
    val s = session ?: return
    if (info.artworkUri != artUri) loadArt(info.artworkUri)
    s.setMetadata(
      MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_TITLE, info.title)
        .putString(MediaMetadata.METADATA_KEY_ARTIST, info.subtitle)
        .putLong(MediaMetadata.METADATA_KEY_DURATION, info.durationMs ?: -1)
        .apply { art?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) } }
        .build(),
    )
    // The session's description now holds [art] (or nothing): the one before is nobody's.
    dropRetired()
    var actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP
    if (info.hasPrevious) actions = actions or PlaybackState.ACTION_SKIP_TO_PREVIOUS
    if (info.hasNext) actions = actions or PlaybackState.ACTION_SKIP_TO_NEXT
    if (info.canSeek && info.durationMs != null) actions = actions or PlaybackState.ACTION_SEEK_TO
    val position = if (info.durationMs == null) PlaybackState.PLAYBACK_POSITION_UNKNOWN else info.positionMs
    s.setPlaybackState(
      PlaybackState.Builder()
        .setActions(actions)
        .setState(if (info.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, position, if (info.playing) 1f else 0f)
        // Android 13+ draws its buttons from here, not from the notification, and has none for ACTION_STOP.
        .apply { labels?.let { addCustomAction("stop", it.stop, R.drawable.tvbeam_stop) } }
        .build(),
    )
  }

  private fun loadArt(uri: String?) {
    artUri = uri
    retire(art)
    art = null
    artwork.cancel()
    if (uri == null) return
    artwork.load(context ?: return, uri) { bitmap ->
      if (artUri != uri || now == null) {
        bitmap?.recycle() // asked for something else meanwhile
        return@load
      }
      retire(art)
      art = bitmap
      val info = now
      if (bitmap != null && info != null) update(info)
    }
  }

  private fun retire(bitmap: Bitmap?) {
    if (bitmap == null || bitmap === retired) return
    dropRetired()
    retired = bitmap
  }

  private fun dropRetired() {
    val old = retired ?: return
    retired = null
    if (old !== art && !old.isRecycled) old.recycle()
  }

  private fun notification(info: NowPlaying): Notification {
    val context = context!!
    val labels = labels!!
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      notifications()?.createNotificationChannel(
        NotificationChannel(CHANNEL, labels.channel, NotificationManager.IMPORTANCE_LOW).apply {
          setShowBadge(false)
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        },
      )
    }
    val buttons = buildList {
      if (info.hasPrevious) add(button(context, "previous", labels.previous, R.drawable.tvbeam_previous))
      if (info.playing) add(button(context, "pause", labels.pause, R.drawable.tvbeam_pause))
      else add(button(context, "play", labels.play, R.drawable.tvbeam_play))
      if (info.hasNext) add(button(context, "next", labels.next, R.drawable.tvbeam_next))
      add(button(context, "stop", labels.stop, R.drawable.tvbeam_stop))
    }
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val builder =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(context, CHANNEL)
      else @Suppress("DEPRECATION") Notification.Builder(context).setPriority(Notification.PRIORITY_LOW)
    return builder
      .setSmallIcon(R.drawable.tvbeam_status)
      .setContentTitle(info.title)
      .setContentText(info.subtitle)
      .setLargeIcon(art)
      .setColor(BRAND)
      .setContentIntent(open?.let { PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) })
      .setStyle(Notification.MediaStyle().setMediaSession(session?.sessionToken).setShowActionsInCompactView(*IntArray(minOf(3, buttons.size)) { it }))
      .setCategory(Notification.CATEGORY_TRANSPORT)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setShowWhen(false)
      .setOnlyAlertOnce(true)
      .apply {
        buttons.forEach { addAction(it) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
      }
      .build()
  }

  /** Seen on Android 12 and older only. */
  private fun button(context: Context, type: String, label: String, icon: Int): Notification.Action {
    val intent = Intent(context, CastingService::class.java).setAction(type)
    val tap = PendingIntent.getService(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    return Notification.Action.Builder(Icon.createWithResource(context, icon), label, tap).build()
  }

  private fun notifications() = context?.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager

  private const val TASK = "TvbeamCasting"
  private const val CHANNEL = "casting"
  private const val STOP_PATIENCE_MS = 4000L
  /** When recent Android takes the service out of the foreground, too. */
  private const val REST_AFTER_MS = 600_000L
  private const val BRAND = 0xFF006A6B.toInt()
}
