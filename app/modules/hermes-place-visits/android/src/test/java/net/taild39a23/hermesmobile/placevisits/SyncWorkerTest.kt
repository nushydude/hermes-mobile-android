package net.taild39a23.hermesmobile.placevisits

import android.app.Application
import androidx.work.ListenableWorker.Result
import androidx.work.Worker
import androidx.work.testing.TestWorkerBuilder
import androidx.work.workDataOf
import java.io.IOException
import java.net.SocketException
import java.security.cert.CertificateException
import java.util.concurrent.Executor
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** Both upload workers against real databases and a synthetic connection. */
@RunWith(RobolectricTestRunner::class)
class SyncWorkerTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val credential = CredentialStore.Credential("https://example.ts.net", "pv1_" + "a".repeat(42) + "A")
  private val readings by lazy { AutomaticReadingStore(context) }
  private val visits by lazy { PlaceVisitStore(context) }
  private var generation = -1L
  private val send = PlaceVisitSync.send

  @Before fun setUp() {
    CredentialStore.setBackendForTest(TestCredentialBackend())
    CredentialStore.save(context, credential.origin, credential.token)
    generation = readings.enable(credential)
    readings.addReadings(generation, listOf(ReadingInput(System.currentTimeMillis() + 1, -33.0, 151.0, 30f)))
    visits.addPlace("Work", "work", -33.0, 151.0)
  }
  @After fun tearDown() {
    PlaceVisitSync.send = send
    CredentialStore.setBackendForTest(null)
  }

  private inline fun <reified W : Worker> run(answer: () -> PlaceVisitSync.Response): Result {
    // The answer decides what the synthetic connection does.
    val response = runCatching(answer)
    PlaceVisitSync.send = { _, _, _, _ -> response.getOrThrow() }
    return TestWorkerBuilder.from(context, W::class.java, Executor { it.run() })
      .setInputData(workDataOf(AutomaticReadingSync.GENERATION to generation)).build().doWork()
  }
  private fun handshake(cause: Throwable?) = SSLHandshakeException("synthetic").apply { cause?.let { initCause(it) } }

  @Test fun aConnectionLostDuringTheHandshakeRetries() {
    for (error in listOf(handshake(null), handshake(SocketException("Connection reset")))) {
      assertEquals(Result.retry(), run<AutomaticReadingWorker> { throw error })
      assertEquals(Result.retry(), run<PlaceVisitSyncWorker> { throw error })
    }
    assertNull(readings.status()["reason"])
    assertNull(visits.status()["recovery"])
    val ok = PlaceVisitSync.Response(200, """{"ok":true}""")
    assertEquals(Result.success(), run<AutomaticReadingWorker> { ok })
    assertEquals(Result.success(), run<PlaceVisitSyncWorker> { ok })
    assertEquals(0, readings.status()["pendingCount"])
    assertEquals(0, visits.status()["pendingCount"])
  }

  @Test fun aBadCertificateOrHostNameStopsUntilRetryAndKeepsTheData() {
    val errors: List<IOException> = listOf(handshake(CertificateException()), SSLPeerUnverifiedException("synthetic"))
    for (error in errors) {
      assertEquals(Result.failure(), run<AutomaticReadingWorker> { throw error })
      assertEquals(Result.failure(), run<PlaceVisitSyncWorker> { throw error })
      assertEquals("automatic_tls_error", readings.status()["reason"])
      assertEquals("sync_rejected", visits.status()["recovery"])
      assertEquals(1, readings.status()["pendingCount"])
      assertEquals(1, visits.status()["pendingCount"])
      readings.retry()
      visits.retrySync()
    }
  }
}
