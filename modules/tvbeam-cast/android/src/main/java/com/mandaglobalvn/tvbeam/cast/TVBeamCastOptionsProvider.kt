package com.mandaglobalvn.tvbeam.cast

import android.content.Context
import com.google.android.gms.cast.CastMediaControlIntent
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionProvider
import com.google.android.gms.cast.framework.media.CastMediaOptions

/**
 * Google's player, without what the SDK adds by itself: its notification and its media session (modules/tvbeam-playback
 * draws one for every kind of TV), and the session of the last run coming back at start (product.md §3.6).
 * The manifest points here: plugins/withCastOptions.js.
 */
class TVBeamCastOptionsProvider : OptionsProvider {
  override fun getCastOptions(context: Context): CastOptions {
    val media = CastMediaOptions.Builder()
      .setNotificationOptions(null)
      .setMediaSessionEnabled(false)
      .build()
    return CastOptions.Builder()
      .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
      .setCastMediaOptions(media)
      .setResumeSavedSession(false)
      .build()
  }

  override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}
