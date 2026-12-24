package net.taild39a23.hermesmobile.connectivity

import java.io.DataInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SocketPingTest {
  @Test
  fun `fails a socket whose peer went silent`() {
    val failure = connect(answersPings = false) { failed -> failed.await(10, TimeUnit.SECONDS) }
    assertTrue("$failure", failure is SocketTimeoutException)
  }

  @Test
  fun `keeps an idle socket whose peer answers`() {
    val failure = connect(answersPings = true) { failed ->
      assertFalse(failed.await(5 * PING_MS, TimeUnit.MILLISECONDS))
    }
    assertEquals(null, failure)
  }

  @Test
  fun `pings every minute by default`() {
    val client = OkHttpClient.Builder().apply { failDeadSockets() }.build()
    assertEquals(60_000, client.pingIntervalMillis)
  }

  /** Opens a WebSocket to a local server that sends no messages. Returns the failure, if any. */
  private fun connect(answersPings: Boolean, whileOpen: (CountDownLatch) -> Unit): Throwable? {
    val opened = CountDownLatch(1)
    val failed = CountDownLatch(1)
    val failure = AtomicReference<Throwable?>()
    ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
      thread(isDaemon = true) { runCatching { serve(server, answersPings) } }
      val client = OkHttpClient.Builder().apply { failDeadSockets(PING_MS) }.build()
      val socket = client.newWebSocket(
        Request.Builder().url("ws://127.0.0.1:${server.localPort}/").build(),
        object : WebSocketListener() {
          override fun onOpen(webSocket: WebSocket, response: Response) = opened.countDown()

          override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            failure.set(t)
            failed.countDown()
          }
        },
      )
      try {
        assertTrue(opened.await(10, TimeUnit.SECONDS))
        whileOpen(failed)
        return failure.get()
      } finally {
        socket.cancel()
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
      }
    }
  }

  private fun serve(server: ServerSocket, answersPings: Boolean) = server.accept().use { peer ->
    val input = DataInputStream(peer.getInputStream())
    val key = generateSequence { readLine(input).ifEmpty { null } }.toList()
      .first { it.startsWith("Sec-WebSocket-Key:", ignoreCase = true) }
      .substringAfter(':').trim()
    val accept = Base64.getEncoder().encodeToString(
      MessageDigest.getInstance("SHA-1")
        .digest("${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11".toByteArray()),
    )
    val output = peer.getOutputStream()
    output.write(
      ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        "Sec-WebSocket-Accept: $accept\r\n\r\n").toByteArray(),
    )
    output.flush()
    while (true) {
      val opcode = input.readUnsignedByte() and 0x0f
      val length = input.readUnsignedByte() and 0x7f
      val mask = ByteArray(4).also(input::readFully)
      val payload = ByteArray(length).also(input::readFully)
      for (i in payload.indices) payload[i] = (payload[i].toInt() xor mask[i % 4].toInt()).toByte()
      if (opcode == PING && answersPings) {
        output.write(byteArrayOf((0x80 or PONG).toByte(), length.toByte()) + payload)
        output.flush()
      }
    }
  }

  private fun readLine(input: DataInputStream) = buildString {
    while (true) {
      val next = input.readUnsignedByte().toChar()
      if (next == '\n') return@buildString
      if (next != '\r') append(next)
    }
  }

  private companion object {
    const val PING_MS = 500L
    const val PING = 0x9
    const val PONG = 0xA
  }
}
