package app.omnethry.nativekit

/** A reminder's ID and the moment to say so. Nothing that tells what it is about. */
data class Alarm(val id: String, val at: Long) {
  fun written() = "$id|$at"

  companion object {
    fun read(text: String): Alarm? {
      val at = text.substringAfterLast('|').toLongOrNull() ?: return null
      return Alarm(text.substringBeforeLast('|'), at)
    }
  }
}

/** Which alarms to set, told apart from Android so that it can be tested without a phone. */
object AlarmPlan {
  /**
   * The wanted alarms that have not gone off. One whose time moved, say by a snooze, goes off again.
   * A phone whose clock runs ahead has said some that the computer still counts as to come.
   */
  fun toSet(wanted: List<Alarm>, said: Set<String>): List<Alarm> = wanted.filterNot { it.written() in said }

  /** What is worth remembering as said: only what may still be asked for. */
  fun stillSaid(said: Set<String>, wanted: List<Alarm>): Set<String> = said intersect wanted.map { it.written() }.toSet()

  /** Notifications on show for reminders that no longer wait, say because one was dismissed elsewhere. */
  fun toTakeDown(shown: List<String>, due: Set<String>, wanted: List<Alarm>, said: Set<String>): List<String> {
    // Said by this phone and not yet due on the computer: it stays.
    val early = wanted.filter { it.written() in said }.map { it.id }.toSet()
    return shown.filterNot { it in due || it in early }
  }
}
