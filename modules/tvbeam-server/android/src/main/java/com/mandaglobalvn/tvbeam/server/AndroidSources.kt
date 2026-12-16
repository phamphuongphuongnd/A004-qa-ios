package com.mandaglobalvn.tvbeam.server

import android.content.Context
import android.content.res.AssetFileDescriptor
import android.net.Uri
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.nio.ByteBuffer

/** content:// (gallery, Files, Share), file:// (our own JPEGs and subtitles) and http:// (media servers). */
internal fun registerAndroidSources(context: Context) {
  val resolver = context.applicationContext.contentResolver
  ByteSources.register("content") { uri ->
    val fd = resolver.openAssetFileDescriptor(Uri.parse(uri), "r") ?: throw FileNotFoundException(uri)
    openDescriptor(fd)
  }
  ByteSources.register("file") { uri ->
    val file = File(Uri.parse(uri).path ?: throw FileNotFoundException(uri))
    if (!file.isFile) throw FileNotFoundException(uri)
    ChannelSource(FileInputStream(file), 0, file.length())
  }
  // A Wi-Fi without internet (NAS on its own router): Android may make mobile data the default, where no NAS answers.
  Upstream.connect = { url -> LanAddress.network(context)?.openConnection(url) ?: url.openConnection() }
  ByteSources.register("http") { HttpSource(it) }
  ByteSources.register("https") { HttpSource(it) }
}

private fun openDescriptor(afd: AssetFileDescriptor): ByteSource {
  val seekable = try {
    Os.lseek(afd.fileDescriptor, 0, OsConstants.SEEK_CUR)
    true
  } catch (_: ErrnoException) {
    false // a pipe: cloud drives that download while we read
  }
  if (!seekable) return PipeSource(afd)
  val whole = afd.parcelFileDescriptor.statSize
  val size = if (afd.declaredLength >= 0) afd.declaredLength else if (whole >= 0) whole - afd.startOffset else -1
  // The stream owns the descriptor; startOffset is added here because positional reads ignore the stream's own offset.
  return ChannelSource(android.os.ParcelFileDescriptor.AutoCloseInputStream(afd.parcelFileDescriptor), afd.startOffset, size)
}

private class ChannelSource(private val stream: FileInputStream, private val start: Long, override val size: Long) : ByteSource {
  private val channel = stream.channel

  override fun read(position: Long, buffer: ByteArray, offset: Int, length: Int): Int {
    if (size in 0..position) return -1
    val want = if (size >= 0) minOf(length.toLong(), size - position).toInt() else length
    return channel.read(ByteBuffer.wrap(buffer, offset, want), start + position)
  }

  override fun close() = stream.close()
}

/** Forward only: good enough for a TV that plays from the start. */
private class PipeSource(private val afd: AssetFileDescriptor) : ByteSource {
  private val stream = afd.createInputStream()
  private var at = 0L
  override val size = afd.declaredLength.takeIf { it >= 0 } ?: -1L

  override fun read(position: Long, buffer: ByteArray, offset: Int, length: Int): Int {
    if (position < at) throw IOException("This provider cannot go back")
    while (at < position) {
      val n = stream.read(buffer, offset, minOf(length.toLong(), position - at).toInt())
      if (n < 0) return -1
      at += n
    }
    val n = stream.read(buffer, offset, length)
    if (n > 0) at += n
    return n
  }

  override fun close() {
    stream.close()
    afd.close()
  }
}
