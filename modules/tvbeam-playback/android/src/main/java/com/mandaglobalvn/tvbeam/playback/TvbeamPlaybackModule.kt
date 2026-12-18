package com.mandaglobalvn.tvbeam.playback

import android.app.ActivityManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Window
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.interfaces.ExtraWindowEventListener
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class NowPlayingRecord : Record {
  @Field val title: String = ""
  @Field val subtitle: String = ""
  @Field val artworkUri: String? = null
  @Field val playing: Boolean = false
  @Field val positionMs: Double = 0.0
  @Field val durationMs: Double? = null
  @Field val canSeek: Boolean = false
  @Field val hasPrevious: Boolean = false
  @Field val hasNext: Boolean = false

  internal fun toInfo() = NowPlaying(
    title, subtitle, artworkUri?.ifEmpty { null }, playing, positionMs.toLong(), durationMs?.toLong()?.takeIf { it > 0 }, canSeek, hasPrevious, hasNext,
  )
}

class LabelsRecord : Record {
  @Field val channel: String = ""
  @Field val previous: String = ""
  @Field val play: String = ""
  @Field val pause: String = ""
  @Field val next: String = ""
  @Field val stop: String = ""

  internal fun toLabels() = Labels(channel, previous, play, pause, next, stop)
}

/** Thin: see [Casting] and [VolumeKeys]. The JS side is src/playback. */
class TvbeamPlaybackModule : Module(), Casting.Listener, ExtraWindowEventListener {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val reactContext get() = appContext.reactContext as? ReactApplicationContext
  private val main = Handler(Looper.getMainLooper())
  private val volumeKeys = VolumeKeys(::inCall) { step -> sendEvent("onVolumeKey", mapOf("step" to step)) }
  /**
   * JS timers of casting (src/platform/timers.ts). React Native runs its own timers on the Choreographer, which gets no
   * frame with the screen off or, on some phones, with the app in the background: a slideshow stood still (A13, 18/12).
   * A Handler of the main looper does not wait for frames; the CPU stays awake through the locks of [Casting].
   */
  private val timers = HashMap<Int, Runnable>()

  override fun definition() = ModuleDefinition {
    Name("TvbeamPlayback")
    Events("onCommand", "onVolumeKey", "onTimer")

    OnCreate { reactContext?.addExtraWindowEventListener(this@TvbeamPlaybackModule) }
    OnDestroy {
      reactContext?.removeExtraWindowEventListener(this@TvbeamPlaybackModule)
      volumeKeys.active = false
      clearTimers() // nobody is left to call them; nothing fires after this
      main.post { Casting.stop() } // JS is gone (a reload): nobody is left to answer the buttons
    }
    OnActivityEntersForeground {
      main.post {
        watchActivity()
        Casting.onAppOpened()
      }
    }

    /** false = refused, the app is in the background; done by itself when it is opened. */
    AsyncFunction("start") { info: NowPlayingRecord, labels: LabelsRecord ->
      Casting.start(context, this@TvbeamPlaybackModule, labels.toLabels(), info.toInfo())
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("update") { info: NowPlayingRecord -> Casting.update(info.toInfo()) }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") { Casting.stop() }.runOnQueue(Queues.MAIN)

    /** Fires `onTimer` with [id] once, [ms] from now. The same id again replaces the one before. */
    Function("setTimer") { id: Int, ms: Double -> setTimer(id, ms.toLong().coerceAtLeast(0)) }

    /** Idempotent: an id that fired or was cleared is fine. */
    Function("clearTimer") { id: Int -> clearTimer(id) }

    /**
     * How the app's last run ended (Android 11+), for "Casting stops when the screen is off?" (U-01): `reason` is an
     * ApplicationExitInfo.REASON_* number. null = not known.
     */
    Function("lastExit") { lastExit() }

    Function("setVolumeKeys") { on: Boolean ->
      volumeKeys.active = on
      if (on) main.post(::watchActivity)
    }
  }

  private fun lastExit(): Map<String, Any?>? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return null
    val last = try {
      manager.getHistoricalProcessExitReasons(context.packageName, 0, 1).firstOrNull()
    } catch (_: Exception) {
      null
    } ?: return null
    return mapOf("reason" to last.reason, "description" to last.description)
  }

  private fun setTimer(id: Int, ms: Long) {
    val run = object : Runnable {
      override fun run() {
        val mine = synchronized(timers) { if (timers[id] === this) timers.remove(id) else null }
        if (mine != null) sendEvent("onTimer", mapOf("id" to id))
      }
    }
    synchronized(timers) { timers.put(id, run) }?.let { main.removeCallbacks(it) }
    main.postDelayed(run, ms)
  }

  private fun clearTimer(id: Int) {
    synchronized(timers) { timers.remove(id) }?.let { main.removeCallbacks(it) }
  }

  private fun clearTimers() {
    synchronized(timers) { timers.values.toList().also { timers.clear() } }.forEach { main.removeCallbacks(it) }
  }

  private fun watchActivity() {
    appContext.currentActivity?.window?.let(volumeKeys::watch)
  }

  private fun inCall(): Boolean = when ((context.getSystemService(Context.AUDIO_SERVICE) as AudioManager).mode) {
    AudioManager.MODE_IN_CALL, AudioManager.MODE_IN_COMMUNICATION, AudioManager.MODE_RINGTONE -> true
    else -> false
  }

  override fun onCommand(type: String, positionMs: Long?) =
    sendEvent("onCommand", mapOf("type" to type, "positionMs" to positionMs?.toDouble()))

  override fun onExtraWindowCreate(window: Window) = volumeKeys.watch(window)
  override fun onExtraWindowDestroy(window: Window) = Unit
}
