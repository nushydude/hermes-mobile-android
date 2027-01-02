package net.taild39a23.hermesmobile.placevisits

import android.app.Application
import androidx.work.ListenableWorker.Result
import androidx.work.testing.TestWorkerBuilder
import androidx.work.workDataOf
import com.google.android.gms.tasks.TaskCompletionSource
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.Executor
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** Automatic location capture when Play services are slow, fail or forget the request. */
@RunWith(RobolectricTestRunner::class)
class AutomaticReadingCaptureTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val services = TestPlayServices(context)
  private val store by lazy { AutomaticReadingStore(context) }
  private val send = PlaceVisitSync.send
  private var generation = -1L

  @Before fun setUp() {
    services.install()
    PlayServices.answerMs = 100
    PlaceVisitSync.send = { _, _, _, _ -> PlaceVisitSync.Response(200, """{"ok":true}""") }
    CredentialStore.setBackendForTest(TestCredentialBackend())
    val credential = CredentialStore.Credential("https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
    CredentialStore.save(context, credential.origin, credential.token)
    generation = store.enable(credential)
  }
  @After fun tearDown() {
    PlaceVisitSync.send = send
    CredentialStore.setBackendForTest(null)
    services.restore()
  }

  private fun start() = services.run { AutomaticReadingCapture.start(context, generation) }
  private fun reconcile() = services.run { AutomaticReadingCapture.reconcile(context) }
  private fun requests() = services.calls.count { it.first == "requestLocationUpdates" }
  private fun removals() = services.calls.count { it.first == "removeLocationUpdates" }
  private fun reading() = store.addReadings(generation, listOf(ReadingInput(System.currentTimeMillis(), -33.0, 151.0, 30f)))
  private fun work() = services.run {
    TestWorkerBuilder.from(context, AutomaticReadingWorker::class.java, Executor { it.run() })
      .setInputData(workDataOf(AutomaticReadingSync.GENERATION to generation)).build().doWork()
  }

  @Test fun aTimeoutKeepsTheEarlierRequest() {
    start()
    services.answer = { TaskCompletionSource<Void>().task }
    assertThrows(Exception::class.java) { start() }
    assertEquals(0, removals())
    assertEquals(generation, store.generation())
    assertNull(store.status()["captureReason"])
    reading()
    assertEquals(1, store.status()["pendingCount"])
  }

  @Test fun aFirstRequestThatAndroidAcceptsLateStillCounts() {
    services.answer = { TaskCompletionSource<Void>().task }
    assertThrows(Exception::class.java) { start() }
    assertEquals("automatic_capture_unavailable", store.status()["captureReason"])
    reading()
    assertNull(store.status()["captureReason"])
  }

  @Test fun theWorkerRepairsCaptureAndLeavesItAloneWhileItWorks() {
    services.answer = { Tasks.forException(IllegalStateException("synthetic")) }
    assertThrows(Exception::class.java) { start() }
    assertEquals(Result.success(), work())
    assertEquals("automatic_capture_unavailable", store.status()["captureReason"])
    services.answer = { Tasks.forResult(null) }
    assertEquals(Result.success(), work())
    assertNull(store.status()["captureReason"])
    val before = requests()
    assertEquals(Result.success(), work())
    assertEquals(before, requests())
  }

  @Test fun openingTheAppAsksAgainOnlyWhenTheRequestIsLost() {
    start()
    reconcile()
    assertEquals(1, requests())
    services.calls.last().second.cancel() // force stop
    services.answer = { TaskCompletionSource<Void>().task }
    assertThrows(Exception::class.java) { reconcile() }
    assertEquals(2, requests())
    assertEquals("automatic_capture_unavailable", store.status()["captureReason"])
  }

  @Test fun anHourWithoutReadingsNeedsRepair() {
    start()
    var clock = System.currentTimeMillis()
    val later = AutomaticReadingStore(context) { clock }
    assertEquals(false, later.captureNeedsRepair())
    clock += 61 * 60_000
    assertEquals(true, later.captureNeedsRepair())
  }
}
