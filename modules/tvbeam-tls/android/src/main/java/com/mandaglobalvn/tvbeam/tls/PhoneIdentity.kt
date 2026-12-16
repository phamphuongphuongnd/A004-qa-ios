package com.mandaglobalvn.tvbeam.tls

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.math.BigInteger
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.Calendar
import javax.net.ssl.X509KeyManager
import javax.security.auth.x500.X500Principal

/**
 * The phone's own certificate for Android TV (Remote v2 knows a paired phone by it). Made on this phone, once; the private
 * key lives in the Android Keystore and cannot be read by anyone, this app included.
 */
object PhoneIdentity {
  private const val ALIAS = "tvbeam.remote.v1"

  @Synchronized
  fun certificate(): X509Certificate {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getCertificate(ALIAS) as? X509Certificate)?.let { return it }
    create()
    store.load(null)
    return store.getCertificate(ALIAS) as X509Certificate
  }

  private fun create() {
    val from = Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, -1) }
    val to = Calendar.getInstance().apply { add(Calendar.YEAR, 30) }
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(2048)
      .setCertificateSubject(X500Principal("CN=TVBeam"))
      .setCertificateSerialNumber(BigInteger.valueOf(System.currentTimeMillis()))
      .setCertificateNotBefore(from.time)
      .setCertificateNotAfter(to.time)
      // The TLS library hashes by itself and asks the key for a raw RSA operation, hence NONE in both lists.
      .setDigests(
        KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA1, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512,
      )
      .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE, KeyProperties.ENCRYPTION_PADDING_RSA_PKCS1)
      .build()
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore").apply { initialize(spec) }.generateKeyPair()
  }

  fun keyManager(): X509KeyManager {
    val certificate = certificate()
    val key = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getKey(ALIAS, null) as PrivateKey
    return object : X509KeyManager {
      // Always offered, whatever authorities the TV names: it recognises the certificate itself, not who signed it.
      override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) = ALIAS
      override fun getCertificateChain(alias: String?) = arrayOf(certificate)
      override fun getPrivateKey(alias: String?) = key
      override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?) = arrayOf(ALIAS)
      override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
      override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null
    }
  }
}
