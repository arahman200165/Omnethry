package app.omnethry.nativekit

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/**
 * The key that makes this phone this device. It is made inside the Android Keystore and cannot be
 * read out, so tokens copied off the phone are useless anywhere else.
 */
object DeviceKey {
  private const val PROVIDER = "AndroidKeyStore"
  private const val ALIAS = "omnethry.device"

  private fun store() = KeyStore.getInstance(PROVIDER).apply { load(null) }

  /** A new key, replacing any before it. Returns the public half as base64. */
  fun create(): String {
    val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER)
    generator.initialize(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .build()
    )
    return Base64.getEncoder().encodeToString(generator.generateKeyPair().public.encoded)
  }

  fun sign(message: String): String {
    val key = store().getKey(ALIAS, null) as PrivateKey
    val signature = Signature.getInstance("SHA256withECDSA")
    signature.initSign(key)
    signature.update(message.toByteArray(Charsets.UTF_8))
    return Base64.getEncoder().encodeToString(signature.sign())
  }

  fun delete() = store().deleteEntry(ALIAS)
}
