package net.taild39a23.hermesmobile.missioncontrol

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import android.text.format.DateFormat
import java.util.Date

/**
 * A notification with how much waits for the owner, for the moment they arrive at or leave a saved
 * place. It repeats the counts that the widget shows: it asks the gateway nothing, names no chat and
 * no place, and has no button that decides anything. A tap opens the Inbox.
 */
object CommuteBrief {
  internal const val CHANNEL = "hermes-commute-brief"
  internal const val ID = 17310
  /** Older counts say nothing useful about now. */
  internal const val USEFUL_FOR_MS = 12L * 60 * 60_000
  /** A trip is over by then. */
  private const val SHOWN_FOR_MS = 2L * 60 * 60_000

  /** Creates the channel, so that its sound and lock screen can be chosen before the first brief. */
  fun prepare(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
      NotificationChannel(CHANNEL, "Commute brief", NotificationManager.IMPORTANCE_DEFAULT),
    )
  }

  fun show(context: Context) {
    val notifications = context.getSystemService(NotificationManager::class.java) ?: return
    val status = HermesWidgetProvider.loadSnapshot(context)
    val now = System.currentTimeMillis()
    val (title, detail) = text(status, now) { DateFormat.getTimeFormat(context).format(Date(it)) } ?: return
    val open = PendingIntent.getActivity(
      context,
      ID,
      HermesWidgetProvider.buildLaunchIntent(context, status),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      prepare(context)
      Notification.Builder(context, CHANNEL).setTimeoutAfter(SHOWN_FOR_MS)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context)
    }
    notifications.notify(
      ID,
      builder
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle(title)
        .setContentText(detail)
        .setContentIntent(open)
        .setAutoCancel(true)
        .build(),
    )
  }

  fun withdraw(context: Context) {
    context.getSystemService(NotificationManager::class.java)?.cancel(ID)
  }

  /** Title and detail, or null when nothing is known to wait. [clock] writes a time of day. */
  internal fun text(
    status: MissionControlSnapshot,
    nowMs: Long,
    clock: (Long) -> String,
  ): Pair<String, String>? {
    val waiting = status.attentionCount
    if (waiting == 0 || status.updatedAtMs <= 0L || nowMs - status.updatedAtMs >= USEFUL_FOR_MS) return null
    val items = if (waiting == 1) "1 item" else "$waiting items"
    val time = clock(status.updatedAtMs)
    val connected = status.connection == MissionControlSnapshot.CONNECTION_ONLINE
    if (connected && !status.isStale(nowMs)) {
      val running = when (status.runningCount) {
        0 -> ""
        1 -> "1 task is running. "
        else -> "${status.runningCount} tasks are running. "
      }
      return "$items ${if (waiting == 1) "needs" else "need"} your attention" to "${running}Checked at $time."
    }
    return "$items needed your attention" to
      if (connected) "Last known at $time, so this may have changed."
      else "Hermes was not connected at $time, so this may have changed."
  }
}
