package net.taild39a23.hermesmobile.placevisits

import android.content.ContextWrapper
import android.location.Location
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File

/** Synthetic readings in a real SQLite database. */
@RunWith(RobolectricTestRunner::class)
class AutomaticReadingStoreTest {
  private val context by lazy { object : ContextWrapper(RuntimeEnvironment.getApplication()) {
    override fun getNoBackupFilesDir(): File = File(super.getNoBackupFilesDir(), "automatic-reading-tests").apply { mkdirs() }
  } }
  private val credential = CredentialStore.Credential("https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
  private val backend = TestCredentialBackend()
  private fun file() = File(context.noBackupFilesDir, "automatic-readings-v2.db")
  private fun reading(time: Long) = Location("synthetic").apply {
    latitude = -33.0
    longitude = 151.0
    accuracy = 30f
    this.time = time
  }
  @Before fun setUp() {
    CredentialStore.setBackendForTest(backend)
    file().delete()
    CredentialStore.save(context, credential.origin, credential.token)
  }
  @After fun tearDown() {
    file().delete()
    CredentialStore.clear(context)
    CredentialStore.setBackendForTest(null)
  }

  @Test fun opensTheQueueAtStartupWithRecordingOff() {
    val store = AutomaticReadingStore(context)
    assertNull(store.generation())
    assertEquals(false, store.status()["enabled"])
    assertEquals(0, store.status()["pendingCount"])
  }

  @Test fun callbacksBeforeOptInAndAfterPauseAreIgnored() {
    val store = AutomaticReadingStore(context)
    val generation = store.enable(credential)
    val now = System.currentTimeMillis()
    store.add(generation, listOf(reading(now - 100_000), reading(now + 1), reading(now + 1)))
    assertEquals(1, store.status()["pendingCount"])
    store.pause()
    store.add(generation, listOf(reading(now + 2)))
    assertEquals(false, store.status()["enabled"])
    assertEquals(0, store.status()["pendingCount"])
  }

  @Test fun staleAcknowledgementAndRejectionDoNotAffectNewEnrollment() {
    val store = AutomaticReadingStore(context)
    val first = store.enable(credential)
    store.add(first, listOf(reading(System.currentTimeMillis() + 1)))
    val oldBatch = store.batch(first)!!
    store.pause()
    val second = store.enable(credential)
    store.add(second, listOf(reading(System.currentTimeMillis() + 2)))
    assertNull(store.batch(first))
    store.acknowledge(oldBatch)
    assertFalse(store.disableIfCurrent(oldBatch, "automatic_readings_disabled"))
    assertEquals(true, store.status()["enabled"])
    assertEquals(1, store.status()["pendingCount"])
  }

  @Test fun replacingCredentialFencesAndErasesOldQueue() {
    val store = AutomaticReadingStore(context)
    val generation = store.enable(credential)
    store.add(generation, listOf(reading(System.currentTimeMillis() + 1)))
    CredentialStore.save(context, credential.origin, "pv1_" + "b".repeat(42) + "A")
    assertNull(store.batch(generation))
    assertEquals(false, store.status()["enabled"])
    assertEquals("automatic_pair_again", store.status()["reason"])
    assertEquals(0, store.status()["pendingCount"])
  }

  @Test fun expiredUnsentReadingsCannotBeUploadedAfterRestart() {
    var now = System.currentTimeMillis()
    val store = AutomaticReadingStore(context) { now }
    val generation = store.enable(credential)
    store.add(generation, listOf(reading(now)))
    assertNotNull(store.batch(generation))

    now += AutomaticReadingStore.RETENTION + 1
    val reopened = AutomaticReadingStore(context) { now }
    assertNull(reopened.batch(generation))
    assertEquals(0, reopened.status()["pendingCount"])
    assertEquals(1L, reopened.status()["expiredCount"])
  }
  @Test fun captureHealthIsIndependentAndStaleResultsAreFenced() {
    val store = AutomaticReadingStore(context)
    val first = store.enable(credential)
    assertEquals("automatic_capture_unavailable", store.status()["captureReason"])
    store.captureResult(first, true)
    assertNull(store.status()["captureReason"])
    store.pause()
    val second = store.enable(credential)
    store.captureResult(first, true)
    assertEquals("automatic_capture_unavailable", store.status()["captureReason"])
    store.captureResult(second, true)
    store.add(second, listOf(reading(System.currentTimeMillis() + 1)))
    assertTrue(store.captureFailed(second))
    val replacement = store.generation()!!
    assertNotEquals(second, replacement)
    store.captureResult(second, true)
    store.add(second, listOf(reading(System.currentTimeMillis() + 2)))
    assertEquals(1, store.status()["pendingCount"])
    assertEquals(true, store.status()["enabled"])
    assertEquals("automatic_capture_unavailable", store.status()["captureReason"])
    store.captureResult(replacement, true)
    assertNull(store.status()["captureReason"])
  }

  @Test fun terminalTlsPreservesQueueUntilExplicitRetryAndStillPrunes() {
    var now = System.currentTimeMillis()
    val store = AutomaticReadingStore(context) { now }
    val generation = store.enable(credential)
    store.add(generation, listOf(reading(now)))
    val batch = store.batch(generation)!!
    store.fail(batch, "automatic_tls_error")
    assertNull(store.batch(generation))
    assertEquals(1, store.status()["pendingCount"])
    assertEquals(generation, store.retry())
    assertNotNull(store.batch(generation))
    store.fail(batch, "automatic_tls_error")
    now += AutomaticReadingStore.RETENTION + 1
    assertNull(store.batch(generation))
    assertEquals(0, store.status()["pendingCount"])
    assertEquals(1L, store.status()["expiredCount"])
  }

  @Test fun staleCredentialCannotRevokeReplacement() {
    val oldGeneration = AutomaticReadingStore(context).enable(credential)
    val replacement = CredentialStore.Credential(credential.origin, "pv1_" + "b".repeat(42) + "A")
    CredentialStore.save(context, replacement.origin, replacement.token)
    assertFalse(PlaceVisitSync.revokeCredential(context, credential, oldGeneration))
    assertEquals(CredentialReadResult.Present(replacement), CredentialStore.read(context))
    assertEquals(replacement, CredentialStore.load(context))
  }

  @Test fun transientCredentialReadUnavailablePreservesConsentAndReadingsUntilRecovery() {
    val store = AutomaticReadingStore(context)
    val generation = store.enable(credential)
    store.add(generation, listOf(reading(System.currentTimeMillis() + 1)))
    assertEquals(1, store.status()["pendingCount"])

    val credFile = File(context.noBackupFilesDir, "place-visits-credential-v1")
    val backupBytes = credFile.readBytes()
    try {
      // Corrupt file bytes to simulate a transient Keystore/IO read failure on cold cache.
      credFile.writeBytes(byteArrayOf(1, 2, 3, 4))
      CredentialStore.setBackendForTest(backend)
      assertTrue(CredentialStore.read(context) is CredentialReadResult.Unavailable)
      assertEquals(AutomaticBatchResult.Unavailable, store.batchResult(generation))
      assertNull(store.generation())
      assertEquals(true, store.status()["enabled"])
      assertEquals(1, store.status()["pendingCount"])
    } finally {
      credFile.writeBytes(backupBytes)
      CredentialStore.setBackendForTest(backend)
    }

    assertEquals(CredentialReadResult.Present(credential), CredentialStore.read(context))
    assertEquals(generation, store.generation())
    assertEquals(1, store.batch(generation)?.readings?.size)
  }
}
