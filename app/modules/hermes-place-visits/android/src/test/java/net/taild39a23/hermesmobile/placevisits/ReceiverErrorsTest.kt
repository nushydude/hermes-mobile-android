package net.taild39a23.hermesmobile.placevisits

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Android reads the extras late, so damaged ones fail where a receiver first uses them. */
internal class Damaged(action: String, private val read: CountDownLatch, generation: Long = 1) : Intent(action) {
  init { data = Uri.parse("hermes-test://capture/$generation") }
  private fun fail(): Nothing { read.countDown(); throw RuntimeException("Could not unmarshal") }
  override fun hasExtra(name: String?): Boolean = fail()
  override fun getIntExtra(name: String?, defaultValue: Int): Int = fail()
}

@RunWith(RobolectricTestRunner::class)
class ReceiverErrorsTest {
  private val context: Context = RuntimeEnvironment.getApplication()
  private val crashes = CopyOnWriteArrayList<Throwable>()
  private val handler = Thread.getDefaultUncaughtExceptionHandler()

  @Before fun setUp() = Thread.setDefaultUncaughtExceptionHandler { _, error -> crashes.add(error) }
  @After fun tearDown() = Thread.setDefaultUncaughtExceptionHandler(handler)

  private fun delivers(receiver: BroadcastReceiver, action: String) {
    val before = Thread.getAllStackTraces().keys
    val read = CountDownLatch(1)
    receiver.onReceive(context, Damaged(action, read))
    assertTrue("the intent was read", read.await(5, TimeUnit.SECONDS))
    (Thread.getAllStackTraces().keys - before).forEach { it.join(5_000) }
  }

  @Test fun aDamagedDeliveryDoesNotEndTheApp() {
    delivers(AutomaticReadingReceiver(), "net.taild39a23.hermesmobile.AUTOMATIC_READING")
    delivers(PlaceVisitReceiver(), "net.taild39a23.hermesmobile.PLACE_VISIT")
    assertEquals(emptyList<Throwable>(), crashes)
  }

  @Test fun anUnexpectedErrorDuringTheWorkDoesNotEndTheApp() {
    val done = CountDownLatch(1)
    AutomaticReadingReceiver().runContained { try { throw IllegalStateException("WorkManager is not initialized") } finally { done.countDown() } }
    assertTrue(done.await(5, TimeUnit.SECONDS))
    Thread.sleep(200)
    assertEquals(emptyList<Throwable>(), crashes)
  }
}
