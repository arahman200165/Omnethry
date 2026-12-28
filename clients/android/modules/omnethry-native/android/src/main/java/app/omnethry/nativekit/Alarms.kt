package app.omnethry.nativekit

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri

private const val PREFERENCES = "omnethry.reminders"
private const val WANTED = "wanted"
private const val SAID = "said"
private const val TITLE = "title"
private const val CHANNEL_NAME = "channel"
private const val CHANNEL = "reminders"
private const val NOTIFICATION = 2
private const val TRASH_CHANNEL = "trash"
private const val TRASH_NOTIFICATION = 3
private const val FIRE = "app.omnethry.reminder"

/**
 * Local alarms for reminders, so that they are said without the computer. The phone keeps only IDs
 * and times, and the notification reads the same for every one: anyone can read a locked phone.
 */
object Alarms {
  private fun preferences(context: Context) = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  private fun wanted(context: Context): List<Alarm> =
    preferences(context).getStringSet(WANTED, emptySet())!!.mapNotNull(Alarm::read)

  private fun said(context: Context): Set<String> = preferences(context).getStringSet(SAID, emptySet())!!.toSet()

  private fun pending(context: Context, id: String): PendingIntent = PendingIntent.getBroadcast(
    context,
    0,
    // The address tells one alarm from another, so a later one for the same reminder replaces it.
    Intent(context, AlarmReceiver::class.java).setAction(FIRE).setData(Uri.fromParts("reminder", id, null)),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  /** Replaces what was set before. `due` are the reminders the computer says are waiting now. */
  @Synchronized
  fun set(context: Context, alarms: List<Alarm>, due: Set<String>, title: String, channel: String) {
    val manager = context.getSystemService(AlarmManager::class.java)
    wanted(context).forEach { manager.cancel(pending(context, it.id)) }
    val said = AlarmPlan.stillSaid(said(context), alarms)

    val notifications = context.getSystemService(NotificationManager::class.java)
    val shown = notifications.activeNotifications.filter { it.id == NOTIFICATION }.mapNotNull { it.tag }
    AlarmPlan.toTakeDown(shown, due, alarms, said).forEach { notifications.cancel(it, NOTIFICATION) }

    preferences(context).edit()
      .putStringSet(WANTED, alarms.map { it.written() }.toSet())
      .putStringSet(SAID, said)
      .putString(TITLE, title)
      .putString(CHANNEL_NAME, channel)
      .apply()
    restore(context)
  }

  /** Sets what is kept, after a restart or once exact times are allowed. A time that passed goes off now. */
  @Synchronized
  fun restore(context: Context) {
    val manager = context.getSystemService(AlarmManager::class.java)
    val exact = manager.canScheduleExactAlarms()
    AlarmPlan.toSet(wanted(context), said(context)).forEach {
      val operation = pending(context, it.id)
      if (exact) manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, it.at, operation)
      // Android then chooses the moment, which can be late.
      else manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, it.at, operation)
    }
  }

  @Synchronized
  fun clear(context: Context) {
    val manager = context.getSystemService(AlarmManager::class.java)
    wanted(context).forEach { manager.cancel(pending(context, it.id)) }
    val notifications = context.getSystemService(NotificationManager::class.java)
    notifications.activeNotifications.filter { it.id == NOTIFICATION }.forEach {
      notifications.cancel(it.tag, NOTIFICATION)
    }
    notifications.cancel(TRASH_NOTIFICATION)
    preferences(context).edit().clear().apply()
  }

  /** One plain line about the app as a whole, with nothing of any record in it. */
  fun notice(context: Context, title: String, channel: String) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(TRASH_CHANNEL, channel, NotificationManager.IMPORTANCE_DEFAULT),
    )
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?.setAction(Intent.ACTION_VIEW)
      ?.setData(Uri.parse("omnethry:///library?view=trashed"))
    val notification = Notification.Builder(context, TRASH_CHANNEL)
      .setSmallIcon(android.R.drawable.ic_popup_reminder)
      .setContentTitle(title)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
    if (open != null) {
      notification.setContentIntent(PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_IMMUTABLE))
    }
    manager.notify(TRASH_NOTIFICATION, notification.build())
  }

  fun withdrawNotice(context: Context) {
    context.getSystemService(NotificationManager::class.java).cancel(TRASH_NOTIFICATION)
  }

  @Synchronized
  fun say(context: Context, id: String) {
    // Cancelled since it was set.
    val alarm = wanted(context).firstOrNull { it.id == id } ?: return
    val kept = preferences(context)
    kept.edit().putStringSet(SAID, said(context) + alarm.written()).apply()

    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL, kept.getString(CHANNEL_NAME, ""), NotificationManager.IMPORTANCE_HIGH),
    )
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?.setAction(Intent.ACTION_VIEW)
      ?.setData(Uri.parse("omnethry:///"))
    val notification = Notification.Builder(context, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_popup_reminder)
      .setContentTitle(kept.getString(TITLE, ""))
      .setCategory(Notification.CATEGORY_REMINDER)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
    if (open != null) {
      notification.setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE))
    }
    // Refused permission shows nothing, and the reminder still waits in the app.
    manager.notify(id, NOTIFICATION, notification.build())
  }
}

/** An alarm going off. */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.data?.schemeSpecificPart ?: return
    if (intent.action == FIRE) Alarms.say(context, id)
  }
}

/** Android forgets alarms on a restart and an update, and holds them late until exact ones are allowed. */
class RestoreReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED,
      AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED,
      -> Alarms.restore(context)
    }
  }
}
