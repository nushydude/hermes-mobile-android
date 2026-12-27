package net.taild39a23.hermesmobile.sharing

import android.content.Context
import android.content.Intent
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.WeakHashMap
import java.util.concurrent.atomic.AtomicBoolean

private const val MAX_SHARES = 20
private const val MAX_FILES = 10
private const val MAX_TEXT = 100_000
private const val MAX_IMAGE_BYTES = 25L * 1024 * 1024
/** Hermes takes no more in one file. */
internal const val MAX_DOCUMENT_BYTES = 16L * 1024 * 1024
private const val MAX_TOTAL_BYTES = 100L * 1024 * 1024
// Leave 16 MiB for bounded text manifests and temporary metadata within a 256 MiB inbox budget.
private const val MAX_INBOX_COPY_BYTES = 240L * 1024 * 1024
private const val FREE_SPACE_RESERVE_BYTES = 64L * 1024 * 1024
private const val PROVIDER_DEADLINE_MS = 15_000L
internal const val SHARE_WAITS = "Share inbox is full. This share will wait while the app is open; open or discard another share."
internal const val SHARE_REFUSED = "Could not save this share because the inbox is full. Make room, then share it again."
internal const val SHARE_NOT_SAVED = "Could not save the shared item. Please try sharing it again."
private const val MARKER = "net.taild39a23.hermesmobile.PRIVATE_SHARE_MARKER"
private val ORPHAN_PATTERN = Regex("^([0-9a-f-]{36})(?:-[0-9]\\.(?:bin|part)|\\.json\\.tmp)$")
private const val PRIVATE_FILE = "The other app named a private file of Hermes Mobile, so nothing was read."
private val SAFE_SHARE_ERRORS = setOf(
  PRIVATE_FILE,
  "Shared text is too long (limit 100,000 characters).",
  "A share can include up to 10 files.",
  "This share has no supported text, image or document.",
  "Only files shared through Android are supported.",
  "This file type is unsupported or does not match the share.",
  "Shared files exceed the total 100 MB limit.",
  "A shared file is too large. The limit is 25 MB for an image, 16 MB for a document and 100 MB for all.",
  "A shared file is empty.",
  "The contents of a shared file do not match its type."
)

/** The single process-wide lock serializes copies, manifests and discards across module instances. */
internal object ShareLock {
  val lock = Any()
  val processNonce: String = UUID.randomUUID().toString()
  val intents = WeakHashMap<Intent, String>()
  /** The last notice about each share that could not be saved. */
  val reported = WeakHashMap<Intent, String>()
  val providerWork = BoundedWork(2)
  var quota: ShareQuota? = null
  var deferred: Intent? = null
}
private class ShareInboxFull : Exception()
private data class PreparedFile(val name: String, val mime: String, val size: Long, val excerpt: String)

/** What Android shared with the app, kept in private storage until the owner uses or discards it. */
internal class ShareInbox(private val context: Context) {
  /** Saves a new share. Returns a notice for the owner when it could not be saved. */
  fun receive(intent: Intent): String? = synchronized(ShareLock.lock) {
    save(intent).also { if (it != null) ShareLock.reported[intent] = it }
  }

  /**
   * Saves the shares that wait, and returns every saved one. A share that cannot be saved does not
   * hide the others: `notice` gets the reason, once for each share.
   */
  fun pending(launch: Intent?, notice: (String) -> Unit): List<Map<String, Any>> = synchronized(ShareLock.lock) {
    val directory = inboxDirectory()
    cleanupOrphans(directory)
    val waiting = ShareLock.deferred?.takeIf { manifestFiles(directory).size < MAX_SHARES }
    for (intent in listOfNotNull(waiting, launch)) {
      val problem = save(intent)
      if (problem != null && ShareLock.reported.put(intent, problem) != problem) notice(problem)
    }
    readShares()
  }

  fun discard(id: String) = synchronized(ShareLock.lock) {
    require(SharePolicy.validId(id)) { "Invalid share identifier" }
    val directory = inboxDirectory()
    val manifest = owned(directory, "$id.json")
    if (manifest.exists() && !manifest.delete()) throw IllegalStateException("Could not remove the shared item")
    // Without its manifest the share is gone. Each read of the inbox removes files that are left.
    cleanupOrphans(directory)
  }

  /** Holds the global lock. One share can wait in memory for room in the inbox. */
  private fun save(intent: Intent): String? {
    if (ShareLock.deferred === intent) ShareLock.deferred = null
    return try {
      ingest(intent)
      null
    } catch (_: ShareInboxFull) {
      if (ShareLock.deferred != null) SHARE_REFUSED else {
        ShareLock.deferred = intent
        SHARE_WAITS
      }
    } catch (_: Exception) {
      SHARE_NOT_SAVED
    }
  }

  private fun inboxDirectory(): File {
    // Keeps captures across process death but excludes private shares from automatic cloud backups.
    val directory = File(context.noBackupFilesDir, "hermes-share-inbox").canonicalFile
    if (!directory.exists() && !directory.mkdirs()) throw IllegalStateException("Could not open share inbox")
    if (!directory.isDirectory) throw IllegalStateException("Could not open share inbox")
    return directory
  }

  private fun owned(directory: File, name: String): File {
    val file = File(directory, name).canonicalFile
    require(file.parentFile == directory) { "Invalid share path" }
    return file
  }

  /** Holds the global lock. An invalid payload is recorded as a non-sensitive actionable error. */
  private fun ingest(intent: Intent) {
    val directory = inboxDirectory()
    cleanupOrphans(directory)
    if (ShareLock.intents.containsKey(intent)) return
    val marker = intent.getStringExtra(MARKER)
    if (marker != null && marker.startsWith("${ShareLock.processNonce}:")) {
      val id = marker.substringAfter(':')
      if (SharePolicy.validId(id)) { ShareLock.intents[intent] = id; return }
    }
    if (manifestFiles(directory).size >= MAX_SHARES) throw ShareInboxFull()

    val id = UUID.randomUUID().toString()
    val createdAt = System.currentTimeMillis()
    val quota = ShareLock.quota ?: ShareQuota(directory, MAX_INBOX_COPY_BYTES, FREE_SPACE_RESERVE_BYTES).also { ShareLock.quota = it }
    val copied = mutableListOf<File>()
    val staging = mutableListOf<File>()
    val manifest = JSONObject().put("id", id).put("createdAt", createdAt)
    var savedText = ""
    try {
      val rawText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        ?: intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString() ?: ""
      require(rawText.length <= MAX_TEXT) { "Shared text is too long (limit 100,000 characters)." }
      savedText = rawText
      ChatShortcuts.chosenChat(intent)?.let { manifest.put("chat", it) }
      val uris = readUris(intent)
      require(rawText.isNotBlank() || uris.isNotEmpty()) { "This share has no supported text, image or document." }
      for (index in uris.indices) staging.add(owned(directory, "$id-$index.part"))
      val prepared = if (uris.isEmpty()) emptyList() else {
        ShareLock.providerWork.run(
            PROVIDER_DEADLINE_MS,
            task = { active ->
              quota.pin(staging)
              try { prepareFiles(uris, intent.type, staging, active, quota) }
              finally { quota.finish(staging) }
            },
            cleanup = { quota.cleanup(staging) }
          )
      }
      val payload = JSONArray()
      for ((index, file) in prepared.withIndex()) {
        val target = owned(directory, "$id-$index.bin")
        if (!staging[index].renameTo(target)) throw IllegalStateException("Could not save shared file")
        copied.add(target)
        payload.put(JSONObject().put("uri", Uri.fromFile(target).toString()).put("name", file.name)
          .put("mime", file.mime).put("size", file.size).put("excerpt", file.excerpt))
      }
      manifest.put("text", rawText).put("images", JSONArray())
        .put(if (sharesImages(intent.type)) "images" else "files", payload)
    } catch (error: Exception) {
      copied.forEach { it.delete() }
      if (error !is ShareWorkTimeout && error !is InterruptedException) quota.cleanup(staging)
      val safeMessage = when (error) {
        is ShareStorageFull -> "Share storage is full or device storage is low. Open or discard a saved share, or free device space, then share the files again."
        is ShareWorkTimeout -> "Reading the shared files took too long. Please try sharing them again."
        is ShareWorkUnavailable -> "The app with the files is busy. Please try sharing again shortly."
        else -> error.message?.takeIf { error is IllegalArgumentException && it in SAFE_SHARE_ERRORS }
          ?: "Could not read the shared item. Please try sharing it again."
      }
      manifest.put("text", savedText).put("images", JSONArray()).put("error", safeMessage)
    }
    // The manifest is the commit point. Incomplete copies never appear in the inbox.
    try {
      writeManifest(directory, id, manifest)
    } catch (error: Exception) {
      copied.forEach { it.delete() }
      quota.cleanup(staging)
      throw error
    }
    ShareLock.intents[intent] = id
    intent.putExtra(MARKER, "${ShareLock.processNonce}:$id")
  }

  /** A share has only images or only documents. */
  private fun sharesImages(declared: String?) = declared?.startsWith("image/", ignoreCase = true) == true

  /** This worker may write only unique staging files; it never publishes or renames a share. */
  private fun prepareFiles(uris: List<Uri>, declared: String?, staging: List<File>, active: AtomicBoolean, quota: ShareQuota): List<PreparedFile> {
    var totalBytes = 0L
    return uris.mapIndexed { index, uri ->
      requireActive(active)
      require(SharePolicy.contentUri(uri.scheme)) { "Only files shared through Android are supported." }
      require(!SharePolicy.privateFile(uri.authority, uri.path, context.packageName)) { PRIVATE_FILE }
      val resolved = context.contentResolver.getType(uri)
      val mime = (if (sharesImages(declared)) SharePolicy.mime(resolved, declared) else SharePolicy.documentMime(resolved, declared))
        ?: throw IllegalArgumentException("This file type is unsupported or does not match the share.")
      requireActive(active)
      val (bytes, excerpt) = copyBounded(uri, staging[index], mime, MAX_TOTAL_BYTES - totalBytes, active, quota)
      requireActive(active)
      totalBytes += bytes
      val name = context.displayName(uri) ?: fallbackName(mime)
      requireActive(active)
      PreparedFile(name, mime, bytes, excerpt)
    }
  }

  private fun requireActive(active:AtomicBoolean) {
    if (!active.get()) throw IllegalStateException("Share reading was cancelled")
  }

  @Suppress("DEPRECATION")
  private fun readUris(intent: Intent): List<Uri> {
    val uris = linkedSetOf<Uri>()
    fun add(uri: Uri) {
      uris.add(uri)
      require(uris.size <= MAX_FILES) { "A share can include up to 10 files." }
    }
    if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
      intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.forEach { add(it) }
    } else {
      intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { add(it) }
    }
    // Some apps provide ClipData instead of EXTRA_STREAM. Do not duplicate when both are present. With
    // a text or a document it can also be the small picture that Android's share sheet shows.
    if (sharesImages(intent.type) || (uris.isEmpty() && !intent.hasExtra(Intent.EXTRA_TEXT))) {
      intent.clipData?.let { clip ->
        for (index in 0 until clip.itemCount) clip.getItemAt(index).uri?.let { add(it) }
      }
    }
    return uris.toList()
  }

  /** Returns the size, and the start of a text. */
  private fun copyBounded(uri: Uri, target: File, mime: String, remainingTotal: Long, active: AtomicBoolean, quota: ShareQuota): Pair<Long, String> {
    require(remainingTotal > 0) { "Shared files exceed the total 100 MB limit." }
    val image = mime in SharePolicy.allowedMimes
    val limit = minOf(if (image) MAX_IMAGE_BYTES else MAX_DOCUMENT_BYTES, remainingTotal)
    val headerSize = if (image) 64 else 1024
    val header = java.io.ByteArrayOutputStream(headerSize)
    var total = 0L
    requireActive(active)
    val input = context.contentResolver.openInputStream(uri) ?: throw IllegalStateException("File unavailable")
    input.use { stream ->
      requireActive(active)
      quota.open(active) { FileOutputStream(target) }.use { output ->
        val buffer = ByteArray(32 * 1024)
        var emptyReads = 0
        while (true) {
          requireActive(active)
          val count = stream.read(buffer)
          requireActive(active)
          if (count < 0) break
          if (count == 0) {
            if (++emptyReads > 3) throw IllegalStateException("File stream stalled")
            continue
          }
          emptyReads = 0
          total += count
          require(total <= limit) {
            "A shared file is too large. The limit is 25 MB for an image, 16 MB for a document and 100 MB for all."
          }
          if (header.size() < headerSize) header.write(buffer, 0, minOf(count, headerSize - header.size()))
          require(mime != PLAIN_TEXT || SharePolicy.partIsText(header.toByteArray(), buffer, count)) {
            "The contents of a shared file do not match its type."
          }
          quota.write(target, output, buffer, count, active)
        }
        require(total > 0) { "A shared file is empty." }
        val matches = when (mime) {
          PLAIN_TEXT -> true
          PDF -> SharePolicy.pdfHeaderMatches(header.toByteArray())
          else -> SharePolicy.imageHeaderMatches(mime, header.toByteArray())
        }
        require(matches) { "The contents of a shared file do not match its type." }
        requireActive(active)
        output.fd.sync()
        requireActive(active)
      }
    }
    return total to if (mime == PLAIN_TEXT) SharePolicy.excerpt(header.toByteArray()) else ""
  }

  private fun fallbackName(mime: String): String = when (mime) {
    "image/png" -> "image.png"
    "image/gif" -> "image.gif"
    "image/webp" -> "image.webp"
    "image/heic" -> "image.heic"
    "image/heif" -> "image.heif"
    PDF -> "document.pdf"
    PLAIN_TEXT -> "document.txt"
    else -> "image.jpg"
  }

  private fun writeManifest(directory: File, id: String, manifest: JSONObject) {
    val temporary = owned(directory, "$id.json.tmp")
    val target = owned(directory, "$id.json")
    try {
      FileOutputStream(temporary).use { output ->
        output.write(manifest.toString().toByteArray(Charsets.UTF_8))
        output.fd.sync()
      }
      if (!temporary.renameTo(target)) throw IllegalStateException("Could not save shared item")
    } finally { temporary.delete() }
  }

  private fun manifestFiles(directory: File): List<File> = (directory.listFiles() ?: emptyArray())
    .filter { it.isFile && it.name.endsWith(".json") && SharePolicy.validId(it.name.removeSuffix(".json")) }
    .sortedBy { it.lastModified() }

  /** Ingress holds the global lock; timed-out workers may only touch cancelled staging files. */
  private fun cleanupOrphans(directory: File) {
    val live = manifestFiles(directory).map { it.name.removeSuffix(".json") }.toSet()
    for (file in directory.listFiles() ?: emptyArray()) {
      if (!file.isFile) continue
      val match = ORPHAN_PATTERN.matchEntire(file.name) ?: continue
      val id = match.groupValues[1]
      if (SharePolicy.validId(id) && id !in live) {
        val quota = ShareLock.quota ?: ShareQuota(directory, MAX_INBOX_COPY_BYTES, FREE_SPACE_RESERVE_BYTES).also { ShareLock.quota = it }
        quota.cleanup(listOf(file))
      }
    }
  }

  private fun readShares(): List<Map<String, Any>> {
    val directory = inboxDirectory()
    return manifestFiles(directory).map { file ->
      val id = file.name.removeSuffix(".json")
      try {
        val json = JSONObject(file.readText(Charsets.UTF_8))
        require(json.getString("id") == id)
        fun saved(items: JSONArray): List<Map<String, Any>> {
          require(items.length() <= MAX_FILES)
          return (0 until items.length()).map { index ->
            val item = items.getJSONObject(index)
            val expected = owned(directory, "$id-$index.bin")
            require(item.getString("uri") == Uri.fromFile(expected).toString() && expected.isFile)
            mapOf("uri" to item.getString("uri"), "name" to item.getString("name"), "mime" to item.getString("mime"),
              "size" to item.getLong("size"), "excerpt" to item.optString("excerpt"))
          }
        }
        // A share from before this version has no documents.
        val result = mutableMapOf<String, Any>("id" to id, "text" to json.getString("text"),
          "images" to saved(json.getJSONArray("images")), "files" to saved(json.optJSONArray("files") ?: JSONArray()),
          "createdAt" to json.getLong("createdAt"))
        if (json.has("error")) result["error"] = json.getString("error")
        if (json.has("chat")) result["chat"] = json.getString("chat")
        result
      } catch (_: Exception) {
        mapOf("id" to id, "text" to "", "images" to emptyList<Any>(), "files" to emptyList<Any>(), "createdAt" to file.lastModified(),
          "error" to "Could not read this shared item. Please share it again.")
      }
    }
  }
}
