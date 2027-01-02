package net.taild39a23.hermesmobile.placevisits

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.Priority
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal object AutomaticReadingCapture {
  private const val action = "net.taild39a23.hermesmobile.AUTOMATIC_READING"
  private val registration = Mutex()
  private fun pending(context: Context, generation: Long): PendingIntent = pendingIntent(context, generation, PendingIntent.FLAG_UPDATE_CURRENT)!!
  // Play services holds this while the request exists. A phone restart or force stop ends both.
  private fun stillHeld(context: Context, generation: Long) = pendingIntent(context, generation, PendingIntent.FLAG_NO_CREATE) != null
  private fun pendingIntent(context: Context, generation: Long, flag: Int): PendingIntent? = PendingIntent.getBroadcast(context, 17308,
    Intent(context, AutomaticReadingReceiver::class.java).setAction(action)
      .setData(Uri.parse("hermes-automatic-reading://capture/$generation")),
    flag or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)

  fun capability(context: Context, credential: CredentialStore.Credential, enrollmentTicket: Long) {
    val response = try {
      PlaceVisitSync.post(credential.origin, "/api/place-visits/v2/capability", "{}", credential.token)
    } catch (_: Exception) { throw IllegalStateException("automatic_connection_unavailable") }
    when (AutomaticSyncPolicy.auth(response.status)) {
      AutomaticSyncPolicy.Auth.PAIR_AGAIN -> { PlaceVisitSync.revokeCredential(context, credential, enrollmentTicket = enrollmentTicket); throw IllegalStateException("automatic_pair_again") }
      AutomaticSyncPolicy.Auth.DISABLED -> throw IllegalStateException("automatic_readings_disabled")
      AutomaticSyncPolicy.Auth.UPDATE_REQUIRED -> throw IllegalStateException("dashboard_update_required")
      AutomaticSyncPolicy.Auth.OTHER -> {
        check(response.status == 200) { "automatic_connection_unavailable" }
        val supported = try {
          JSONObject(response.body).let { it.length() == 1 && it.opt("automaticReadings") == true }
        } catch (_: Exception) { false }
        check(supported) { "dashboard_update_required" }
      }
    }
  }

  @Suppress("MissingPermission")
  suspend fun start(context: Context, generation: Long) = registration.withLock {
    val store = AutomaticReadingStore(context)
    if (store.generation() != generation || PlaceVisitCapture.reason(context) != null) return@withLock
    if (!stillHeld(context, generation)) store.captureResult(generation, false)
    val request = LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, 120_000)
      .setMinUpdateIntervalMillis(120_000).setMaxUpdateDelayMillis(600_000).setMaxUpdateAgeMillis(0).build()
    val intent = pending(context, generation)
    // The same intent replaces the earlier request. So nothing is removed when the answer fails or is
    // late: what recorded before still records, and a request that is accepted late is welcome.
    try {
      withTimeout(PlayServices.answerMs) { PlayServices.location(context).requestLocationUpdates(request, intent).awaitVisitTask() }
    } catch (error: Exception) {
      if (error !is TimeoutCancellationException) store.captureResult(generation, false)
      throw error
    }
    if (store.generation() != generation) {
      PlayServices.location(context).removeLocationUpdates(intent)
    } else store.captureResult(generation, true)
  }
  suspend fun stop(context: Context, generation: Long) = registration.withLock {
    try { withTimeout(3_000) { PlayServices.location(context).removeLocationUpdates(pending(context, generation)).awaitVisitTask() } }
    catch (_: Exception) { /* Generation fencing rejects callbacks from a late platform registration. */ }
  }
  /** Asks Android again when capture is known to have stopped, or has been silent for an hour. */
  suspend fun reconcile(context: Context, force: Boolean = false) {
    val store = AutomaticReadingStore(context)
    val generation = store.generation() ?: return
    if (PlaceVisitCapture.reason(context) != null) return
    if (force || !stillHeld(context, generation) || store.captureNeedsRepair()) start(context, generation)
  }
  fun isAction(intent: Intent): Boolean = intent.action == action
}

class AutomaticReadingReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (!AutomaticReadingCapture.isAction(intent)) return
    runContained {
      val generation = intent.data?.lastPathSegment?.toLongOrNull() ?: return@runContained
      try {
        val locations = LocationResult.extractResult(intent)?.locations ?: return@runContained
        synchronized(PlaceVisitLock.lock) {
          if (PlaceVisitCapture.reason(context) == null) {
            AutomaticReadingStore(context).add(generation, locations)
          }
        }
      } catch (error: Exception) {
        // Settings then shows it, and the next upload starts the capture again.
        runCatching { AutomaticReadingStore(context).captureResult(generation, false) }
        throw error
      }
      AutomaticReadingSync.schedule(context)
    }
  }
}
