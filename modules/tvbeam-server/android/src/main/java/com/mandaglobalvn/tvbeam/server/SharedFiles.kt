package com.mandaglobalvn.tvbeam.server

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Parcelable
import android.provider.OpenableColumns
import androidx.core.content.IntentCompat
import java.io.FileNotFoundException

/** "Share to TVBeam" and files picked in the system's picker: what the links point at. Nothing is copied. */
internal object SharedFiles {
  private const val TAKEN = "com.mandaglobalvn.tvbeam.SHARE_TAKEN"
  private const val MOST = 5000

  fun isShare(intent: Intent?) = intent != null &&
    (intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE) &&
    !isTaken(intent) &&
    // Opened again from the list of recent apps: Android hands over the old share once more.
    intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0

  fun isTaken(intent: Intent?) = intent?.getBooleanExtra(TAKEN, false) == true
  fun markTaken(intent: Intent?) {
    intent?.putExtra(TAKEN, true)
  }

  /** Each share is handed out once, also when the screen is built again later (ServerPackage.kt). */
  fun take(context: Context, intent: Intent): List<Uri> {
    markTaken(intent)
    return links(intent).filter { isForeign(context, it) }.distinct().take(MOST)
  }

  fun links(intent: Intent): List<Uri> = if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
    IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Parcelable::class.java).orEmpty().filterIsInstance<Uri>()
  } else {
    listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Parcelable::class.java) as? Uri)
  }

  /** Any app can send us a link. One to our own files would put the app's database on the network. */
  private fun isForeign(context: Context, uri: Uri): Boolean {
    val authority = uri.authority?.substringAfterLast('@') ?: return false
    return uri.scheme == ContentResolver.SCHEME_CONTENT && authority != context.packageName && !authority.startsWith("${context.packageName}.")
  }

  /** Keeps the right to read after a restart. False: the app that shared it does not allow that. */
  fun keep(context: Context, uri: Uri): Boolean = try {
    context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    true
  } catch (_: SecurityException) {
    false
  }

  /**
   * Does the owner of this file still know it? Asks the provider for a name and nothing else, so a Google Drive file is
   * not downloaded just to look (`ByteSources.open` would). `unknown` = cannot be told cheaply, or the provider did not
   * answer: it is drawn like any other file.
   */
  fun exists(context: Context, uri: Uri): String {
    if (uri.scheme != ContentResolver.SCHEME_CONTENT) return "unknown"
    return try {
      val cursor = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null) ?: return "unknown"
      cursor.use { if (it.moveToFirst()) "yes" else "gone" }
    } catch (_: SecurityException) {
      "gone" // the right to read it was taken back (E-08)
    } catch (_: FileNotFoundException) {
      "gone"
    } catch (_: Exception) {
      "unknown"
    }
  }

  fun describe(context: Context, uri: Uri, details: Boolean): Map<String, Any?> {
    val resolver = context.contentResolver
    val facts = HashMap<String, Any?>()
    facts["uri"] = uri.toString()
    facts["kept"] = keep(context, uri)
    try {
      facts["mime"] = resolver.getType(uri)
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          facts["name"] = c.getString(0)
          if (!c.isNull(1)) facts["sizeBytes"] = c.getLong(1).toDouble()
        }
      }
    } catch (_: Exception) {
      // A provider that answers no questions may still open the file.
    }
    val mime = facts["mime"] as? String ?: ""
    if (details && (mime.startsWith("video/") || mime.startsWith("audio/"))) addMetadata(context, uri, facts)
    return facts
  }

  private fun addMetadata(context: Context, uri: Uri, facts: HashMap<String, Any?>) {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(context, uri)
      fun fact(key: Int) = retriever.extractMetadata(key)?.trim()?.takeIf { it.isNotEmpty() }
      facts["durationMs"] = fact(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull()
      facts["title"] = fact(MediaMetadataRetriever.METADATA_KEY_TITLE)
      facts["artist"] = fact(MediaMetadataRetriever.METADATA_KEY_ARTIST)
      facts["album"] = fact(MediaMetadataRetriever.METADATA_KEY_ALBUM)
    } catch (_: Exception) {
      // AVI, WMV…: the phone cannot read them either. The format probe says so later.
    } finally {
      if (Build.VERSION.SDK_INT >= 29) retriever.close() else retriever.release()
    }
  }
}
