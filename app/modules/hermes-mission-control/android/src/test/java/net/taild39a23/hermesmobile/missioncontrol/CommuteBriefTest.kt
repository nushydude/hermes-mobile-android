package net.taild39a23.hermesmobile.missioncontrol

import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class CommuteBriefTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val notifications = context.getSystemService(NotificationManager::class.java)
  private val now = 1_800_000_000_000L
  private val minute = 60_000L

  @Before fun setUp() { context.noBackupFilesDir.listFiles()?.forEach { it.delete() } }

  private fun status(waiting: Int, running: Int = 0, ageMinutes: Long = 0, connection: String = "online", at: Long = now) =
    MissionControlSnapshot.sanitize(
      attentionCount = waiting,
      runningCount = running,
      connection = connection,
      headline = "Private chat name",
      showTitles = true,
      updatedAtMs = at - ageMinutes * minute,
    )
  private fun text(status: MissionControlSnapshot) =
    CommuteBrief.text(status, now) { "${(now - it) / minute} minutes ago" }

  @Test fun saysWhatWaitsAndWhenThatWasKnown() {
    assertEquals("1 item needs your attention" to "Checked at 14 minutes ago.", text(status(1, ageMinutes = 14)))
    assertEquals("2 items need your attention" to "1 task is running. Checked at 0 minutes ago.", text(status(2, running = 1)))
    assertEquals("2 items need your attention" to "3 tasks are running. Checked at 0 minutes ago.", text(status(2, running = 3)))
  }

  @Test fun oldCountsAreNotShownAsCurrent() {
    assertEquals(
      "1 item needed your attention" to "Last known at 15 minutes ago, so this may have changed.",
      text(status(1, running = 4, ageMinutes = 15)),
    )
    // The app repeats its status while it is offline, so the time is not that of the counts.
    assertEquals(
      "2 items needed your attention" to "Hermes was not connected at 1 minutes ago, so this may have changed.",
      text(status(2, ageMinutes = 1, connection = "offline")),
    )
    assertEquals(2, text(status(2, ageMinutes = 12 * 60 - 1))?.first?.first()?.digitToInt())
    assertNull(text(status(2, ageMinutes = 12 * 60)))
  }

  @Test fun staysQuietWhenNothingIsKnownToWait() {
    assertNull(text(status(0, running = 3)))
    assertNull(text(MissionControlSnapshot.EMPTY))
    CommuteBrief.show(context)
    assertTrue(notifications.activeNotifications.isEmpty())
  }

  @Test fun itsChannelIsThereBeforeTheFirstBrief() {
    CommuteBrief.prepare(context)
    assertEquals("Commute brief", notifications.getNotificationChannel(CommuteBrief.CHANNEL).name)
    assertTrue(notifications.activeNotifications.isEmpty())
  }

  @Test fun showsOneNotificationThatOnlyOpensTheInbox() {
    HermesWidgetProvider.saveSnapshot(context, status(2, at = System.currentTimeMillis()))
    CommuteBrief.show(context)
    CommuteBrief.show(context)
    val shown = notifications.activeNotifications.single().notification
    val texts = listOf(Notification.EXTRA_TITLE, Notification.EXTRA_TEXT).map { shown.extras.getCharSequence(it).toString() }
    assertEquals("2 items need your attention", texts[0])
    assertTrue(texts[1], texts[1].startsWith("Checked at "))
    assertNull(shown.actions)
    assertEquals(Notification.VISIBILITY_PRIVATE, shown.visibility)
    assertTrue(shown.timeoutAfter > 0)
    assertEquals("Commute brief", notifications.getNotificationChannel(shown.channelId).name)
    val opens = shadowOf(shown.contentIntent)
    assertTrue(opens.isActivity)

    CommuteBrief.withdraw(context)
    assertTrue(notifications.activeNotifications.isEmpty())
  }
}
