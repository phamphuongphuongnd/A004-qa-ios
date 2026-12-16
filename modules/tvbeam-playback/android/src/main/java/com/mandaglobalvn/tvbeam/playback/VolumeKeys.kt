package com.mandaglobalvn.tvbeam.playback

import android.os.Build
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.Menu
import android.view.Window
import androidx.annotation.RequiresApi
import java.util.Collections
import java.util.WeakHashMap

/**
 * The phone's volume buttons change the TV's volume while TVBeam is open and casts (product.md §3.8). Every window of
 * the app (the activity, each <Modal>) gets a filter once, which lets everything through until [active].
 */
internal class VolumeKeys(
  /** During a phone call the buttons belong to the call. */
  private val inCall: () -> Boolean,
  private val onStep: (Int) -> Unit,
) {
  @Volatile var active = false
  private val windows = Collections.newSetFromMap<Window>(WeakHashMap())
  private var lastStepAt = 0L
  /** We took the press, so the release is ours too. */
  private var pressed = false

  fun watch(window: Window) {
    val inner = window.callback ?: return
    if (windows.add(window)) window.callback = Filter(inner)
  }

  private fun take(event: KeyEvent): Boolean {
    val step = when (event.keyCode) {
      KeyEvent.KEYCODE_VOLUME_UP -> 1
      KeyEvent.KEYCODE_VOLUME_DOWN -> -1
      else -> return false
    }
    if (event.action == KeyEvent.ACTION_UP) return pressed.also { pressed = false }
    if (!active || event.action != KeyEvent.ACTION_DOWN || inCall()) return false
    pressed = true
    // Held: the system repeats about 20 times a second, too fast for a TV at 5 % a step.
    if (event.repeatCount > 0 && event.eventTime - lastStepAt < REPEAT_MS) return true
    lastStepAt = event.eventTime
    onStep(step)
    return true
  }

  /** Kotlin's `by` leaves out the default methods of a Java interface: those two are passed on by hand. */
  private inner class Filter(private val inner: Window.Callback) : Window.Callback by inner {
    override fun dispatchKeyEvent(event: KeyEvent): Boolean = take(event) || inner.dispatchKeyEvent(event)

    override fun onProvideKeyboardShortcuts(data: List<KeyboardShortcutGroup>?, menu: Menu?, deviceId: Int) =
      inner.onProvideKeyboardShortcuts(data, menu, deviceId)

    @RequiresApi(Build.VERSION_CODES.O)
    override fun onPointerCaptureChanged(hasCapture: Boolean) = inner.onPointerCaptureChanged(hasCapture)
  }

  private companion object {
    const val REPEAT_MS = 120L
  }
}
