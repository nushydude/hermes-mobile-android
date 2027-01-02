package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal data class MobileTelemetryBatch(
  val generation: Long,
  val credential: CredentialStore.Credential,
  val eventIds: List<String>,
  val eventsJson: List<String>,
  val frictionId: String? = null,
  val frictionJson: String? = null,
)

internal sealed class MobileTelemetryBatchResult {
  data class Ready(val batch: MobileTelemetryBatch) : MobileTelemetryBatchResult()
  object Empty : MobileTelemetryBatchResult()
  object Unavailable : MobileTelemetryBatchResult()
  object Stale : MobileTelemetryBatchResult()
}

/**
 * Backup-excluded local SQLite queue for opt-in zero-PII Hermes Mobile UX telemetry and
 * manual friction notes (ADR 0017). Off by default until the owner enables it.
 */
internal class MobileTelemetryStore(
  context: Context,
  private val clock: () -> Long = { System.currentTimeMillis() },
) {
  private val appContext = context
  private val dbFile = File(appContext.noBackupFilesDir, DB_NAME)

  private class Helper(context: Context, file: File) : SQLiteOpenHelper(context, file.absolutePath, null, 1) {
    override fun onConfigure(db: SQLiteDatabase) {
      super.onConfigure(db)
      db.rawQuery("PRAGMA secure_delete = ON", null).use { it.moveToFirst() }
    }

    override fun onCreate(db: SQLiteDatabase) {
      db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          enabled INTEGER NOT NULL DEFAULT 0,
          generation INTEGER NOT NULL DEFAULT 0,
          owner_fp TEXT,
          reason TEXT,
          last_upload_at INTEGER
        )
        """.trimIndent(),
      )
      db.execSQL("INSERT OR IGNORE INTO meta (id, enabled, generation) VALUES (1, 0, 0)")
      db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS events (
          id TEXT PRIMARY KEY NOT NULL,
          seq INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          payload TEXT NOT NULL
        )
        """.trimIndent(),
      )
      db.execSQL("CREATE INDEX IF NOT EXISTS idx_mt_events_seq ON events(seq)")
      db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS friction (
          id TEXT PRIMARY KEY NOT NULL,
          created_at INTEGER NOT NULL,
          payload TEXT NOT NULL
        )
        """.trimIndent(),
      )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
  }

  private fun <T> withDb(block: (SQLiteDatabase) -> T): T {
    dbFile.parentFile?.mkdirs()
    val helper = Helper(appContext, dbFile)
    return try {
      val db = helper.writableDatabase
      block(db)
    } finally {
      helper.close()
    }
  }

  private fun currentOwnerFingerprint(): String? =
    when (val read = CredentialStore.read(appContext)) {
      is CredentialReadResult.Present -> CredentialStore.fingerprint(read.credential)
      else -> null
    }

  private fun reconcileOwner(db: SQLiteDatabase): String? {
    val ownerFp = currentOwnerFingerprint()
    db.rawQuery("SELECT enabled, generation, owner_fp FROM meta WHERE id = 1", null).use { c ->
      if (!c.moveToFirst()) return ownerFp
      val enabled = c.getInt(0) == 1
      val generation = c.getLong(1)
      val savedFp = if (c.isNull(2)) null else c.getString(2)
      if (enabled && ownerFp != null && savedFp != null && savedFp != ownerFp) {
        db.execSQL("DELETE FROM events")
        db.execSQL("DELETE FROM friction")
        db.execSQL(
          "UPDATE meta SET enabled = 0, generation = ?, owner_fp = ?, reason = ? WHERE id = 1",
          arrayOf<Any>(generation + 1, ownerFp, "telemetry_pair_again"),
        )
      }
    }
    return ownerFp
  }

  private fun prune(db: SQLiteDatabase, now: Long) {
    val cutoff = now - RETENTION_MS
    db.execSQL("DELETE FROM events WHERE created_at < ?", arrayOf<Any>(cutoff))
    db.execSQL("DELETE FROM friction WHERE created_at < ?", arrayOf<Any>(cutoff))
    db.execSQL(
      """
      DELETE FROM events WHERE id IN (
        SELECT id FROM events ORDER BY seq DESC LIMIT -1 OFFSET ?
      )
      """.trimIndent(),
      arrayOf<Any>(MAX_EVENTS),
    )
    db.execSQL(
      """
      DELETE FROM friction WHERE id IN (
        SELECT id FROM friction ORDER BY created_at DESC LIMIT -1 OFFSET ?
      )
      """.trimIndent(),
      arrayOf<Any>(MAX_FRICTION),
    )
  }

  fun generation(): Long? = synchronized(PlaceVisitLock.lock) {
    withDb { db ->
      reconcileOwner(db)
      db.rawQuery("SELECT enabled, generation FROM meta WHERE id = 1", null).use { c ->
        if (c.moveToFirst() && c.getInt(0) == 1) c.getLong(1) else null
      }
    }
  }

  fun enable(credential: CredentialStore.Credential): Long = synchronized(PlaceVisitLock.lock) {
    withDb { db ->
      db.beginTransaction()
      try {
        val nextGen = db.rawQuery("SELECT generation FROM meta WHERE id = 1", null).use { c ->
          if (c.moveToFirst()) c.getLong(0) + 1 else 1L
        }
        val fp = CredentialStore.fingerprint(credential)
        db.execSQL("DELETE FROM events")
        db.execSQL("DELETE FROM friction")
        db.execSQL(
          "UPDATE meta SET enabled = 1, generation = ?, owner_fp = ?, reason = NULL WHERE id = 1",
          arrayOf<Any>(nextGen, fp),
        )
        db.setTransactionSuccessful()
        nextGen
      } finally {
        db.endTransaction()
      }
    }
  }

  fun disable(reason: String? = null): Long = synchronized(PlaceVisitLock.lock) {
    withDb { db ->
      db.beginTransaction()
      try {
        val nextGen = db.rawQuery("SELECT generation FROM meta WHERE id = 1", null).use { c ->
          if (c.moveToFirst()) c.getLong(0) + 1 else 1L
        }
        db.execSQL("DELETE FROM events")
        db.execSQL("DELETE FROM friction")
        db.execSQL(
          "UPDATE meta SET enabled = 0, generation = ?, reason = ? WHERE id = 1",
          arrayOf<Any?>(nextGen, reason),
        )
        db.setTransactionSuccessful()
        nextGen
      } finally {
        db.endTransaction()
      }
    }
  }

  fun disableIfCurrent(batch: MobileTelemetryBatch, reason: String): Boolean =
    synchronized(PlaceVisitLock.lock) {
      withDb { db ->
        db.beginTransaction()
        try {
          val matches = db.rawQuery("SELECT enabled, generation FROM meta WHERE id = 1", null).use { c ->
            c.moveToFirst() && c.getInt(0) == 1 && c.getLong(1) == batch.generation
          }
          if (!matches) return@withDb false
          db.execSQL("DELETE FROM events")
          db.execSQL("DELETE FROM friction")
          db.execSQL(
            "UPDATE meta SET enabled = 0, generation = ?, reason = ? WHERE id = 1",
            arrayOf<Any>(batch.generation + 1, reason),
          )
          db.setTransactionSuccessful()
          true
        } finally {
          db.endTransaction()
        }
      }
    }

  fun enqueueEvents(eventsJsonArray: String): Int = synchronized(PlaceVisitLock.lock) {
    val parsed = runCatching { JSONArray(eventsJsonArray) }.getOrNull() ?: return@synchronized 0
    if (parsed.length() == 0) return@synchronized 0
    val now = clock()
    withDb { db ->
      reconcileOwner(db)
      val enabled = db.rawQuery("SELECT enabled FROM meta WHERE id = 1", null).use { c ->
        c.moveToFirst() && c.getInt(0) == 1
      }
      if (!enabled) return@withDb 0
      db.beginTransaction()
      try {
        var nextSeq = db.rawQuery("SELECT COALESCE(MAX(seq), 0) FROM events", null).use { c ->
          if (c.moveToFirst()) c.getLong(0) + 1 else 1L
        }
        var added = 0
        for (i in 0 until parsed.length().coerceAtMost(MAX_BATCH_EVENTS * 2)) {
          val obj = parsed.optJSONObject(i) ?: continue
          val id = obj.optString("id").takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
          val raw = obj.put("id", id).toString()
          if (raw.length > MAX_EVENT_BYTES) continue
          db.execSQL(
            "INSERT OR IGNORE INTO events (id, seq, created_at, payload) VALUES (?, ?, ?, ?)",
            arrayOf<Any>(id, nextSeq++, now, raw),
          )
          added += 1
        }
        prune(db, now)
        db.setTransactionSuccessful()
        added
      } finally {
        db.endTransaction()
      }
    }
  }

  fun enqueueFriction(frictionJsonObject: String): Boolean = synchronized(PlaceVisitLock.lock) {
    val obj = runCatching { JSONObject(frictionJsonObject) }.getOrNull() ?: return@synchronized false
    if (frictionJsonObject.length > MAX_FRICTION_BYTES) return@synchronized false
    val now = clock()
    val id = obj.optString("id").takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
    val raw = obj.put("id", id).toString()
    withDb { db ->
      reconcileOwner(db)
      val enabled = db.rawQuery("SELECT enabled FROM meta WHERE id = 1", null).use { c ->
        c.moveToFirst() && c.getInt(0) == 1
      }
      if (!enabled) return@withDb false
      db.beginTransaction()
      try {
        db.execSQL(
          "INSERT OR IGNORE INTO friction (id, created_at, payload) VALUES (?, ?, ?)",
          arrayOf<Any>(id, now, raw),
        )
        prune(db, now)
        db.setTransactionSuccessful()
        true
      } finally {
        db.endTransaction()
      }
    }
  }

  fun nextBatch(expectedGeneration: Long): MobileTelemetryBatchResult = synchronized(PlaceVisitLock.lock) {
    val read = CredentialStore.read(appContext)
    val credential = when (read) {
      is CredentialReadResult.Present -> read.credential
      is CredentialReadResult.Unavailable -> return@synchronized MobileTelemetryBatchResult.Unavailable
      is CredentialReadResult.Absent -> return@synchronized MobileTelemetryBatchResult.Stale
    }
    val now = clock()
    withDb { db ->
      reconcileOwner(db)
      val matches = db.rawQuery("SELECT enabled, generation FROM meta WHERE id = 1", null).use { c ->
        c.moveToFirst() && c.getInt(0) == 1 && c.getLong(1) == expectedGeneration
      }
      if (!matches) return@withDb MobileTelemetryBatchResult.Stale
      prune(db, now)

      // Prioritise manual friction notes first so user-reported bugs arrive immediately.
      db.rawQuery("SELECT id, payload FROM friction ORDER BY created_at ASC LIMIT 1", null).use { c ->
        if (c.moveToFirst()) {
          return@withDb MobileTelemetryBatchResult.Ready(
            MobileTelemetryBatch(
              generation = expectedGeneration,
              credential = credential,
              eventIds = emptyList(),
              eventsJson = emptyList(),
              frictionId = c.getString(0),
              frictionJson = c.getString(1),
            ),
          )
        }
      }

      val ids = mutableListOf<String>()
      val payloads = mutableListOf<String>()
      db.rawQuery("SELECT id, payload FROM events ORDER BY seq ASC LIMIT ?", arrayOf(MAX_BATCH_EVENTS.toString())).use { c ->
        while (c.moveToNext()) {
          ids.add(c.getString(0))
          payloads.add(c.getString(1))
        }
      }
      if (ids.isEmpty()) return@withDb MobileTelemetryBatchResult.Empty
      MobileTelemetryBatchResult.Ready(
        MobileTelemetryBatch(
          generation = expectedGeneration,
          credential = credential,
          eventIds = ids,
          eventsJson = payloads,
        ),
      )
    }
  }

  fun acknowledge(batch: MobileTelemetryBatch) = synchronized(PlaceVisitLock.lock) {
    withDb { db ->
      db.beginTransaction()
      try {
        val matches = db.rawQuery("SELECT generation FROM meta WHERE id = 1", null).use { c ->
          c.moveToFirst() && c.getLong(0) == batch.generation
        }
        if (!matches) return@withDb
        if (batch.frictionId != null) {
          db.execSQL("DELETE FROM friction WHERE id = ?", arrayOf<Any>(batch.frictionId))
        }
        for (id in batch.eventIds) {
          db.execSQL("DELETE FROM events WHERE id = ?", arrayOf<Any>(id))
        }
        db.execSQL("UPDATE meta SET last_upload_at = ?, reason = NULL WHERE id = 1", arrayOf<Any>(clock()))
        db.setTransactionSuccessful()
      } finally {
        db.endTransaction()
      }
    }
  }

  fun fail(batch: MobileTelemetryBatch, reason: String) = synchronized(PlaceVisitLock.lock) {
    withDb { db ->
      val matches = db.rawQuery("SELECT generation FROM meta WHERE id = 1", null).use { c ->
        c.moveToFirst() && c.getLong(0) == batch.generation
      }
      if (matches) db.execSQL("UPDATE meta SET reason = ? WHERE id = 1", arrayOf<Any>(reason))
    }
  }

  fun clearQueue() = synchronized(PlaceVisitLock.lock) {
    withDb { db ->
      db.execSQL("DELETE FROM events")
      db.execSQL("DELETE FROM friction")
      db.execSQL("UPDATE meta SET reason = NULL WHERE id = 1")
    }
  }

  fun status(): Map<String, Any?> = synchronized(PlaceVisitLock.lock) {
    val read = CredentialStore.read(appContext)
    withDb { db ->
      reconcileOwner(db)
      prune(db, clock())
      val pendingEvents = db.rawQuery("SELECT COUNT(*) FROM events", null).use { c ->
        if (c.moveToFirst()) c.getInt(0) else 0
      }
      val pendingFriction = db.rawQuery("SELECT COUNT(*) FROM friction", null).use { c ->
        if (c.moveToFirst()) c.getInt(0) else 0
      }
      var enabled = false
      var savedReason: String? = null
      var lastUploadAt: Long? = null
      db.rawQuery("SELECT enabled, reason, last_upload_at FROM meta WHERE id = 1", null).use { c ->
        if (c.moveToFirst()) {
          enabled = c.getInt(0) == 1
          savedReason = if (c.isNull(1)) null else c.getString(1)
          lastUploadAt = if (c.isNull(2)) null else c.getLong(2)
        }
      }
      val paired = read is CredentialReadResult.Present
      val reason = when (read) {
        is CredentialReadResult.Absent -> savedReason ?: "not_paired"
        is CredentialReadResult.Unavailable -> "credential_unavailable"
        is CredentialReadResult.Present -> savedReason
      }
      mapOf(
        "enabled" to enabled,
        "paired" to paired,
        "reason" to reason,
        "pendingEvents" to pendingEvents,
        "pendingFriction" to pendingFriction,
        "lastUploadAt" to lastUploadAt,
      )
    }
  }

  companion object {
    const val DB_NAME = "mobile-telemetry.sqlite"
    const val RETENTION_MS = 72L * 60L * 60L * 1000L
    const val MAX_EVENTS = 2_000
    const val MAX_FRICTION = 50
    const val MAX_BATCH_EVENTS = 64
    const val MAX_EVENT_BYTES = 2_048
    const val MAX_FRICTION_BYTES = 8_192
  }
}
