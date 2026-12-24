package net.taild39a23.hermesmobile.placevisits

import android.database.sqlite.SQLiteDatabase
import android.content.ContextWrapper
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.Assert.*
import org.json.JSONObject
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File

/** Synthetic places in a real SQLite database. */
@RunWith(RobolectricTestRunner::class)
class PlaceVisitStoreTest {
  private val context by lazy { object : ContextWrapper(RuntimeEnvironment.getApplication()) {
    override fun getNoBackupFilesDir(): File = File(super.getNoBackupFilesDir(), "place-visit-tests").apply { mkdirs() }
  } }
  private fun file() = File(context.noBackupFilesDir, "place-visits-v1.db")
  @Before fun setUp() {
    CredentialStore.setBackendForTest(TestCredentialBackend())
    file().delete()
  }
  @After fun tearDown() {
    file().delete()
    CredentialStore.setBackendForTest(null)
  }

  @Test fun testDuplicateDwellPauseAndLateExitAreFenced() {
    val store = PlaceVisitStore(context)
    store.addPlace("Work", "work", -33.0, 151.0)
    store.setRecording(true)
    val (generation, places) = store.places(); val place = places.single()
    val now = System.currentTimeMillis()
    store.event(place.id, generation, true, now)
    store.event(place.id, generation, true, now)
    store.setRecording(false)
    store.event(place.id, generation, false, now)
    val records = store.pendingBatch()!!.records.map(::JSONObject)
    val visits = records.filter { it.getString("type") == "visit" }
    assertEquals(1, visits.size)
    assertEquals("unknown_end", visits.single().getString("state"))
    assertNull(store.status()["recovery"])
    SQLiteDatabase.openDatabase(file().path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
      db.rawQuery("SELECT count(*) FROM visits", null).use { it.moveToFirst(); assertEquals(0, it.getInt(0)) }
    }
  }

  @Test fun testRemovalDeletesCoordinatesAndRetainsTombstone() {
    val store = PlaceVisitStore(context); store.addPlace("Work", "work", -33.0, 151.0)
    val id = store.places().second.single().id
    store.removePlace(id)
    assertTrue(store.places().second.isEmpty())
    val record = store.pendingBatch()!!.records.map(::JSONObject).first { it.getString("type") == "place" }
    assertFalse(record.getBoolean("active"))
    SQLiteDatabase.openDatabase(file().path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
      db.rawQuery("SELECT count(*) FROM places", null).use { it.moveToFirst(); assertEquals(0, it.getInt(0)) }
    }
  }
  @Test fun testChangingOtherPlaceClosesOpenWorkAndFencesOldExit() {
    val store = PlaceVisitStore(context); store.addPlace("Work", "work", -33.0, 151.0)
    store.setRecording(true)
    val (generation, places) = store.places(); val work = places.single()
    val now = System.currentTimeMillis(); store.event(work.id, generation, true, now)
    store.addPlace("Gym", "other", -33.1, 151.0)
    store.event(work.id, generation, false, now + 300_000)
    val visits = store.pendingBatch()!!.records.map(::JSONObject).filter { it.getString("type") == "visit" }
    assertEquals(1, visits.size)
    assertEquals("unknown_end", visits.single().getString("state"))
    assertNotEquals(generation, store.places().first)
  }
  @Test fun testStaleInterruptionAndCleanupCannotTargetLaterEnable() {
    val store = PlaceVisitStore(context); store.addPlace("Work", "work", -33.0, 151.0)
    val first = store.setRecording(true)
    assertNotNull(store.rememberFence(first))
    val paused = store.setRecording(false)
    val resumed = store.setRecording(true)
    assertNull(store.interrupted(first))
    assertNull(store.fencesForCleanup(paused))
    assertEquals(true, store.status()["recording"])
    assertEquals(listOf(first), store.fencesForCleanup(resumed))
  }

  @Test fun testCredentialReplacementFencesOldPlacesAndOutboxOnReconcile() {
    val originA = "https://alpha.example.ts.net"
    val originB = "https://beta.example.ts.net"
    val tokenA = "pv1_" + "a".repeat(42) + "A"
    val tokenB = "pv1_" + "b".repeat(42) + "A"
    try {
      CredentialStore.save(context, originA, tokenA)
      val store = PlaceVisitStore(context)
      store.addPlace("Work", "work", -33.0, 151.0)
      store.setRecording(true)
      assertNotNull(store.pendingBatch())

      // Simulate crash right after promoting new credential, before explicit enrollmentChanged() ran.
      CredentialStore.save(context, originB, tokenB)
      assertNull(store.pendingBatch())
      assertTrue(store.places().second.isEmpty())
      assertEquals(false, store.status()["recording"])
      assertEquals(0, store.status()["pendingCount"])
    } finally {
      CredentialStore.clear(context)
    }
  }
}
