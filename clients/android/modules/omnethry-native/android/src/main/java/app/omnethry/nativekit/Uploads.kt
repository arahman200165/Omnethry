package app.omnethry.nativekit

import java.security.MessageDigest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/** Sends the parts of a staged file that the host does not have, over the pinned connection. */
object Uploads {
  class Reply(val status: Int, val body: String)

  fun send(
    bytes: ByteArray,
    url: String,
    headers: Map<String, String>,
    partBytes: Int,
    have: Set<Int>,
    pin: String,
    progress: (sent: Int) -> Unit,
  ): Reply {
    require(url.startsWith("https://") && partBytes > 0)
    var part = 1
    var from = 0
    while (from < bytes.size) {
      val length = minOf(partBytes, bytes.size - from)
      if (part !in have) {
        val digest = MessageDigest.getInstance("SHA-256").apply { update(bytes, from, length) }.digest()
        val builder = Request.Builder().url("$url$part")
        headers.forEach { (name, value) -> builder.header(name, value) }
        builder.header("X-Omnethry-Part-Digest", digest.joinToString("") { "%02x".format(it) })
        builder.put(bytes.toRequestBody("application/octet-stream".toMediaType(), from, length))
        PinnedHttps.client(pin).newCall(builder.build()).execute().use {
          if (!it.isSuccessful) return Reply(it.code, it.body?.string() ?: "")
        }
      }
      from += length
      part++
      progress(from)
    }
    return Reply(204, "")
  }
}
