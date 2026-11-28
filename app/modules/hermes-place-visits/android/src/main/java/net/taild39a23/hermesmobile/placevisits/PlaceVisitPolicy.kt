package net.taild39a23.hermesmobile.placevisits

import java.net.URI
import java.util.Locale

/** Validation at the native boundary; never accept a general-purpose URL as a destination. */
internal object PlaceVisitPolicy {
  private val dnsLabel = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
  // A canonical unpadded base64url encoding of 32 bytes has two zero pad bits.
  private val codePattern = Regex("pvc1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]")

  fun validOrigin(origin: String): Boolean {
    val uri = try { URI(origin) } catch (_: Exception) { return false }
    val host = uri.host ?: return false
    if (uri.scheme != "https" || uri.rawUserInfo != null || uri.rawPath != "" ||
      uri.rawQuery != null || uri.rawFragment != null || uri.port !in -1..65535 || uri.port == 0 ||
      host != host.lowercase(Locale.ROOT) || !host.endsWith(".ts.net") || host.length > 253) return false
    val labels = host.split('.')
    return labels.size >= 3 && labels.all { dnsLabel.matches(it) } &&
      uri.rawAuthority == host + if (uri.port == -1) "" else ":${uri.port}"
  }

  fun validCode(code: String) = codePattern.matches(code)
  fun validName(name: String) = name.isNotEmpty() && name == name.trim() && name.length <= 40 &&
    name.none { Character.isISOControl(it) }
  fun validKind(kind: String) = kind == "work" || kind == "other"
  fun bucket(time: Long) = Math.floorDiv(time, 300_000L) * 300_000L
  fun nextGapRevision(value: String) = (value.toIntOrNull() ?: 0) + 1
  fun fenceIdentity(generation: Long) = "hermes-place-visits://geofence/$generation"
  fun wireExpired(type: String, state: String, start: Long, end: Long?, delivered: Boolean, now: Long): Boolean {
    val timestamp = if (type == "gap" || state == "complete") end ?: return true else start
    val age = if (type == "visit" && state == "unknown_end" && delivered) 90L * 86_400_000 else 7L * 86_400_000
    // Leave one bucket of transit and clock margin before the server's age boundary.
    return timestamp < bucket(now - age) + 300_000L
  }
}
