package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import android.location.Location
import java.io.File
import java.util.UUID

internal data class AutomaticBatch(val generation: Long, val credential: CredentialStore.Credential, val readings: List<Pair<String, String>>)

internal data class ReadingInput(
  val timeMs: Long,
  val latitude: Double,
  val longitude: Double,
  val accuracyMeters: Float,
  val hasAccuracy: Boolean = true,
)

internal sealed class AutomaticBatchResult {
  data class Ready(val batch: AutomaticBatch) : AutomaticBatchResult()
  object Empty : AutomaticBatchResult() {
    override fun toString() = "Empty"
  }
  object Unavailable : AutomaticBatchResult() {
    override fun toString() = "Unavailable"
  }
  object Stale : AutomaticBatchResult() {
    override fun toString() = "Stale"
  }
}

internal interface AutomaticReadingStorage {
  interface Tx {
    fun get(key: String, fallback: String = ""): String
    fun put(key: String, value: Any)
    fun readingCount(): Int
    fun hasReadingAt(captured: Long): Boolean
    fun insertReading(id: String, captured: Long, payload: String)
    fun deleteReadingsBefore(cutoff: Long): Int
    fun trimExcessReadings(keepNewest: Int): Int
    fun fetchBatch(limit: Int): List<Pair<String, String>>
    fun deleteReading(id: String)
    fun deleteAllReadings()
  }

  fun <T> transaction(block: (Tx) -> T): T
}

private class SqliteAutomaticReadingStorage(context: Context) : AutomaticReadingStorage {
  private val file = File(context.noBackupFilesDir, "automatic-readings-v2.db")

  override fun <T> transaction(block: (AutomaticReadingStorage.Tx) -> T): T = synchronized(PlaceVisitLock.lock) {
    val db = SQLiteDatabase.openOrCreateDatabase(file, null)
    try {
      // Android requires the query API for pragmas that return a result row.
      db.rawQuery("PRAGMA secure_delete=ON", null).use { result ->
        if (!result.moveToFirst() || result.getInt(0) != 1)
          throw SQLiteException("secure_delete_unavailable")
      }
      db.execSQL("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
      db.execSQL("CREATE TABLE IF NOT EXISTS readings (id TEXT PRIMARY KEY, captured INTEGER NOT NULL, payload TEXT NOT NULL)")
      db.execSQL("CREATE INDEX IF NOT EXISTS idx_readings_captured ON readings(captured)")
      val tx = object : AutomaticReadingStorage.Tx {
        override fun get(key: String, fallback: String): String =
          db.rawQuery("SELECT value FROM meta WHERE key=?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else fallback }

        override fun put(key: String, value: Any) {
          db.execSQL("INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)", arrayOf(key, value.toString()))
        }

        override fun readingCount(): Int =
          db.rawQuery("SELECT count(*) FROM readings", null).use { it.moveToFirst(); it.getInt(0) }

        override fun hasReadingAt(captured: Long): Boolean =
          db.rawQuery("SELECT 1 FROM readings WHERE captured=? LIMIT 1", arrayOf(captured.toString())).use { it.moveToFirst() }

        override fun insertReading(id: String, captured: Long, payload: String) {
          db.execSQL("INSERT INTO readings VALUES (?,?,?)", arrayOf<Any>(id, captured, payload))
        }

        override fun deleteReadingsBefore(cutoff: Long): Int =
          db.compileStatement("DELETE FROM readings WHERE captured < ?").use {
            it.bindLong(1, cutoff)
            it.executeUpdateDelete()
          }

        override fun trimExcessReadings(keepNewest: Int): Int =
          db.compileStatement("DELETE FROM readings WHERE rowid IN (SELECT rowid FROM readings ORDER BY captured DESC, rowid DESC LIMIT -1 OFFSET $keepNewest)").use {
            it.executeUpdateDelete()
          }

        override fun fetchBatch(limit: Int): List<Pair<String, String>> {
          val readings = mutableListOf<Pair<String, String>>()
          db.rawQuery("SELECT id,payload FROM readings ORDER BY captured,rowid LIMIT $limit", null).use {
            while (it.moveToNext()) readings.add(it.getString(0) to it.getString(1))
          }
          return readings
        }

        override fun deleteReading(id: String) {
          db.execSQL("DELETE FROM readings WHERE id=?", arrayOf(id))
        }

        override fun deleteAllReadings() {
          db.execSQL("DELETE FROM readings")
        }
      }
      db.beginTransaction()
      try {
        val value = block(tx)
        db.setTransactionSuccessful()
        value
      } finally {
        db.endTransaction()
      }
    } finally {
      db.close()
    }
  }
}

/** An independent queue so raw readings never enter the existing named-visit outbox. */
internal class AutomaticReadingStore internal constructor(
  private val readCredential: () -> CredentialReadResult,
  private val storage: AutomaticReadingStorage,
  private val clock: () -> Long = System::currentTimeMillis,
) {
  constructor(context: Context, clock: () -> Long = System::currentTimeMillis) : this(
    readCredential = { CredentialStore.read(context) },
    storage = SqliteAutomaticReadingStorage(context),
    clock = clock,
  )

  private fun disable(tx: AutomaticReadingStorage.Tx) {
    tx.put("generation", tx.get("generation", "0").toLong() + 1)
    tx.put("enabled", "false")
    tx.put("credential", "")
    tx.put("captureReason", "")
    tx.deleteAllReadings()
  }

  private fun validateCredential(tx: AutomaticReadingStorage.Tx): CredentialReadResult {
    val result = readCredential()
    if (tx.get("enabled") == "true") {
      when (result) {
        is CredentialReadResult.Present -> {
          if (tx.get("credential") != CredentialStore.fingerprint(result.credential)) {
            disable(tx)
            tx.put("reason", "automatic_pair_again")
          }
        }
        is CredentialReadResult.Absent -> {
          disable(tx)
          tx.put("reason", "automatic_pair_again")
        }
        is CredentialReadResult.Unavailable -> {
          // Fail closed on capture and upload while credential identity is uncertain,
          // without advancing generation, disabling consent, or wiping queued readings.
        }
      }
    }
    return result
  }

  private fun prune(tx: AutomaticReadingStorage.Tx, now: Long) {
    val expired = tx.deleteReadingsBefore(now - RETENTION)
    if (expired > 0) tx.put("expired", tx.get("expired", "0").toLong() + expired)
  }

  fun enable(credential: CredentialStore.Credential): Long = storage.transaction { tx ->
    disable(tx)
    tx.put("credential", CredentialStore.fingerprint(credential))
    tx.put("enabled", "true")
    tx.put("reason", "")
    tx.put("captureReason", "automatic_capture_unavailable")
    tx.put("expired", 0)
    tx.put("started", clock())
    tx.put("lastCapture", "")
    tx.put("lastUpload", "")
    tx.get("generation").toLong()
  }

  fun pause(): Long = storage.transaction { tx ->
    val previous = tx.get("generation", "0").toLong()
    disable(tx)
    tx.put("reason", "")
    previous
  }

  fun status(): Map<String, Any?> = storage.transaction { tx ->
    val paired = validateCredential(tx) is CredentialReadResult.Present
    val reason = tx.get("reason")
    prune(tx, clock())
    val count = tx.readingCount()
    mapOf(
      "enabled" to (tx.get("enabled") == "true"),
      "captureReason" to tx.get("captureReason").ifEmpty { null },
      "reason" to if (paired && reason == "automatic_pair_again") "automatic_turned_off" else reason.ifEmpty { null },
      "pendingCount" to count,
      "lastCaptureAt" to tx.get("lastCapture").toLongOrNull(),
      "lastUploadAt" to tx.get("lastUpload").toLongOrNull(),
      "expiredCount" to tx.get("expired", "0").toLong(),
    )
  }

  /** Returns false when Automatic Stops was turned off, or on again, since [expected]. */
  fun expire(expected: Long): Boolean = storage.transaction { tx ->
    prune(tx, clock())
    AutomaticSyncPolicy.currentGeneration(tx.get("enabled") == "true", expected, tx.get("generation").toLongOrNull())
  }

  fun generation(): Long? = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    if (readResult !is CredentialReadResult.Present) return@transaction null
    if (tx.get("enabled") == "true") tx.get("generation", "0").toLong() else null
  }

  internal fun activeGenerationForCleanup(): Long? = storage.transaction { tx ->
    validateCredential(tx)
    if (tx.get("enabled") == "true") tx.get("generation", "0").toLong() else null
  }

  fun add(expected: Long, locations: List<Location>) = addReadings(
    expected,
    locations.map { ReadingInput(it.time, it.latitude, it.longitude, it.accuracy, it.hasAccuracy()) },
  )

  internal fun addReadings(expected: Long, readings: List<ReadingInput>) = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    if (readResult !is CredentialReadResult.Present) return@transaction
    if (tx.get("enabled") != "true" || tx.get("generation", "0").toLong() != expected) return@transaction
    val now = clock()
    prune(tx, now)
    for (location in readings) {
      val timestamp = location.timeMs
      if (timestamp < maxOf(now - RETENTION, tx.get("started", "0").toLong()) || timestamp > now + 60_000 || !location.hasAccuracy ||
        !location.latitude.isFinite() || location.latitude !in -90.0..90.0 ||
        !location.longitude.isFinite() || location.longitude !in -180.0..180.0 ||
        !location.accuracyMeters.isFinite() || location.accuracyMeters <= 0f) continue
      if (tx.hasReadingAt(timestamp)) continue
      val id = UUID.randomUUID().toString()
      val reading = """{"id":"$id","capturedAt":$timestamp,"latitude":${location.latitude},"longitude":${location.longitude},"accuracyMeters":${location.accuracyMeters.toDouble()}}"""
      tx.insertReading(id, timestamp, reading)
      val last = tx.get("lastCapture").toLongOrNull() ?: 0L
      if (timestamp > last) tx.put("lastCapture", timestamp)
    }
    tx.put("captureReason", "") // a delivery proves that capture works
    val excess = tx.trimExcessReadings(2160)
    if (excess > 0) tx.put("expired", tx.get("expired", "0").toLong() + excess)
  }

  internal fun batchResult(expectedGeneration: Long): AutomaticBatchResult = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    prune(tx, clock())
    if (tx.get("enabled") != "true" || tx.get("generation").toLongOrNull() != expectedGeneration || tx.get("reason").isNotEmpty()) {
      return@transaction AutomaticBatchResult.Stale
    }
    when (readResult) {
      is CredentialReadResult.Unavailable -> AutomaticBatchResult.Unavailable
      is CredentialReadResult.Absent -> AutomaticBatchResult.Stale
      is CredentialReadResult.Present -> {
        val readings = tx.fetchBatch(32)
        if (readings.isEmpty()) AutomaticBatchResult.Empty
        else AutomaticBatchResult.Ready(AutomaticBatch(tx.get("generation").toLong(), readResult.credential, readings))
      }
    }
  }

  fun batch(expectedGeneration: Long): AutomaticBatch? =
    (batchResult(expectedGeneration) as? AutomaticBatchResult.Ready)?.batch

  fun acknowledge(batch: AutomaticBatch) = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    val current = (readResult as? CredentialReadResult.Present)?.credential
    if (current != batch.credential || tx.get("enabled") != "true" || tx.get("generation").toLongOrNull() != batch.generation) return@transaction
    for ((id, _) in batch.readings) tx.deleteReading(id)
    tx.put("lastUpload", clock())
  }

  fun fail(batch: AutomaticBatch, reason: String) = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    val current = (readResult as? CredentialReadResult.Present)?.credential
    if (current == batch.credential && tx.get("enabled") == "true" && tx.get("generation").toLongOrNull() == batch.generation) tx.put("reason", reason)
  }

  fun disableIfCurrent(batch: AutomaticBatch, reason: String): Boolean = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    val current = (readResult as? CredentialReadResult.Present)?.credential
    if (current != batch.credential || tx.get("enabled") != "true" || tx.get("generation").toLongOrNull() != batch.generation) return@transaction false
    disable(tx)
    tx.put("reason", reason)
    true
  }

  fun captureNeedsRepair(): Boolean = storage.transaction { tx ->
    val last = maxOf(tx.get("lastCapture").toLongOrNull() ?: 0L, tx.get("started").toLongOrNull() ?: 0L)
    tx.get("captureReason").isNotEmpty() || clock() - last > 60 * 60_000
  }

  fun captureResult(expected: Long, success: Boolean) = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    if (readResult !is CredentialReadResult.Present) return@transaction
    if (AutomaticSyncPolicy.currentGeneration(tx.get("enabled") == "true", expected, tx.get("generation").toLongOrNull()))
      tx.put("captureReason", if (success) "" else "automatic_capture_unavailable")
  }

  fun retry(): Long? = storage.transaction { tx ->
    val readResult = validateCredential(tx)
    if (readResult !is CredentialReadResult.Present || tx.get("enabled") != "true") return@transaction null
    tx.put("reason", "")
    tx.get("generation").toLong()
  }

  companion object { const val RETENTION = 72L * 60 * 60 * 1000 }
}
