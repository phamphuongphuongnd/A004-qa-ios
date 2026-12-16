package com.mandaglobalvn.tvbeam.playback

import android.content.Context
import android.media.AudioManager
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

  override fun definition() = ModuleDefinition {
    Name("TvbeamPlayback")
    Events("onCommand", "onVolumeKey")

    OnCreate { reactContext?.addExtraWindowEventListener(this@TvbeamPlaybackModule) }
    OnDestroy {
      reactContext?.removeExtraWindowEventListener(this@TvbeamPlaybackModule)
      volumeKeys.active = false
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

    Function("setVolumeKeys") { on: Boolean ->
      volumeKeys.active = on
      if (on) main.post(::watchActivity)
    }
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
