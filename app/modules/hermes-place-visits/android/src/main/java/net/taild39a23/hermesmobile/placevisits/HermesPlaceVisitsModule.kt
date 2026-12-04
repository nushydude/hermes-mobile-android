package net.taild39a23.hermesmobile.placevisits

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

class HermesPlaceVisitsModule : Module() {
  private val automaticOperation = Mutex()
  private fun context(): Context = appContext.reactContext ?: throw IllegalStateException("capture_unavailable")
  override fun definition() = ModuleDefinition {
    Name("HermesPlaceVisits")
    OnActivityEntersForeground {
      appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
        val context = appContext.reactContext ?: return@launch
        if (CredentialStore.hasCredentials(context)) {
          try { withTimeout(7_000) { PlaceVisitCapture.reconcile(context) } } catch (_: Exception) { /* Retry on the next foreground. */ }
          PlaceVisitSync.schedule(context)
        }
        try { withTimeout(7_000) { AutomaticReadingCapture.reconcile(context) } } catch (_: Exception) { }
        runCatching { AutomaticReadingSync.schedule(context) }
      }
    }
    AsyncFunction("automaticStatus") Coroutine { ->
      val context = context()
      val credential = CredentialStore.load(context)
      val status = AutomaticReadingStore(context).status()
      val reason = when {
        credential == null -> status["reason"] ?: "not_paired"
        status["enabled"] == true -> status["reason"] ?: PlaceVisitCapture.reason(context)
        else -> status["reason"]
      }
      val generation = AutomaticReadingStore(context).generation()
      val captureReason = if (status["enabled"] == true && !AutomaticReadingCapture.confirmed(generation))
        "automatic_capture_unavailable" else status["captureReason"]
      status + mapOf("reason" to reason, "captureReason" to captureReason)
    }
    AsyncFunction("setAutomaticRecording") Coroutine { enabled: Boolean ->
      automaticOperation.withLock {
        val context = context()
        val store = AutomaticReadingStore(context)
        if (!enabled) {
          val generation = store.pause()
          runCatching { AutomaticReadingSync.cancel(context, generation) }
          AutomaticReadingCapture.stop(context, generation)
        } else {
          if (store.generation() != null) return@withLock
          val credential = synchronized(PlaceVisitLock.lock) {
            val current = CredentialStore.load(context) ?: throw IllegalStateException("not_paired")
            val reason = PlaceVisitCapture.reason(context)
            check(reason == null) { reason ?: "geofence_unavailable" }
            current to PlaceVisitSync.enrollmentTicket()
          }
          withContext(Dispatchers.IO) { AutomaticReadingCapture.capability(context, credential.first, credential.second) }
          val generation = synchronized(PlaceVisitLock.lock) {
              check(CredentialStore.load(context) == credential.first && PlaceVisitSync.enrollmentTicket() == credential.second) { "automatic_pair_again" }
              val reason = PlaceVisitCapture.reason(context)
              check(reason == null) { reason ?: "geofence_unavailable" }
              store.enable(credential.first)
          }
          try {
            AutomaticReadingSync.schedule(context)
            AutomaticReadingCapture.start(context, generation)
          } catch (_: Exception) {
            AutomaticReadingCapture.stop(context, generation)
            throw IllegalStateException("automatic_capture_unavailable")
          }
        }
      }
    }
    AsyncFunction("retryAutomaticCapture") Coroutine { ->
      automaticOperation.withLock {
        val context = context()
        val generation = AutomaticReadingStore(context).generation() ?: throw IllegalStateException("not_paired")
        val reason = PlaceVisitCapture.reason(context)
        check(reason == null) { reason ?: "geofence_unavailable" }
        try { withContext(Dispatchers.IO) { AutomaticReadingCapture.start(context, generation) } }
        catch (_: Exception) { throw IllegalStateException("automatic_capture_unavailable") }
      }
    }
    AsyncFunction("retryAutomaticUpload") Coroutine { ->
      val context = context()
      check(AutomaticReadingStore(context).generation() != null) { "not_paired" }
      AutomaticReadingSync.retry(context)
    }
    AsyncFunction("retrySync") Coroutine { ->
      val context = context(); check(CredentialStore.hasCredentials(context)) { "not_paired" }
      PlaceVisitStore(context).retrySync(); PlaceVisitSync.schedule(context)
    }
    AsyncFunction("status") Coroutine { ->
      val context = context(); val store = PlaceVisitStore(context)
      val snapshot = synchronized(PlaceVisitLock.lock) {
        val credential = CredentialStore.load(context); var saved = store.status(); var revoked: Long? = null
        if (credential == null && saved["recording"] == true) { revoked = store.revoked(); saved = store.status() }
        Triple(credential,saved,revoked) to store.places().first
      }
      val credential = snapshot.first.first; val saved = snapshot.first.second
      snapshot.first.third?.let { PlaceVisitCapture.removeIfGeneration(context,it) }
      var generation = snapshot.second
      var reason = when {
        credential == null -> if (saved["recovery"] == "pair_again") "pair_again" else "not_paired"
        (saved["places"] as List<*>).isEmpty() -> "no_places"
        else -> PlaceVisitCapture.reason(context)
      }
      if (saved["recording"] == true && reason != null) { store.interrupted(generation)?.let { PlaceVisitCapture.removeIfGeneration(context,it) } }
      if (saved["recording"] == true && reason == null) {
        try { withContext(Dispatchers.IO) { PlaceVisitCapture.register(context,generation) { generation = it } }?.let { store.resumed(it) } } catch (_: Exception) { store.interrupted(generation)?.let { PlaceVisitCapture.removeIfGeneration(context,it) }; reason = "geofence_unavailable" }
      }
      if ((saved["pendingCount"] as Int) > 0 && credential != null) PlaceVisitSync.schedule(context)
      synchronized(PlaceVisitLock.lock) {
        val latest = store.status(); val current = CredentialStore.load(context)
        val latestReason = when {
          current == null -> if (latest["recovery"] == "pair_again") "pair_again" else "not_paired"
          (latest["places"] as List<*>).isEmpty() -> "no_places"
          store.places().first != generation -> PlaceVisitCapture.reason(context)
          else -> reason
        }
        latest + mapOf("paired" to (current != null), "origin" to current?.origin,
          "foregroundGranted" to PlaceVisitCapture.foreground(context), "backgroundGranted" to PlaceVisitCapture.background(context), "reason" to latestReason)
      }
    }
    AsyncFunction("pair") Coroutine { origin: String, code: String ->
      automaticOperation.withLock {
        val context = context()
        val automaticStore = AutomaticReadingStore(context)
        val automaticGeneration = runCatching { automaticStore.generation() }.getOrNull()
        val generation = withContext(Dispatchers.IO) { PlaceVisitSync.pair(context, origin, code) }
        PlaceVisitCapture.removeIfGeneration(context, generation)
        runCatching { automaticStore.status() }
        if (automaticGeneration != null) {
          runCatching { AutomaticReadingSync.cancel(context, automaticGeneration) }
          AutomaticReadingCapture.stop(context, automaticGeneration)
        }
      }
    }
    AsyncFunction("addCurrentPlace") Coroutine { name: String, kind: String ->
      require(PlaceVisitPolicy.validName(name) && PlaceVisitPolicy.validKind(kind)) { "invalid_place" }
      val context = context(); val credential = synchronized(PlaceVisitLock.lock) { CredentialStore.load(context) ?: throw IllegalStateException("not_paired") }
      check(PlaceVisitCapture.foreground(context)) { "foreground_permission_required" }
      val cancellation = CancellationTokenSource()
      val location = try { withTimeout(20_000) { LocationServices.getFusedLocationProviderClient(context).getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY,cancellation.token).awaitVisitTask() } } finally { cancellation.cancel() }
      check(location != null && location.hasAccuracy() && location.accuracy <= 100f) { "location_fix_unavailable" }
      val store = PlaceVisitStore(context)
      var generation = synchronized(PlaceVisitLock.lock) {
        check(CredentialStore.load(context) == credential) { "not_paired" }
        check(PlaceVisitCapture.foreground(context)) { "foreground_permission_required" }
        store.addPlace(name,kind,location.latitude,location.longitude)
      }
      if (store.status()["recording"] == true && PlaceVisitCapture.reason(context) == null) {
        try { PlaceVisitCapture.register(context,generation) { generation = it }?.let { store.resumed(it) } } catch (_: Exception) { store.interrupted(generation)?.let { PlaceVisitCapture.removeIfGeneration(context,it) }; throw IllegalStateException("geofence_unavailable") }
      }
      PlaceVisitSync.schedule(context)
    }
    AsyncFunction("setRecording") Coroutine { enabled: Boolean ->
      val context = context(); val store = PlaceVisitStore(context)
      if (enabled) {
        var enabledGeneration = synchronized(PlaceVisitLock.lock) {
          check(CredentialStore.hasCredentials(context)) { "not_paired" }
          check((store.status()["places"] as List<*>).isNotEmpty()) { "no_places" }
          val reason = PlaceVisitCapture.reason(context); check(reason == null) { reason ?: "geofence_unavailable" }
          store.setRecording(true)
        }
        try { PlaceVisitCapture.register(context,enabledGeneration) { enabledGeneration = it }?.let { store.resumed(it) } } catch (_: Exception) {
          val stopped = synchronized(PlaceVisitLock.lock) { if (store.places().first == enabledGeneration) store.setRecording(false) else null }
          stopped?.let { PlaceVisitCapture.removeIfGeneration(context,it) }
          throw IllegalStateException("geofence_unavailable")
        }
      } else { val stopped = store.setRecording(false); PlaceVisitSync.schedule(context); PlaceVisitCapture.removeIfGeneration(context,stopped) }
      PlaceVisitSync.schedule(context)
    }
    AsyncFunction("removePlace") Coroutine { id: String ->
      val context = context(); val store = PlaceVisitStore(context); var generation = store.removePlace(id)
      if (generation != null) {
        if (store.status()["recording"] == true && PlaceVisitCapture.reason(context) == null) {
          try { PlaceVisitCapture.register(context,generation!!) { generation = it }?.let { store.resumed(it) } } catch (_: Exception) { store.interrupted(generation!!)?.let { PlaceVisitCapture.removeIfGeneration(context,it) }; throw IllegalStateException("geofence_unavailable") }
        } else PlaceVisitCapture.removeIfGeneration(context,generation!!)
      }
      PlaceVisitSync.schedule(context)
    }
    AsyncFunction("requestForegroundPermission") {
      val activity = appContext.currentActivity ?: throw IllegalStateException("activity_unavailable")
      activity.runOnUiThread { activity.requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION), 17306) }
    }
    AsyncFunction("requestBackgroundPermission") {
      val activity = appContext.currentActivity ?: throw IllegalStateException("activity_unavailable")
      check(PlaceVisitCapture.foreground(activity)) { "foreground_permission_required" }
      activity.runOnUiThread {
        try {
          if (Build.VERSION.SDK_INT == 29) activity.requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION),17307)
          else if (Build.VERSION.SDK_INT >= 30) activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:${activity.packageName}")))
        } catch (_: Exception) {}
      }
    }
    AsyncFunction("openLocationSettings") {
      val activity = appContext.currentActivity ?: throw IllegalStateException("activity_unavailable")
      activity.runOnUiThread {
        try {
          val enabled = PlaceVisitCapture.locationEnabled(activity)
          val intent = if (enabled) Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:${activity.packageName}")) else Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
          activity.startActivity(intent)
        } catch (_: Exception) {}
      }
    }
  }
}
