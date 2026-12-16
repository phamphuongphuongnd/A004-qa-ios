package com.mandaglobalvn.tvbeam.smb

import android.os.SystemClock
import com.hierynomus.msdtyp.AccessMask
import com.hierynomus.mssmb2.SMB2CreateDisposition
import com.hierynomus.mssmb2.SMB2ShareAccess
import com.hierynomus.smbj.share.File
import com.mandaglobalvn.tvbeam.server.ByteSource
import java.io.FileNotFoundException
import java.io.IOException
import java.util.EnumSet

/**
 * A file on a network folder for the phone's server. Reads ahead in large pieces: the server asks for small ones, and
 * each request costs a round trip over Wi-Fi.
 */
class SmbByteSource(private val pool: SmbPool, private val folder: String, private val path: String) : ByteSource {
  @Volatile
  private var closed = false
  private var file: File
  private val window = ByteArray(WINDOW)
  private var windowAt = 0L
  private var windowSize = 0
  private var reader: Thread? = null

  init {
    try {
      file = open()
    } catch (e: SmbFailure) {
      throw if (e.code == "notFound") FileNotFoundException(e.message) else e
    }
  }

  override val size: Long = file.fileInformation.standardInformation.endOfFile

  private fun open(): File = pool.use(folder) { share ->
    share.openFile(path, EnumSet.of(AccessMask.GENERIC_READ), null, SMB2ShareAccess.ALL, SMB2CreateDisposition.FILE_OPEN, null)
  }

  override fun read(position: Long, buffer: ByteArray, offset: Int, length: Int): Int {
    if (closed) throw IOException("closed")
    if (position >= size) return -1
    if (length == 0) return 0
    if (position < windowAt || position >= windowAt + windowSize) {
      // Going on from the last piece, or at the start: a whole window. A jump (index at the end of an MP4): what is asked.
      val follows = position == windowAt + windowSize
      val want = if (follows) WINDOW else maxOf(SMALL, minOf(length, WINDOW))
      fill(position, minOf(want.toLong(), size - position).toInt())
      if (windowSize <= 0) return -1
    }
    val from = (position - windowAt).toInt()
    val n = minOf(length, windowSize - from)
    System.arraycopy(window, from, buffer, offset, n)
    return n
  }

  private fun fill(position: Long, length: Int) {
    synchronized(this) { reader = Thread.currentThread() }
    try {
      windowSize = 0
      windowAt = position
      windowSize = maxOf(0, readPatiently(position, length))
    } finally {
      synchronized(this) {
        reader = null
        Thread.interrupted() // ours, from close(): the thread goes back to the server's pool
      }
    }
  }

  /** The NAS restarts or the Wi-Fi blinks in the middle of a film: the TV has some seconds in hand, so keep trying. */
  private fun readPatiently(position: Long, length: Int): Int {
    var giveUpAt = 0L
    while (true) {
      try {
        if (giveUpAt != 0L) file = open()
        return file.read(window, position, 0, length)
      } catch (e: Exception) {
        val failure = SmbPool.explain(e)
        val now = SystemClock.elapsedRealtime()
        if (giveUpAt == 0L) {
          giveUpAt = now + PATIENCE_MS
          pool.drop(folder, file.diskShare)
        } else if (now >= giveUpAt) throw failure
        if (closed || failure.code != "unreachable") throw failure
        if (Thread.interrupted()) throw IOException("closed")
        try {
          Thread.sleep(500)
        } catch (_: InterruptedException) {
          throw IOException("closed")
        }
      }
    }
  }

  override fun close() {
    if (closed) return
    closed = true
    synchronized(this) { reader?.interrupt() }
    // Asks the server, so never on the caller's time: "Stop casting" closes from the main thread.
    Thread({ runCatching { file.close() } }, "tvbeam-smb-close").start()
  }

  private companion object {
    const val WINDOW = 1024 * 1024
    const val SMALL = 64 * 1024
    const val PATIENCE_MS = 20_000L
  }
}
