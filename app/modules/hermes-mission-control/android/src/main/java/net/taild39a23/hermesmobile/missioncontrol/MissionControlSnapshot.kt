package net.taild39a23.hermesmobile.missioncontrol


/**
 * Privacy-preserving mission-control summary persisted for the home-screen widget
 * and Quick Settings tile. Never stores credentials, tokens, or raw prompts.
 */
data class MissionControlSnapshot(
  val runningCount: Int = 0,
  val attentionCount: Int = 0,
  val subagentCount: Int = 0,
  val processCount: Int = 0,
  val delegationPaused: Boolean = false,
  val connection: String = CONNECTION_OFFLINE,
  val headline: String = "",
  val updatedAtMs: Long = 0L,
  val showTitles: Boolean = false,
  val snapshotEpoch: Long = 0L,
) {
  fun isStale(nowMs: Long = System.currentTimeMillis()): Boolean {
    if (updatedAtMs <= 0L) {
      return connection != CONNECTION_OFFLINE || runningCount > 0 || attentionCount > 0
    }
    val ageMs = (nowMs - updatedAtMs).coerceAtLeast(0L)
    return ageMs >= STALE_THRESHOLD_MS
  }

  /** When a status that nobody repeats starts to count as old. Null when it already does. */
  fun staleAtMs(nowMs: Long = System.currentTimeMillis()): Long? =
    if (updatedAtMs <= 0L || isStale(nowMs)) null else updatedAtMs + STALE_THRESHOLD_MS

  fun isActive(nowMs: Long = System.currentTimeMillis()): Boolean =
    !isStale(nowMs) && (runningCount > 0 || attentionCount > 0)

  fun deepLinkUri(): String = if (attentionCount > 0) DEEP_LINK_INBOX else DEEP_LINK_OPS

  fun formatAttentionBadge(): String? {
    if (attentionCount <= 0) return null
    return if (attentionCount == 1) "1 alert" else "$attentionCount alerts"
  }

  fun formatStaleAge(nowMs: Long = System.currentTimeMillis()): String {
    if (updatedAtMs <= 0L) return ""
    val ageMs = (nowMs - updatedAtMs).coerceAtLeast(0L)
    val minutes = ageMs / 60_000L
    if (minutes < 1L) return "<1m ago"
    if (minutes < 60L) return "${minutes}m ago"
    val hours = minutes / 60L
    if (hours < 24L) return "${hours}h ago"
    val days = hours / 24L
    return "${days}d ago"
  }

  private fun stalePrefix(nowMs: Long): String {
    val age = formatStaleAge(nowMs)
    return if (age.isNotEmpty()) "Last known · $age" else "Last known"
  }

  /** The widget can stay as it is for half an hour, which would make an age in minutes wrong. */
  private fun staleWidgetPrefix(nowMs: Long, clock: (Long) -> String): String =
    if (updatedAtMs > 0L && nowMs - updatedAtMs < DAY_MS) "Last known at ${clock(updatedAtMs)}" else stalePrefix(nowMs)

  /** [clock] writes a time of day. The status names its time, because Android draws a widget rarely. */
  fun formatWidgetHeadline(nowMs: Long = System.currentTimeMillis(), clock: (Long) -> String): String {
    if (isStale(nowMs)) {
      val prefix = staleWidgetPrefix(nowMs, clock)
      return when {
        showTitles && headline.isNotEmpty() -> "$prefix · $headline"
        attentionCount == 1 -> "$prefix · 1 needed attention"
        attentionCount > 1 -> "$prefix · $attentionCount needed attention"
        runningCount == 1 -> "$prefix · 1 was running"
        runningCount > 1 -> "$prefix · $runningCount were running"
        delegationPaused -> "$prefix · Delegation paused"
        else -> prefix
      }
    }
    if (showTitles && headline.isNotEmpty()) return headline
    return when {
      attentionCount == 1 -> "1 item needs attention"
      attentionCount > 1 -> "$attentionCount items need attention"
      runningCount == 1 -> "1 active task"
      runningCount > 1 -> "$runningCount active tasks"
      delegationPaused -> "Delegation paused"
      connection == CONNECTION_ONLINE -> "Connected and idle"
      connection == CONNECTION_RECONNECTING -> "Reconnecting..."
      else -> "Offline"
    }
  }

  fun formatWidgetSubtitle(nowMs: Long = System.currentTimeMillis(), clock: (Long) -> String): String {
    val statusLead = when {
      isStale(nowMs) -> staleWidgetPrefix(nowMs, clock)
      updatedAtMs > 0L -> "${connectionLabel()} at ${clock(updatedAtMs)}"
      else -> connectionLabel()
    }
    val parts = mutableListOf(statusLead)
    if (runningCount > 0) {
      parts.add("$runningCount running")
    }
    if (subagentCount > 0) {
      parts.add(if (subagentCount == 1) "1 subagent" else "$subagentCount subagents")
    }
    if (processCount > 0) {
      parts.add(if (processCount == 1) "1 process" else "$processCount processes")
    }
    if (delegationPaused) {
      parts.add("Paused")
    }
    if (parts.size == 1 && attentionCount == 0) {
      parts.add("Idle")
    }
    return parts.joinToString(" · ")
  }

  fun formatTileSubtitle(nowMs: Long = System.currentTimeMillis()): String {
    if (isStale(nowMs)) return stalePrefix(nowMs)
    return when {
      attentionCount > 0 && runningCount > 0 -> "$attentionCount alert · $runningCount run"
      attentionCount == 1 -> "1 needs attention"
      attentionCount > 1 -> "$attentionCount need attention"
      runningCount > 0 && delegationPaused -> "$runningCount running · Paused"
      runningCount > 0 -> "$runningCount running"
      delegationPaused -> "Paused"
      connection == CONNECTION_ONLINE -> "Idle"
      connection == CONNECTION_RECONNECTING -> "Reconnecting"
      else -> "Offline"
    }
  }

  private fun connectionLabel(): String = when (connection) {
    CONNECTION_ONLINE -> "Online"
    CONNECTION_RECONNECTING -> "Reconnecting"
    else -> "Offline"
  }

  companion object {
    const val PREFS_NAME = "hermes_mission_control"
    const val MAX_HEADLINE_LENGTH = 96
    const val STALE_THRESHOLD_MS = 15L * 60L * 1000L
    private const val DAY_MS = 24L * 60L * 60L * 1000L

    const val CONNECTION_ONLINE = "online"
    const val CONNECTION_RECONNECTING = "reconnecting"
    const val CONNECTION_OFFLINE = "offline"

    const val DEEP_LINK_INBOX = "hermesmobile://inbox"
    const val DEEP_LINK_OPS = "hermesmobile://ops"

    const val KEY_RUNNING_COUNT = "running_count"
    const val KEY_ATTENTION_COUNT = "attention_count"
    const val KEY_SUBAGENT_COUNT = "subagent_count"
    const val KEY_PROCESS_COUNT = "process_count"
    const val KEY_DELEGATION_PAUSED = "delegation_paused"
    const val KEY_CONNECTION = "connection"
    const val KEY_HEADLINE = "headline"
    const val KEY_UPDATED_AT_MS = "updated_at_ms"
    const val KEY_SHOW_TITLES = "show_titles"
    const val KEY_SNAPSHOT_EPOCH = "snapshot_epoch"
    const val KEY_CLEARED = "cleared"

    private val CONTROL_CHARS = Regex("[\\u0000-\\u001F\\u007F-\\u009F]+")
    private val WHITESPACE = Regex("\\s+")
    private val SECRET_PATTERNS = Regex(
      "(?i)(?:bearer\\s+\\S+|(?:sk|ghp|gho|glpat|xox[baprs])-[A-Za-z0-9_-]{8,}|(?:token|api[_-]?key|secret|password)\\s*[=:]\\s*\\S+)"
    )

    val EMPTY = MissionControlSnapshot()

    fun sanitize(
      runningCount: Int = 0,
      attentionCount: Int = 0,
      subagentCount: Int = 0,
      processCount: Int = 0,
      delegationPaused: Boolean = false,
      connection: String? = null,
      headline: String? = null,
      updatedAtMs: Long = 0L,
      showTitles: Boolean = false,
      snapshotEpoch: Long = 0L,
    ): MissionControlSnapshot = MissionControlSnapshot(
      runningCount = runningCount.coerceAtLeast(0),
      attentionCount = attentionCount.coerceAtLeast(0),
      subagentCount = subagentCount.coerceAtLeast(0),
      processCount = processCount.coerceAtLeast(0),
      delegationPaused = delegationPaused,
      connection = normalizeConnection(connection),
      headline = if (showTitles) sanitizeHeadline(headline) else "",
      updatedAtMs = updatedAtMs.coerceAtLeast(0L),
      showTitles = showTitles,
      snapshotEpoch = snapshotEpoch.coerceAtLeast(0L),
    )

    fun fromMap(raw: Map<String, Any?>?): MissionControlSnapshot {
      if (raw == null) return EMPTY
      return sanitize(
        runningCount = asInt(raw["runningCount"]),
        attentionCount = asInt(raw["attentionCount"]),
        subagentCount = asInt(raw["subagentCount"]),
        processCount = asInt(raw["processCount"]),
        delegationPaused = asBoolean(raw["delegationPaused"]),
        connection = raw["connection"] as? String,
        headline = raw["headline"] as? String,
        updatedAtMs = asLong(raw["updatedAtMs"]),
        showTitles = asBoolean(raw["showTitles"]),
        snapshotEpoch = asLong(raw["snapshotEpoch"]),
      )
    }

    internal fun parseLongOrNull(value: Any?): Long? = when (value) {
      is Number -> value.toLong()
      is String -> value.toLongOrNull()
      else -> null
    }

    fun normalizeConnection(raw: String?): String = when (raw?.trim()?.lowercase()) {
      CONNECTION_ONLINE, "connected" -> CONNECTION_ONLINE
      CONNECTION_RECONNECTING, "connecting" -> CONNECTION_RECONNECTING
      else -> CONNECTION_OFFLINE
    }

    fun sanitizeHeadline(raw: String?): String {
      if (raw.isNullOrEmpty()) return ""
      val withoutControls = CONTROL_CHARS.replace(raw, " ")
      val redacted = SECRET_PATTERNS.replace(withoutControls, "[redacted]")
      val collapsed = WHITESPACE.replace(redacted, " ").trim()
      if (collapsed.length <= MAX_HEADLINE_LENGTH) return collapsed
      return collapsed.take(MAX_HEADLINE_LENGTH - 1).trimEnd() + "\u2026"
    }

    private fun asInt(value: Any?): Int = when (value) {
      is Number -> value.toInt()
      is String -> value.toIntOrNull() ?: 0
      else -> 0
    }

    private fun asLong(value: Any?): Long = when (value) {
      is Number -> value.toLong()
      is String -> value.toLongOrNull() ?: 0L
      else -> 0L
    }

    private fun asBoolean(value: Any?): Boolean = when (value) {
      is Boolean -> value
      is String -> value.equals("true", ignoreCase = true)
      else -> false
    }
  }
}

internal data class SnapshotStoreState(
  val snapshot: MissionControlSnapshot = MissionControlSnapshot.EMPTY,
  val highWaterEpoch: Long = 0L,
  val cleared: Boolean = false,
)

internal object SnapshotStoreFence {
  fun applyWrite(
    current: SnapshotStoreState,
    incoming: MissionControlSnapshot,
  ): SnapshotStoreState? {
    val clean = MissionControlSnapshot.sanitize(
      runningCount = incoming.runningCount,
      attentionCount = incoming.attentionCount,
      subagentCount = incoming.subagentCount,
      processCount = incoming.processCount,
      delegationPaused = incoming.delegationPaused,
      connection = incoming.connection,
      headline = incoming.headline,
      updatedAtMs = incoming.updatedAtMs,
      showTitles = incoming.showTitles,
      snapshotEpoch = incoming.snapshotEpoch,
    )
    val incomingEpoch = clean.snapshotEpoch
    if (incomingEpoch > 0L) {
      if (incomingEpoch < current.highWaterEpoch) return null
      if (incomingEpoch == current.highWaterEpoch && current.cleared) return null
      return SnapshotStoreState(
        snapshot = clean,
        highWaterEpoch = incomingEpoch,
        cleared = false,
      )
    }
    if (current.highWaterEpoch > 0L) return null
    return SnapshotStoreState(
      snapshot = clean,
      highWaterEpoch = 0L,
      cleared = false,
    )
  }

  fun applyClear(
    current: SnapshotStoreState,
    snapshotEpoch: Long? = null,
  ): SnapshotStoreState? {
    val incomingEpoch = snapshotEpoch?.takeIf { it > 0L }
    if (incomingEpoch != null) {
      if (incomingEpoch < current.highWaterEpoch) return null
      return SnapshotStoreState(
        snapshot = MissionControlSnapshot.EMPTY,
        highWaterEpoch = incomingEpoch,
        cleared = true,
      )
    }
    return SnapshotStoreState(
      snapshot = MissionControlSnapshot.EMPTY,
      highWaterEpoch = current.highWaterEpoch,
      cleared = true,
    )
  }
}
