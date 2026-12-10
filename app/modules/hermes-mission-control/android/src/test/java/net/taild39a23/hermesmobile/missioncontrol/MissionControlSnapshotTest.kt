package net.taild39a23.hermesmobile.missioncontrol

import org.junit.Assert.*
import org.junit.Test

class MissionControlSnapshotTest {
  @Test fun sanitizesHeadlineControlsLengthAndSecrets() {
    val withControls = "Deploy\u0000\n\tbuild\r\nready\u001Fnow"
    assertEquals("Deploy build ready now", MissionControlSnapshot.sanitizeHeadline(withControls))

    val longHeadline = "a".repeat(140)
    val capped = MissionControlSnapshot.sanitizeHeadline(longHeadline)
    assertEquals(MissionControlSnapshot.MAX_HEADLINE_LENGTH, capped.length)
    assertTrue(capped.endsWith("\u2026"))

    val withToken = "Auth Bearer secret-token-12345 and sk-abcdefgh12345678 failed"
    val redacted = MissionControlSnapshot.sanitizeHeadline(withToken)
    assertFalse(redacted.contains("secret-token-12345"))
    assertFalse(redacted.contains("sk-abcdefgh12345678"))
    assertTrue(redacted.contains("[redacted]"))
  }

  @Test fun clampsNegativeValuesAndNormalizesConnection() {
    val snapshot = MissionControlSnapshot.fromMap(
      mapOf(
        "runningCount" to -3,
        "attentionCount" to -1,
        "subagentCount" to 2,
        "processCount" to -5,
        "delegationPaused" to true,
        "connection" to "CONNECTED",
        "headline" to "  Waiting\tfor\napproval  ",
        "updatedAtMs" to -99L,
      )
    )
    assertEquals(0, snapshot.runningCount)
    assertEquals(0, snapshot.attentionCount)
    assertEquals(2, snapshot.subagentCount)
    assertEquals(0, snapshot.processCount)
    assertTrue(snapshot.delegationPaused)
    assertEquals(MissionControlSnapshot.CONNECTION_ONLINE, snapshot.connection)
    assertEquals("Waiting for approval", snapshot.headline)
    assertEquals(0L, snapshot.updatedAtMs)
    assertEquals(MissionControlSnapshot.CONNECTION_RECONNECTING, MissionControlSnapshot.normalizeConnection("connecting"))
    assertEquals(MissionControlSnapshot.CONNECTION_OFFLINE, MissionControlSnapshot.normalizeConnection("unknown"))
  }

  @Test fun formatsWidgetAndTileSubtitlesAndDeepLinks() {
    val activeAttention = MissionControlSnapshot.sanitize(
      runningCount = 2,
      attentionCount = 1,
      subagentCount = 1,
      processCount = 3,
      delegationPaused = false,
      connection = "online",
      headline = "Approval needed for shell task",
      updatedAtMs = 1_700_000_000_000L,
    )
    assertTrue(activeAttention.isActive())
    assertEquals("hermesmobile://inbox", activeAttention.deepLinkUri())
    assertEquals("1 alert", activeAttention.formatAttentionBadge())
    assertEquals("Approval needed for shell task", activeAttention.formatWidgetHeadline())
    assertEquals("Online · 2 running · 1 subagent · 3 processes", activeAttention.formatWidgetSubtitle())
    assertEquals("1 alert · 2 run", activeAttention.formatTileSubtitle())

    val pausedIdle = MissionControlSnapshot.sanitize(
      runningCount = 0,
      attentionCount = 0,
      delegationPaused = true,
      connection = "online",
      headline = "",
    )
    assertFalse(pausedIdle.isActive())
    assertEquals("hermesmobile://ops", pausedIdle.deepLinkUri())
    assertNull(pausedIdle.formatAttentionBadge())
    assertEquals("Delegation paused", pausedIdle.formatWidgetHeadline())
    assertEquals("Online · Paused", pausedIdle.formatWidgetSubtitle())
    assertEquals("Paused", pausedIdle.formatTileSubtitle())

    val offlineIdle = MissionControlSnapshot.EMPTY
    assertFalse(offlineIdle.isActive())
    assertEquals("hermesmobile://ops", offlineIdle.deepLinkUri())
    assertEquals("Offline", offlineIdle.formatWidgetHeadline())
    assertEquals("Offline · Idle", offlineIdle.formatWidgetSubtitle())
    assertEquals("Offline", offlineIdle.formatTileSubtitle())
  }
}
