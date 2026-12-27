package app.omnethry.nativekit

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID
import okhttp3.Request

/**
 * Copies of the computer's files, fetched to be looked at. They live in the app's cache, which no
 * other app can read, and are deleted when the app locks.
 */
object ViewedFiles {
  class Download(val status: Int, val uri: String?)

  private fun folder(context: Context) = File(context.cacheDir, "view")

  /** A file this app downloaded, and never any other. */
  private fun own(context: Context, uri: String): File {
    val file = File(requireNotNull(Uri.parse(uri).path)).canonicalFile
    require(file.path.startsWith(folder(context).canonicalPath + File.separator))
    return file
  }

  fun download(context: Context, url: String, headers: Map<String, String>, pin: String, name: String, type: String):
    Download {
    require(url.startsWith("https://"))
    val builder = Request.Builder().url(url)
    headers.forEach { (header, value) -> builder.header(header, value) }
    PinnedHttps.client(pin).newCall(builder.build()).execute().use { response ->
      if (!response.isSuccessful) return Download(response.code, null)
      // Named by the host's type rather than by the record, so that the name cannot lead anywhere.
      val file = File(File(folder(context), UUID.randomUUID().toString()), StagedFiles.cleanName(name, type))
      file.parentFile!!.mkdirs()
      val body = response.body ?: return Download(response.code, null)
      file.outputStream().use { body.byteStream().copyTo(it) }
      return Download(response.code, Uri.fromFile(file).toString())
    }
  }

  private fun <T> pdf(context: Context, uri: String, work: (PdfRenderer) -> T): T =
    ParcelFileDescriptor.open(own(context, uri), ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
      PdfRenderer(descriptor).use(work)
    }

  fun pageCount(context: Context, uri: String): Int = pdf(context, uri) { it.pageCount }

  /** A picture of one page, as wide as asked. */
  fun page(context: Context, uri: String, page: Int, width: Int): Map<String, Any> = pdf(context, uri) { renderer ->
    renderer.openPage(page).use {
      val wide = width.coerceIn(100, 2048)
      val high = (wide.toLong() * it.height / maxOf(it.width, 1)).toInt().coerceIn(1, 4096)
      val bitmap = Bitmap.createBitmap(wide, high, Bitmap.Config.ARGB_8888)
      bitmap.eraseColor(Color.WHITE)
      it.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
      val drawn = File(own(context, uri).parentFile, "page-$page.png")
      drawn.outputStream().use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out) }
      bitmap.recycle()
      mapOf("uri" to Uri.fromFile(drawn).toString(), "width" to wide, "height" to high)
    }
  }

  fun shareable(context: Context, uri: String): Uri =
    FileProvider.getUriForFile(context, "${context.packageName}.files", own(context, uri))

  fun copyTo(context: Context, uri: String, destination: Uri) {
    context.contentResolver.openOutputStream(destination, "wt")!!.use { out ->
      own(context, uri).inputStream().use { it.copyTo(out) }
    }
  }

  fun clear(context: Context) {
    folder(context).deleteRecursively()
  }
}
