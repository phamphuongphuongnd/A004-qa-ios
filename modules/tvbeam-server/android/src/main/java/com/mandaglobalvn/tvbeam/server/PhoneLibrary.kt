package com.mandaglobalvn.tvbeam.server

import android.content.ContentUris
import android.content.Context
import android.database.ContentObserver
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import java.io.File

internal enum class LibraryKind(val table: Uri) {
  PHOTO(MediaStore.Images.Media.EXTERNAL_CONTENT_URI),
  VIDEO(MediaStore.Video.Media.EXTERNAL_CONTENT_URI),
  AUDIO(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI),
}

/** MediaStore → LibraryIndex, read again only when something on the phone changed. Without permission: an empty list. */
internal class PhoneLibrary(private val context: Context) {
  /** `print`: which files, to tell cheaply whether a new look is needed. */
  private class Loaded(val index: LibraryIndex, val print: Long?, val at: Long)

  private val loaded = HashMap<LibraryKind, Loaded>()
  private val observer = object : ContentObserver(null) {
    override fun onChange(selfChange: Boolean) = refresh()
  }

  init {
    for (kind in LibraryKind.entries) context.contentResolver.registerContentObserver(kind.table, true, observer)
  }

  @Synchronized fun refresh() = loaded.clear()

  fun close() = context.contentResolver.unregisterContentObserver(observer)

  /**
   * `fresh` = the first page of a list: may notice what no observer tells, such as photos the user just allowed in the
   * system's picker. That look reads only the ids and dates: all columns of 5,000 photos again each time an album opens
   * cost most of a second on a slow phone (P-01). Later pages stay on the same rows.
   */
  @Synchronized fun index(kind: LibraryKind, fresh: Boolean): LibraryIndex {
    val known = loaded[kind]
    val now = SystemClock.elapsedRealtime()
    if (known != null && !(fresh && now - known.at > REFRESH_MS)) return known.index
    if (known?.print != null && known.print == print(kind)) {
      loaded[kind] = Loaded(known.index, known.print, now)
      return known.index
    }
    val got = try {
      context.contentResolver.query(kind.table, columns(kind), selection(kind), null, null)?.use { read(kind, it) }
    } catch (_: SecurityException) {
      return LibraryIndex(emptyList()) // Android 7–9 without permission; not remembered, the user may allow it any moment
    }
    return LibraryIndex(got?.first ?: emptyList()).also { loaded[kind] = Loaded(it, got?.second, now) }
  }

  /** Of what the phone lists now; null = could not be read. */
  private fun print(kind: LibraryKind): Long? = try {
    context.contentResolver.query(kind.table, arrayOf("_id", "date_modified"), selection(kind), null, null)?.use { c ->
      var print = c.count.toLong()
      while (c.moveToNext()) print = mix(print, c.getLong(0), c.getLong(1))
      print
    }
  } catch (_: SecurityException) {
    null
  }

  private fun mix(print: Long, id: Long, modified: Long) = print * 31 + id * 1_000_003 + modified

  private fun columns(kind: LibraryKind): Array<String> {
    val all = mutableListOf("_id", "_display_name", "mime_type", "_size", "date_modified")
    val modern = Build.VERSION.SDK_INT >= 29
    if (kind != LibraryKind.AUDIO || modern) all += listOf("bucket_id", "bucket_display_name", "datetaken") else all += "_data"
    if (kind != LibraryKind.AUDIO) all += listOf("width", "height")
    if (kind != LibraryKind.PHOTO) all += "duration"
    if (kind == LibraryKind.AUDIO) all += listOf("title", "artist", "album", "album_id")
    if (modern) all += "is_drm"
    return all.toTypedArray()
  }

  /** Not ringtones, alarms or message sounds. */
  private fun selection(kind: LibraryKind) = when {
    kind != LibraryKind.AUDIO -> null
    Build.VERSION.SDK_INT >= 29 -> "is_music != 0 OR is_podcast != 0 OR is_audiobook != 0"
    else -> "is_music != 0 OR is_podcast != 0"
  }

  /** The rows, and the [print] of every file the query gave (also those left out). */
  private fun read(kind: LibraryKind, c: Cursor): Pair<List<LibraryRow>, Long> {
    val at = c.columnNames.withIndex().associate { it.value to it.index }
    fun text(name: String) = at[name]?.let { c.getString(it) }
    fun number(name: String) = at[name]?.let { c.getLong(it) } ?: 0L
    fun known(name: String) = text(name)?.takeIf { it.isNotBlank() && it != MediaStore.UNKNOWN_STRING }
    val rows = ArrayList<LibraryRow>(c.count)
    var print = c.count.toLong()
    while (c.moveToNext()) {
      print = mix(print, number("_id"), number("date_modified"))
      val parent = text("_data")?.let { File(it).parentFile }
      val taken = number("datetaken")
      val folderId = text("bucket_id") ?: parent?.path ?: ""
      rows += LibraryRow(
        id = number("_id"),
        name = text("_display_name") ?: continue,
        mime = text("mime_type"),
        size = number("_size"),
        date = if (taken > 0) taken else number("date_modified") * 1000,
        folderId = folderId,
        folder = if (folderId in ROOT) "" else text("bucket_display_name") ?: parent?.name ?: "",
        durationMs = number("duration"),
        width = number("width").toInt(),
        height = number("height").toInt(),
        title = known("title"),
        artist = known("artist"),
        // A song without tags gets its folder as the album: again "0" outside every folder.
        album = known("album")?.takeIf { it != ROOT_NAME || folderId !in ROOT },
        albumId = text("album_id"),
        locked = number("is_drm") != 0L,
      )
    }
    return rows to print
  }

  fun describe(kind: LibraryKind, row: LibraryRow): Map<String, Any?> {
    val uri = ContentUris.withAppendedId(kind.table, row.id).toString()
    return mapOf(
      "id" to row.id.toString(),
      "uri" to uri,
      "name" to row.name,
      "title" to row.title,
      "mime" to row.mime,
      "sizeBytes" to row.size.toDouble(),
      "date" to row.date.toDouble(),
      "folder" to row.folder,
      "durationMs" to row.durationMs.toDouble(),
      "width" to row.width,
      "height" to row.height,
      "artist" to row.artist,
      "album" to row.album,
      "thumbUri" to if (kind == LibraryKind.AUDIO) row.albumId?.let { "content://media/external/audio/albumart/$it" } else uri,
      "locked" to row.locked,
    )
  }

  private companion object {
    const val REFRESH_MS = 10_000L

    /** Files outside every folder: Android 7–9 call that folder "0" (/storage/emulated/0), later ones give it no name. */
    @Suppress("DEPRECATION")
    val ROOT = Environment.getExternalStorageDirectory().path.let { setOf(it, it.lowercase().hashCode().toString()) }
    @Suppress("DEPRECATION")
    val ROOT_NAME: String = Environment.getExternalStorageDirectory().name
  }
}
