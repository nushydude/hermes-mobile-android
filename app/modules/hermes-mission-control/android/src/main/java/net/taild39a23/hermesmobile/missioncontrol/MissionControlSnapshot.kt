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
) {
  fun isActive(): Boolean = runningCount > 0 || attentionCount > 0

  fun deepLinkUri(): String = if (attentionCount > 0) DEEP_LINK_INBOX else DEEP_LINK_OPS

  fun formatAttentionBadge(): String? {
    if (attentionCount <= 0) return null
    return if (attentionCount == 1) "1 alert" else "$attentionCount alerts"
  }

  fun formatWidgetHeadline(): String {
    if (headline.isNotEmpty()) return headline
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

  fun formatWidgetSubtitle(): String {
    val parts = mutableListOf(connectionLabel())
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

  fun formatTileSubtitle(): String {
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
    ): MissionControlSnapshot = MissionControlSnapshot(
      runningCount = runningCount.coerceAtLeast(0),
      attentionCount = attentionCount.coerceAtLeast(0),
      subagentCount = subagentCount.coerceAtLeast(0),
      processCount = processCount.coerceAtLeast(0),
      delegationPaused = delegationPaused,
      connection = normalizeConnection(connection),
      headline = sanitizeHeadline(headline),
      updatedAtMs = updatedAtMs.coerceAtLeast(0L),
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
      )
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
