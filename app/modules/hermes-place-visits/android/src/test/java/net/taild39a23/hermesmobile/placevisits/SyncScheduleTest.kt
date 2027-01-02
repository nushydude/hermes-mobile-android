package net.taild39a23.hermesmobile.placevisits

import android.app.Application
import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.util.Log
import androidx.work.Configuration
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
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

  @Test fun expiredReadingsAreRemovedWithoutANetwork() {
    PlaceVisitSync.send = { _, _, _, _ -> throw AssertionError("Nothing is uploaded offline") }
    AutomaticReadingSync.schedule(context)
    val earlier = info(expiryName(generation))
    val expired = System.currentTimeMillis() - AutomaticReadingStore.RETENTION - 60_000
    val past = AutomaticReadingStore(context) { expired }
    val current = past.enable(credential)
    past.addReadings(current, listOf(ReadingInput(expired + 1, -33.0, 151.0, 30f)))
    assertEquals(1, storedReadings())

    AutomaticReadingSync.schedule(context)
    await("expired reading") { storedReadings() == 0 }
    await("next run") { info(expiryName(current)).state == WorkInfo.State.ENQUEUED }
    assertEquals(1L, readings.status()["expiredCount"])

    // The jobs from before Automatic Stops was turned on again end themselves.
    WorkManagerTestInitHelper.getTestDriver(context)!!.setPeriodDelayMet(earlier.id)
    await("end of the earlier job") { manager.getWorkInfoById(earlier.id).get()!!.state.isFinished }
    assertEquals(WorkInfo.State.ENQUEUED, info(expiryName(current)).state)
    AutomaticReadingSync.cancel(context, current)
    await("cancelled") { manager.getWorkInfosForUniqueWork(expiryName(current)).get().all { it.state.isFinished } }
  }
  private fun expiryName(generation: Long) = "automatic-readings-expiry-v2-$generation"
  /** Read past the store, which removes expired readings whenever it is used. */
  private fun storedReadings(): Int = synchronized(PlaceVisitLock.lock) {
    SQLiteDatabase.openDatabase(File(context.noBackupFilesDir, "automatic-readings-v2.db").path, null, SQLiteDatabase.OPEN_READONLY)
      .use { db -> db.rawQuery("SELECT count(*) FROM readings", null).use { it.moveToFirst(); it.getInt(0) } }
  }

  @Test fun aRestartSchedulesTheReadingsWhenTheVisitsCannotBeRead() {
    PlaceVisitSync.scheduler.submit {}.get()
    val visits = File(context.noBackupFilesDir, "place-visits-v1.db")
    assertTrue(visits.delete())
    assertTrue(visits.mkdir())
    PlaceVisitBootReceiver().onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))
    await("readings upload") { manager.getWorkInfosForUniqueWork("automatic-readings-periodic-v2-$generation").get().isNotEmpty() }
  }

  @Test fun aDamagedReadingIsKnownAsAStoppedCapture() {
    assertNull(readings.status()["captureReason"])
    AutomaticReadingReceiver().onReceive(
      context, Damaged("net.taild39a23.hermesmobile.AUTOMATIC_READING", CountDownLatch(1), generation),
    )
    await("reason") { readings.status()["captureReason"] == "automatic_capture_unavailable" }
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
