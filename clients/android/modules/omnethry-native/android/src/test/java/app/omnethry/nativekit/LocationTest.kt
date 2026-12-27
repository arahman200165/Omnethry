package app.omnethry.nativekit

import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationTest {
  private fun bytes(build: ByteArrayOutputStream.() -> Unit) = ByteArrayOutputStream().apply(build).toByteArray()

  private fun ByteArrayOutputStream.text(value: String) = write(value.toByteArray(Charsets.ISO_8859_1))

  private fun ByteArrayOutputStream.u16(value: Int) {
    write(value shr 8)
    write(value and 0xff)
  }

  private fun ByteArrayOutputStream.u32(value: Int) {
    u16(value ushr 16)
    u16(value and 0xffff)
  }

  private fun latitude() = bytes { u32(51); u32(1); u32(30) }

  /** A big-endian TIFF block with one camera make and a location directory holding a latitude. */
  private fun exif() = bytes {
    val make = 8 + 2 + 2 * 12 + 4
    val gps = make + 6
    val at = gps + 2 + 12 + 4
    text("MM"); u16(42); u32(8); u16(2)
    u16(0x010f); u16(2); u32(6); u32(make)
    u16(0x8825); u16(4); u32(1); u32(gps)
    u32(0); text("Synth\u0000")
    u16(1); u16(2); u16(5); u32(3); u32(at); u32(0)
    u32(51); u32(1); u32(30); u32(1); u32(7); u32(1)
  }

  private fun jpeg(vararg segments: ByteArray) = bytes {
    write(0xff); write(0xd8)
    for (body in segments) {
      write(0xff); write(0xe1); u16(body.size + 2); write(body)
    }
    write(0xff); write(0xd9)
  }

  private fun ByteArray.holds(value: ByteArray) =
    (0..size - value.size).any { at -> value.indices.all { this[at + it] == value[it] } }

  @Test
  fun emptiesTheLocationInAJpegAndKeepsTheRestInPlace() {
    val original = jpeg(bytes { text("Exif\u0000\u0000"); write(exif()) })
    val cleaned = Location.remove(original.copyOf(), "image/jpeg")

    assertEquals(original.size, cleaned.size)
    assertTrue(original.holds(latitude()))
    assertFalse(cleaned.holds(latitude()))
    assertTrue(cleaned.holds("Synth".toByteArray()))
  }

  @Test
  fun blanksAnXmpPacketThatNamesAPlace() {
    val header = "http://ns.adobe.com/xap/1.0/\u0000"
    val cleaned = Location.remove(jpeg(bytes { text(header + "<exif:GPSLatitude>51,30N") }), "image/jpeg")

    assertFalse(cleaned.holds("GPS".toByteArray()))
    assertTrue(cleaned.holds(header.toByteArray()))
  }

  @Test
  fun cutsOffTheFilmOfAMovingPicture() {
    val still = jpeg()
    val moving = bytes { write(still); u32(24); text("ftypmp42+51.5-000.1/") }

    assertArrayEquals(still, Location.remove(moving, "image/jpeg"))
  }

  @Test
  fun emptiesTheLocationInAPng() {
    val block = exif()
    val png = bytes {
      write(0x89); text("PNG\r\n\u001a\n"); u32(block.size); text("eXIf"); write(block); u32(0)
    }
    val cleaned = Location.remove(png.copyOf(), "image/png")

    assertEquals(png.size, cleaned.size)
    assertFalse(cleaned.holds(latitude()))
    assertFalse(cleaned.takeLast(4).all { it.toInt() == 0 })
  }

  @Test
  fun leavesOtherBytesAloneAndSurvivesACutOffFile() {
    val plain = bytes { text("%PDF-1.4 synthetic") }
    assertArrayEquals(plain, Location.remove(plain.copyOf(), "application/pdf"))
    Location.remove(jpeg(bytes { text("Exif\u0000\u0000"); write(exif()) }).copyOf(40), "image/jpeg")
  }

  @Test
  fun recognisesTypesByContentAndCleansNames() {
    assertEquals("application/pdf", StagedFiles.typeOf("%PDF-1.7".toByteArray()))
    assertEquals(null, StagedFiles.typeOf("<html>".toByteArray()))
    assertEquals("a_b.png", StagedFiles.cleanName("a/b.png", "image/png"))
    assertEquals("file.jpg", StagedFiles.cleanName("..", "image/jpeg"))
    assertEquals(255, StagedFiles.cleanName("x".repeat(300) + ".pdf", "application/pdf").length)
  }
}
