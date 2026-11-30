package net.taild39a23.hermesmobile.placevisits

import java.io.IOException
import java.net.SocketTimeoutException
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import org.junit.Assert.assertEquals
import org.junit.Test

class AutomaticSyncPolicyTest {
  @Test fun certificateAndPeerFailuresAreTerminalButNetworkFailuresRetry() {
    assertEquals(AutomaticSyncPolicy.Failure.TLS, AutomaticSyncPolicy.transportFailure(SSLHandshakeException("synthetic")))
    assertEquals(AutomaticSyncPolicy.Failure.TLS, AutomaticSyncPolicy.transportFailure(SSLPeerUnverifiedException("synthetic")))
    assertEquals(AutomaticSyncPolicy.Failure.RETRY, AutomaticSyncPolicy.transportFailure(SocketTimeoutException()))
    assertEquals(AutomaticSyncPolicy.Failure.RETRY, AutomaticSyncPolicy.transportFailure(IOException()))
    assertEquals(AutomaticSyncPolicy.Failure.RETRY, AutomaticSyncPolicy.transportFailure(SSLException("other")))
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
