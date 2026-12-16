package com.mandaglobalvn.tvbeam.server

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * Found by Expo's autolinking through its name. Android may end the app in the background and later build the screen again
 * from the intent it was first opened with: without this, a share already handed out would come in once more, hours later.
 */
class ServerPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> = listOf(
    object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) = application.registerActivityLifecycleCallbacks(ShareMemory)
    },
  )
}

private object ShareMemory : Application.ActivityLifecycleCallbacks {
  private const val KEY = "com.mandaglobalvn.tvbeam.shareTaken"

  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {
    if (!SharedFiles.isTaken(activity.intent)) return
    outState.putBoolean(KEY, true)
    if (OLD) prefs(activity).edit().putString(KEY, keyOf(activity)).apply()
  }

  /** Android 10 and later. MainActivity.onCreate drops the saved state (`super.onCreate(null)`), so it is read before that. */
  override fun onActivityPreCreated(activity: Activity, savedInstanceState: Bundle?) {
    if (savedInstanceState?.getBoolean(KEY) == true) SharedFiles.markTaken(activity.intent)
  }

  /**
   * Android 7–9 have no such moment: the share is remembered in the app's settings until the user closes the screen. The same
   * files shared again on purpose come through onNewIntent or in a new task, and are taken.
   */
  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
    if (OLD && SharedFiles.isShare(activity.intent) && prefs(activity).getString(KEY, null) == keyOf(activity)) SharedFiles.markTaken(activity.intent)
  }
  override fun onActivityDestroyed(activity: Activity) {
    if (OLD && activity.isFinishing && SharedFiles.isTaken(activity.intent)) prefs(activity).edit().remove(KEY).apply()
  }

  private val OLD = Build.VERSION.SDK_INT < 29
  private fun prefs(activity: Activity) = activity.getSharedPreferences("tvbeam.share", Context.MODE_PRIVATE)
  private fun keyOf(activity: Activity) = shareKey(
    Settings.Global.getInt(activity.contentResolver, Settings.Global.BOOT_COUNT, 0), activity.taskId,
    SharedFiles.links(activity.intent).map { it.toString() },
  )

  override fun onActivityStarted(activity: Activity) = Unit
  override fun onActivityResumed(activity: Activity) = Unit
  override fun onActivityPaused(activity: Activity) = Unit
  override fun onActivityStopped(activity: Activity) = Unit
}
