package app.omnethry.nativekit

import android.annotation.SuppressLint
import java.net.InetSocketAddress
import java.net.Socket
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

/**
 * Reads the fingerprint of whatever answers at an address, so that the owner can compare it with
 * the computer's screen before anything is sent. It completes a handshake and nothing more.
 */
object HostProbe {
  @SuppressLint("CustomX509TrustManager", "TrustAllX509TrustManager")
  private val accept = object : X509TrustManager {
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = Unit
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) = Unit
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
  }

  fun fingerprint(host: String, port: Int): String {
    val context = SSLContext.getInstance("TLS")
    context.init(null, arrayOf(accept), null)
    val plain = Socket()
    plain.connect(InetSocketAddress(host, port), 5_000)
    (context.socketFactory.createSocket(plain, host, port, true) as SSLSocket).use { socket ->
      socket.soTimeout = 5_000
      socket.startHandshake()
      return PinnedHttps.pinOf(socket.session.peerCertificates[0])
    }
  }
}
