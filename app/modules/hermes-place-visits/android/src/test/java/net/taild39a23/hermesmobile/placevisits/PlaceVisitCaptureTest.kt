package net.taild39a23.hermesmobile.placevisits

import android.app.Application
import android.provider.Settings
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.tasks.TaskCompletionSource
import com.google.android.gms.tasks.Tasks
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** An open visit when Android stops the app and the owner opens it again. */
@RunWith(RobolectricTestRunner::class)
class PlaceVisitCaptureTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val services = TestPlayServices(context)
  private val store by lazy { PlaceVisitStore(context) }
  private val minute = 60_000L
  private val now = System.currentTimeMillis()
  private lateinit var place: String
  private var generation = -1L

  @Before fun setUp() {
    services.install()
    CredentialStore.setBackendForTest(TestCredentialBackend())
    CredentialStore.save(context, "https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
    Settings.Global.putInt(context.contentResolver, Settings.Global.BOOT_COUNT, 7)
    store.addPlace("Work", "work", -33.0, 151.0)
    store.setRecording(true)
    openApp()
    generation = store.places().first
    place = store.places().second.single().id
    store.event(place, generation, true, now)
    assertEquals(listOf("open"), visits())
  }
  @After fun tearDown() {
    PlaceVisitCapture.invalidate()
    CredentialStore.setBackendForTest(null)
    services.restore()
  }

  /** A new process knows only what was stored. */
  private fun openApp() {
    PlaceVisitCapture.invalidate()
    services.run { PlaceVisitCapture.reconcile(context) }
  }
  private fun records(type: String) = store.pendingBatch()!!.records.map(::JSONObject).filter { it.getString("type") == type }
  private fun visits() = records("visit").map { it.getString("state") }
  private fun gaps() = records("gap").size

  @Test fun openingTheAppKeepsTheVisitOpenAndRecordsItsRealEnd() {
    val before = gaps()
    openApp()
    assertEquals(generation, store.places().first)
    assertEquals("addGeofences", services.calls.last().first)
    assertEquals(listOf("open"), visits())
    // Android sees the phone at the place again, and later sees it leave.
    store.event(place, generation, true, now + 5 * minute)
    assertEquals(listOf("open"), visits())
    store.event(place, generation, false, now + 60 * minute)
    val visit = records("visit").single()
    assertEquals("complete", visit.getString("state"))
    assertEquals(60 * minute, visit.getLong("end") - visit.getLong("start"))
    assertEquals(before, gaps())
  }

  @Test fun anExitMissedWhileTheAppWasStoppedHasNoInventedEnd() {
    openApp()
    // Asks Android to say so when the phone is already outside. That answer can take long.
    assertEquals(GeofencingRequest.INITIAL_TRIGGER_DWELL or GeofencingRequest.INITIAL_TRIGGER_EXIT, services.geofences!!.initialTrigger)
    store.event(place, generation, false, now + 40 * minute)
    assertEquals(listOf("unknown_end"), visits())
    // The place still records the next visit, with its end.
    store.event(place, generation, true, now + 60 * minute)
    assertEquals(listOf("open", "unknown_end"), visits().sorted())
    store.event(place, generation, false, now + 90 * minute)
    assertEquals(listOf("complete", "unknown_end"), visits().sorted())
  }

  @Test fun aLostRegistrationEndsTheVisitAsUnknown() {
    val causes = listOf<() -> Unit>(
      { Settings.Global.putInt(context.contentResolver, Settings.Global.BOOT_COUNT, 8) },
      { shadowOf(context.packageManager).getInternalMutablePackageInfo(context.packageName).lastUpdateTime += 1 },
      { services.calls.last { it.first == "addGeofences" }.second.cancel() }, // force stop
      { services.answer = { Tasks.forException(IllegalStateException("synthetic")) } },
    )
    for ((index, lose) in causes.withIndex()) {
      val current = store.places().first
      if (index > 0) store.event(place, current, true, System.currentTimeMillis())
      assertEquals(1, visits().count { it == "open" })
      lose()
      openApp()
      assertNotEquals("cause $index", current, store.places().first)
      assertEquals("cause $index", index + 1, visits().count { it == "unknown_end" })
      assertEquals("cause $index", 0, visits().count { it == "open" })
    }
  }

  @Test fun slowPlayServicesDoNotEndTheVisit() {
    services.answer = { TaskCompletionSource<Void>().task }
    openApp()
    assertEquals(generation, store.places().first)
    assertEquals(listOf("open"), visits())
    assertEquals(null, store.status()["recovery"])
    // The next time the app opens it asks again.
    services.answer = { Tasks.forResult(null) }
    val before = services.calls.size
    services.run { PlaceVisitCapture.reconcile(context) }
    assertEquals(before + 1, services.calls.size)
  }

  @Test fun waitingForAnotherRegistrationDoesNotEndTheVisit() {
    PlayServices.fenceMs = 1_000
    services.answer = { TaskCompletionSource<Void>().task }
    PlaceVisitCapture.invalidate()
    services.run { coroutineScope { List(3) { async(Dispatchers.Default) { PlaceVisitCapture.reconcile(context) } }.awaitAll() } }
    assertEquals(generation, store.places().first)
    assertEquals(listOf("open"), visits())
  }
}
