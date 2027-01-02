package net.taild39a23.hermesmobile.missioncontrol

import org.junit.Assert.*
import org.junit.Test

class MissionControlSnapshotTest {
  /** The time of day when each status below was sent. */
  private fun clock(time: Long): String {
    assertEquals(1_700_000_000_000L, time)
    return "14:32"
  }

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
    val defaultPrivate = MissionControlSnapshot.fromMap(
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
    assertEquals(0, defaultPrivate.runningCount)
    assertEquals(0, defaultPrivate.attentionCount)
    assertEquals(2, defaultPrivate.subagentCount)
    assertEquals(0, defaultPrivate.processCount)
    assertTrue(defaultPrivate.delegationPaused)
    assertEquals(MissionControlSnapshot.CONNECTION_ONLINE, defaultPrivate.connection)
    assertFalse(defaultPrivate.showTitles)
    assertEquals("", defaultPrivate.headline)
    assertEquals(0L, defaultPrivate.updatedAtMs)
    assertEquals(0L, defaultPrivate.snapshotEpoch)

    val optInTitles = MissionControlSnapshot.fromMap(
      mapOf(
        "connection" to "CONNECTED",
        "headline" to "  Waiting\tfor\napproval  ",
        "showTitles" to true,
        "snapshotEpoch" to 7L,
        "updatedAtMs" to 1_700_000_000_000L,
      )
    )
    assertTrue(optInTitles.showTitles)
    assertEquals("Waiting for approval", optInTitles.headline)
    assertEquals(7L, optInTitles.snapshotEpoch)
    assertEquals(1_700_000_000_000L, optInTitles.updatedAtMs)
    assertEquals(MissionControlSnapshot.CONNECTION_RECONNECTING, MissionControlSnapshot.normalizeConnection("connecting"))
    assertEquals(MissionControlSnapshot.CONNECTION_OFFLINE, MissionControlSnapshot.normalizeConnection("unknown"))
  }

  @Test fun formatsWidgetAndTileSubtitlesAndDeepLinksWithDefaultTitleScrubbing() {
    val nowMs = 1_700_000_060_000L
    val updatedAtMs = 1_700_000_000_000L

    // Default (showTitles = false) scrubs sensitive session titles and tool names.
    val anonymousAttention = MissionControlSnapshot.sanitize(
      runningCount = 2,
      attentionCount = 1,
      subagentCount = 1,
      processCount = 3,
      delegationPaused = false,
      connection = "online",
      headline = "Payroll Review · running bash_exec",
      updatedAtMs = updatedAtMs,
    )
    assertFalse(anonymousAttention.showTitles)
    assertEquals("", anonymousAttention.headline)
    assertTrue(anonymousAttention.isActive(nowMs))
    assertEquals("hermesmobile://inbox", anonymousAttention.deepLinkUri())
    assertEquals("1 alert", anonymousAttention.formatAttentionBadge())
    assertEquals("1 item needs attention", anonymousAttention.formatWidgetHeadline(nowMs) { clock(it) })
    assertFalse(anonymousAttention.formatWidgetHeadline(nowMs) { clock(it) }.contains("Payroll"))
    assertFalse(anonymousAttention.formatWidgetHeadline(nowMs) { clock(it) }.contains("bash_exec"))
    assertEquals("Online at 14:32 · 2 running · 1 subagent · 3 processes", anonymousAttention.formatWidgetSubtitle(nowMs) { clock(it) })
    assertEquals("1 alert · 2 run", anonymousAttention.formatTileSubtitle(nowMs))

    // Even if a raw snapshot object carries a headline while showTitles is false, formatting scrubs it.
    val unSanitizedObj = MissionControlSnapshot(
      runningCount = 1,
      connection = "online",
      headline = "Secret Project Alpha",
      updatedAtMs = updatedAtMs,
      showTitles = false,
    )
    assertEquals("1 active task", unSanitizedObj.formatWidgetHeadline(nowMs) { clock(it) })

    // Opt-in (showTitles = true) displays the sanitized headline.
    val optInAttention = MissionControlSnapshot.sanitize(
      runningCount = 2,
      attentionCount = 1,
      subagentCount = 1,
      processCount = 3,
      delegationPaused = false,
      connection = "online",
      headline = "Approval needed for shell task",
      updatedAtMs = updatedAtMs,
      showTitles = true,
    )
    assertTrue(optInAttention.showTitles)
    assertEquals("Approval needed for shell task", optInAttention.formatWidgetHeadline(nowMs) { clock(it) })

    val pausedIdle = MissionControlSnapshot.sanitize(
      runningCount = 0,
      attentionCount = 0,
      delegationPaused = true,
      connection = "online",
      headline = "",
      updatedAtMs = updatedAtMs,
    )
    assertFalse(pausedIdle.isActive(nowMs))
    assertEquals("hermesmobile://ops", pausedIdle.deepLinkUri())
    assertNull(pausedIdle.formatAttentionBadge())
    assertEquals("Delegation paused", pausedIdle.formatWidgetHeadline(nowMs) { clock(it) })
    assertEquals("Online at 14:32 · Paused", pausedIdle.formatWidgetSubtitle(nowMs) { clock(it) })
    assertEquals("Paused", pausedIdle.formatTileSubtitle(nowMs))

    val offlineIdle = MissionControlSnapshot.EMPTY
    assertFalse(offlineIdle.isStale(nowMs))
    assertFalse(offlineIdle.isActive(nowMs))
    assertEquals("hermesmobile://ops", offlineIdle.deepLinkUri())
    assertEquals("Offline", offlineIdle.formatWidgetHeadline(nowMs) { clock(it) })
    assertEquals("Offline · Idle", offlineIdle.formatWidgetSubtitle(nowMs) { clock(it) })
    assertEquals("Offline", offlineIdle.formatTileSubtitle(nowMs))
  }

  @Test fun enforcesFreshnessAndStalenessAgeBoundaries() {
    val updatedAtMs = 1_700_000_000_000L
    val snapshot = MissionControlSnapshot.sanitize(
      runningCount = 2,
      attentionCount = 0,
      connection = "online",
      updatedAtMs = updatedAtMs,
    )

    // Just before 15m threshold -> fresh and active.
    val justFresh = updatedAtMs + MissionControlSnapshot.STALE_THRESHOLD_MS - 1L
    assertFalse(snapshot.isStale(justFresh))
    assertTrue(snapshot.isActive(justFresh))
    assertEquals(updatedAtMs + MissionControlSnapshot.STALE_THRESHOLD_MS, snapshot.staleAtMs(justFresh))
    assertEquals("2 active tasks", snapshot.formatWidgetHeadline(justFresh) { clock(it) })
    assertEquals("Online at 14:32 · 2 running", snapshot.formatWidgetSubtitle(justFresh) { clock(it) })
    assertEquals("2 running", snapshot.formatTileSubtitle(justFresh))

    // At 15m threshold -> stale; never claims live Online or Active.
    val atThreshold = updatedAtMs + MissionControlSnapshot.STALE_THRESHOLD_MS
    assertTrue(snapshot.isStale(atThreshold))
    assertFalse(snapshot.isActive(atThreshold))
    assertNull(snapshot.staleAtMs(atThreshold))
    assertEquals("Last known at 14:32 · 2 were running", snapshot.formatWidgetHeadline(atThreshold) { clock(it) })
    assertEquals("Last known at 14:32 · 2 running", snapshot.formatWidgetSubtitle(atThreshold) { clock(it) })
    assertEquals("Last known · 15m ago", snapshot.formatTileSubtitle(atThreshold))
    assertFalse(snapshot.formatWidgetSubtitle(atThreshold) { clock(it) }.contains("Online"))

    // Multi-hour and multi-day stale formatting.
    val twoHours = updatedAtMs + 2L * 3_600_000L
    assertEquals("Last known at 14:32 · 2 running", snapshot.formatWidgetSubtitle(twoHours) { clock(it) })
    val twoDays = updatedAtMs + 2L * 86_400_000L
    assertEquals("Last known · 2d ago · 2 running", snapshot.formatWidgetSubtitle(twoDays) { clock(it) })

    // Missing updatedAtMs while claiming online cannot advertise live Online status.
    val missingTimestampOnline = MissionControlSnapshot.sanitize(
      runningCount = 0,
      attentionCount = 0,
      connection = "online",
      updatedAtMs = 0L,
    )
    assertTrue(missingTimestampOnline.isStale(twoHours))
    assertEquals("Last known", missingTimestampOnline.formatWidgetHeadline(twoHours) { clock(it) })
    assertEquals("Last known · Idle", missingTimestampOnline.formatWidgetSubtitle(twoHours) { clock(it) })
  }

  @Test fun enforcesMonotonicEpochAndClearFencing() {
    var state = SnapshotStoreState()
    val epoch1 = MissionControlSnapshot.sanitize(
      runningCount = 1,
      connection = "online",
      updatedAtMs = 1_000L,
      snapshotEpoch = 1L,
    )
    val epoch2 = MissionControlSnapshot.sanitize(
      runningCount = 2,
      connection = "online",
      updatedAtMs = 2_000L,
      snapshotEpoch = 2L,
    )

    state = SnapshotStoreFence.applyWrite(state, epoch2)!!
    assertEquals(2L, state.highWaterEpoch)
    assertFalse(state.cleared)

    // Stale write from older epoch is rejected.
    assertNull(SnapshotStoreFence.applyWrite(state, epoch1))

    // Clear at epoch 2 succeeds and blocks late completion at epoch <= 2.
    state = SnapshotStoreFence.applyClear(state, snapshotEpoch = 2L)!!
    assertTrue(state.cleared)
    assertEquals(MissionControlSnapshot.EMPTY, state.snapshot)
    assertNull(SnapshotStoreFence.applyWrite(state, epoch2))
    assertNull(SnapshotStoreFence.applyWrite(state, epoch1))

    // Newer epoch 3 restores snapshot; stale clear from epoch 2 cannot wipe epoch 3.
    val epoch3 = epoch2.copy(runningCount = 3, updatedAtMs = 3_000L, snapshotEpoch = 3L)
    state = SnapshotStoreFence.applyWrite(state, epoch3)!!
    assertFalse(state.cleared)
    assertEquals(3, state.snapshot.runningCount)
    assertNull(SnapshotStoreFence.applyClear(state, snapshotEpoch = 2L))
    assertEquals(3, state.snapshot.runningCount)

    // Un-epoched clear (e.g. sign-out path) clears snapshot while preserving highWaterEpoch = 3.
    state = SnapshotStoreFence.applyClear(state, snapshotEpoch = null)!!
    assertTrue(state.cleared)
    assertEquals(3L, state.highWaterEpoch)
    assertNull(SnapshotStoreFence.applyWrite(state, epoch3))
    assertNull(SnapshotStoreFence.applyWrite(state, MissionControlSnapshot.sanitize(runningCount = 1, connection = "online")))

    // Epoch 4 succeeds cleanly after clear.
    val epoch4 = epoch3.copy(runningCount = 1, updatedAtMs = 4_000L, snapshotEpoch = 4L)
    state = SnapshotStoreFence.applyWrite(state, epoch4)!!
    assertFalse(state.cleared)
    assertEquals(1, state.snapshot.runningCount)

    // Backward-compatible un-epoched caller works when no epoch has been claimed yet.
    var legacyState = SnapshotStoreState()
    val legacyWrite = MissionControlSnapshot.sanitize(runningCount = 1, connection = "online", updatedAtMs = 5_000L)
    legacyState = SnapshotStoreFence.applyWrite(legacyState, legacyWrite)!!
    assertEquals(1, legacyState.snapshot.runningCount)
    legacyState = SnapshotStoreFence.applyClear(legacyState)!!
    assertTrue(legacyState.cleared)
  }
}
