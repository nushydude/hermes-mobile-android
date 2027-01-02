package net.taild39a23.hermesmobile.placevisits

import android.content.ContextWrapper
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File

@RunWith(RobolectricTestRunner::class)
class MobileTelemetryStoreTest {
  private val context by lazy {
    object : ContextWrapper(RuntimeEnvironment.getApplication()) {
      override fun getNoBackupFilesDir(): File = File(super.getNoBackupFilesDir(), "mobile-telemetry-tests").apply { mkdirs() }
    }
  }
  private val credential = CredentialStore.Credential("https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
  private val backend = TestCredentialBackend()
  private fun dbFile() = File(context.noBackupFilesDir, MobileTelemetryStore.DB_NAME)

  @Before fun setUp() {
    CredentialStore.setBackendForTest(backend)
    dbFile().delete()
    CredentialStore.save(context, credential.origin, credential.token)
  }

  @After fun tearDown() {
    dbFile().delete()
    CredentialStore.clear(context)
    CredentialStore.setBackendForTest(null)
  }

  @Test fun startsDisabledAndDropsEnqueuedEvents() {
    val store = MobileTelemetryStore(context)
    assertNull(store.generation())
    assertEquals(false, store.status()["enabled"])
    assertEquals(0, store.enqueueEvents("""[{"id":"e1","kind":"screen_view"}]"""))
    assertEquals(0, store.status()["pendingEvents"])
  }

  @Test fun prioritisesFrictionNotesAndAcknowledgesIdempotently() {
    val store = MobileTelemetryStore(context)
    val gen = store.enable(credential)
    assertEquals(1, store.enqueueEvents("""[{"id":"e1","kind":"screen_view"}]"""))
    assertTrue(store.enqueueFriction("""{"id":"f1","note":"Too many taps"}"""))
    assertEquals(1, store.status()["pendingEvents"])
    assertEquals(1, store.status()["pendingFriction"])

    val first = store.nextBatch(gen) as MobileTelemetryBatchResult.Ready
    assertEquals("f1", first.batch.frictionId)
    store.acknowledge(first.batch)
    assertEquals(0, store.status()["pendingFriction"])

    val second = store.nextBatch(gen) as MobileTelemetryBatchResult.Ready
    assertEquals(listOf("e1"), second.batch.eventIds)
    store.acknowledge(second.batch)
    assertEquals(0, store.status()["pendingEvents"])
  }

  @Test fun replacingCredentialDisablesAndClearsQueue() {
    val store = MobileTelemetryStore(context)
    val gen = store.enable(credential)
    assertEquals(1, store.enqueueEvents("""[{"id":"e1","kind":"screen_view"}]"""))
    CredentialStore.save(context, credential.origin, "pv1_" + "b".repeat(42) + "A")
    assertEquals(MobileTelemetryBatchResult.Stale, store.nextBatch(gen))
    assertEquals(false, store.status()["enabled"])
    assertEquals("telemetry_pair_again", store.status()["reason"])
    assertEquals(0, store.status()["pendingEvents"])
  }
}
