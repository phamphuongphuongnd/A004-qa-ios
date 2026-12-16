package com.mandaglobalvn.tvbeam.smb

import android.content.Context
import com.hierynomus.mserref.NtStatus
import com.hierynomus.mssmb2.SMBApiException
import com.hierynomus.smbj.SMBClient
import com.hierynomus.smbj.SmbConfig
import com.hierynomus.smbj.auth.AuthenticationContext
import com.hierynomus.smbj.connection.Connection
import com.hierynomus.smbj.share.DiskShare
import com.hierynomus.smbj.share.Share
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/** One shared folder and how to get in. Lives in memory only; the password comes from expo-secure-store in JS. */
class SmbAccount(val host: String, val port: Int, val share: String, val user: String?, val password: String) {
  /** "DOMAIN\name" as Windows writes it. */
  fun login(): AuthenticationContext {
    if (user == null) return AuthenticationContext.guest()
    val domain = user.substringBefore('\\', "")
    return AuthenticationContext(user.substringAfter('\\'), password.toCharArray(), domain)
  }

  // Keeps the password out of every log and crash report.
  override fun toString() = "SmbAccount"
}

/** `code` = SourceErrorCode in src/net/sourceError.ts. */
class SmbFailure(val code: String, message: String?, cause: Throwable? = null) : IOException(message, cause)

/** Open connections, one per shared folder, shared by listing and by every file being read. */
class SmbPool(private val context: Context) {
  /** Each link has a client of its own: one SMBClient gives everybody who asks for a server the same connection. */
  private class Link(val client: SMBClient, val connection: Connection, val share: DiskShare) {
    fun close() {
      runCatching { connection.close(true) }
      runCatching { client.close() }
    }
  }

  private val accounts = ConcurrentHashMap<String, SmbAccount>()
  private val links = HashMap<String, Link>()
  private val config by lazy {
    SmbConfig.builder()
      .withTimeout(10, TimeUnit.SECONDS)
      .withSoTimeout(0)
      .withSocketFactory(WifiSockets(context))
      .build()
  }

  fun put(id: String, account: SmbAccount) {
    drop(id)
    accounts[id] = account
  }

  fun forget(id: String) {
    accounts.remove(id)
    drop(id)
  }

  fun drop(id: String) {
    synchronized(links) { links.remove(id) }?.close()
  }

  /** Only when the folder is still on that connection: another file may have opened a new one meanwhile. */
  fun drop(id: String, share: Share) {
    synchronized(links) { if (links[id]?.share === share) links.remove(id) else null }?.close()
  }

  fun closeAll() {
    synchronized(links) { links.keys.toList() }.forEach { drop(it) }
  }

  /**
   * Runs `work` on the open share. A connection that died while idle (NAS asleep, Wi-Fi drop) shows only at the next
   * request: then once more on a new one.
   */
  fun <T> use(id: String, work: (DiskShare) -> T): T {
    val account = accounts[id] ?: throw SmbFailure("signIn", "folder not set up")
    val old = synchronized(links) { links[id] }?.takeIf { it.connection.isConnected && it.share.isConnected }
    if (old != null) {
      try {
        return work(old.share)
      } catch (e: Exception) {
        val failure = explain(e)
        if (failure.code != "unreachable") throw failure
      }
    }
    drop(id)
    val link = connect(account)
    synchronized(links) { links.put(id, link) }?.close()
    try {
      return work(link.share)
    } catch (e: Exception) {
      throw explain(e)
    }
  }

  /** "Save" in S-09: signs in, opens the folder, keeps nothing. */
  fun check(account: SmbAccount, path: String) {
    val link = connect(account)
    try {
      link.share.list(path)
    } catch (e: Exception) {
      throw explain(e)
    } finally {
      link.close()
    }
  }

  private fun connect(account: SmbAccount): Link {
    val client = SMBClient(config)
    try {
      val connection = client.connect(account.host, account.port)
      val session = try {
        connection.authenticate(account.login())
      } catch (e: Exception) {
        // Whatever the server dislikes here (password, disabled account, expired) is about who we are.
        if (statusOf(e) != null) throw SmbFailure("signIn", e.message, e)
        throw e
      }
      val share = session.connectShare(account.share) as? DiskShare ?: throw SmbFailure("shareMissing", "not a folder")
      return Link(client, connection, share)
    } catch (e: Exception) {
      runCatching { client.close() }
      throw explain(e)
    }
  }

  companion object {
    private fun statusOf(e: Throwable?): NtStatus? {
      var at = e
      while (at != null) {
        if (at is SMBApiException) return at.status
        at = at.cause
      }
      return null
    }

    /** research/feasibility.md, "SMB: lỗi nhận được qua smbj". */
    fun explain(e: Throwable): SmbFailure {
      if (e is SmbFailure) return e
      val code = when (statusOf(e)) {
        null -> "unreachable"
        NtStatus.STATUS_LOGON_FAILURE, NtStatus.STATUS_PASSWORD_EXPIRED, NtStatus.STATUS_ACCOUNT_DISABLED,
        NtStatus.STATUS_LOGON_TYPE_NOT_GRANTED -> "signIn"
        NtStatus.STATUS_ACCESS_DENIED, NtStatus.STATUS_PRIVILEGE_NOT_HELD -> "noAccess"
        NtStatus.STATUS_BAD_NETWORK_NAME -> "shareMissing"
        NtStatus.STATUS_OBJECT_PATH_NOT_FOUND, NtStatus.STATUS_OBJECT_NAME_NOT_FOUND, NtStatus.STATUS_OBJECT_NAME_INVALID,
        NtStatus.STATUS_NO_SUCH_FILE, NtStatus.STATUS_NOT_FOUND, NtStatus.STATUS_NOT_A_DIRECTORY,
        NtStatus.STATUS_DELETE_PENDING, NtStatus.STATUS_FILE_DELETED, NtStatus.STATUS_FILE_IS_A_DIRECTORY -> "notFound"
        // The server dropped our session or share: a new connection puts it right.
        NtStatus.STATUS_USER_SESSION_DELETED, NtStatus.STATUS_NETWORK_SESSION_EXPIRED, NtStatus.STATUS_NETWORK_NAME_DELETED,
        NtStatus.STATUS_FILE_CLOSED, NtStatus.STATUS_CONNECTION_DISCONNECTED, NtStatus.STATUS_CONNECTION_RESET,
        NtStatus.STATUS_IO_TIMEOUT, NtStatus.STATUS_TIMEOUT, NtStatus.STATUS_VOLUME_DISMOUNTED -> "unreachable"
        else -> "unknown"
      }
      return SmbFailure(code, e.message, e)
    }
  }
}
