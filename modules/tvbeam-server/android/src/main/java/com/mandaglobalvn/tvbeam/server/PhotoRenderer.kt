package com.mandaglobalvn.tvbeam.server

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.util.Size
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Any photo Android can open (HEIC, RAW with a preview, PNG, the first picture of a GIF, 100-megapixel JPEG) → a plain
 * upright JPEG that fits the TV. Decoded at about the final size, so even huge photos need only a few MB of memory.
 * The original is only read.
 */
internal object PhotoRenderer {
  private const val QUALITY = 90

  /** `turn` = the user's extra rotation, clockwise. Returns the size of the JPEG. */
  fun render(context: Context, uri: String, boxWidth: Int, boxHeight: Int, turn: Int, target: File): Size {
    val upright = if (Build.VERSION.SDK_INT >= 28) decode(context, uri, boxWidth, boxHeight, turn) else decodeOld(uri, boxWidth, boxHeight, turn)
    // See-through pictures on white: JPEG has no transparency and would make it black.
    val flat = if (upright.hasAlpha()) {
      Bitmap.createBitmap(upright.width, upright.height, Bitmap.Config.ARGB_8888).also {
        Canvas(it).apply { drawColor(Color.WHITE); drawBitmap(upright, 0f, 0f, null) }
        upright.recycle()
      }
    } else upright
    target.parentFile?.mkdirs()
    val part = File(target.path + ".part")
    try {
      part.outputStream().use { if (!flat.compress(Bitmap.CompressFormat.JPEG, QUALITY, it)) throw IOException("JPEG failed") }
      if (!part.renameTo(target)) throw IOException("Cannot write ${target.name}")
      return Size(flat.width, flat.height)
    } finally {
      part.delete()
      flat.recycle()
    }
  }

  /** ImageDecoder turns the picture by its EXIF itself; the size it reports is already upright. */
  @androidx.annotation.RequiresApi(28)
  private fun decode(context: Context, uri: String, boxWidth: Int, boxHeight: Int, turn: Int): Bitmap {
    val parsed = Uri.parse(uri)
    val source = when (parsed.scheme) {
      "content" -> ImageDecoder.createSource(context.contentResolver, parsed)
      "file" -> ImageDecoder.createSource(File(parsed.path ?: throw FileNotFoundException(uri)))
      else -> ImageDecoder.createSource(ByteBuffer.wrap(readAll(uri)))
    }
    val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
      val (w, h) = fit(info.size.width, info.size.height, boxWidth, boxHeight, turn)
      decoder.setTargetSize(w, h)
      decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
      decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB)) // TVs do not know Display P3
      decoder.setOnPartialImageListener { true } // half a photo is better than none
    }
    return turned(bitmap, turn.toFloat(), false)
  }

  /** Android 7–8. No HEIC there at all. */
  private fun decodeOld(uri: String, boxWidth: Int, boxHeight: Int, turn: Int): Bitmap {
    val bytes = readAll(uri)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0) throw IOException("Not a picture")
    @Suppress("DEPRECATION")
    val exif = try {
      ExifInterface(bytes.inputStream()).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
    } catch (_: IOException) {
      1
    }
    // For the mirrored four: mirror first, then turn.
    val degrees = when (exif) { 3, 4 -> 180; 6, 7 -> 90; 5, 8 -> 270; else -> 0 }
    val mirrored = exif == 2 || exif == 4 || exif == 5 || exif == 7
    val (w, h) = fit(bounds.outWidth, bounds.outHeight, boxWidth, boxHeight, degrees + turn)
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= w && bounds.outHeight / (sample * 2) >= h) sample *= 2
    val rough = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw IOException("Not a picture")
    val sized = if (rough.width == w && rough.height == h) rough else Bitmap.createScaledBitmap(rough, w, h, true).also { rough.recycle() }
    return turned(turned(sized, degrees.toFloat(), mirrored), turn.toFloat(), false)
  }

  /** Size before the remaining turn, so that it fits after it. */
  private fun fit(width: Int, height: Int, boxWidth: Int, boxHeight: Int, turn: Int): Pair<Int, Int> {
    val side = turn % 180 != 0
    val scale = min(1.0, min(boxWidth.toDouble() / (if (side) height else width), boxHeight.toDouble() / (if (side) width else height)))
    return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
  }

  private fun turned(bitmap: Bitmap, degrees: Float, mirrored: Boolean): Bitmap {
    if (degrees % 360 == 0f && !mirrored) return bitmap
    val matrix = Matrix().apply {
      if (mirrored) postScale(-1f, 1f)
      postRotate(degrees)
    }
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true).also { bitmap.recycle() }
  }

  /** Photos of a media server or a network folder: whole, they are a few MB. */
  private fun readAll(uri: String): ByteArray = ByteSources.open(uri).use { source ->
    if (source.size > MAX_PHOTO) throw IOException("Photo too large")
    val out = java.io.ByteArrayOutputStream(if (source.size > 0) source.size.toInt() else 1 shl 20)
    val buffer = ByteArray(128 * 1024)
    while (true) {
      val n = source.read(out.size().toLong(), buffer, 0, buffer.size)
      if (n < 0) break
      out.write(buffer, 0, n)
      if (out.size() > MAX_PHOTO) throw IOException("Photo too large")
    }
    out.toByteArray()
  }

  private const val MAX_PHOTO = 200L * 1024 * 1024
}
