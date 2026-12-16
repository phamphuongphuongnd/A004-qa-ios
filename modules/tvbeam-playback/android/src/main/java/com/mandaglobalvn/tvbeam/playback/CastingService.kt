package com.mandaglobalvn.tvbeam.playback

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log

internal const val TAG = "TvbeamPlayback"

/** Keeps the app's process in the foreground while casting (product.md §3.8). The rest is in [Casting]. */
class CastingService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    Casting.onServiceStarted(this)
    intent?.action?.let { Casting.onNotificationButton(it) }
    return START_NOT_STICKY // killed with the app: the queue lives in JS, there is nothing to come back to
  }

  override fun onDestroy() {
    Casting.onServiceGone(this)
    super.onDestroy()
  }

  /** The system took the foreground state away. Not known before Android 10, which never does. */
  val isDemoted: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && foregroundServiceType == 0

  /** false = not allowed now: the app is in the background. */
  fun promote(notification: Notification): Boolean = try {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, TYPES)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    true
  } catch (e: Exception) { // ForegroundServiceStartNotAllowedException (Android 12+), SecurityException
    Log.w(TAG, "not in the foreground: $e")
    false
  }

  fun leave() {
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  companion object {
    const val NOTIFICATION_ID = 4004

    /**
     * Both types, never mediaPlayback alone: Android drops a paused mediaPlayback service from the foreground after
     * 10 minutes (MediaSessionRecord.TEMP_USER_ENGAGED_TIMEOUT_MS) and then the phone loses the TV. Any second type
     * skips that rule; connectedDevice is what this is — serving files to a device over Wi-Fi (manifest + app.json).
     */
    private val TYPES = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or
      ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE

    /**
     * startService, not startForegroundService: that one kills the app when startForeground is refused, or when "Stop"
     * comes first. Both need the app to be open anyway. false = not allowed now.
     */
    fun start(context: Context): Boolean = try {
      context.startService(Intent(context, CastingService::class.java)) != null
    } catch (e: Exception) { // BackgroundServiceStartNotAllowedException, an IllegalStateException
      Log.w(TAG, "service not started: $e")
      false
    }
  }
}
