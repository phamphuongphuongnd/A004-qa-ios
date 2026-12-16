package com.mandaglobalvn.tvbeam.smb

import android.net.Uri
import com.hierynomus.msfscc.FileAttributes
import com.mandaglobalvn.tvbeam.server.ByteSources
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

/**
 * SMB folders for src/sources/smb. Rejections carry a SourceErrorCode as `code`.
 * `smb://<folder id>/<path from the share, each part URL-encoded>` is how files are named everywhere else: no address, no
 * user, no password inside.
 */
class TVBeamSmbModule : Module() {
  private val threads = Executors.newCachedThreadPool { r -> Thread(r, "tvbeam-smb").apply { isDaemon = true } }
  private lateinit var pool: SmbPool

  override fun definition() = ModuleDefinition {
    Name("TVBeamSmb")

    OnCreate {
      pool = SmbPool(requireNotNull(appContext.reactContext) { "no context" })
      ByteSources.register("smb") { uri ->
        val rest = uri.substringAfter("://")
        SmbByteSource(pool, Uri.decode(rest.substringBefore('/')), windowsPath(Uri.decode(rest.substringAfter('/', ""))))
      }
    }
    OnDestroy {
      threads.execute { pool.closeAll() }
      threads.shutdown()
    }

    AsyncFunction("mount") { id: String, host: String, port: Int, share: String, user: String?, password: String, promise: Promise ->
      run(promise) { pool.put(id, SmbAccount(host, port, share, user, password)) }
    }
    AsyncFunction("unmount") { id: String, promise: Promise -> run(promise) { pool.forget(id) } }

    AsyncFunction("check") { host: String, port: Int, share: String, user: String?, password: String, path: String, promise: Promise ->
      run(promise) { pool.check(SmbAccount(host, port, share, user, password), windowsPath(path)) }
    }

    /** Hidden and system entries are left out. `[name, isFolder, size, modified ms]` per entry: folders can be huge. */
    AsyncFunction("list") { id: String, path: String, promise: Promise ->
      run(promise) {
        pool.use(id) { it.list(windowsPath(path)) }.mapNotNull { f ->
          val bits = f.fileAttributes
          val hidden = FileAttributes.FILE_ATTRIBUTE_HIDDEN.value or FileAttributes.FILE_ATTRIBUTE_SYSTEM.value
          if (bits and hidden != 0L || f.fileName == "." || f.fileName == "..") null
          else listOf(
            f.fileName,
            bits and FileAttributes.FILE_ATTRIBUTE_DIRECTORY.value != 0L,
            f.endOfFile.toDouble(),
            f.lastWriteTime.toEpochMillis().toDouble(),
          )
        }
      }
    }
  }

  private fun windowsPath(path: String) = path.trim('/').replace('/', '\\')

  private fun run(promise: Promise, work: () -> Any?) {
    threads.execute {
      try {
        val r = work()
        promise.resolve(if (r is Unit) null else r)
      } catch (e: Throwable) {
        val failure = SmbPool.explain(e)
        promise.reject(CodedException(failure.code, failure.message, failure))
      }
    }
  }
}
