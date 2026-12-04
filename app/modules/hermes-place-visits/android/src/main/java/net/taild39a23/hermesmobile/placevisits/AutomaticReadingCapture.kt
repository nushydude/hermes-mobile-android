package net.taild39a23.hermesmobile.placevisits

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal object AutomaticReadingCapture {
  private const val action = "net.taild39a23.hermesmobile.AUTOMATIC_READING"
  private val registration = Mutex()
  @Volatile private var confirmedGeneration: Long? = null
  fun confirmed(generation: Long?) = generation != null && confirmedGeneration == generation
  private fun pending(context: Context, generation: Long): PendingIntent = PendingIntent.getBroadcast(context, 17308,
    Intent(context, AutomaticReadingReceiver::class.java).setAction(action)
      .setData(Uri.parse("hermes-automatic-reading://capture/$generation")),
    PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)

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
    store.captureResult(generation, false)
    confirmedGeneration = null
    val request = LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, 120_000)
      .setMinUpdateIntervalMillis(120_000).setMaxUpdateDelayMillis(600_000).setMaxUpdateAgeMillis(0).build()
    val intent = pending(context, generation)
    try {
      withTimeout(5_000) { LocationServices.getFusedLocationProviderClient(context).requestLocationUpdates(request, intent).awaitVisitTask() }
    } catch (error: Exception) {
      runCatching { LocationServices.getFusedLocationProviderClient(context).removeLocationUpdates(intent) }
      if (store.captureFailed(generation)) {
        runCatching { AutomaticReadingSync.cancel(context, generation) }
        runCatching { AutomaticReadingSync.schedule(context) }
      }
      throw error
    }
    if (store.generation() != generation) {
      LocationServices.getFusedLocationProviderClient(context).removeLocationUpdates(intent)
    } else {
      store.captureResult(generation, true)
      confirmedGeneration = generation
    }
  }
  suspend fun stop(context: Context, generation: Long) = registration.withLock {
    if (confirmedGeneration == generation) confirmedGeneration = null
    try { withTimeout(3_000) { LocationServices.getFusedLocationProviderClient(context).removeLocationUpdates(pending(context, generation)).awaitVisitTask() } }
    catch (_: Exception) { /* Generation fencing rejects callbacks from a late platform registration. */ }
  }
  suspend fun reconcile(context: Context) {
    val generation = AutomaticReadingStore(context).generation() ?: return
    if (confirmed(generation)) return
    if (PlaceVisitCapture.reason(context) == null) start(context, generation)
  }
  fun isAction(intent: Intent): Boolean = intent.action == action
}

class AutomaticReadingReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (!AutomaticReadingCapture.isAction(intent)) return
    val generation = intent.data?.lastPathSegment?.toLongOrNull() ?: return
    val locations = LocationResult.extractResult(intent)?.locations ?: return
    val pending = goAsync()
    Thread {
      try {
        synchronized(PlaceVisitLock.lock) {
          if (PlaceVisitCapture.reason(context) == null) {
            AutomaticReadingStore(context).add(generation, locations)
          }
        }
        AutomaticReadingSync.schedule(context)
      } catch (_: android.database.sqlite.SQLiteException) {
        // Keep the app usable if the optional location store cannot be opened.
      } finally { pending.finish() }
    }.start()
  }
}
