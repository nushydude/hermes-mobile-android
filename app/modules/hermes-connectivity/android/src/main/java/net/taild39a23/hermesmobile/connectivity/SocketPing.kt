package net.taild39a23.hermesmobile.connectivity

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

internal const val SOCKET_PING_MS = 60_000L

/**
 * A route can disappear without closing its sockets, for example when Tailscale restarts. React
 * Native sets no read timeout and does not pass ping frames to JavaScript, so an idle WebSocket
 * would look connected for ever. With a ping interval, OkHttp fails a socket whose last ping got
 * no answer, and JavaScript sees an ordinary error within two intervals.
 */
internal fun OkHttpClient.Builder.failDeadSockets(intervalMs: Long = SOCKET_PING_MS) {
  pingInterval(intervalMs, TimeUnit.MILLISECONDS)
}
