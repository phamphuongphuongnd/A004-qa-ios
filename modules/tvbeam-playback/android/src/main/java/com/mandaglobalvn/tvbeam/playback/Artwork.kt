package com.mandaglobalvn.tvbeam.playback

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.Size
import androidx.annotation.RequiresApi
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLConnection
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/** The small picture of the item. Only the last one asked for is delivered; a missing one is no error. */
internal class Artwork {
  private val thread = Executors.newSingleThreadExecutor { r -> Thread(r, "tvbeam-artwork").apply { isDaemon = true } }
  private val main = Handler(Looper.getMainLooper())
  private val last = AtomicInteger()

  fun cancel() {
    last.incrementAndGet()
  }

  /** [done] runs on the main thread; null = no picture. */
  fun load(context: Context, uri: String, done: (Bitmap?) -> Unit) {
    val mine = last.incrementAndGet()
    thread.execute {
      if (last.get() != mine) return@execute
      val bitmap = try {
        read(context, uri)
      } catch (e: Exception) { // any file, from anywhere
        Log.i(TAG, "no artwork: ${e.javaClass.simpleName}")
        null
      } catch (_: OutOfMemoryError) {
        null
      }
      // One that nobody waits for any more is given back now, not when the garbage collector comes (Q3b-01).
      main.post { if (last.get() == mine) done(bitmap) else bitmap?.recycle() }
    }
  }

  private fun read(context: Context, text: String): Bitmap? {
    val uri = Uri.parse(text)
    return when (uri.scheme) {
      "content" -> {
        val resolver = context.contentResolver
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          try {
            return resolver.loadThumbnail(uri, Size(SIDE, SIDE), null)
          } catch (_: IOException) {
            // A provider without thumbnails: read the file itself, if it is a picture.
          }
        }
        // A film or a song from Files is its own "artwork": it must not be read as a picture. Reading 16 MB of a film into
        // the Java heap when casting began ran the app out of memory (Q1-04).
        if (resolver.getType(uri)?.startsWith("image/") != true) return null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return decode(ImageDecoder.createSource(resolver, uri))
        resolver.openInputStream(uri)?.use { decode(it.readAll()) }
      }
      "file" -> {
        val file = File(uri.path ?: return null)
        if (URLConnection.guessContentTypeFromName(file.name)?.startsWith("image/") != true) return null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return decode(ImageDecoder.createSource(file))
        file.inputStream().use { decode(it.readAll()) }
      }
      "http", "https" -> fetch(context, URL(text))
      else -> null // smb://: not worth a login
    }
  }

  /** Album art of a media server: over Wi-Fi, even when the phone prefers mobile data. */
  private fun fetch(context: Context, url: URL): Bitmap? {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    @Suppress("DEPRECATION")
    val home = manager.allNetworks.firstOrNull { network ->
      val can = manager.getNetworkCapabilities(network)
      can != null && (can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
    }
    val http = (home?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
    return try {
      http.connectTimeout = TIMEOUT_MS
      http.readTimeout = TIMEOUT_MS
      if (http.responseCode != 200) null else http.inputStream.use { decode(it.readAll()) }
    } finally {
      http.disconnect()
    }
  }

  private fun InputStream.readAll(): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(64 * 1024)
    while (true) {
      val n = read(buffer)
      if (n < 0) return out.toByteArray()
      if (out.size() + n > MAX_BYTES) throw IOException("too large")
      out.write(buffer, 0, n)
    }
  }

  /** Read from the file as it is decoded, at the small size: no copy of the file in memory. */
  @RequiresApi(Build.VERSION_CODES.P)
  private fun decode(source: ImageDecoder.Source): Bitmap =
    ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
      decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE // it goes to System UI
      val (w, h) = info.size.width to info.size.height
      val long = maxOf(w, h)
      if (long > SIDE) decoder.setTargetSize(maxOf(1, w * SIDE / long), maxOf(1, h * SIDE / long))
    }

  private fun decode(bytes: ByteArray): Bitmap? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return decode(ImageDecoder.createSource(ByteBuffer.wrap(bytes)))
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    options.inJustDecodeBounds = false
    options.inSampleSize = maxOf(1, maxOf(options.outWidth, options.outHeight) / SIDE)
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
  }

  private companion object {
    const val SIDE = 512
    /** Album art of a media server: plenty, and little of the Java heap. */
    const val MAX_BYTES = 8 * 1024 * 1024
    const val TIMEOUT_MS = 5000
  }
}
