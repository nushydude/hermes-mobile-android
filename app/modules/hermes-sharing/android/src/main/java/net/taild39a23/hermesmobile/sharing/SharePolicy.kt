package net.taild39a23.hermesmobile.sharing

import java.util.Locale
import java.util.UUID

internal const val PDF = "application/pdf"
internal const val PLAIN_TEXT = "text/plain"
private const val LONGEST_NAME = 120

/** Pure input checks used before accepting external Android content. */
internal object SharePolicy {
  val allowedMimes = setOf("image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif")
  private val heifBrands = setOf("heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1")

  fun validId(id: String): Boolean = try { UUID.fromString(id).toString() == id } catch (_: Exception) { false }
  fun contentUri(scheme: String?): Boolean = scheme == "content"

  /**
   * Whether an address names a private file of this app. Another app cannot read it, but it can ask this
   * app to. A chat that the owner shared as a file is meant for other apps, so it can come back.
   */
  fun privateFile(authority: String?, path: String?, packageName: String): Boolean {
    if (authority?.substringAfterLast('@')?.startsWith("$packageName.") != true) return false
    val parts = path.orEmpty().removePrefix("/").split('/')
    return parts.size != 3 || parts.take(2) != listOf("cached_expo_files", "hermes-exports")
  }

  fun mime(resolved: String?, declared: String?): String? {
    val actual = resolved?.lowercase(Locale.ROOT) ?: return null
    val requested = declared?.lowercase(Locale.ROOT) ?: return null
    if (actual !in allowedMimes || (requested != "image/*" && requested != actual)) return null
    return actual
  }

  /** What the content of a shared document must be: a PDF or text. Null for a picture, sound or video. */
  fun documentMime(resolved: String?, declared: String?): String? {
    val type = listOf(resolved, declared)
      .mapNotNull { it?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT) }
      .firstOrNull { it.isNotEmpty() && it != "application/octet-stream" } ?: return null
    return when {
      type == PDF -> PDF
      type.substringBefore('/') in setOf("image", "audio", "video") -> null
      else -> PLAIN_TEXT
    }
  }

  /** Readers find the mark of a PDF also after other bytes, within the first 1,024. */
  fun pdfHeaderMatches(header: ByteArray): Boolean = header.toString(Charsets.ISO_8859_1).contains("%PDF-")

  private fun textCharset(header: ByteArray) = when {
    header.size < 2 -> Charsets.UTF_8
    header[0] == 0xff.toByte() && header[1] == 0xfe.toByte() -> Charsets.UTF_16LE
    header[0] == 0xfe.toByte() && header[1] == 0xff.toByte() -> Charsets.UTF_16BE
    else -> Charsets.UTF_8
  }

  /** Whether a part of a file can be text. Only UTF-16, which says so at the start, has zero bytes. */
  fun partIsText(header: ByteArray, part: ByteArray, count: Int): Boolean =
    textCharset(header) != Charsets.UTF_8 || (0 until count).none { part[it] == 0.toByte() }

  /** The start of a text file, so that the owner sees what another app shares. */
  fun excerpt(header: ByteArray): String = header.toString(textCharset(header))
    .removePrefix("\uFEFF").trimEnd('\uFFFD')
    .replace(Regex("[\\p{Cntrl}&&[^\n]]+"), " ").trim().take(300)

  /** A name without a path. A long one keeps its ending, which says what the file is. */
  fun fileName(name: String?): String? {
    val clean = name?.replace(Regex("[\\\\/\\p{Cntrl}]"), "_")?.trim() ?: return null
    if (clean.length <= LONGEST_NAME) return clean.ifBlank { null }
    val ending = clean.substringAfterLast('.', "").takeIf { it.length in 1..10 }?.let { ".$it" } ?: ""
    return clean.take(LONGEST_NAME - ending.length).trim() + ending
  }

  fun imageHeaderMatches(mime: String, header: ByteArray): Boolean {
    fun ascii(start: Int, end: Int): String = if (header.size >= end) header.copyOfRange(start, end).toString(Charsets.US_ASCII) else ""
    return when (mime) {
      "image/png" -> header.size >= 8 && header.copyOfRange(0, 8).contentEquals(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
      "image/jpeg" -> header.size >= 3 && header[0] == 0xff.toByte() && header[1] == 0xd8.toByte() && header[2] == 0xff.toByte()
      "image/gif" -> ascii(0, 6) in setOf("GIF87a", "GIF89a")
      "image/webp" -> ascii(0, 4) == "RIFF" && ascii(8, 12) == "WEBP"
      "image/heic", "image/heif" -> ascii(4, 8) == "ftyp" &&
        (ascii(8, 12) in heifBrands || (16 until header.size - 3 step 4).any { ascii(it, it + 4) in heifBrands })
      else -> false
    }
  }
}
