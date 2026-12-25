package net.taild39a23.hermesmobile.missioncontrol

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.Date

class HermesWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    draw(context, appWidgetManager, appWidgetIds)
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ACTION_REDRAW) requestUpdate(context) else super.onReceive(context, intent)
  }

  companion object {
    private const val ACTION_REDRAW = "net.taild39a23.hermesmobile.REDRAW_WIDGET"
    private const val SNAPSHOT_FILE_NAME = "hermes_mission_control_snapshot.json"
    private const val SNAPSHOT_TMP_FILE_NAME = "hermes_mission_control_snapshot.json.tmp"
    private val storageLock = Any()

    private fun snapshotFile(context: Context): File =
      File(context.noBackupFilesDir, SNAPSHOT_FILE_NAME)

    private fun tempSnapshotFile(context: Context): File =
      File(context.noBackupFilesDir, SNAPSHOT_TMP_FILE_NAME)

    private fun loadStoreStateLocked(context: Context): SnapshotStoreState {
      val file = snapshotFile(context)
      if (!file.isFile) return SnapshotStoreState()
      return try {
        val raw = file.readText(Charsets.UTF_8)
        if (raw.isBlank()) return SnapshotStoreState()
        val json = JSONObject(raw)
        val highWaterEpoch = json.optLong(MissionControlSnapshot.KEY_SNAPSHOT_EPOCH, 0L).coerceAtLeast(0L)
        val cleared = json.optBoolean(MissionControlSnapshot.KEY_CLEARED, false)
        if (cleared) {
          return SnapshotStoreState(
            snapshot = MissionControlSnapshot.EMPTY,
            highWaterEpoch = highWaterEpoch,
            cleared = true,
          )
        }
        val connection = if (json.isNull(MissionControlSnapshot.KEY_CONNECTION)) {
          MissionControlSnapshot.CONNECTION_OFFLINE
        } else {
          json.optString(MissionControlSnapshot.KEY_CONNECTION, MissionControlSnapshot.CONNECTION_OFFLINE)
        }
        val headline = if (json.isNull(MissionControlSnapshot.KEY_HEADLINE)) {
          ""
        } else {
          json.optString(MissionControlSnapshot.KEY_HEADLINE, "")
        }
        val showTitles = json.optBoolean(MissionControlSnapshot.KEY_SHOW_TITLES, false)
        val snapshot = MissionControlSnapshot.sanitize(
          runningCount = json.optInt(MissionControlSnapshot.KEY_RUNNING_COUNT, 0),
          attentionCount = json.optInt(MissionControlSnapshot.KEY_ATTENTION_COUNT, 0),
          subagentCount = json.optInt(MissionControlSnapshot.KEY_SUBAGENT_COUNT, 0),
          processCount = json.optInt(MissionControlSnapshot.KEY_PROCESS_COUNT, 0),
          delegationPaused = json.optBoolean(MissionControlSnapshot.KEY_DELEGATION_PAUSED, false),
          connection = connection,
          headline = headline,
          updatedAtMs = json.optLong(MissionControlSnapshot.KEY_UPDATED_AT_MS, 0L),
          showTitles = showTitles,
          snapshotEpoch = highWaterEpoch,
        )
        SnapshotStoreState(
          snapshot = snapshot,
          highWaterEpoch = highWaterEpoch,
          cleared = false,
        )
      } catch (_: Exception) {
        SnapshotStoreState()
      }
    }

    private fun writeStoreStateLocked(context: Context, state: SnapshotStoreState) {
      val clean = state.snapshot
      val payload = JSONObject()
        .put(MissionControlSnapshot.KEY_RUNNING_COUNT, clean.runningCount)
        .put(MissionControlSnapshot.KEY_ATTENTION_COUNT, clean.attentionCount)
        .put(MissionControlSnapshot.KEY_SUBAGENT_COUNT, clean.subagentCount)
        .put(MissionControlSnapshot.KEY_PROCESS_COUNT, clean.processCount)
        .put(MissionControlSnapshot.KEY_DELEGATION_PAUSED, clean.delegationPaused)
        .put(MissionControlSnapshot.KEY_CONNECTION, clean.connection)
        .put(MissionControlSnapshot.KEY_HEADLINE, clean.headline)
        .put(MissionControlSnapshot.KEY_UPDATED_AT_MS, clean.updatedAtMs)
        .put(MissionControlSnapshot.KEY_SHOW_TITLES, clean.showTitles)
        .put(MissionControlSnapshot.KEY_SNAPSHOT_EPOCH, state.highWaterEpoch)
        .put(MissionControlSnapshot.KEY_CLEARED, state.cleared)
      val dir = context.noBackupFilesDir
      if (!dir.exists()) dir.mkdirs()
      val temporary = tempSnapshotFile(context)
      val target = snapshotFile(context)
      try {
        FileOutputStream(temporary).use { output ->
          output.write(payload.toString().toByteArray(Charsets.UTF_8))
          output.fd.sync()
        }
        if (!temporary.renameTo(target)) {
          throw IllegalStateException("Could not save mission control snapshot")
        }
      } finally {
        if (temporary.exists()) temporary.delete()
      }
    }

    fun loadSnapshot(context: Context): MissionControlSnapshot = synchronized(storageLock) {
      loadStoreStateLocked(context).snapshot
    }

    fun saveSnapshot(
      context: Context,
      snapshot: MissionControlSnapshot,
    ): Boolean = synchronized(storageLock) {
      val current = loadStoreStateLocked(context)
      val next = SnapshotStoreFence.applyWrite(current, snapshot) ?: return false
      writeStoreStateLocked(context, next)
      true
    }

    fun clearSnapshot(
      context: Context,
      snapshotEpoch: Long? = null,
    ): Boolean = synchronized(storageLock) {
      val current = loadStoreStateLocked(context)
      val next = SnapshotStoreFence.applyClear(current, snapshotEpoch) ?: return false
      writeStoreStateLocked(context, next)
      true
    }

    fun requestUpdate(context: Context) {
      val manager = AppWidgetManager.getInstance(context) ?: return
      val component = ComponentName(context, HermesWidgetProvider::class.java)
      val appWidgetIds = manager.getAppWidgetIds(component)
      if (appWidgetIds.isNotEmpty()) draw(context, manager, appWidgetIds)
    }

    private fun draw(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
      val snapshot = loadSnapshot(context)
      for (appWidgetId in appWidgetIds) {
        manager.updateAppWidget(appWidgetId, buildRemoteViews(context, appWidgetId, snapshot))
      }
      drawAgainWhenStale(context, snapshot)
    }

    /**
     * The app can stop without a last word. This alarm needs no permission and does not wake the
     * phone. It comes when the phone is next in use, and each new status moves it.
     */
    private fun drawAgainWhenStale(context: Context, snapshot: MissionControlSnapshot) {
      val alarms = context.getSystemService(AlarmManager::class.java) ?: return
      val redraw = PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, HermesWidgetProvider::class.java).setAction(ACTION_REDRAW),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val staleAt = snapshot.staleAtMs()
      if (staleAt == null) alarms.cancel(redraw) else alarms.set(AlarmManager.RTC, staleAt, redraw)
    }

    internal fun buildLaunchIntent(context: Context, snapshot: MissionControlSnapshot): Intent {
      val deepLink = Intent(Intent.ACTION_VIEW, Uri.parse(snapshot.deepLinkUri()))
        .setPackage(context.packageName)
        .addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        )
      if (deepLink.resolveActivity(context.packageManager) != null) {
        return deepLink
      }
      return context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        ?: deepLink
    }

    private fun buildRemoteViews(
      context: Context,
      appWidgetId: Int,
      snapshot: MissionControlSnapshot,
    ): RemoteViews {
      val nowMs = System.currentTimeMillis()
      val views = RemoteViews(context.packageName, R.layout.hermes_widget)
      val clock = { time: Long -> DateFormat.getTimeFormat(context).format(Date(time)) }
      views.setTextViewText(R.id.hermes_widget_headline, snapshot.formatWidgetHeadline(nowMs, clock))
      views.setTextViewText(R.id.hermes_widget_subtitle, snapshot.formatWidgetSubtitle(nowMs, clock))

      val badge = snapshot.formatAttentionBadge()
      if (badge != null) {
        views.setViewVisibility(R.id.hermes_widget_badge, View.VISIBLE)
        views.setTextViewText(R.id.hermes_widget_badge, badge)
      } else {
        views.setViewVisibility(R.id.hermes_widget_badge, View.GONE)
      }

      val intent = buildLaunchIntent(context, snapshot)
      val pendingIntent = PendingIntent.getActivity(
        context,
        appWidgetId,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      views.setOnClickPendingIntent(R.id.hermes_widget_root, pendingIntent)
      return views
    }
  }
}
