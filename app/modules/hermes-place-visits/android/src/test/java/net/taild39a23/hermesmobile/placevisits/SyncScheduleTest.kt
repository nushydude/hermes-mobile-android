package net.taild39a23.hermesmobile.placevisits

import android.app.Application
import android.util.Log
import androidx.work.Configuration
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** When the two uploads run, with a real WorkManager and a synthetic connection. */
@RunWith(RobolectricTestRunner::class)
class SyncScheduleTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val credential = CredentialStore.Credential("https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
  private val executor = Executors.newSingleThreadExecutor()
  private val send = PlaceVisitSync.send
  private val manager by lazy { WorkManager.getInstance(context) }
  private val readings by lazy { AutomaticReadingStore(context) }
  private val ok = PlaceVisitSync.Response(200, """{"ok":true}""")
  private var generation = -1L

  private class Upload(val name: String, val schedule: (now: Boolean) -> Unit, val pending: () -> Any?)
  private lateinit var uploads: List<Upload>

  @Before fun setUp() {
    WorkManagerTestInitHelper.initializeTestWorkManager(
      context, Configuration.Builder().setMinimumLoggingLevel(Log.ERROR).setExecutor(executor).build(),
    )
    CredentialStore.setBackendForTest(TestCredentialBackend())
    CredentialStore.save(context, credential.origin, credential.token)
    generation = readings.enable(credential)
    readings.addReadings(generation, listOf(ReadingInput(System.currentTimeMillis() + 1, -33.0, 151.0, 30f)))
    val visits = PlaceVisitStore(context).apply { addPlace("Work", "work", -33.0, 151.0) }
    uploads = listOf(
      Upload("automatic-readings-periodic-v2-$generation", { AutomaticReadingSync.schedule(context, it) }) { readings.status()["pendingCount"] },
      Upload(PlaceVisitSync.workName, { PlaceVisitSync.schedule(context, it); PlaceVisitSync.scheduler.submit {}.get() }) { visits.status()["pendingCount"] },
    )
  }
  @After fun tearDown() {
    executor.shutdown()
    assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS))
    PlaceVisitSync.send = send
    CredentialStore.setBackendForTest(null)
  }

  private fun info(name: String): WorkInfo = manager.getWorkInfosForUniqueWork(name).get()
    .single { !it.state.isFinished }
  private fun connect(info: WorkInfo) = WorkManagerTestInitHelper.getTestDriver(context)!!.setAllConstraintsMet(info.id)
  private fun await(what: String, condition: () -> Boolean) {
    repeat(500) { if (condition()) return; Thread.sleep(10) }
    throw AssertionError("Timed out: $what")
  }

  @Test fun retryRunsAtOnceInsteadOfWaitingForTheNextAttempt() {
    for (upload in uploads) {
      PlaceVisitSync.send = { _, _, _, _ -> throw IOException("synthetic") }
      upload.schedule(false)
      connect(info(upload.name))
      await("first attempt") { info(upload.name).let { it.runAttemptCount == 1 && it.state == WorkInfo.State.ENQUEUED } }
      val waiting = info(upload.name)
      assertTrue(waiting.nextScheduleTimeMillis > System.currentTimeMillis())

      PlaceVisitSync.send = { _, _, _, _ -> ok }
      upload.schedule(false)
      assertEquals("an ordinary call keeps the wait", waiting.id, info(upload.name).id)
      upload.schedule(true)
      val next = info(upload.name)
      assertNotEquals(waiting.id, next.id)
      assertTrue(next.nextScheduleTimeMillis <= System.currentTimeMillis())
      connect(next)
      await("upload") { upload.pending() == 0 }
    }
  }

  @Test fun retryLeavesARunningUploadAlone() {
    for (upload in uploads) {
      val started = CountDownLatch(1)
      val finish = CountDownLatch(1)
      PlaceVisitSync.send = { _, _, _, _ -> started.countDown(); finish.await(10, TimeUnit.SECONDS); ok }
      upload.schedule(false)
      val running = info(upload.name)
      connect(running)
      assertTrue(started.await(10, TimeUnit.SECONDS))
      upload.schedule(true)
      upload.schedule(true) // visits now have a successor that waits for the running upload
      assertEquals(WorkInfo.State.RUNNING, manager.getWorkInfoById(running.id).get()!!.state)
      finish.countDown()
      await("upload") { upload.pending() == 0 }
      await("end") { manager.getWorkInfoById(running.id).get()!!.state != WorkInfo.State.RUNNING }
      assertNotEquals(WorkInfo.State.CANCELLED, manager.getWorkInfoById(running.id).get()!!.state)
    }
  }

  @Test fun explicitRetryStartsAgainAfterACertificateProblem() {
    val batch = readings.batch(generation)!!
    readings.fail(batch, "automatic_tls_error")
    AutomaticReadingSync.schedule(context)
    val before = info("automatic-readings-periodic-v2-$generation").id
    AutomaticReadingSync.retry(context)
    val next = info("automatic-readings-periodic-v2-$generation")
    assertNotEquals(before, next.id)
    PlaceVisitSync.send = { _, _, _, _ -> ok }
    connect(next)
    await("upload") { readings.status()["pendingCount"] == 0 }
  }
}
