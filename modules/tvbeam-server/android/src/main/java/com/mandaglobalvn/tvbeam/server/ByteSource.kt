package com.mandaglobalvn.tvbeam.server

import java.io.Closeable
import java.io.FileNotFoundException
import java.util.concurrent.ConcurrentHashMap

/**
 * A file read at any position. One instance belongs to one request, so it is never used by two threads at once;
 * `close()` may come from another thread (Stop casting) and must make a blocked `read` fail.
 */
interface ByteSource : Closeable {
  /** Total bytes, or -1 when the provider does not know (the TV then gets no Range support). */
  val size: Long

  /** Fills up to [length] bytes from [position] (64-bit). Returns the count read, or -1 at the end of the file. */
  fun read(position: Long, buffer: ByteArray, offset: Int, length: Int): Int
}

fun interface SourceOpener {
  /** Throws IOException (FileNotFoundException when the file is gone). Called on a background thread. */
  fun open(uri: String): ByteSource
}

/**
 * URI scheme → how to read it. Other modules plug in here: tvbeam-smb (lane L2) calls
 * `ByteSources.register("smb") { uri -> SmbByteSource(uri) }` in its module's OnCreate; nothing else is needed for the
 * server, the format probe and subtitle extraction to read `smb://` items.
 */
object ByteSources {
  private val openers = ConcurrentHashMap<String, SourceOpener>()

  fun register(scheme: String, opener: SourceOpener) {
    openers[scheme.lowercase()] = opener
  }

  fun open(uri: String): ByteSource {
    val scheme = uri.substringBefore(':', "").lowercase()
    val opener = openers[scheme] ?: throw FileNotFoundException("No reader for scheme '$scheme'")
    return opener.open(uri)
  }
}
