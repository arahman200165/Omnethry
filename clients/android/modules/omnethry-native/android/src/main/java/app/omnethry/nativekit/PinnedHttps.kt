package app.omnethry.nativekit

import android.annotation.SuppressLint
import java.net.Proxy
import java.security.MessageDigest
import java.security.cert.Certificate
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient

class PinMismatch : CertificateException("certificate_mismatch")

/**
 * HTTPS to a host that no authority vouches for. The one thing that counts is its public key: the
 * connection is made only to whoever holds the key that was pinned when pairing, whatever address
 * or name it was reached by. Nothing else on the phone is affected.
 */
object PinnedHttps {
  private val clients = ConcurrentHashMap<String, OkHttpClient>()

  /** SHA-256 of the SubjectPublicKeyInfo, as unpadded base64url. The host computes the same. */
  fun pinOf(certificate: Certificate): String = Base64.getUrlEncoder().withoutPadding()
    .encodeToString(MessageDigest.getInstance("SHA-256").digest(certificate.publicKey.encoded))

  @SuppressLint("CustomX509TrustManager")
  fun trustManager(pin: String): X509TrustManager = object : X509TrustManager {
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = throw PinMismatch()

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
      if (chain.isEmpty() || pinOf(chain[0]) != pin) throw PinMismatch()
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
  }

  fun client(pin: String): OkHttpClient = clients.getOrPut(pin) {
    val trust = trustManager(pin)
    val context = SSLContext.getInstance("TLS")
    context.init(null, arrayOf(trust), null)
    OkHttpClient.Builder()
      .sslSocketFactory(context.socketFactory, trust)
      // The pinned key is the identity, so a changed address is still the same host.
      .hostnameVerifier { _, session -> pinOf(session.peerCertificates[0]) == pin }
      // The host is on this network. A proxy or a redirect would only take the request elsewhere.
      .proxy(Proxy.NO_PROXY)
      .followRedirects(false)
      .followSslRedirects(false)
      .connectTimeout(5, TimeUnit.SECONDS)
      .readTimeout(20, TimeUnit.SECONDS)
      .build()
  }

  fun isMismatch(error: Throwable?): Boolean =
    generateSequence(error) { it.cause }.any { it is PinMismatch }
}
