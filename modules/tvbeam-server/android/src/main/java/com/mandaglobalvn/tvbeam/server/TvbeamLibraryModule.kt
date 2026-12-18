package com.mandaglobalvn.tvbeam.server

import android.content.Context
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class LibraryQuery : Record {
  @Field val kind: String = "photo"
  @Field val sort: String = "newest"
  /** folder · artist · album */
  @Field val by: String? = null
  @Field val group: String? = null
  @Field val search: String? = null
  @Field val offset: Int = 0
  @Field val limit: Int = 60
}

/** The phone's photos, videos and music, files from the system's picker, and "Share to TVBeam" (src/sources). */
class TvbeamLibraryModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private var opened: PhoneLibrary? = null
  private val library: PhoneLibrary
    @Synchronized get() = opened ?: PhoneLibrary(context.applicationContext).also { opened = it }
  @Volatile private var share: Intent? = null

  override fun definition() = ModuleDefinition {
    Name("TvbeamLibrary")
    Events("onShare")

    AsyncFunction("list") Coroutine { q: LibraryQuery ->
      withContext(Dispatchers.IO) {
        val kind = kind(q.kind)
        val rows = library.index(kind, q.offset == 0)
          .list(LibrarySort.valueOf(q.sort.uppercase()), q.by?.let(::grouping), q.group, q.search)
        val from = q.offset.coerceIn(0, rows.size)
        mapOf(
          "total" to rows.size,
          "durationMs" to if (q.offset == 0) rows.sumOf { it.durationMs }.toDouble() else null,
          "items" to rows.subList(from, minOf(from + q.limit.coerceIn(0, 5000), rows.size)).map { library.describe(kind, it) },
        )
      }
    }

    AsyncFunction("groups") Coroutine { kindName: String, by: String, search: String? ->
      withContext(Dispatchers.IO) {
        val kind = kind(kindName)
        library.index(kind, true).groups(grouping(by), search).map {
          mapOf(
            "id" to it.id, "name" to it.name, "detail" to it.detail, "count" to it.count, "newest" to it.newest.toDouble(),
            "coverUri" to library.describe(kind, it.cover)["thumbUri"],
          )
        }
      }
    }

    Function("refresh") { opened?.refresh() }
    Function("thumbBase") { ThumbProvider.base(context) }

    /** Picked files: name, size, and whether they still open after a restart. */
    AsyncFunction("describe") Coroutine { uris: List<String> ->
      withContext(Dispatchers.IO) { uris.map { SharedFiles.describe(context, Uri.parse(it), uris.size <= 50) } }
    }

    /** `yes` · `gone` · `unknown`, without opening the file (see SharedFiles.exists). */
    AsyncFunction("exists") Coroutine { uri: String ->
      withContext(Dispatchers.IO) { SharedFiles.exists(context, Uri.parse(uri)) }
    }

    AsyncFunction("release") Coroutine { uri: String ->
      withContext(Dispatchers.IO) {
        try {
          context.contentResolver.releasePersistableUriPermission(Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
          // was not kept
        }
      }
    }

    /** The share that opened the app or came while it ran; empty when there is none. Each is given once. */
    AsyncFunction("takeShare") Coroutine { ->
      withContext(Dispatchers.IO) {
        val intent = share ?: appContext.currentActivity?.intent
        share = null
        if (!SharedFiles.isShare(intent)) emptyList()
        else {
          val uris = SharedFiles.take(context, intent!!)
          uris.map { SharedFiles.describe(context, it, uris.size <= 50) }
        }
      }
    }

    OnNewIntent { intent ->
      if (SharedFiles.isShare(intent)) {
        share = intent
        sendEvent("onShare", emptyMap<String, Any>())
      }
    }

    OnDestroy { opened?.close() }
  }

  private fun kind(name: String) = LibraryKind.valueOf(name.uppercase())
  private fun grouping(name: String) = LibraryGrouping.valueOf(name.uppercase())
}
