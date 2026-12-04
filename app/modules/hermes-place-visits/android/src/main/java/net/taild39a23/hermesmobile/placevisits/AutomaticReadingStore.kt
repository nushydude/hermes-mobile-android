package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import android.location.Location
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.UUID

internal data class AutomaticBatch(val generation: Long, val credential: CredentialStore.Credential, val readings: List<Pair<String, String>>)

/** An independent queue so raw readings never enter the existing named-visit outbox. */
internal class AutomaticReadingStore(context: Context, private val clock: () -> Long = System::currentTimeMillis) {
  private val context = context
  private val file = File(context.noBackupFilesDir, "automatic-readings-v2.db")
  private lateinit var db: SQLiteDatabase
  private fun <T> transaction(block: () -> T): T = synchronized(PlaceVisitLock.lock) {
    db = SQLiteDatabase.openOrCreateDatabase(file, null)
    try {
      // Android requires the query API for pragmas that return a result row.
      db.rawQuery("PRAGMA secure_delete=ON", null).use { result ->
        if (!result.moveToFirst() || result.getInt(0) != 1)
          throw SQLiteException("secure_delete_unavailable")
      }
      db.execSQL("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
      db.execSQL("CREATE TABLE IF NOT EXISTS readings (id TEXT PRIMARY KEY, captured INTEGER NOT NULL, payload TEXT NOT NULL)")
      db.execSQL("CREATE INDEX IF NOT EXISTS idx_readings_captured ON readings(captured)")
      db.beginTransaction()
      try { val value = block(); db.setTransactionSuccessful(); value }
      finally { db.endTransaction() }
    } finally { db.close() }
  }
  private fun get(key: String, fallback: String = ""): String =
    db.rawQuery("SELECT value FROM meta WHERE key=?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else fallback }
  private fun put(key: String, value: Any) {
    db.execSQL("INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)", arrayOf(key, value.toString()))
  }
  private fun fingerprint(credential: CredentialStore.Credential): String =
    MessageDigest.getInstance("SHA-256").digest((credential.origin + "\u0000" + credential.token).toByteArray())
      .joinToString("") { "%02x".format(it) }
  private fun disable() {
    put("generation", get("generation", "0").toLong() + 1)
    put("enabled", "false")
    put("credential", "")
    put("captureReason", "")
    db.execSQL("DELETE FROM readings")
  }
  private fun validateCredential() {
    val credential = CredentialStore.load(context)
    if (get("enabled") == "true" && (credential == null || get("credential") != fingerprint(credential))) {
      disable()
      put("reason", "automatic_pair_again")
    }
  }
  private fun prune(now: Long) {
    val expired = db.compileStatement("DELETE FROM readings WHERE captured < ?").use {
      it.bindLong(1, now - RETENTION)
      it.executeUpdateDelete()
    }
    if (expired > 0) put("expired", get("expired", "0").toLong() + expired)
  }
  fun enable(credential: CredentialStore.Credential): Long = transaction {
    disable()
    put("credential", fingerprint(credential))
    put("enabled", "true")
    put("reason", "")
    put("captureReason", "automatic_capture_unavailable")
    put("expired", 0)
    put("started", clock())
    put("lastCapture", "")
    put("lastUpload", "")
    get("generation").toLong()
  }
  fun pause(): Long = transaction {
    val previous = get("generation", "0").toLong()
    disable()
    put("reason", "")
    previous
  }
  fun status(): Map<String, Any?> = transaction {
    validateCredential()
    prune(clock())
    val count = db.rawQuery("SELECT count(*) FROM readings", null).use { it.moveToFirst(); it.getInt(0) }
    mapOf("enabled" to (get("enabled") == "true"), "captureReason" to get("captureReason").ifEmpty { null }, "reason" to get("reason").ifEmpty { null },
      "pendingCount" to count, "lastCaptureAt" to get("lastCapture").toLongOrNull(),
      "lastUploadAt" to get("lastUpload").toLongOrNull(), "expiredCount" to get("expired", "0").toLong())
  }
  fun generation(): Long? = transaction {
    validateCredential()
    if (get("enabled") == "true") get("generation", "0").toLong() else null
  }
  fun add(expected: Long, locations: List<Location>) = transaction {
    validateCredential()
    if (get("enabled") != "true" || get("generation", "0").toLong() != expected) return@transaction
    val now = clock()
    prune(now)
    for (location in locations) {
      val timestamp = location.time
      if (timestamp < maxOf(now - RETENTION, get("started", "0").toLong()) || timestamp > now + 60_000 || !location.hasAccuracy() ||
        !location.latitude.isFinite() || location.latitude !in -90.0..90.0 ||
        !location.longitude.isFinite() || location.longitude !in -180.0..180.0 ||
        !location.accuracy.isFinite() || location.accuracy <= 0f) continue
      if (db.rawQuery("SELECT 1 FROM readings WHERE captured=? LIMIT 1", arrayOf(timestamp.toString())).use { it.moveToFirst() }) continue
      val id = UUID.randomUUID().toString()
      val reading = JSONObject().put("id", id).put("capturedAt", timestamp).put("latitude", location.latitude)
        .put("longitude", location.longitude).put("accuracyMeters", location.accuracy.toDouble())
      db.execSQL("INSERT INTO readings VALUES (?,?,?)", arrayOf<Any>(id, timestamp, reading.toString()))
      val last = get("lastCapture").toLongOrNull() ?: 0L
      if (timestamp > last) put("lastCapture", timestamp)
    }
    val excess = db.compileStatement("DELETE FROM readings WHERE rowid IN (SELECT rowid FROM readings ORDER BY captured DESC, rowid DESC LIMIT -1 OFFSET 2160)").use {
      it.executeUpdateDelete()
    }
    if (excess > 0) put("expired", get("expired", "0").toLong() + excess)
  }
  fun batch(expectedGeneration: Long): AutomaticBatch? = transaction {
    validateCredential()
    val credential = CredentialStore.load(context)
    prune(clock())
    if (credential == null || get("enabled") != "true" || get("generation").toLongOrNull() != expectedGeneration ||
      get("reason").isNotEmpty()) return@transaction null
    val readings = mutableListOf<Pair<String, String>>()
    db.rawQuery("SELECT id,payload FROM readings ORDER BY captured,rowid LIMIT 32", null).use {
      while (it.moveToNext()) readings.add(it.getString(0) to it.getString(1))
    }
    if (readings.isEmpty()) null else AutomaticBatch(get("generation").toLong(), credential, readings)
  }
  fun acknowledge(batch: AutomaticBatch) = transaction {
    validateCredential()
    val current = CredentialStore.load(context)
    if (current != batch.credential || get("enabled") != "true" || get("generation").toLongOrNull() != batch.generation) return@transaction
    for ((id, _) in batch.readings) db.execSQL("DELETE FROM readings WHERE id=?", arrayOf(id))
    put("lastUpload", clock())
  }
  fun fail(batch: AutomaticBatch, reason: String) = transaction {
    validateCredential()
    val current = CredentialStore.load(context)
    if (current == batch.credential && get("enabled") == "true" && get("generation").toLongOrNull() == batch.generation) put("reason", reason)
  }
  fun disableIfCurrent(batch: AutomaticBatch, reason: String): Boolean = transaction {
    validateCredential()
    val current = CredentialStore.load(context)
    if (current != batch.credential || get("enabled") != "true" || get("generation").toLongOrNull() != batch.generation) return@transaction false
    disable()
    put("reason", reason)
    true
  }
  // A timed-out registration may complete late. Rotate the fence without
  // discarding consent or queued readings, so its callbacks cannot be accepted.
  fun captureFailed(expected: Long): Boolean = transaction {
    validateCredential()
    if (!AutomaticSyncPolicy.currentGeneration(get("enabled") == "true", expected, get("generation").toLongOrNull())) return@transaction false
    put("generation", expected + 1)
    put("captureReason", "automatic_capture_unavailable")
    true
  }
  fun captureResult(expected: Long, success: Boolean) = transaction {
    validateCredential()
    if (AutomaticSyncPolicy.currentGeneration(get("enabled") == "true", expected, get("generation").toLongOrNull()))
      put("captureReason", if (success) "" else "automatic_capture_unavailable")
  }
  fun retry(): Long? = transaction {
    validateCredential()
    if (get("enabled") != "true") return@transaction null
    put("reason", "")
    get("generation").toLong()
  }
  companion object { const val RETENTION = 72L * 60 * 60 * 1000 }
}
