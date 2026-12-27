package app.omnethry.nativekit

import java.util.zip.CRC32

/**
 * Takes where a picture was made out of it, without touching the picture itself. Everything is
 * overwritten in place and nothing moves, so offsets that other parts of the file hold stay right.
 * The web client does the same.
 */
object Location {
  private const val EXIF = "Exif\u0000\u0000"
  private val XMP = listOf("http://ns.adobe.com/xap/1.0/\u0000", "http://ns.adobe.com/xmp/extension/\u0000")
  private const val GPS_POINTER = 0x8825
  // Bytes in one value of each TIFF type.
  private val SIZES = intArrayOf(0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8)

  /** The bytes without any location. The array given may be changed, and is returned where it can be. */
  fun remove(bytes: ByteArray, type: String): ByteArray = when (type) {
    "image/jpeg" -> jpeg(bytes)
    "image/png" -> png(bytes)
    else -> bytes
  }

  private fun ascii(bytes: ByteArray, from: Int, text: String): Boolean {
    if (from < 0 || from + text.length > bytes.size) return false
    return text.indices.all { bytes[from + it] == text[it].code.toByte() }
  }

  private fun indexOf(bytes: ByteArray, text: String, from: Int, to: Int): Int {
    for (at in from until to) if (ascii(bytes, at, text)) return at
    return -1
  }

  private fun unsigned(bytes: ByteArray, at: Int) = bytes[at].toInt() and 0xff

  // Every segment that could carry a location is looked for wherever it is, so that pictures tucked
  // inside this one, such as thumbnails and the extra images some cameras append, are cleaned too.
  private fun jpeg(bytes: ByteArray): ByteArray {
    if (bytes.size < 4 || unsigned(bytes, 0) != 0xff || unsigned(bytes, 1) != 0xd8) return bytes
    var at = 0
    while (at + 4 < bytes.size) {
      if (unsigned(bytes, at) == 0xff && unsigned(bytes, at + 1) == 0xe1) {
        val length = (unsigned(bytes, at + 2) shl 8) or unsigned(bytes, at + 3)
        val start = at + 4
        val end = minOf(at + 2 + length, bytes.size)
        if (ascii(bytes, start, EXIF)) {
          tiff(bytes, start + EXIF.length, end)
        } else {
          val header = XMP.firstOrNull { ascii(bytes, start, it) }
          if (header != null && indexOf(bytes, "GPS", start + header.length, end) >= 0) {
            bytes.fill(0x20, start + header.length, end)
          }
        }
      }
      at++
    }

    // A moving picture carries a film after the still one, and the film records the place itself.
    val film = indexOf(bytes, "ftyp", 8, bytes.size)
    return if (film >= 0 && (4 downTo 2).all { bytes[film - it].toInt() == 0 }) bytes.copyOf(film - 4) else bytes
  }

  private fun png(bytes: ByteArray): ByteArray {
    if (!ascii(bytes, 1, "PNG")) return bytes
    var at = 8
    while (at + 12 <= bytes.size) {
      val length = big(bytes, at)
      val data = at + 8
      if (length < 0 || length > bytes.size - data - 4) break
      val end = data + length.toInt()

      var touched = false
      if (ascii(bytes, at + 4, "eXIf")) {
        touched = tiff(bytes, data, end)
      } else if (listOf("tEXt", "zTXt", "iTXt").any { ascii(bytes, at + 4, it) }) {
        // Camera data copied into text, often compressed, so it cannot be searched for a place.
        if (ascii(bytes, data, "XML:com.adobe.xmp") || ascii(bytes, data, "Raw profile type")) {
          var zero = data
          while (zero < end && bytes[zero].toInt() != 0) zero++
          if (zero < end) bytes.fill(0x20, zero + 1, end)
          // An uncompressed text chunk of spaces is valid; a compressed or international one is not.
          "tEXt".forEachIndexed { i, c -> bytes[at + 4 + i] = c.code.toByte() }
          touched = true
        }
      }

      if (touched) {
        val crc = CRC32().apply { update(bytes, at + 4, end - at - 4) }.value
        for (i in 0..3) bytes[end + i] = (crc shr (24 - 8 * i)).toByte()
      }
      at = end + 4
    }
    return bytes
  }

  private fun big(bytes: ByteArray, at: Int): Long =
    (0..3).fold(0L) { value, i -> (value shl 8) or unsigned(bytes, at + i).toLong() }

  /** Empties the location directory of a TIFF block, which is how Exif keeps it. */
  private fun tiff(bytes: ByteArray, from: Int, to: Int): Boolean {
    val size = to - from
    if (size < 8) return false
    val little = ascii(bytes, from, "II")
    if (!little && !ascii(bytes, from, "MM")) return false
    fun fits(at: Long, count: Long) = at >= 0 && at + count <= size
    fun number(at: Long, count: Int): Long = (0 until count).fold(0L) { value, i ->
      val shift = if (little) 8 * i else 8 * (count - 1 - i)
      value or (unsigned(bytes, from + at.toInt() + i).toLong() shl shift)
    }

    fun empty(gps: Long): Boolean {
      if (!fits(gps, 2)) return false
      val count = number(gps, 2)
      if (count == 0L) return false
      for (i in 0 until count) {
        val entry = gps + 2 + i * 12
        if (!fits(entry, 12)) break
        val type = number(entry + 2, 2).toInt()
        val length = (SIZES.getOrElse(type) { 1 }).toLong() * number(entry + 4, 4)
        // Values too long for the entry are kept elsewhere in the block.
        if (length > 4) {
          val value = number(entry + 8, 4)
          if (fits(value, 0)) bytes.fill(0, from + value.toInt(), from + minOf(value + length, size.toLong()).toInt())
        }
        bytes.fill(0, from + entry.toInt(), from + entry.toInt() + 12)
      }
      bytes[from + gps.toInt()] = 0
      bytes[from + gps.toInt() + 1] = 0
      return true
    }

    var changed = false
    val seen = HashSet<Long>()
    var directory = number(4, 4)
    while (directory != 0L && fits(directory, 2) && seen.add(directory)) {
      val count = number(directory, 2)
      for (i in 0 until count) {
        val entry = directory + 2 + i * 12
        if (!fits(entry, 12)) return changed
        if (number(entry, 2) == GPS_POINTER.toLong()) changed = empty(number(entry + 8, 4)) || changed
      }
      val next = directory + 2 + count * 12
      directory = if (fits(next, 4)) number(next, 4) else 0
    }
    return changed
  }
}
