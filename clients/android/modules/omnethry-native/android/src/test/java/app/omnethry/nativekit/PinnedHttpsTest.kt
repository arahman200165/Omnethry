package app.omnethry.nativekit

import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PinnedHttpsTest {
  /** Computed with OpenSSL: SHA-256 of the SubjectPublicKeyInfo, unpadded base64url. */
  private val pin = "pCk5SXOslMVSo5-xPU8gT0w65eskvGby4S-9-irUWUk"

  private fun certificate() = javaClass.getResourceAsStream("/host.crt").use {
    CertificateFactory.getInstance("X.509").generateCertificate(it) as X509Certificate
  }

  @Test
  fun computes_the_pin_the_host_does() = assertEquals(pin, PinnedHttps.pinOf(certificate()))

  @Test
  fun trusts_the_pinned_key_and_no_other() {
    val chain = arrayOf(certificate())
    PinnedHttps.trustManager(pin).checkServerTrusted(chain, "ECDHE_ECDSA")

    assertThrows(PinMismatch::class.java) {
      PinnedHttps.trustManager("another-key").checkServerTrusted(chain, "ECDHE_ECDSA")
    }
    assertThrows(PinMismatch::class.java) {
      PinnedHttps.trustManager(pin).checkServerTrusted(emptyArray(), "ECDHE_ECDSA")
    }
  }

  @Test
  fun recognises_a_mismatch_however_it_is_wrapped() =
    assertTrue(PinnedHttps.isMismatch(RuntimeException(java.io.IOException(PinMismatch()))))
}
