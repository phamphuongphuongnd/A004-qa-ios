package com.mandaglobalvn.tvbeam.systembars

import android.os.Build
import android.view.Window
import android.view.WindowInsetsController
import androidx.core.view.WindowInsetsControllerCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.interfaces.ExtraWindowEventListener
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Collections
import java.util.WeakHashMap

/**
 * The in-app theme (Settings › Appearance), not the phone's, decides the status bar icons and the navigation bar
 * buttons — on the activity window and on every <Modal> window (Sheet, Dialog).
 *
 * A006 B-12: androidx core's WindowInsetsControllerCompat(window, view) on API 30–34 only flips the legacy
 * SYSTEM_UI_FLAG_LIGHT_* flags. Once anything has called setSystemBarsAppearance on the window
 * (PRIVATE_FLAG_APPEARANCE_CONTROLLED), the system ignores legacy flags, so the bars stayed light on a Galaxy A13
 * (Android 14) with the app in Dark mode. Set the platform appearance directly as well. Check: `adb shell dumpsys window
 * windows` → `apr=` of the app's windows (LIGHT_STATUS_BARS / LIGHT_NAVIGATION_BARS present in Light, absent in Dark).
 */
internal fun Window.applyBarsLight(light: Boolean) {
  WindowInsetsControllerCompat(this, decorView).apply {
    isAppearanceLightStatusBars = light
    isAppearanceLightNavigationBars = light
  }
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
    val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
    insetsController?.setSystemBarsAppearance(if (light) mask else 0, mask)
  }
}

class SystemBarsModule : Module(), ExtraWindowEventListener {
  private val reactContext get() = appContext.reactContext as? ReactApplicationContext

  override fun definition() = ModuleDefinition {
    Name("MetalfindSystemBars")

    OnCreate {
      reactContext?.addExtraWindowEventListener(this@SystemBarsModule)
    }

    OnDestroy {
      reactContext?.removeExtraWindowEventListener(this@SystemBarsModule)
    }

    AsyncFunction("setBarsLight") { light: Boolean ->
      lastLight = light
      appContext.currentActivity?.window?.applyBarsLight(light)
      extraWindows.forEach { it.applyBarsLight(light) }
      return@AsyncFunction
    }.runOnQueue(Queues.MAIN)
  }

  // <Modal> windows get the phone's light/dark from React Native's edge-to-edge setup; re-apply the app's choice after.
  override fun onExtraWindowCreate(window: Window) {
    extraWindows.add(window)
    val light = lastLight ?: return
    window.applyBarsLight(light)
    window.decorView.post { window.applyBarsLight(light) }
  }

  override fun onExtraWindowDestroy(window: Window) {
    extraWindows.remove(window)
  }

  companion object {
    private var lastLight: Boolean? = null
    private val extraWindows = Collections.newSetFromMap<Window>(WeakHashMap())
  }
}
