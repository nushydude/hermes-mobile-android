package net.taild39a23.hermesmobile.placevisits

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import net.taild39a23.hermesmobile.missioncontrol.CommuteBrief

class HermesPlaceVisitsModule : Module() {
  private val automaticOperation = Mutex()
  @Volatile private var recovery: Job? = null
  private fun context(): Context = appContext.reactContext ?: throw IllegalStateException("capture_unavailable")
  override fun definition() = ModuleDefinition {
    Name("HermesPlaceVisits")
    OnActivityEntersForeground {
      recovery = appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
        val context = appContext.reactContext ?: return@launch
        if (CredentialStore.read(context) is CredentialReadResult.Present) {
          try { withTimeout(7_000) { PlaceVisitCapture.reconcile(context) } } catch (_: Exception) { /* Retry on the next foreground. */ }
          PlaceVisitSync.schedule(context, now = true)
        }
        try { withTimeout(7_000) { AutomaticReadingCapture.reconcile(context) } } catch (_: Exception) { }
        runCatching { AutomaticReadingSync.schedule(context, now = true) }
        runCatching { MobileTelemetrySync.schedule(context, now = true) }
      }
    }
    AsyncFunction("stopped") Coroutine { ->
      val context = context()
      recovery?.join() // what the app repairs by itself on opening needs no notice
      withContext(Dispatchers.IO) { StoppedRecording.read(context) }
    }
    // The app calls this when the VPN returns.
    AsyncFunction("resumeUploads") Coroutine { ->
      val context = context()
      PlaceVisitSync.schedule(context, now = true)
      withContext(Dispatchers.IO) {
        AutomaticReadingSync.schedule(context, now = true)
        MobileTelemetrySync.schedule(context, now = true)
      }
    }
    AsyncFunction("mobileTelemetryStatus") Coroutine { ->
      val context = context()
      withContext(Dispatchers.IO) { MobileTelemetryStore(context).status() }
    }
    AsyncFunction("setMobileTelemetryEnabled") Coroutine { enabled: Boolean ->
      val context = context()
      val store = MobileTelemetryStore(context)
      if (!enabled) {
        val gen = store.disable()
        runCatching { MobileTelemetrySync.cancel(context, gen) }
      } else {
        val credential = when (val read = CredentialStore.read(context)) {
          is CredentialReadResult.Present -> read.credential
          is CredentialReadResult.Absent -> throw IllegalStateException("not_paired")
          is CredentialReadResult.Unavailable -> throw IllegalStateException("credential_unavailable")
        }
        withContext(Dispatchers.IO) { MobileTelemetrySync.checkCapability(credential) }
        store.enable(credential)
        runCatching { MobileTelemetrySync.schedule(context, now = true) }
      }
      // Return Unit explicitly so Expo JSI never serializes kotlin.Result<Unit>.
      Unit
    }
    AsyncFunction("enqueueMobileTelemetry") Coroutine { eventsJson: String ->
      val context = context()
      withContext(Dispatchers.IO) {
        val added = MobileTelemetryStore(context).enqueueEvents(eventsJson)
        if (added > 0) runCatching { MobileTelemetrySync.schedule(context, now = true) }
        added
      }
    }
    AsyncFunction("enqueueMobileFriction") Coroutine { noteJson: String ->
      val context = context()
      withContext(Dispatchers.IO) {
        val ok = MobileTelemetryStore(context).enqueueFriction(noteJson)
        if (ok) runCatching { MobileTelemetrySync.schedule(context, now = true) }
        ok
      }
    }
    AsyncFunction("retryMobileTelemetryUpload") Coroutine { ->
      val context = context()
      withContext(Dispatchers.IO) { MobileTelemetrySync.schedule(context, now = true) }
    }
    AsyncFunction("clearMobileTelemetry") Coroutine { ->
      val context = context()
      withContext(Dispatchers.IO) { MobileTelemetryStore(context).clearQueue() }
    }
    AsyncFunction("automaticStatus") Coroutine { ->
      val context = context()
      val readResult = CredentialStore.read(context)
      val status = AutomaticReadingStore(context).status()
      val reason = when (readResult) {
        is CredentialReadResult.Absent -> status["reason"] ?: "not_paired"
        is CredentialReadResult.Unavailable -> status["reason"] ?: "credential_unavailable"
        is CredentialReadResult.Present -> if (status["enabled"] == true) status["reason"] ?: PlaceVisitCapture.reason(context) else status["reason"]
      }
      status + mapOf("reason" to reason)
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
            val current = when (val readResult = CredentialStore.read(context)) {
              is CredentialReadResult.Present -> readResult.credential
              is CredentialReadResult.Absent -> throw IllegalStateException("not_paired")
              is CredentialReadResult.Unavailable -> throw IllegalStateException("credential_unavailable")
            }
            val reason = PlaceVisitCapture.reason(context)
            check(reason == null) { reason ?: "geofence_unavailable" }
            current to PlaceVisitSync.enrollmentTicket()
          }
          withContext(Dispatchers.IO) { AutomaticReadingCapture.capability(context, credential.first, credential.second) }
          val generation = synchronized(PlaceVisitLock.lock) {
            val current = CredentialStore.read(context)
            check(current is CredentialReadResult.Present && current.credential == credential.first && PlaceVisitSync.enrollmentTicket() == credential.second) {
              if (current is CredentialReadResult.Unavailable) "credential_unavailable" else "automatic_pair_again"
            }
            val reason = PlaceVisitCapture.reason(context)
            check(reason == null) { reason ?: "geofence_unavailable" }
            store.enable(credential.first)
          }
          try {
            AutomaticReadingSync.schedule(context)
            AutomaticReadingCapture.start(context, generation)
          } catch (_: Exception) {
            // Consent stays, and the background worker asks Android again.
            throw IllegalStateException("automatic_capture_unavailable")
          }
        }
      }
    }
    AsyncFunction("retryAutomaticCapture") Coroutine { ->
      automaticOperation.withLock {
        val context = context()
        val readResult = CredentialStore.read(context)
        if (readResult is CredentialReadResult.Unavailable) throw IllegalStateException("credential_unavailable")
        val generation = AutomaticReadingStore(context).generation() ?: throw IllegalStateException("not_paired")
        val reason = PlaceVisitCapture.reason(context)
        check(reason == null) { reason ?: "geofence_unavailable" }
        try { withContext(Dispatchers.IO) { AutomaticReadingCapture.start(context, generation) } }
        catch (_: Exception) { throw IllegalStateException("automatic_capture_unavailable") }
      }
    }
    AsyncFunction("retryAutomaticUpload") Coroutine { ->
      val context = context()
      if (CredentialStore.read(context) is CredentialReadResult.Unavailable) throw IllegalStateException("credential_unavailable")
      check(AutomaticReadingStore(context).generation() != null) { "not_paired" }
      withContext(Dispatchers.IO) { AutomaticReadingSync.retry(context) }
    }
    AsyncFunction("retrySync") Coroutine { ->
      val context = context()
      when (CredentialStore.read(context)) {
        is CredentialReadResult.Present -> Unit
        is CredentialReadResult.Absent -> throw IllegalStateException("not_paired")
        is CredentialReadResult.Unavailable -> throw IllegalStateException("credential_unavailable")
      }
      PlaceVisitStore(context).retrySync(); PlaceVisitSync.schedule(context, now = true)
    }
    AsyncFunction("status") Coroutine { ->
      val context = context(); val store = PlaceVisitStore(context)
      val snapshot = synchronized(PlaceVisitLock.lock) {
        val readResult = CredentialStore.read(context); var saved = store.status(); var revoked: Long? = null
        if (readResult is CredentialReadResult.Absent && saved["recording"] == true) { revoked = store.revoked(); saved = store.status() }
        Triple(readResult,saved,revoked) to store.places().first
      }
      val readResult = snapshot.first.first; val saved = snapshot.first.second
      snapshot.first.third?.let { PlaceVisitCapture.removeIfGeneration(context,it) }
      var generation = snapshot.second
      var reason = when (readResult) {
        is CredentialReadResult.Absent -> if (saved["recovery"] == "pair_again") "pair_again" else "not_paired"
        is CredentialReadResult.Unavailable -> "credential_unavailable"
        is CredentialReadResult.Present -> if ((saved["places"] as List<*>).isEmpty()) "no_places" else PlaceVisitCapture.reason(context)
      }
      if (saved["recording"] == true && reason != null) { store.interrupted(generation)?.let { PlaceVisitCapture.removeIfGeneration(context,it) } }
      if (saved["recording"] == true && reason == null) {
        try { withContext(Dispatchers.IO) { PlaceVisitCapture.register(context,generation) { generation = it } }?.let { store.resumed(it) } } catch (_: Exception) { store.interrupted(generation)?.let { PlaceVisitCapture.removeIfGeneration(context,it) }; reason = "geofence_unavailable" }
      }
      if ((saved["pendingCount"] as Int) > 0 && readResult is CredentialReadResult.Present) PlaceVisitSync.schedule(context, now = true)
      synchronized(PlaceVisitLock.lock) {
        val latest = store.status(); val currentRead = CredentialStore.read(context)
        val current = (currentRead as? CredentialReadResult.Present)?.credential
        val latestReason = when (currentRead) {
          is CredentialReadResult.Absent -> if (latest["recovery"] == "pair_again") "pair_again" else "not_paired"
          is CredentialReadResult.Unavailable -> "credential_unavailable"
          is CredentialReadResult.Present -> when {
            (latest["places"] as List<*>).isEmpty() -> "no_places"
            store.places().first != generation -> PlaceVisitCapture.reason(context)
            else -> reason
          }
        }
        latest + mapOf("paired" to (current != null), "origin" to current?.origin,
          "foregroundGranted" to PlaceVisitCapture.foreground(context), "backgroundGranted" to PlaceVisitCapture.background(context), "reason" to latestReason)
      }
    }
    AsyncFunction("pair") Coroutine { origin: String, code: String ->
      automaticOperation.withLock {
        val context = context()
        val automaticStore = AutomaticReadingStore(context)
        val automaticGeneration = runCatching { automaticStore.activeGenerationForCleanup() }.getOrNull()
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
      val context = context()
      val credential = synchronized(PlaceVisitLock.lock) {
        when (val readResult = CredentialStore.read(context)) {
          is CredentialReadResult.Present -> readResult.credential
          is CredentialReadResult.Absent -> throw IllegalStateException("not_paired")
          is CredentialReadResult.Unavailable -> throw IllegalStateException("credential_unavailable")
        }
      }
      check(PlaceVisitCapture.foreground(context)) { "foreground_permission_required" }
      val cancellation = CancellationTokenSource()
      val location = try { withTimeout(20_000) { PlayServices.location(context).getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY,cancellation.token).awaitVisitTask() } } finally { cancellation.cancel() }
      check(location != null && location.hasAccuracy() && location.accuracy <= 100f) { "location_fix_unavailable" }
      val store = PlaceVisitStore(context)
      var generation = synchronized(PlaceVisitLock.lock) {
        when (val readResult = CredentialStore.read(context)) {
          is CredentialReadResult.Present -> check(readResult.credential == credential) { "not_paired" }
          is CredentialReadResult.Absent -> throw IllegalStateException("not_paired")
          is CredentialReadResult.Unavailable -> throw IllegalStateException("credential_unavailable")
        }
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
          when (CredentialStore.read(context)) {
            is CredentialReadResult.Present -> Unit
            is CredentialReadResult.Absent -> throw IllegalStateException("not_paired")
            is CredentialReadResult.Unavailable -> throw IllegalStateException("credential_unavailable")
          }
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
    AsyncFunction("setBriefs") Coroutine { id: String, arriving: Boolean, leaving: Boolean ->
      val context = context()
      PlaceVisitStore(context).setBriefs(id, arriving, leaving)
      if (arriving || leaving) CommuteBrief.prepare(context)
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
