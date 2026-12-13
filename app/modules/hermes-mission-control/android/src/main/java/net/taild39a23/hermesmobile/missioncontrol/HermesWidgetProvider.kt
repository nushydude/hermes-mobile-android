package net.taild39a23.hermesmobile.missioncontrol

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class HermesWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    val snapshot = loadSnapshot(context)
    for (appWidgetId in appWidgetIds) {
      appWidgetManager.updateAppWidget(appWidgetId, buildRemoteViews(context, appWidgetId, snapshot))
    }
  }

  companion object {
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
        val originHash = if (json.isNull(MissionControlSnapshot.KEY_ORIGIN_HASH)) {
          ""
        } else {
          json.optString(MissionControlSnapshot.KEY_ORIGIN_HASH, "")
        }
        if (cleared) {
          return SnapshotStoreState(
            snapshot = MissionControlSnapshot.EMPTY,
            highWaterEpoch = highWaterEpoch,
            cleared = true,
            originHash = originHash,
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
          originHash = originHash,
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
        .put(MissionControlSnapshot.KEY_ORIGIN_HASH, state.originHash)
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
      origin: String? = null,
    ): Boolean = synchronized(storageLock) {
      val current = loadStoreStateLocked(context)
      val next = SnapshotStoreFence.applyWrite(current, snapshot, origin) ?: return false
      writeStoreStateLocked(context, next)
      true
    }

    fun clearSnapshot(
      context: Context,
      snapshotEpoch: Long? = null,
      origin: String? = null,
    ): Boolean = synchronized(storageLock) {
      val current = loadStoreStateLocked(context)
      val next = SnapshotStoreFence.applyClear(current, snapshotEpoch, origin) ?: return false
      writeStoreStateLocked(context, next)
      true
    }

    fun requestUpdate(context: Context) {
      val manager = AppWidgetManager.getInstance(context) ?: return
      val component = ComponentName(context, HermesWidgetProvider::class.java)
      val appWidgetIds = manager.getAppWidgetIds(component)
      if (appWidgetIds.isEmpty()) return
      val snapshot = loadSnapshot(context)
      for (appWidgetId in appWidgetIds) {
        manager.updateAppWidget(appWidgetId, buildRemoteViews(context, appWidgetId, snapshot))
      }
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
      views.setTextViewText(R.id.hermes_widget_headline, snapshot.formatWidgetHeadline(nowMs))
      views.setTextViewText(R.id.hermes_widget_subtitle, snapshot.formatWidgetSubtitle(nowMs))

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
