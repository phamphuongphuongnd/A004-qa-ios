package com.mandaglobalvn.tvbeam.cast

import android.os.Handler
import android.os.Looper
import com.google.android.gms.cast.MediaError
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManagerListener
import com.google.android.gms.cast.framework.media.RemoteMediaClient
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Why the TV could not play a file (src/targets/cast/nativeSdk.ts): react-native-google-cast only says "failed". */
class TVBeamCastModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var cast: CastContext? = null

  override fun definition() = ModuleDefinition {
    Name("TVBeamCast")
    Events("onMediaError")

    OnStartObserving { main.post { attach() } }
    OnStopObserving { main.post { detach() } }
    OnDestroy { main.post { detach() } }
  }

  private val errors = object : RemoteMediaClient.Callback() {
    override fun onMediaError(error: MediaError) {
      sendEvent("onMediaError", mapOf("type" to error.type, "reason" to error.reason, "code" to error.detailedErrorCode))
    }
  }

  private fun attach() {
    val context = appContext.reactContext ?: return
    if (cast != null || GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) != ConnectionResult.SUCCESS) return
    val started = try {
      CastContext.getSharedInstance(context)
    } catch (e: RuntimeException) {
      return // Cast's part of Play services is missing: availability() says so
    }
    cast = started
    started.sessionManager.addSessionManagerListener(sessions, CastSession::class.java)
    started.sessionManager.currentCastSession?.let(::listen)
  }

  private fun detach() {
    val started = cast ?: return
    cast = null
    started.sessionManager.removeSessionManagerListener(sessions, CastSession::class.java)
    started.sessionManager.currentCastSession?.remoteMediaClient?.unregisterCallback(errors)
  }

  private fun listen(session: CastSession) {
    val client = session.remoteMediaClient ?: return
    client.unregisterCallback(errors)
    client.registerCallback(errors)
  }

  private val sessions = object : SessionManagerListener<CastSession> {
    override fun onSessionStarted(session: CastSession, id: String) = listen(session)
    override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) = listen(session)
    override fun onSessionEnding(session: CastSession) {
      session.remoteMediaClient?.unregisterCallback(errors)
    }
    override fun onSessionStarting(session: CastSession) {}
    override fun onSessionStartFailed(session: CastSession, error: Int) {}
    override fun onSessionEnded(session: CastSession, error: Int) {}
    override fun onSessionResuming(session: CastSession, id: String) {}
    override fun onSessionResumeFailed(session: CastSession, error: Int) {}
    override fun onSessionSuspended(session: CastSession, reason: Int) {}
  }
}
