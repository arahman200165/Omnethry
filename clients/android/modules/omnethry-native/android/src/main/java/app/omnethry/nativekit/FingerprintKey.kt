package app.omnethry.nativekit

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/**
 * A second key in the Android Keystore, which signs only straight after a fingerprint or another
 * strong biometric. The phone's PIN does not release it, and enrolling a new finger destroys it.
 */
object FingerprintKey {
  private const val PROVIDER = "AndroidKeyStore"
  private const val ALIAS = "omnethry.fingerprint"

  private fun store() = KeyStore.getInstance(PROVIDER).apply { load(null) }

  fun available(context: Context) =
    BiometricManager.from(context).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

  fun exists() = store().containsAlias(ALIAS)

  /** A new key, replacing any before it. Returns the public half as base64. */
  fun create(): String {
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setUserAuthenticationRequired(true)
      .setInvalidatedByBiometricEnrollment(true)
    // Before Android 11, saying nothing means every use needs the biometric, which is what is wanted.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
    }

    val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER)
    generator.initialize(spec.build())
    return Base64.getEncoder().encodeToString(generator.generateKeyPair().public.encoded)
  }

  fun delete() = store().deleteEntry(ALIAS)

  /**
   * Asks for the fingerprint and signs. `done` is given the signature, or nothing if the owner gave
   * up, or the code of what went wrong.
   */
  fun sign(
    activity: FragmentActivity,
    message: String,
    title: String,
    cancel: String,
    done: (signature: String?, failure: String?) -> Unit,
  ) {
    val signature = try {
      Signature.getInstance("SHA256withECDSA").apply { initSign(store().getKey(ALIAS, null) as PrivateKey) }
    } catch (error: KeyPermanentlyInvalidatedException) {
      delete()
      return done(null, "fingerprint.invalidated")
    } catch (error: Exception) {
      return done(null, "fingerprint.unavailable")
    }

    val answer = object : BiometricPrompt.AuthenticationCallback() {
      override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
        try {
          val released = requireNotNull(result.cryptoObject?.signature)
          released.update(message.toByteArray(Charsets.UTF_8))
          done(Base64.getEncoder().encodeToString(released.sign()), null)
        } catch (error: Exception) {
          done(null, "fingerprint.unavailable")
        }
      }

      // Giving up, or too many wrong fingers. One wrong finger does not end the prompt.
      override fun onAuthenticationError(errorCode: Int, errString: CharSequence) = done(null, null)
    }

    activity.runOnUiThread {
      BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), answer).authenticate(
        BiometricPrompt.PromptInfo.Builder()
          .setTitle(title)
          .setNegativeButtonText(cancel)
          .setAllowedAuthenticators(BIOMETRIC_STRONG)
          .build(),
        BiometricPrompt.CryptoObject(signature),
      )
    }
  }
}
