package com.mandaglobalvn.tvbeam.server

import java.security.MessageDigest

/**
 * Which share opened a screen, for Android 7–9 (ServerPackage.kt): a screen built again has the same number of starts of the
 * phone, the same task and the same files. Only this hash is stored, never the links.
 */
internal fun shareKey(boots: Int, task: Int, uris: List<String>): String =
  MessageDigest.getInstance("SHA-256").digest("$boots\n$task\n${uris.joinToString("\n")}".toByteArray())
    .joinToString("") { "%02x".format(it) }
