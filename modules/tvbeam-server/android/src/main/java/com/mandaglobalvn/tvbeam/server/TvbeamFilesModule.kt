package com.mandaglobalvn.tvbeam.server

import android.content.Context
import android.net.Uri
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileNotFoundException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

internal class FileGoneException(uri: String) : CodedException("ERR_FILE_GONE", "Cannot open $uri", null)
internal class FileReadException(cause: Throwable) : CodedException("ERR_FILE_READ", cause.message ?: "Read failed", cause)

/** Reads any item's file for src/media: random access (format probe, EXIF, subtitles) and TV-sized photos. */
class TvbeamFilesModule : Module() {
  private class Reader(val source: ByteSource) {
    /** A source serves one read at a time; JS may ask for several. */
    val lock = Any()
  }

  private val readers = ConcurrentHashMap<Int, Reader>()
  private val lastId = AtomicInteger()
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("TvbeamFiles")

    AsyncFunction("open") Coroutine { uri: String ->
      withContext(Dispatchers.IO) {
        val source = coded(uri) { ByteSources.open(uri) }
        val id = lastId.incrementAndGet()
        readers[id] = Reader(source)
        mapOf("id" to id, "size" to source.size.toDouble())
      }
    }

    /** Fewer bytes than asked = the end of the file. */
    AsyncFunction("read") Coroutine { id: Int, position: Double, length: Int ->
      withContext(Dispatchers.IO) {
        val reader = readers[id] ?: throw FileReadException(IllegalStateException("closed"))
        coded("") { synchronized(reader.lock) { readFully(reader.source, position.toLong(), length) } }
      }
    }

    AsyncFunction("close") Coroutine { id: Int ->
      withContext(Dispatchers.IO) { readers.remove(id)?.source?.closeQuietly() }
    }

    /** Writes `<cache>/tv-photos/<name>.jpg`; src/media/photo.ts decides the name and deletes old ones. */
    AsyncFunction("renderPhoto") Coroutine { uri: String, name: String, width: Int, height: Int, turn: Int ->
      withContext(Dispatchers.IO) {
        val target = File(File(context.cacheDir, "tv-photos"), "$name.jpg")
        val size = coded(uri) { PhotoRenderer.render(context, uri, width, height, turn, target) }
        mapOf("uri" to Uri.fromFile(target).toString(), "width" to size.width, "height" to size.height)
      }
    }

    OnDestroy {
      readers.values.forEach { it.source.closeQuietly() }
      readers.clear()
    }
  }

  /** The two things the app tells apart: the file is gone (E-08), or it cannot be read now (E-07). */
  private inline fun <T> coded(uri: String, work: () -> T): T = try {
    work()
  } catch (_: FileNotFoundException) {
    throw FileGoneException(uri)
  } catch (_: SecurityException) {
    throw FileGoneException(uri)
  } catch (e: Exception) {
    throw FileReadException(e)
  } catch (e: OutOfMemoryError) {
    throw FileReadException(e)
  }

  private fun readFully(source: ByteSource, position: Long, length: Int): ByteArray {
    val buffer = ByteArray(length)
    var got = 0
    while (got < length) {
      val n = source.read(position + got, buffer, got, length - got)
      if (n < 0) break
      got += n
    }
    return if (got == length) buffer else buffer.copyOf(got)
  }
}
