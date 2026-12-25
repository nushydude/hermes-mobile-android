package net.taild39a23.hermesmobile.placevisits

import android.content.BroadcastReceiver
import android.util.Log

/**
 * Runs a receiver's work on its own thread. It includes reading what Android sent, because an error
 * that nobody catches ends the whole app, also a chat that is open.
 */
internal fun BroadcastReceiver.runContained(work: () -> Unit) {
  val pending: BroadcastReceiver.PendingResult? = goAsync()
  Thread {
    try { work() } catch (error: Exception) {
      // The next delivery or app start tries again. The message could name a file or a place.
      Log.w("HermesPlaceVisits", "${javaClass.simpleName} failed: ${error.javaClass.simpleName}")
    } finally { pending?.finish() }
  }.start()
}
