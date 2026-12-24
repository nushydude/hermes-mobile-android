package net.taild39a23.hermesmobile.placevisits

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.tasks.Task
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal suspend fun <T> Task<T>.awaitVisitTask(): T = suspendCancellableCoroutine { continuation ->
  addOnSuccessListener { if (continuation.isActive) continuation.resume(it) }
  addOnFailureListener { if (continuation.isActive) continuation.resumeWithException(it) }
  addOnCanceledListener { continuation.cancel() }
}

internal object PlaceVisitCapture {
  private val registrationLock = Mutex()
  @Volatile private var registeredGeneration: Long? = null
  fun invalidate() { registeredGeneration = null }
  fun foreground(context: Context) = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
  fun background(context: Context) = Build.VERSION.SDK_INT < 29 || context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
  fun locationEnabled(context: Context): Boolean {
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    return if (Build.VERSION.SDK_INT >= 28) manager.isLocationEnabled else
      manager.isProviderEnabled(LocationManager.GPS_PROVIDER) || manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
  }
  fun reason(context: Context): String? = when {
    !foreground(context) -> "foreground_permission_required"
    !background(context) -> "background_permission_required"
    !locationEnabled(context) -> "location_disabled"
    !PlayServices.available(context) -> "geofence_unavailable"
    else -> null
  }
  private fun intent(context: Context, generation: Long): PendingIntent = pendingIntent(context, generation, PendingIntent.FLAG_UPDATE_CURRENT)!!
  // Play services holds this while the fences exist. On Android 15 and later a force stop cancels it.
  private fun stillHeld(context: Context, generation: Long) = pendingIntent(context, generation, PendingIntent.FLAG_NO_CREATE) != null
  private fun pendingIntent(context: Context, generation: Long, flag: Int): PendingIntent? = PendingIntent.getBroadcast(context, 17305,
    Intent(context, PlaceVisitReceiver::class.java).setAction("net.taild39a23.hermesmobile.PLACE_VISIT").setData(Uri.parse(PlaceVisitPolicy.fenceIdentity(generation))),
    flag or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)

  @Suppress("MissingPermission")
  suspend fun register(context: Context, expected: Long, onGeneration: (Long) -> Unit) = registrationLock.withLock { withTimeout(PlayServices.fenceMs) {
    check(reason(context) == null) { reason(context) ?: "geofence_unavailable" }
    val store = PlaceVisitStore(context)
    val current = synchronized(PlaceVisitLock.lock) {
      if (CredentialStore.read(context) !is CredentialReadResult.Present || store.status()["recording"] != true) return@withTimeout null
      store.places()
    }
    if (current.first != expected) return@withTimeout null
    if (registeredGeneration == current.first && stillHeld(context, current.first)) return@withTimeout current.first
    if (current.second.isEmpty()) return@withTimeout null
    val (generation, restored) = synchronized(PlaceVisitLock.lock) {
      if (CredentialStore.read(context) !is CredentialReadResult.Present || store.status()["recording"] != true) return@withTimeout null
      store.prepareRegistration(expected, stillHeld(context, expected)) ?: return@withTimeout null
    }; onGeneration(generation)
    val places = store.places().second
    val client = PlayServices.geofencing(context)
    val oldFences = store.rememberFence(generation) ?: return@withTimeout null
    for (old in oldFences) {
      client.removeGeofences(intent(context,old)).awaitVisitTask()
      store.forgetFence(old)
    }
    if (places.isEmpty()) return@withTimeout null
    val fences = places.map { place -> Geofence.Builder().setRequestId("$generation:${place.id}")
      .setCircularRegion(place.lat, place.lon, 150f).setExpirationDuration(Geofence.NEVER_EXPIRE)
      .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_DWELL or Geofence.GEOFENCE_TRANSITION_EXIT)
      .setLoiteringDelay(300_000).build() }
    synchronized(PlaceVisitLock.lock) {
      if (CredentialStore.read(context) !is CredentialReadResult.Present || store.status()["recording"] != true || store.places().first != generation || reason(context) != null) return@withTimeout null
    }
    // The exit trigger ends a visit whose exit was missed. Without an open visit it does nothing.
    val request = GeofencingRequest.Builder()
      .setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_DWELL or GeofencingRequest.INITIAL_TRIGGER_EXIT)
      .addGeofences(fences).build()
    val task = client.addGeofences(request, intent(context, generation))
    if (restored) {
      // A slow answer is no reason to end the visit: the earlier fences are still there. Try again next time.
      withTimeoutOrNull(PlayServices.fenceMs / 2) { task.awaitVisitTask(); true } ?: return@withTimeout generation
    } else task.awaitVisitTask()
    registeredGeneration = generation
    generation
  } }
  /** Recover opted-in capture when the app opens, without resetting an already registered dwell. */
  suspend fun reconcile(context: Context) {
    val store = PlaceVisitStore(context)
    var generation = synchronized(PlaceVisitLock.lock) {
      if (CredentialStore.read(context) !is CredentialReadResult.Present || store.status()["recording"] != true) return
      store.places().first
    }
    try {
      if (reason(context) != null) {
        store.interrupted(generation)?.let { removeIfGeneration(context,it) }
      } else {
        register(context,generation) { generation = it }?.let { store.resumed(it) }
      }
    } catch (_: Exception) {
      store.interrupted(generation)?.let { removeIfGeneration(context,it) }
    }
  }
  /**
   * For the background worker: registers again only when the fences are known to be gone. Doing it
   * every time would restart Android's dwell timer.
   */
  suspend fun repair(context: Context) {
    val store = PlaceVisitStore(context)
    if (store.captureInterrupted() || !stillHeld(context, store.places().first)) reconcile(context)
  }
  suspend fun removeIfGeneration(context: Context, generation: Long) = registrationLock.withLock {
    val store = PlaceVisitStore(context)
    val fences = store.fencesForCleanup(generation) ?: return@withLock
    invalidate()
    try { withTimeout(2_000) {
      for (fence in fences) {
        PlayServices.geofencing(context).removeGeofences(intent(context,fence)).awaitVisitTask()
        store.forgetFence(fence)
      }
    } } catch (_: Exception) { }
  }
}

class PlaceVisitReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != "net.taild39a23.hermesmobile.PLACE_VISIT") return
    val receivedGeneration = intent.data?.lastPathSegment?.toLongOrNull() ?: return
    val result = GeofencingEvent.fromIntent(intent) ?: return
    val pending = goAsync()
    Thread {
      try {
        val store = PlaceVisitStore(context)
        if (result.hasError()) {
          store.interrupted(receivedGeneration)?.let { kotlinx.coroutines.runBlocking { PlaceVisitCapture.removeIfGeneration(context,it) } }
        }
        else {
          val dwell = when (result.geofenceTransition) { Geofence.GEOFENCE_TRANSITION_DWELL -> true; Geofence.GEOFENCE_TRANSITION_EXIT -> false; else -> null }
          if (dwell != null) synchronized(PlaceVisitLock.lock) {
            if (CredentialStore.read(context) !is CredentialReadResult.Present || PlaceVisitCapture.reason(context) != null) {
              store.interrupted(receivedGeneration)
            } else for (fence in result.triggeringGeofences.orEmpty()) {
              val parts = fence.requestId.split(':', limit = 2)
              if (parts.size == 2 && parts[0].toLongOrNull() == receivedGeneration) store.event(parts[1],receivedGeneration,dwell,System.currentTimeMillis())
            }
          }
        }
        PlaceVisitSync.schedule(context)
      } catch (_: Exception) {
        // Never crash the process from a background BroadcastReceiver thread.
      } finally { pending.finish() }
    }.start()
  }
}

class PlaceVisitBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val pending = goAsync()
    Thread {
      try {
        val store = PlaceVisitStore(context)
        val generation = store.places().first
        store.interrupted(generation)
        // Run both reconciliations concurrently within a single <8s budget to stay inside Android's 10s goAsync() limit.
        try {
          kotlinx.coroutines.runBlocking {
            withTimeout(7_000) {
              coroutineScope {
                launch { runCatching { PlaceVisitCapture.reconcile(context) } }
                launch { runCatching { AutomaticReadingCapture.reconcile(context, force = true) } }
              }
            }
          }
        } catch (_: Exception) { /* Retry on next foreground. */ }
        runCatching { PlaceVisitSync.schedule(context) }
        runCatching { AutomaticReadingSync.schedule(context) }
      } catch (_: Exception) {
        // Never crash the process from a background BroadcastReceiver thread.
      } finally { pending.finish() }
    }.start()
  }
}
