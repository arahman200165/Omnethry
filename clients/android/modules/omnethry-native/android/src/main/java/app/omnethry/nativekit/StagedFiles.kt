package app.omnethry.nativekit

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class StagingRefused(val code: String) : Exception(code)

/**
 * Files waiting to be sent, each encrypted under a key made from the phone database's own. Forgetting
 * that key, as ending a pairing does, leaves nothing that can be read.
 */
object StagedFiles {
  private const val MOST_BYTES = 25 * 1024 * 1024
  private const val IV_BYTES = 12

  private fun folder(context: Context) = File(context.filesDir, "staged").apply { mkdirs() }

  /** Only a name this object made itself: an ID never leads out of the folder. */
  private fun file(context: Context, id: String) = File(folder(context), UUID.fromString(id).toString())

  private fun cipher(mode: Int, key: String, iv: ByteArray): Cipher {
    val secret = MessageDigest.getInstance("SHA-256").digest("omnethry-files-v1\n$key".toByteArray())
    return Cipher.getInstance("AES/GCM/NoPadding").apply {
      init(mode, SecretKeySpec(secret, "AES"), GCMParameterSpec(128, iv))
    }
  }

  fun typeOf(bytes: ByteArray): String? {
    fun starts(vararg magic: Int) = bytes.size >= magic.size && magic.indices.all { bytes[it] == magic[it].toByte() }
    return when {
      starts(0xff, 0xd8, 0xff) -> "image/jpeg"
      starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) -> "image/png"
      String(bytes, 0, minOf(bytes.size, 1024), Charsets.ISO_8859_1).contains("%PDF-") -> "application/pdf"
      else -> null
    }
  }

  private fun readAll(input: InputStream): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(64 * 1024)
    while (true) {
      val read = input.read(buffer)
      if (read < 0) return out.toByteArray()
      if (out.size() + read > MOST_BYTES) throw StagingRefused("file.too_large")
      out.write(buffer, 0, read)
    }
  }

  private fun nameOf(context: Context, uri: Uri): String? =
    if (uri.scheme == "content") {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
      }
    } else {
      uri.lastPathSegment
    }

  /** A name the host takes: no folders, no control characters, and not too long. */
  fun cleanName(name: String?, type: String): String {
    val extension = when (type) {
      "image/jpeg" -> "jpg"
      "image/png" -> "png"
      else -> "pdf"
    }
    val cleaned = (name ?: "").filter { it >= ' ' && it != '\u007f' }.replace('/', '_').replace('\\', '_').trim()
    if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") return "file.$extension"
    if (cleaned.length <= 255) return cleaned
    val dot = cleaned.lastIndexOf('.')
    val end = if (dot > cleaned.length - 12 && dot > 0) cleaned.substring(dot) else ""
    return cleaned.substring(0, 255 - end.length) + end
  }

  private fun digest(bytes: ByteArray) =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun write(context: Context, id: String, key: String, bytes: ByteArray) {
    val iv = ByteArray(IV_BYTES).also { SecureRandom().nextBytes(it) }
    val target = file(context, id)
    val part = File(target.path + ".part")
    part.outputStream().use {
      it.write(iv)
      it.write(cipher(Cipher.ENCRYPT_MODE, key, iv).doFinal(bytes))
      it.fd.sync()
    }
    if (!part.renameTo(target)) throw StagingRefused("file.unreadable")
  }

  /** Reads a picked, shared or photographed file and keeps it encrypted, as it is. */
  fun stage(context: Context, uri: Uri, key: String): Map<String, Any> {
    // Another app could name a file of this one, which must not be read and sent on its behalf.
    if (uri.scheme == "file" && !uri.path.orEmpty().startsWith(File(context.cacheDir, "camera").path + "/")) {
      throw StagingRefused("file.unreadable")
    }
    if (uri.scheme != "file" && uri.scheme != "content") throw StagingRefused("file.unreadable")
    if (uri.authority == "${context.packageName}.files") throw StagingRefused("file.unreadable")

    val bytes = context.contentResolver.openInputStream(uri)?.use(::readAll)
      ?: throw StagingRefused("file.unreadable")
    if (bytes.isEmpty()) throw StagingRefused("file.empty")
    val type = typeOf(bytes) ?: throw StagingRefused("file.type_unsupported")

    val id = UUID.randomUUID().toString()
    write(context, id, key, bytes)
    // A photo taken just now has no other copy to keep.
    if (uri.scheme == "file") File(uri.path!!).delete()

    return mapOf(
      "id" to id,
      "name" to cleanName(nameOf(context, uri), type),
      "contentType" to type,
      "bytes" to bytes.size,
      "digest" to digest(bytes),
    )
  }

  /** Takes the location out of a staged picture, before it is declared. */
  fun removeLocation(context: Context, id: String, key: String): Map<String, Any> {
    val original = read(context, id, key)
    val bytes = Location.remove(original.copyOf(), typeOf(original) ?: "")
    if (!bytes.contentEquals(original)) write(context, id, key, bytes)
    return mapOf("bytes" to bytes.size, "digest" to digest(bytes))
  }

  /** The bytes as declared. */
  fun read(context: Context, id: String, key: String): ByteArray {
    val stored = file(context, id).readBytes()
    return cipher(Cipher.DECRYPT_MODE, key, stored.copyOf(IV_BYTES)).doFinal(stored, IV_BYTES, stored.size - IV_BYTES)
  }

  fun remove(context: Context, id: String) {
    if (id.endsWith(".part")) File(folder(context), File(id).name).delete() else file(context, id).delete()
  }

  /** Copies not touched for a day, so that one still being put together is never among them. */
  fun list(context: Context): List<String> {
    val old = System.currentTimeMillis() - 24 * 60 * 60 * 1000
    return folder(context).listFiles()?.filter { it.lastModified() < old }?.map { it.name } ?: emptyList()
  }

  fun clear(context: Context) {
    folder(context).deleteRecursively()
    File(context.cacheDir, "camera").deleteRecursively()
  }
}
