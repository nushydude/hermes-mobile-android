package net.taild39a23.hermesmobile.placevisits

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.location.Location
import android.net.Uri
import android.provider.Settings
import com.google.android.gms.common.internal.safeparcel.SafeParcelable
import com.google.android.gms.common.internal.safeparcel.SafeParcelableSerializer
import com.google.android.gms.location.Geofence
import java.io.File
import net.taild39a23.hermesmobile.missioncontrol.HermesWidgetProvider
import net.taild39a23.hermesmobile.missioncontrol.MissionControlSnapshot
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** Which arrivals and departures give a commute brief, with real storage and a real receiver. */
@RunWith(RobolectricTestRunner::class)
class CommuteBriefTriggerTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val services = TestPlayServices(context)
  private val notifications = context.getSystemService(NotificationManager::class.java)
  private val store by lazy { PlaceVisitStore(context) }
  private val minute = 60_000L
  private val start = System.currentTimeMillis()
  private lateinit var place: String
  private var generation = -1L

  @Before fun setUp() {
    context.noBackupFilesDir.listFiles()?.forEach(File::delete)
    services.install()
    CredentialStore.setBackendForTest(TestCredentialBackend())
    CredentialStore.save(context, "https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
    Settings.Global.putInt(context.contentResolver, Settings.Global.BOOT_COUNT, 7)
    store.addPlace("Home", "other", -33.0, 151.0)
    store.setRecording(true)
    openApp()
    place = store.places().second.single().id
  }
  @After fun tearDown() {
    PlaceVisitCapture.invalidate()
    CredentialStore.setBackendForTest(null)
    services.restore()
  }

  private fun openApp() {
    PlaceVisitCapture.invalidate()
    services.run { PlaceVisitCapture.reconcile(context) }
    generation = store.places().first
  }
  private fun arrive(atMinute: Long) = store.event(place, generation, true, start + atMinute * minute)
  private fun leave(atMinute: Long) = store.event(place, generation, false, start + atMinute * minute)
  @Suppress("UNCHECKED_CAST")
  private fun briefs() = (store.status()["places"] as List<Map<String, Any>>).map { it["briefs"] }

  @Test fun nothingComesUntilTheOwnerAsksForThatPlaceAndDirection() {
    assertEquals(listOf(mapOf("arriving" to false, "leaving" to false)), briefs())
    assertFalse(arrive(60))
    assertFalse(leave(120))
    store.setBriefs(place, arriving = false, leaving = true)
    assertEquals(listOf(mapOf("arriving" to false, "leaving" to true)), briefs())
    assertFalse(arrive(180))
    assertTrue(leave(240))
    store.setBriefs(place, arriving = true, leaving = false)
    assertTrue(arrive(300))
    assertFalse(leave(360))
    store.setBriefs(place, arriving = false, leaving = false)
    assertFalse(arrive(420))
  }

  @Test fun oneArrivalGivesOneBrief() {
    store.setBriefs(place, arriving = true, leaving = true)
    assertTrue(arrive(60))
    assertFalse("Android repeats it", arrive(61))
    openApp()
    assertFalse("Android repeats it after the app was stopped", arrive(66))
    // The position drifts out of the circle and back.
    assertFalse(leave(80))
    assertFalse(arrive(90))
    assertTrue(leave(600))
    assertFalse("a second exit", leave(601))
    assertTrue(arrive(700))
  }

  @Test fun anotherChoiceDoesNotForgetTheLastArrival() {
    store.setBriefs(place, arriving = true, leaving = false)
    assertTrue(arrive(60))
    store.setBriefs(place, arriving = false, leaving = false)
    store.setBriefs(place, arriving = true, leaving = true)
    assertFalse(leave(70))
    assertFalse(arrive(76))
  }

  @Test fun aPhoneThatWasAlreadyThereHasNotArrived() {
    store.setBriefs(place, arriving = true, leaving = true)
    assertFalse("recording just began at the place", arrive(6))
    // After a restart of the phone Android reports the same place again.
    Settings.Global.putInt(context.contentResolver, Settings.Global.BOOT_COUNT, 8)
    openApp()
    assertFalse(arrive(7))
    assertTrue(leave(60))
  }

  @Test fun anExitWithAnUnknownTimeGivesNoBriefAndNoSecondArrival() {
    store.setBriefs(place, arriving = true, leaving = true)
    assertTrue(arrive(60))
    openApp() // Android now reports where the phone is, first with a poor position.
    assertFalse(leave(200))
    assertFalse(arrive(206))
  }

  @Test fun aClockThatWasSetBackDoesNotStopTheBriefs() {
    store.setBriefs(place, arriving = true, leaving = true)
    assertTrue(arrive(600))
    assertTrue(leave(-600))
  }

  @Test fun theChoiceStaysOnThePhoneAndEndsWithThePlace() {
    store.setBriefs(place, arriving = true, leaving = true)
    arrive(60); leave(120)
    val keys = store.pendingBatch()!!.records.flatMap { JSONObject(it).keys().asSequence() }.toSet()
    assertEquals(setOf("type", "id", "revision", "name", "kind", "active", "placeId", "start", "end", "state"), keys)
    store.removePlace(place)
    store.setBriefs(place, arriving = true, leaving = true) // too late
    SQLiteDatabase.openDatabase(File(context.noBackupFilesDir, "place-visits-v1.db").path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
      db.rawQuery("SELECT count(*) FROM briefs", null).use { it.moveToFirst(); assertEquals(0, it.getInt(0)) }
    }
  }

  private fun counts(waiting: Int) {
    File(context.noBackupFilesDir, "hermes_mission_control_snapshot.json").delete() // Windows cannot rename over it.
    assertTrue(HermesWidgetProvider.saveSnapshot(context, MissionControlSnapshot.sanitize(
      attentionCount = waiting, connection = "online", updatedAtMs = System.currentTimeMillis())))
  }
  /** Delivers what Play services send, and waits until the receiver is done with it. */
  private fun android(transition: Int) {
    // The fences are old enough for a real arrival.
    SQLiteDatabase.openDatabase(File(context.noBackupFilesDir, "place-visits-v1.db").path, null, SQLiteDatabase.OPEN_READWRITE)
      .use { it.execSQL("UPDATE meta SET value=? WHERE key='fencesAt'", arrayOf(start - 60 * minute)) }
    val fence = Geofence.Builder().setRequestId("$generation:$place").setCircularRegion(-33.0, 151.0, 150f)
      .setExpirationDuration(Geofence.NEVER_EXPIRE).setTransitionTypes(transition).setLoiteringDelay(300_000).build()
    val extra = "com.google.android.location.intent.extra"
    val intent = Intent("net.taild39a23.hermesmobile.PLACE_VISIT").setData(Uri.parse(PlaceVisitPolicy.fenceIdentity(generation)))
      .putExtra("$extra.transition", transition)
      .putExtra("$extra.geofence_list", arrayListOf(SafeParcelableSerializer.serializeToBytes(fence as SafeParcelable)))
      .putExtra("$extra.triggering_location", Location("test"))
    val before = Thread.getAllStackTraces().keys
    PlaceVisitReceiver().onReceive(context, intent)
    (Thread.getAllStackTraces().keys - before).forEach { it.join(5_000) }
  }
  private fun shown() = notifications.activeNotifications.size
  private fun openVisits() = store.pendingBatch()!!.records.map(::JSONObject).count { it.optString("state") == "open" }

  @Test fun anArrivalWithTheAppClosedShowsTheCounts() {
    store.setBriefs(place, arriving = true, leaving = false)
    counts(waiting = 2)
    android(Geofence.GEOFENCE_TRANSITION_DWELL)
    assertEquals(1, openVisits())
    assertEquals(1, shown())
  }

  @Test fun anArrivalWithNothingWaitingIsQuiet() {
    store.setBriefs(place, arriving = true, leaving = false)
    counts(waiting = 0)
    android(Geofence.GEOFENCE_TRANSITION_DWELL)
    assertEquals(1, openVisits())
    assertEquals(0, shown())
  }

  @Test fun withoutTheLocationPermissionNothingIsRecordedOrShown() {
    store.setBriefs(place, arriving = true, leaving = false)
    counts(waiting = 2)
    shadowOf(context).denyPermissions(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    android(Geofence.GEOFENCE_TRANSITION_DWELL)
    assertEquals(0, openVisits())
    assertEquals(0, shown())
  }
}
