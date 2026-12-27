package app.omnethry.nativekit

import android.content.Intent
import android.net.Uri

/** Text and files another app shared to this one. */
object SharedText {
  private const val TAKEN = "app.omnethry.taken"
  private const val MOST_FILES = 10

  /** What an intent shares, once. Nothing if it was taken before or is an old one reopened from recents. */
  @Suppress("DEPRECATION")
  fun take(intent: Intent?, referrer: String?): Map<String, Any?>? {
    if (intent == null || (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE)) {
      return null
    }
    if (intent.getBooleanExtra(TAKEN, false)) return null
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null

    val files: List<Uri> = if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
      intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
    } else {
      listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
    }
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
    if (text.isNullOrBlank() && files.isEmpty()) return null

    intent.putExtra(TAKEN, true)
    val title = intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: intent.getStringExtra(Intent.EXTRA_TITLE)
    return mapOf(
      "text" to (text ?: ""),
      "title" to title,
      "app" to referrer,
      "files" to files.take(MOST_FILES).map { it.toString() },
    )
  }
}
