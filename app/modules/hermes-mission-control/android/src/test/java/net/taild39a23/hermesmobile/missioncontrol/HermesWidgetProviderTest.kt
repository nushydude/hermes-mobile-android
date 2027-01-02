package net.taild39a23.hermesmobile.missioncontrol

import android.app.AlarmManager
import android.app.Application
import android.appwidget.AppWidgetManager
import android.content.Context
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import java.io.File

/** What the widget says after the app stops, with a real widget manager and alarm manager. */
@RunWith(RobolectricTestRunner::class)
class HermesWidgetProviderTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val widgets = shadowOf(AppWidgetManager.getInstance(context))
  private val alarms = shadowOf(context.getSystemService(AlarmManager::class.java))
  private val provider = HermesWidgetProvider()
  private val file = File(context.noBackupFilesDir, "hermes_mission_control_snapshot.json")
  private var widget = 0

  @Before fun setUp() {
    context.noBackupFilesDir.listFiles()?.forEach(File::delete)
    widget = widgets.createWidget(HermesWidgetProvider::class.java, R.layout.hermes_widget)
  }

  private fun show(ageMinutes: Long, running: Int = 2) {
    val time = System.currentTimeMillis() - ageMinutes * 60_000L
    val status = MissionControlSnapshot.sanitize(runningCount = running, connection = "online", updatedAtMs = time)
    file.delete() // Windows, unlike Android, cannot rename a new file over it.
    assertTrue(HermesWidgetProvider.saveSnapshot(context, status))
    HermesWidgetProvider.requestUpdate(context)
  }
  private fun subtitle() = widgets.getViewFor(widget).findViewById<TextView>(R.id.hermes_widget_subtitle).text.toString()

  @Test fun aStatusNamesItsTimeAndIsDrawnAgainWhenItGetsOld() {
    show(ageMinutes = 0)
    assertTrue(subtitle(), Regex("Online at \\d{1,2}:\\d{2}.* · 2 running").matches(subtitle()))
    val alarm = alarms.scheduledAlarms.single()
    assertEquals(AlarmManager.RTC, alarm.type)
    assertEquals(HermesWidgetProvider.loadSnapshot(context).updatedAtMs + 15 * 60_000L, alarm.triggerAtMs)

    // Each new status moves the alarm.
    show(ageMinutes = 0, running = 3)
    assertEquals(1, alarms.scheduledAlarms.size)
  }

  @Test fun theAlarmDrawsAStoppedAppAsLastKnown() {
    show(ageMinutes = 0)
    val redraw = shadowOf(alarms.scheduledAlarms.single().operation).savedIntent
    // The app stopped here. Only the saved status gets older.
    val old = System.currentTimeMillis() - 16 * 60_000L
    file.writeText(file.readText().replace(Regex("\"updated_at_ms\":\\d+"), "\"updated_at_ms\":$old"))
    provider.onReceive(context as Context, redraw)
    assertTrue(subtitle(), Regex("Last known at \\d{1,2}:\\d{2}.* · 2 running").matches(subtitle()))
    assertTrue(alarms.scheduledAlarms.isEmpty())
  }
}
