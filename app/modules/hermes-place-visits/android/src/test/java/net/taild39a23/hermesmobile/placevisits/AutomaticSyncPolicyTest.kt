package net.taild39a23.hermesmobile.placevisits

import java.io.IOException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.security.cert.CertPathValidatorException
import java.security.cert.CertificateException
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import org.junit.Assert.assertEquals
import org.junit.Test

class AutomaticSyncPolicyTest {
  private fun handshake(cause: Throwable?) = SSLHandshakeException("synthetic").apply { cause?.let { initCause(it) } }

  @Test fun certificateAndHostNameFailuresAreTerminal() {
    for (error in listOf(
      handshake(CertificateException()),
      handshake(CertPathValidatorException()),
      handshake(CertificateException(CertPathValidatorException())),
      SSLException(CertificateException()),
      SSLPeerUnverifiedException("synthetic"),
    )) assertEquals(AutomaticSyncPolicy.Failure.TLS, AutomaticSyncPolicy.transportFailure(error))
  }
  @Test fun interruptedConnectionsRetryAlsoDuringTheHandshake() {
    for (error in listOf(
      handshake(null),
      handshake(SocketException("Connection reset")),
      SSLException("other"),
      SocketTimeoutException(),
      IOException(),
    )) assertEquals(AutomaticSyncPolicy.Failure.RETRY, AutomaticSyncPolicy.transportFailure(error))
  }
  @Test fun aCauseThatRefersBackToItselfEnds() {
    val first = IOException()
    first.initCause(IOException(first))
    assertEquals(AutomaticSyncPolicy.Failure.RETRY, AutomaticSyncPolicy.transportFailure(first))
  }
  @Test fun staleEnrollmentsAndCaptureResultsAreRejected() {
    assertEquals(true, AutomaticSyncPolicy.current("old", "old", 3, 3))
    assertEquals(false, AutomaticSyncPolicy.current("old", "new", 3, 3))
    assertEquals(false, AutomaticSyncPolicy.current("old", "old", 3, 4))
    assertEquals(true, AutomaticSyncPolicy.currentGeneration(true, 3, 3))
    assertEquals(false, AutomaticSyncPolicy.currentGeneration(true, 3, 4))
    assertEquals(false, AutomaticSyncPolicy.currentGeneration(false, 3, 3))
  }
  @Test fun authResponsesAreScoped() {
    assertEquals(AutomaticSyncPolicy.Auth.PAIR_AGAIN, AutomaticSyncPolicy.auth(401))
    assertEquals(AutomaticSyncPolicy.Auth.DISABLED, AutomaticSyncPolicy.auth(403))
    assertEquals(AutomaticSyncPolicy.Auth.UPDATE_REQUIRED, AutomaticSyncPolicy.auth(404))
    assertEquals(AutomaticSyncPolicy.Auth.OTHER, AutomaticSyncPolicy.auth(500))
  }
}
