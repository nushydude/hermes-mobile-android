package net.taild39a23.hermesmobile.sharing

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/** A file in the cloud is fetched when it is read. */
private const val PICKED_DEADLINE_MS = 60_000L
private const val TOO_LARGE = "The file is larger than 16 MB. Hermes takes no more in one file."
private const val EMPTY = "The file is empty."

/** What the app with the file calls it. Null if it gives no usable name. */
internal fun Context.displayName(uri: Uri): String? = try {
  contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
    val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
    if (index < 0 || !cursor.moveToFirst()) null else SharePolicy.fileName(cursor.getString(index))
  }
} catch (_: Exception) { null }

/**
 * Copies a file that the owner picked to the cache of this app, because what another app gives can
 * change size, or be gone at the second read. Returns the reason in `error` when that fails.
 */
internal fun copyPickedFile(
  context: Context, uri: Uri, work: BoundedWork = ShareLock.providerWork, deadline: Long = PICKED_DEADLINE_MS
): Map<String, Any> {
  val copy = File(context.cacheDir, "hermes-picked-${UUID.randomUUID()}")
  return try {
    require(SharePolicy.contentUri(uri.scheme))
    val (name, size) = work.run(deadline, task = { active ->
      val input = requireNotNull(context.contentResolver.openInputStream(uri))
      input.use {
        check(active.get()) // Opening it can take longer than the caller waits.
        FileOutputStream(copy).use { output ->
          val buffer = ByteArray(32 * 1024)
          var total = 0L
          while (true) {
            val count = input.read(buffer)
            check(active.get())
            if (count < 0) break
            total += count
            require(total <= MAX_DOCUMENT_BYTES) { TOO_LARGE }
            output.write(buffer, 0, count)
          }
          require(total > 0) { EMPTY }
          (context.displayName(uri) ?: "attachment") to total
        }
      }
    }, cleanup = { copy.delete() })
    mapOf("uri" to Uri.fromFile(copy).toString(), "name" to name, "size" to size)
  } catch (error: Exception) {
    mapOf("error" to when {
      error is ShareWorkTimeout -> "Reading the file took too long. Try again, or save it on the phone first."
      error.message == TOO_LARGE || error.message == EMPTY -> error.message!!
      else -> "Could not read the file. Try again, or save it on the phone first."
    })
  } finally {
    // The picker keeps the right to read a file until the app is removed. One read is enough.
    try {
      context.contentResolver.releasePersistableUriPermission(
        uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
    } catch (_: Exception) {}
  }
}
