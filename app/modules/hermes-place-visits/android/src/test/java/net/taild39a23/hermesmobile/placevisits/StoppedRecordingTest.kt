package net.taild39a23.hermesmobile.placevisits

import android.Manifest
import android.app.Application
import android.location.LocationManager
import com.google.android.gms.tasks.Tasks
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** Every way in which recording stops by itself has one reason, which goes away on recovery. */
@RunWith(RobolectricTestRunner::class)
class StoppedRecordingTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val services = TestPlayServices(context)
  private val backend = TestCredentialBackend()
  private val credential = CredentialStore.Credential("https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
  private val visits by lazy { PlaceVisitStore(context) }
  private val readings by lazy { AutomaticReadingStore(context) }

  @Before fun setUp() {
    services.install()
    CredentialStore.setBackendForTest(backend)
    begin()
  }
  @After fun tearDown() {
    PlaceVisitCapture.invalidate()
    CredentialStore.setBackendForTest(null)
    services.restore()
  }

  private fun begin() {
    CredentialStore.save(context, credential.origin, credential.token)
    visits.enrollmentChanged(credential)
    visits.addPlace("Work", "work", -33.0, 151.0)
    visits.setRecording(true)
    readings.enable(credential)
    repair()
    expect(null, null)
  }
  private fun repair() = services.run {
    PlaceVisitCapture.reconcile(context)
    runCatching { AutomaticReadingCapture.reconcile(context) }
  }
  private fun expect(visits: String?, automatic: String?) =
    assertEquals(mapOf("visits" to visits, "automatic" to automatic), StoppedRecording.read(context))

  @Test fun phoneSettings() {
    val location = shadowOf(context.getSystemService(LocationManager::class.java))
    location.setLocationEnabled(false)
    expect("location_disabled", "location_disabled")
    location.setLocationEnabled(true)
    expect(null, null)
    for ((permission, reason) in listOf(
      Manifest.permission.ACCESS_BACKGROUND_LOCATION to "background_permission_required",
      Manifest.permission.ACCESS_FINE_LOCATION to "foreground_permission_required",
    )) {
      shadowOf(context).denyPermissions(permission)
      expect(reason, reason)
      shadowOf(context).grantPermissions(permission)
      expect(null, null)
    }
    PlayServices.available = { false }
    expect("geofence_unavailable", "geofence_unavailable")
  }

  @Test fun captureThatAndroidRefuses() {
    services.calls.filter { !it.first.startsWith("remove") }.forEach { it.second.cancel() }
    services.answer = { Tasks.forException(IllegalStateException("synthetic")) }
    repair()
    expect("geofence_unavailable", "automatic_capture_unavailable")
    services.answer = { Tasks.forResult(null) }
    repair()
    expect(null, null)
  }

  @Test fun uploadsThatNeedTheOwner() {
    readings.addReadings(readings.generation()!!, listOf(ReadingInput(System.currentTimeMillis() + 1, -33.0, 151.0, 30f)))
    for (reason in listOf("automatic_tls_error", "automatic_sync_rejected")) {
      readings.fail(readings.batch(readings.generation()!!)!!, reason)
      visits.syncFailure(visits.pendingBatch()!!, "sync_rejected")
      expect("sync_rejected", reason)
      readings.retry()
      visits.retrySync()
      expect(null, null)
    }
    for (reason in listOf("automatic_readings_disabled", "dashboard_update_required")) {
      readings.addReadings(readings.generation()!!, listOf(ReadingInput(System.currentTimeMillis() + 2, -33.0, 151.0, 30f)))
      readings.disableIfCurrent(readings.batch(readings.generation()!!)!!, reason)
      expect(null, reason)
      readings.enable(credential)
      repair()
      expect(null, null)
    }
  }

  @Test fun aRevokedPhoneAndAnUnreadableCredential() {
    backend.failDecrypt = { java.security.KeyStoreException("synthetic") }
    CredentialStore.setBackendForTest(backend)
    expect("credential_unavailable", "credential_unavailable")
    backend.failDecrypt = null
    expect(null, null)
    PlaceVisitSync.revokeCredential(context, credential)
    expect("pair_again", "automatic_pair_again")
    CredentialStore.save(context, credential.origin, credential.token)
    visits.enrollmentChanged(credential)
    expect(null, "automatic_turned_off") // pairing alone does not switch it on again
    begin()
  }

  @Test fun removingTheLastPlaceIsNotAProblem() {
    visits.removePlace(visits.places().second.single().id)
    repair()
    expect(null, null)
  }

  @Test fun switchedOffByTheOwnerIsNotStopped() {
    visits.setRecording(false)
    readings.pause()
    shadowOf(context).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
    expect(null, null)
  }
}
