package app.omnethry.nativekit

import android.content.Intent

/** Text another app shared to this one. */
object SharedText {
  private const val TAKEN = "app.omnethry.taken"

  /** What an intent shares, once. Nothing if it was taken before or is an old one reopened from recents. */
  fun take(intent: Intent?, referrer: String?): Map<String, String?>? {
    if (intent == null || intent.action != Intent.ACTION_SEND || intent.type?.startsWith("text/") != true) return null
    if (intent.getBooleanExtra(TAKEN, false)) return null
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
    if (text.isNullOrBlank()) return null

    intent.putExtra(TAKEN, true)
    val title = intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: intent.getStringExtra(Intent.EXTRA_TITLE)
    return mapOf("text" to text, "title" to title, "app" to referrer)
  }
}
