package app.omnethry.nativekit

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

/**
 * Keeps the app running while files go up, and says so. The notification never names a file or a
 * record: anyone can read it on a locked phone.
 */
class UploadService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val manager = getSystemService(NotificationManager::class.java)
    title = intent?.getStringExtra(TITLE) ?: ""
    manager.createNotificationChannel(NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW))
    startForeground(NOTIFICATION, notification(this, 0, 0), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    running = true
    // Asked to stop before it had started: Android insists that it starts first.
    if (!wanted) stopSelf()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    super.onDestroy()
    running = false
  }

  // Android limits how long this kind of service may run. What is left goes later.
  override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

  companion object {
    private const val CHANNEL = "uploads"
    private const val NOTIFICATION = 1
    private const val TITLE = "title"
    private var title = ""
    @Volatile private var running = false
    @Volatile private var wanted = false

    private fun notification(context: Context, sent: Int, total: Int) = Notification.Builder(context, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_upload)
      .setContentTitle(title)
      .setProgress(total, sent, total == 0)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      // Otherwise Android shows it only after ten seconds, and a short upload runs unannounced.
      .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .build()

    /** How much of the file being sent has gone. */
    fun progress(context: Context, sent: Int, total: Int) {
      if (!running) return
      context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification(context, sent, total))
    }

    fun start(context: Context, title: String) {
      wanted = true
      try {
        context.startForegroundService(Intent(context, UploadService::class.java).putExtra(TITLE, title))
      } catch (_: IllegalStateException) {
        // Android does not allow it from the background. The upload goes on without the notice.
      }
    }

    fun stop(context: Context) {
      wanted = false
      if (running) context.stopService(Intent(context, UploadService::class.java))
    }
  }
}
