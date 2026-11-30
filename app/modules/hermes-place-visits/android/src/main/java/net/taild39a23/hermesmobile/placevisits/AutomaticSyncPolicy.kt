package net.taild39a23.hermesmobile.placevisits

import java.io.IOException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException

/** Certificate and peer identity failures are terminal until an explicit retry. */
internal object AutomaticSyncPolicy {
  enum class Failure { TLS, RETRY }
  enum class Auth { PAIR_AGAIN, DISABLED, UPDATE_REQUIRED, OTHER }
  fun auth(status: Int): Auth = when (status) {
    401 -> Auth.PAIR_AGAIN
    403 -> Auth.DISABLED
    404 -> Auth.UPDATE_REQUIRED
    else -> Auth.OTHER
  }
  fun transportFailure(error: IOException): Failure = if (error is SSLHandshakeException || error is SSLPeerUnverifiedException) Failure.TLS else Failure.RETRY
  fun <T> current(expected: T, actual: T?, expectedGeneration: Long?, actualGeneration: Long?): Boolean =
    expected == actual && (expectedGeneration == null || expectedGeneration == actualGeneration)
  fun currentGeneration(enabled: Boolean, expected: Long, actual: Long?): Boolean = enabled && expected == actual
}
