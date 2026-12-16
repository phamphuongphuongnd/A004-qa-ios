package com.mandaglobalvn.tvbeam.server

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.concurrent.thread

class PublishedFile : Record {
  @Field val id: String = ""
  @Field val mime: String = ""
  @Field val uri: String? = null
  @Field val sizeBytes: Double? = null
  @Field val text: String? = null
  @Field val headers: Map<String, String> = emptyMap()
}

/** Thin: the server itself is LanHttpServer; URLs, the token and who listens are in src/server. */
class TvbeamServerModule : Module(), LanHttpServer.Listener {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  @Volatile private var server: LanHttpServer? = null

  override fun definition() = ModuleDefinition {
    Name("TvbeamServer")
    Events("onFetch", "onPage", "onPort")

    OnCreate { registerAndroidSources(context) }

    Function("lanIp") { LanAddress.find(context)?.hostAddress }

    /** null = no LAN address. src/server never calls this while a server is running. */
    AsyncFunction("start") Coroutine { token: String ->
      withContext(Dispatchers.IO) {
        server?.stop()
        val address = LanAddress.find(context)
        val started = address?.let { LanHttpServer(it, token, this@TvbeamServerModule) }
        server = started
        started?.let { mapOf("ip" to it.address.hostAddress, "port" to it.port) }
      }
    }

    /** The port TVs can connect to now, opened again if the system had closed it; null = no server, or no way to open it. */
    AsyncFunction("check") Coroutine { ->
      withContext(Dispatchers.IO) { server?.takeIf { it.ensureListening() }?.port }
    }

    AsyncFunction("stop") Coroutine { ->
      withContext(Dispatchers.IO) {
        val s = server
        server = null
        s?.stop() ?: true
      }
    }

    Function("publish") { file: PublishedFile ->
      server?.publish(
        Published(file.id, file.mime, file.uri, file.sizeBytes?.toLong() ?: -1, file.text?.toByteArray(), file.headers),
      )
    }
    Function("unpublish") { id: String -> server?.unpublish(id) }

    Function("openPage") { id: Int, code: String, html: String, busyHtml: String? -> server?.openPage(id, code, html, busyHtml) }
    Function("sendToPage") { json: String -> server?.sendToPage(json) }
    Function("closePage") { server?.closePage() }

    OnDestroy {
      val s = server
      server = null
      if (s != null) thread(name = "tvbeam-stop") { s.stop() }
    }
  }

  override fun onFetch(id: String, bytesSent: Long, done: Boolean) =
    sendEvent("onFetch", mapOf("id" to id, "bytesSent" to bytesSent.toDouble(), "done" to done))

  override fun onPageOpen(page: Int, ip: String) = sendEvent("onPage", mapOf("page" to page, "type" to "open", "ip" to ip))
  override fun onPageMessage(page: Int, json: String) = sendEvent("onPage", mapOf("page" to page, "type" to "message", "json" to json))
  override fun onPageClose(page: Int) = sendEvent("onPage", mapOf("page" to page, "type" to "close"))
  override fun onPortChange(port: Int) = sendEvent("onPort", mapOf("port" to port))
}
