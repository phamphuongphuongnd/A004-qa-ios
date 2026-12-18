package com.mandaglobalvn.tvbeam.server

import android.content.ContentProvider
import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.graphics.Point
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import java.io.FileNotFoundException

/**
 * content://<app>.thumbs/photo/<id> and …/video/<id>: the small picture Android 10+ keeps of every photo and film, handed
 * on as the system stores it (a JPEG, nothing decoded here). A grid of 5,000 12 MP photos that decodes the photos
 * themselves leaves its cells empty for seconds on a slow phone (P-03). Not exported: for this app's own pictures only.
 */
class ThumbProvider : ContentProvider() {
  override fun onCreate() = true

  override fun getType(uri: Uri) = "image/jpeg"

  override fun openTypedAssetFile(uri: Uri, mimeTypeFilter: String, opts: Bundle?, signal: CancellationSignal?): AssetFileDescriptor = small(uri, signal)

  override fun openTypedAssetFile(uri: Uri, mimeTypeFilter: String, opts: Bundle?): AssetFileDescriptor = small(uri, null)

  override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor = small(uri, null)

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    val file = small(uri, null)
    if (file.startOffset == 0L) return file.parcelFileDescriptor
    file.close()
    throw FileNotFoundException("$uri: only as an asset file")
  }

  private fun small(uri: Uri, signal: CancellationSignal?): AssetFileDescriptor =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) systemSmall(uri, signal) else throw FileNotFoundException("$uri: no small pictures before Android 10")

  @RequiresApi(Build.VERSION_CODES.Q)
  private fun systemSmall(uri: Uri, signal: CancellationSignal?): AssetFileDescriptor {
    val parts = uri.pathSegments
    val table = when (parts.getOrNull(0)) {
      "photo" -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
      "video" -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
      else -> throw FileNotFoundException(uri.toString())
    }
    val id = parts.getOrNull(1)?.toLongOrNull()?.takeIf { parts.size == 2 } ?: throw FileNotFoundException(uri.toString())
    // With a size, MediaStore answers with the small picture it keeps (and makes it the first time), as loadThumbnail does.
    val size = Bundle().apply { putParcelable(ContentResolver.EXTRA_SIZE, Point(SIDE, SIDE)) }
    val resolver = context?.contentResolver ?: throw FileNotFoundException(uri.toString())
    return resolver.openTypedAssetFileDescriptor(ContentUris.withAppendedId(table, id), "image/*", size, signal) ?: throw FileNotFoundException(uri.toString())
  }

  override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0

  companion object {
    /** px; the system keeps one size and gives that. */
    private const val SIDE = 512

    /** What JS puts `photo/<id>` or `video/<id>` after (src/sources/thumbs.ts); null = the files themselves. */
    fun base(context: Context): String? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) "content://${context.packageName}.thumbs/" else null
  }
}
