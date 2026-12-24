package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.location.Location
import android.provider.Settings
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal object PlaceVisitLock { val lock = Any() }
internal data class PendingBatch(val generation: Long, val records: List<String>)
internal data class StoredPlace(val id: String, val name: String, val kind: String, val lat: Double, val lon: Double)

/** All state and outbox changes share one private, backup-excluded SQLite transaction. */
internal class PlaceVisitStore(private val context: Context) {
  private val file = File(context.noBackupFilesDir, "place-visits-v1.db")
  private lateinit var db: SQLiteDatabase
  private fun <T> transaction(block: () -> T): T = synchronized(PlaceVisitLock.lock) {
    db = SQLiteDatabase.openOrCreateDatabase(file, null)
    try {
      db.execSQL("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
      db.execSQL("CREATE TABLE IF NOT EXISTS places (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, active INTEGER NOT NULL)")
      db.execSQL("CREATE TABLE IF NOT EXISTS visits (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, start INTEGER NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0)")
      db.execSQL("CREATE TABLE IF NOT EXISTS fences (generation INTEGER PRIMARY KEY)")
      db.execSQL("CREATE TABLE IF NOT EXISTS outbox (type TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL, delivered INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(type,id))")
      if (!db.rawQuery("PRAGMA table_info(outbox)", null).use { c -> var found = false; while (c.moveToNext()) if (c.getString(1) == "delivered") found = true; found }) db.execSQL("ALTER TABLE outbox ADD COLUMN delivered INTEGER NOT NULL DEFAULT 0")
      db.beginTransaction()
      try { val result = block(); db.setTransactionSuccessful(); result } finally { db.endTransaction() }
    } finally { db.close() }
  }
  private fun get(key: String, default: String = ""): String = db.rawQuery("SELECT value FROM meta WHERE key=?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else default }
  private fun put(key: String, value: Any) { db.execSQL("INSERT OR REPLACE INTO meta VALUES (?,?)", arrayOf(key, value.toString())) }
  private fun generation() = get("generation", "0").toLong()
  private fun nextGeneration(): Long = (generation() + 1).also { put("generation", it) }
  private fun reconcileCredentialLocked(): CredentialReadResult {
    val readResult = CredentialStore.read(context)
    if (readResult is CredentialReadResult.Present) {
      val expected = CredentialStore.fingerprint(readResult.credential)
      val stored = get("credential")
      if (stored.isEmpty()) {
        put("credential", expected)
      } else if (stored != expected) {
        resetEnrollmentData(expected)
      }
    }
    return readResult
  }
  private fun resetEnrollmentData(credentialFingerprint: String): Long {
    val newGeneration = nextGeneration()
    db.execSQL("DELETE FROM places"); db.execSQL("DELETE FROM visits"); db.execSQL("DELETE FROM outbox")
    put("credential", credentialFingerprint)
    put("recording", "false"); put("registered", "false"); put("recovery", ""); put("lastSyncAt", ""); put("coverageLost", "false"); put("gapStart", ""); resetGap("capture"); resetGap("loss")
    return newGeneration
  }
  private fun id() = UUID.randomUUID().toString()
  private fun enqueue(record: JSONObject, now: Long, delivered: Boolean = false) {
    db.execSQL("INSERT OR REPLACE INTO outbox (type,id,payload,created,delivered) VALUES (?,?,?,?,?)", arrayOf(record.getString("type"), record.getString("id"), record.toString(), now, if (delivered) 1 else 0))
  }
  private fun resetGap(slot: String) { put("${slot}GapId", ""); put("${slot}GapStart", ""); put("${slot}GapRevision", "") }
  private fun gap(now: Long, from: Long = now, slot: String = "loss") {
    val t = PlaceVisitPolicy.bucket(now)
    val cutoff = t - 7L * 86_400_000 + 300_000
    val previousStart = get("${slot}GapStart").toLongOrNull()
    if (previousStart != null && previousStart < cutoff) {
      db.execSQL("DELETE FROM outbox WHERE type='gap' AND id=?", arrayOf(get("${slot}GapId")))
      resetGap(slot); put("coverageLost", "true")
    }
    val gapId = get("${slot}GapId").ifEmpty { id().also { put("${slot}GapId",it) } }
    val start = get("${slot}GapStart").toLongOrNull() ?: maxOf(cutoff, minOf(PlaceVisitPolicy.bucket(from),t)).also { put("${slot}GapStart",it) }
    val revision = PlaceVisitPolicy.nextGapRevision(get("${slot}GapRevision")); put("${slot}GapRevision",revision)
    val record = JSONObject().put("type", "gap").put("id", gapId).put("revision",revision).put("start",start).put("end",maxOf(t,start))
    enqueue(record, now); if (slot == "loss") put("coverageLost", "true")
  }
  private fun bound(now: Long) {
    var expired = 0
    db.rawQuery("SELECT type,id,payload,delivered FROM outbox WHERE type != 'place'", null).use { c -> while (c.moveToNext()) {
      val record = JSONObject(c.getString(2)); val type = c.getString(0)
      val end = if (record.isNull("end")) null else record.getLong("end")
      if (PlaceVisitPolicy.wireExpired(type,record.optString("state"),record.getLong("start"),end,c.getInt(3) == 1,now)) {
        db.execSQL("DELETE FROM outbox WHERE type=? AND id=?",arrayOf(type,c.getString(1))); expired++
      }
    } }
    var count = db.rawQuery("SELECT count(*) FROM outbox", null).use { it.moveToFirst(); it.getInt(0) }
    var lost = expired > 0
    if (count > 255) {
      val deleted = db.compileStatement("DELETE FROM outbox WHERE rowid IN (SELECT rowid FROM outbox WHERE type = 'visit' OR (type = 'gap' AND id != ?) ORDER BY created LIMIT ?)").use {
        it.bindString(1, get("lossGapId"))
        it.bindLong(2, (count - 255).toLong())
        it.executeUpdateDelete()
      }
      if (deleted > 0) lost = true
    }
    if (lost) gap(now)
  }
  fun bindOwnerIfUnbound(ownerKey: String) = transaction {
    if (get("credential").isEmpty()) put("credential", ownerKey)
  }
  fun enrollmentChanged(credential: CredentialStore.Credential? = null): Long = transaction {
    resetEnrollmentData(credential?.let(CredentialStore::fingerprint) ?: "")
  }
  fun status(): Map<String, Any?> = transaction {
    reconcileCredentialLocked()
    val places = mutableListOf<Map<String, Any>>()
    db.rawQuery("SELECT id,name,kind FROM places WHERE active=1 ORDER BY rowid", null).use { while (it.moveToNext()) places.add(mapOf("id" to it.getString(0), "name" to it.getString(1), "kind" to it.getString(2), "radius" to 150)) }
    val count = db.rawQuery("SELECT count(*) FROM outbox", null).use { it.moveToFirst(); it.getInt(0) }
    mapOf("places" to places, "recording" to (get("recording") == "true"), "pendingCount" to count, "lastSyncAt" to get("lastSyncAt").toLongOrNull(), "recovery" to get("recovery").ifEmpty { if (get("coverageLost") == "true") "coverage_lost" else null })
  }
  fun places(): Pair<Long, List<StoredPlace>> = transaction {
    reconcileCredentialLocked()
    val places = mutableListOf<StoredPlace>()
    db.rawQuery("SELECT id,name,kind,lat,lon FROM places WHERE active=1", null).use { while (it.moveToNext()) places.add(StoredPlace(it.getString(0),it.getString(1),it.getString(2),it.getDouble(3),it.getDouble(4))) }
    generation() to places
  }
  fun addPlace(name: String, kind: String, lat: Double, lon: Double) = transaction {
    reconcileCredentialLocked()
    val count = db.rawQuery("SELECT count(*) FROM places WHERE active=1", null).use { it.moveToFirst(); it.getInt(0) }
    check(count < 8) { "place_limit" }
    val pending = db.rawQuery("SELECT count(*) FROM outbox", null).use { it.moveToFirst(); it.getInt(0) }
    check(pending < 247) { "queue_full" }
    if (kind == "work") check(db.rawQuery("SELECT 1 FROM places WHERE active=1 AND kind='work'", null).use { !it.moveToFirst() }) { "work_exists" }
    db.rawQuery("SELECT lat,lon FROM places WHERE active=1", null).use { c -> while (c.moveToNext()) {
      val distance = FloatArray(1); Location.distanceBetween(lat,lon,c.getDouble(0),c.getDouble(1),distance)
      check(distance[0] >= 300f) { "overlapping_places" }
    } }
    val now = System.currentTimeMillis(); replacementGap(now); val id = id(); nextGeneration(); db.execSQL("INSERT INTO places VALUES (?,?,?,?,?,1)", arrayOf<Any>(id,name,kind,lat,lon))
    enqueue(JSONObject().put("type","place").put("id",id).put("revision",1).put("name",name).put("kind",kind).put("active",true),System.currentTimeMillis())
    bound(System.currentTimeMillis()); generation()
  }
  private fun closeOpen(now: Long, placeId: String? = null) {
    val sql = "SELECT id,place_id,start,revision,delivered FROM visits WHERE state='open'" + if (placeId == null) "" else " AND place_id=?"
    db.rawQuery(sql, placeId?.let { arrayOf(it) }).use { c -> while(c.moveToNext()) {
      val visitId = c.getString(0); val revision = c.getInt(3) + 1
      if (c.getLong(2) >= PlaceVisitPolicy.bucket(now - 7L * 86_400_000) + 300_000 || (c.getInt(4) == 1 && c.getLong(2) >= now - 90L * 86_400_000)) {
        enqueue(JSONObject().put("type","visit").put("id",visitId).put("revision",revision).put("placeId",c.getString(1)).put("start",c.getLong(2)).put("end",JSONObject.NULL).put("state","unknown_end"),now,c.getInt(4) == 1)
      } else { db.execSQL("DELETE FROM outbox WHERE type='visit' AND id=?", arrayOf(visitId)); gap(now) }
      db.execSQL("DELETE FROM visits WHERE id=?", arrayOf(visitId))
    } }
  }
  private fun replacementGap(now: Long) {
    if (get("recording") == "true") {
      closeOpen(now)
      if (get("gapStart").isEmpty()) { resetGap("capture"); put("gapStart",now); gap(now,now,"capture") }
    }
  }
  // Android drops all fences when the phone restarts or the app is updated.
  private fun installation(): String {
    val boot = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
    val updated = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
    return if (boot < 0) "" else "$boot:$updated"
  }
  data class Registration(val generation: Long, val restored: Boolean)
  /**
   * The generation to register the fences under. After Android stopped only the app, its fences still
   * work ([stillHeld]), so they keep their generation and an open visit continues. It is unconfirmed
   * until the phone is seen at the place again. Otherwise an exit may have been missed: the visit ends
   * as unknown, with a gap.
   */
  fun prepareRegistration(expected: Long, stillHeld: Boolean): Registration? = transaction {
    reconcileCredentialLocked()
    if (generation() != expected || get("recording") != "true") return@transaction null
    val restored = get("registered") == "true" && get("gapStart").isEmpty()
    if (!restored) return@transaction Registration(generation(), false)
    val now = System.currentTimeMillis()
    if (stillHeld && get("installation").isNotEmpty() && get("installation") == installation()) {
      put("unconfirmed", openVisits().joinToString(" "))
      return@transaction Registration(generation(), true)
    }
    replacementGap(now)
    Registration(nextGeneration(), false)
  }
  private fun openVisits() = db.rawQuery("SELECT id FROM visits WHERE state='open'", null).use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }
  fun rememberFence(expected: Long): List<Long>? = transaction {
    reconcileCredentialLocked()
    if (generation() != expected || get("recording") != "true") return@transaction null
    db.execSQL("INSERT OR IGNORE INTO fences VALUES (?)", arrayOf(expected))
    val old = mutableListOf<Long>()
    db.rawQuery("SELECT generation FROM fences WHERE generation != ?",arrayOf(expected.toString())).use { while (it.moveToNext()) old.add(it.getLong(0)) }
    old
  }
  fun fencesForCleanup(expected: Long): List<Long>? = transaction {
    reconcileCredentialLocked()
    if (generation() != expected) return@transaction null
    val result = mutableListOf<Long>()
    db.rawQuery("SELECT generation FROM fences",null).use { while(it.moveToNext()) result.add(it.getLong(0)) }
    result
  }
  fun forgetFence(fence: Long) = transaction { db.execSQL("DELETE FROM fences WHERE generation=?",arrayOf(fence)) }
  fun setRecording(enabled: Boolean) = transaction {
    reconcileCredentialLocked()
    val now = System.currentTimeMillis(); val wasRecording = get("recording") == "true"; nextGeneration(); put("recording",enabled)
    if (!enabled && wasRecording) {
      put("registered", "false")
      closeOpen(now)
      if (get("gapStart").isEmpty()) { resetGap("capture"); put("gapStart",now) }
      gap(now,get("gapStart").toLong(),"capture")
    }
    bound(now); generation()
  }
  fun captureInterrupted(): Boolean = transaction { get("recording") == "true" && get("gapStart").isNotEmpty() }
  fun interrupted(expected: Long): Long? = transaction {
    reconcileCredentialLocked()
    if (generation() != expected || get("recording") != "true") return@transaction null
    if (get("gapStart").isEmpty()) { val now = System.currentTimeMillis(); nextGeneration(); closeOpen(now); resetGap("capture"); put("gapStart",now); gap(now,now,"capture"); bound(now) }
    generation()
  }
  fun revoked() = transaction {
    reconcileCredentialLocked()
    val now = System.currentTimeMillis()
    val newGeneration = nextGeneration()
    if (get("recording") == "true") { closeOpen(now); resetGap("capture"); put("gapStart",now); gap(now,now,"capture") }
    put("recording", "false"); put("recovery", "pair_again"); bound(now); newGeneration
  }
  fun resumed(expectedGeneration: Long) = transaction {
    reconcileCredentialLocked()
    val start = get("gapStart").toLongOrNull()
    if (generation() == expectedGeneration && get("recording") == "true") { put("registered", "true"); put("installation", installation()); if (start != null) { val now = System.currentTimeMillis(); gap(now,start,"capture"); put("gapStart", ""); resetGap("capture"); bound(now) } }
  }
  fun removePlace(placeId: String) = transaction {
    reconcileCredentialLocked()
    val now = System.currentTimeMillis(); val row = db.rawQuery("SELECT name,kind FROM places WHERE id=? AND active=1", arrayOf(placeId)).use { if (it.moveToFirst()) it.getString(0) to it.getString(1) else null } ?: return@transaction null
    replacementGap(now); nextGeneration(); db.execSQL("DELETE FROM places WHERE id=?", arrayOf(placeId))
    enqueue(JSONObject().put("type","place").put("id",placeId).put("revision",2).put("name",row.first).put("kind",row.second).put("active",false),now)
    resetGap("removal"); gap(now,now,"removal"); resetGap("removal"); bound(now); generation()
  }
  fun event(placeId: String, eventGeneration: Long, dwell: Boolean, now: Long) = transaction {
    if (reconcileCredentialLocked() is CredentialReadResult.Unavailable) return@transaction
    if (generation() != eventGeneration || get("recording") != "true") return@transaction
    if (!db.rawQuery("SELECT 1 FROM places WHERE id=? AND active=1", arrayOf(placeId)).use { it.moveToFirst() }) return@transaction
    val open = db.rawQuery("SELECT id,start,revision FROM visits WHERE place_id=? AND state='open'", arrayOf(placeId)).use { if (it.moveToFirst()) Triple(it.getString(0),it.getLong(1),it.getInt(2)) else null }
    val t = PlaceVisitPolicy.bucket(now)
    val unconfirmed = get("unconfirmed").split(" ")
    if (dwell && open == null) {
      val visit = id(); db.execSQL("INSERT INTO visits (id,place_id,start,revision,state) VALUES (?,?,?,1,'open')", arrayOf<Any>(visit,placeId,t))
      enqueue(JSONObject().put("type","visit").put("id",visit).put("revision",1).put("placeId",placeId).put("start",t).put("end",JSONObject.NULL).put("state","open"),now)
    } else if (dwell && open != null) {
      put("unconfirmed", (unconfirmed - open.first).joinToString(" "))
    } else if (!dwell && open != null && open.first in unconfirmed) {
      // Android also reports an exit when the phone was already outside as the fences were restored.
      // The real exit was missed then, and nothing tells the two apart.
      closeOpen(now, placeId)
    } else if (!dwell && open != null) {
      val revision = open.third + 1; db.execSQL("DELETE FROM visits WHERE id=?",arrayOf(open.first))
      enqueue(JSONObject().put("type","visit").put("id",open.first).put("revision",revision).put("placeId",placeId).put("start",open.second).put("end",maxOf(t,open.second)).put("state","complete"),now)
    }
    bound(now)
  }
  fun pendingBatch(): PendingBatch? = transaction {
    if (reconcileCredentialLocked() is CredentialReadResult.Unavailable) return@transaction null
    bound(System.currentTimeMillis()); val records = mutableListOf<String>(); var bytes = 14
    db.rawQuery("SELECT payload FROM outbox ORDER BY CASE type WHEN 'place' THEN 0 ELSE 1 END, created LIMIT 32", null).use { c -> while (c.moveToNext()) { val record = c.getString(0); val size = record.toByteArray(Charsets.UTF_8).size + 1; if (bytes + size > 16_384) break; records.add(record); bytes += size } }
    if (records.isEmpty()) null else PendingBatch(generation(),records)
  }
  fun acknowledge(batch: PendingBatch, syncedAt: Long) = transaction {
    if (reconcileCredentialLocked() is CredentialReadResult.Unavailable) return@transaction
    if (generation() != batch.generation) return@transaction
    batch.records.forEach { record -> val o = JSONObject(record); if (o.getString("type") == "visit" && o.optString("state") == "open") db.execSQL("UPDATE visits SET delivered=1 WHERE id=?", arrayOf(o.getString("id"))); db.execSQL("DELETE FROM outbox WHERE type=? AND id=? AND payload=?", arrayOf(o.getString("type"),o.getString("id"),record)) }
    put("lastSyncAt", syncedAt); put("recovery", "")
  }
  fun syncFailure(batch: PendingBatch, reason: String) = transaction {
    if (reconcileCredentialLocked() is CredentialReadResult.Unavailable) return@transaction
    if (generation() == batch.generation) put("recovery",reason)
  }
  fun retrySync() = transaction {
    reconcileCredentialLocked()
    if (get("recovery") == "sync_rejected") put("recovery", "")
  }
}
