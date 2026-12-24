package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

internal interface EnrollmentStores {
  fun readCredential(): CredentialReadResult
  fun stageCredential(origin: String, token: String)
  fun promoteStagedCredential(origin: String, token: String)
  fun discardStagedCredential()
  fun clearCredential()
  fun bindLegacyVisitOwner(ownerKey: String)
  fun resetPlaceVisits(credential: CredentialStore.Credential): Long
  fun revokePlaceVisits(): Long
  fun pendingVisitBatchGeneration(): Long?
  fun activeAutomaticGeneration(): Long?
  fun reconcileAutomatic()
}

private class AndroidEnrollmentStores(private val context: Context) : EnrollmentStores {
  override fun readCredential(): CredentialReadResult = CredentialStore.read(context)
  override fun stageCredential(origin: String, token: String) = CredentialStore.stage(context, origin, token)
  override fun promoteStagedCredential(origin: String, token: String) = CredentialStore.promoteStaged(context, origin, token)
  override fun discardStagedCredential() = CredentialStore.discardStaged(context)
  override fun clearCredential() = CredentialStore.clear(context)
  override fun bindLegacyVisitOwner(ownerKey: String) = PlaceVisitStore(context).bindOwnerIfUnbound(ownerKey)
  override fun resetPlaceVisits(credential: CredentialStore.Credential): Long = PlaceVisitStore(context).enrollmentChanged(credential)
  override fun revokePlaceVisits(): Long = PlaceVisitStore(context).revoked()
  override fun pendingVisitBatchGeneration(): Long? = PlaceVisitStore(context).pendingBatch()?.generation
  override fun activeAutomaticGeneration(): Long? = runCatching { AutomaticReadingStore(context).activeGenerationForCleanup() }.getOrNull()
  override fun reconcileAutomatic() { runCatching { AutomaticReadingStore(context).status() } }
}

internal object PlaceVisitSync {
  internal const val workName = "place-visits-sync-v1"
  private const val prefix = "/api/place-visits/v1"
  private val tokenPattern = Regex("pv1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]")
  internal fun validToken(token: String) = tokenPattern.matches(token)

  private var pairAttempt = 0L
  fun enrollmentTicket(): Long = synchronized(PlaceVisitLock.lock) { pairAttempt }

  // Public errors are deliberately stable and never contain a response, URL, or credential.
  fun pair(context: Context, origin: String, code: String): Long {
    val generation = pairWithStores(
      origin = origin,
      code = code,
      stores = AndroidEnrollmentStores(context),
      redeem = { targetOrigin, path, body -> post(targetOrigin, path, body, null) },
    )
    schedule(context)
    return generation
  }

  private val redeemResponsePattern = Regex("""^\s*\{\s*"token"\s*:\s*"([A-Za-z0-9_-]+)"\s*\}\s*$""")

  internal fun pairWithStores(
    origin: String,
    code: String,
    stores: EnrollmentStores,
    redeem: (String, String, String) -> Response,
  ): Long {
    if (!PlaceVisitPolicy.validOrigin(origin) || !PlaceVisitPolicy.validCode(code))
      throw IllegalArgumentException("invalid_pairing")
    val ticket = synchronized(PlaceVisitLock.lock) { ++pairAttempt }
    return try {
      val response = redeem(origin, "$prefix/redeem", """{"code":"$code"}""")
      if (response.status == 404) throw IllegalStateException("dashboard_update_required")
      if (response.status != 200) throw IllegalStateException("pairing_failed")
      val tokenMatch = redeemResponsePattern.matchEntire(response.body)
        ?: throw IllegalArgumentException("invalid_token_response")
      val token = tokenMatch.groupValues[1]
      require(validToken(token))
      val newCredential = CredentialStore.Credential(origin, token)
      synchronized(PlaceVisitLock.lock) {
        check(ticket == pairAttempt)
        val oldOwner = when (val prev = stores.readCredential()) {
          is CredentialReadResult.Present -> CredentialStore.fingerprint(prev.credential)
          is CredentialReadResult.Absent -> "unpaired"
          is CredentialReadResult.Unavailable -> "unavailable"
        }
        try {
          stores.stageCredential(origin, token)
          stores.bindLegacyVisitOwner(oldOwner)
          stores.promoteStagedCredential(origin, token)
        } catch (_: Exception) {
          runCatching { stores.discardStagedCredential() }
          throw IllegalStateException("pairing_commit_failed")
        }
        val generation = try {
          stores.resetPlaceVisits(newCredential)
        } catch (_: Exception) {
          throw IllegalStateException("pairing_commit_failed")
        }
        stores.reconcileAutomatic()
        generation
      }
    } catch (e: IllegalStateException) {
      if (e.message == "dashboard_update_required" || e.message == "pairing_commit_failed") throw e
      throw IllegalStateException("pairing_failed")
    } catch (_: Exception) {
      throw IllegalStateException("pairing_failed")
    }
  }

  // A 401 is scoped to the credential that produced it, never a replacement enrollment.
  fun revokeCredential(context: Context, credential: CredentialStore.Credential, automaticGeneration: Long? = null, enrollmentTicket: Long? = null, visitBatchGeneration: Long? = null): Boolean {
    val generations = revokeCredentialWithStores(
      stores = AndroidEnrollmentStores(context),
      credential = credential,
      automaticGeneration = automaticGeneration,
      enrollmentTicket = enrollmentTicket,
      visitBatchGeneration = visitBatchGeneration,
    ) ?: return false
    generations.second?.let {
      runCatching { AutomaticReadingSync.cancel(context, it) }
      runCatching { kotlinx.coroutines.runBlocking { AutomaticReadingCapture.stop(context, it) } }
    }
    runCatching { kotlinx.coroutines.runBlocking { PlaceVisitCapture.removeIfGeneration(context, generations.first) } }
    return true
  }

  internal fun revokeCredentialWithStores(
    stores: EnrollmentStores,
    credential: CredentialStore.Credential,
    automaticGeneration: Long? = null,
    enrollmentTicket: Long? = null,
    visitBatchGeneration: Long? = null,
  ): Pair<Long, Long?>? = synchronized(PlaceVisitLock.lock) {
    val readResult = stores.readCredential()
    if (readResult !is CredentialReadResult.Present) return@synchronized null
    if (!AutomaticSyncPolicy.current(credential, readResult.credential, enrollmentTicket, pairAttempt)) return@synchronized null
    if (visitBatchGeneration != null && stores.pendingVisitBatchGeneration() != visitBatchGeneration) return@synchronized null
    val currentAutomatic = stores.activeAutomaticGeneration()
    if (automaticGeneration != null && currentAutomatic != automaticGeneration) return@synchronized null
    val stoppedVisitGeneration = stores.revokePlaceVisits()
    stores.clearCredential()
    // Reconcile the automatic store while holding the same enrollment lock.
    stores.reconcileAutomatic()
    stoppedVisitGeneration to currentAutomatic
  }

  private val schedulerLock = Any()
  internal val scheduler = java.util.concurrent.Executors.newSingleThreadExecutor()
  private var schedulerActive = false
  private var schedulerDirty = false
  private var schedulerNow = false

  // Coalesce callers on one background thread. Never hold the store lock while waiting on WorkManager.
  // After failures the wait for the next attempt grows to hours; [now] starts again at once.
  fun schedule(context: Context, now: Boolean = false) {
    val app = context.applicationContext
    synchronized(schedulerLock) {
      schedulerDirty = true
      if (now) schedulerNow = true
      if (schedulerActive) return
      schedulerActive = true
      scheduler.execute {
        while (true) {
          val restart = synchronized(schedulerLock) {
            if (!schedulerDirty) { schedulerActive = false; return@execute }
            schedulerDirty = false
            schedulerNow.also { schedulerNow = false }
          }
          try { enqueueIfNeeded(app, restart) } catch (_: Exception) {
            // The outbox remains durable; another change or app-open recovery can retry.
          }
        }
      }
    }
  }

  internal fun enqueueIfNeeded(context: Context, now: Boolean) {
    val pending = synchronized(PlaceVisitLock.lock) {
      val store = PlaceVisitStore(context)
      store.status()["recovery"] !in setOf("pair_again", "sync_rejected") &&
        CredentialStore.hasCredentials(context) && store.pendingBatch() != null
    }
    if (!pending) return
    val manager = WorkManager.getInstance(context)
    val states = manager.getWorkInfosForUniqueWork(workName).get(5, TimeUnit.SECONDS).map { it.state }
    val policy = when {
      needsSuccessor(states) -> ExistingWorkPolicy.APPEND_OR_REPLACE
      // An upload that starts after the states were read is replaced while it finishes. Its batch may
      // then be sent twice, which the wire contract allows.
      now && WorkInfo.State.RUNNING !in states -> ExistingWorkPolicy.REPLACE
      else -> return
    }
    val request = OneTimeWorkRequestBuilder<PlaceVisitSyncWorker>()
      .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
    manager.enqueueUniqueWork(workName, policy, request).result.get(5, TimeUnit.SECONDS)
  }

  internal fun needsSuccessor(states: List<WorkInfo.State>) =
    states.none { it == WorkInfo.State.ENQUEUED || it == WorkInfo.State.BLOCKED }

  internal enum class Outcome { ACK, RETRY, PAIR_AGAIN, REJECTED }
  internal fun outcome(status: Int, validAck: Boolean): Outcome = when {
    status == 200 && validAck -> Outcome.ACK
    status == 429 || status in 500..599 -> Outcome.RETRY
    status == 401 -> Outcome.PAIR_AGAIN
    else -> Outcome.REJECTED
  }

  internal fun payload(records: List<String>): String? {
    if (records.isEmpty() || records.size > 32) return null
    val body = "{\"records\":[" + records.joinToString(",") + "]}"
    return body.takeIf { it.toByteArray(Charsets.UTF_8).size <= 16 * 1024 }
  }

  internal data class Response(val status: Int, val body: String)
  /** The workers send through this, so that a test can answer without a server. */
  @Volatile internal var send: (origin: String, path: String, body: String, token: String?) -> Response = ::post
  internal fun post(origin: String, path: String, body: String, token: String?): Response {
    val connection = URL(origin + path).openConnection() as HttpsURLConnection
    try {
      connection.instanceFollowRedirects = false
      connection.connectTimeout = 15_000
      connection.readTimeout = 15_000
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/json")
      connection.setRequestProperty("Accept", "application/json")
      if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
      val bytes = body.toByteArray(Charsets.UTF_8)
      connection.setFixedLengthStreamingMode(bytes.size)
      connection.outputStream.use { it.write(bytes) }
      val status = connection.responseCode
      // Never read or retain server error bodies.
      val response = if (status == HttpURLConnection.HTTP_OK) {
        connection.inputStream.use { input ->
          val output = java.io.ByteArrayOutputStream()
          val buffer = ByteArray(1024)
          while (output.size() <= 4096) {
            val count = input.read(buffer, 0, minOf(buffer.size, 4097 - output.size()))
            if (count == -1) break
            output.write(buffer, 0, count)
          }
          val bytesOut = output.toByteArray()
          require(bytesOut.size <= 4096)
          String(bytesOut, Charsets.UTF_8)
        }
      } else ""
      return Response(status, response)
    } finally { connection.disconnect() }
  }

  internal fun validAck(body: String): Boolean = try {
    val json = JSONObject(body)
    json.length() == 1 && json.opt("ok") == true
  } catch (_: Exception) { false }
}

class PlaceVisitSyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val store = PlaceVisitStore(applicationContext)
    while (!isStopped) {
      val snapshot = synchronized(PlaceVisitLock.lock) {
        if (store.status()["recovery"] in setOf("pair_again", "sync_rejected")) return Result.failure()
        val credential = when (val readResult = CredentialStore.read(applicationContext)) {
          is CredentialReadResult.Present -> readResult.credential
          is CredentialReadResult.Absent -> return Result.success()
          is CredentialReadResult.Unavailable -> return Result.retry()
        }
        val batch = store.pendingBatch() ?: return Result.success()
        credential to batch
      }
      val (credential, batch) = snapshot
      fun checkCurrent(): Boolean? = when (val readResult = CredentialStore.read(applicationContext)) {
        is CredentialReadResult.Present -> readResult.credential == credential && store.pendingBatch()?.generation == batch.generation
        is CredentialReadResult.Absent -> false
        is CredentialReadResult.Unavailable -> null
      }
      val body = PlaceVisitSync.payload(batch.records)
      if (body == null) {
        synchronized(PlaceVisitLock.lock) {
          when (checkCurrent()) {
            true -> store.syncFailure(batch, "sync_rejected")
            false -> return Result.success()
            null -> return Result.retry()
          }
        }
        return Result.failure()
      }
      val response = try {
        PlaceVisitSync.send(credential.origin, "/api/place-visits/v1/sync", body, credential.token)
      } catch (error: java.io.IOException) {
        if (AutomaticSyncPolicy.transportFailure(error) == AutomaticSyncPolicy.Failure.TLS) {
          synchronized(PlaceVisitLock.lock) {
            when (checkCurrent()) {
              true -> store.syncFailure(batch, "sync_rejected")
              false -> return Result.success()
              null -> return Result.retry()
            }
          }
          return Result.failure()
        }
        return synchronized(PlaceVisitLock.lock) {
          when (checkCurrent()) {
            true, null -> Result.retry()
            false -> Result.success()
          }
        }
      } catch (_: Exception) {
        synchronized(PlaceVisitLock.lock) {
          when (checkCurrent()) {
            true -> store.syncFailure(batch, "sync_rejected")
            false -> return Result.success()
            null -> return Result.retry()
          }
        }
        return Result.failure()
      }
      val outcome = PlaceVisitSync.outcome(response.status, PlaceVisitSync.validAck(response.body))
      if (outcome == PlaceVisitSync.Outcome.PAIR_AGAIN) {
        if (CredentialStore.read(applicationContext) is CredentialReadResult.Unavailable) return Result.retry()
        return if (PlaceVisitSync.revokeCredential(applicationContext, credential, visitBatchGeneration = batch.generation))
          Result.failure() else Result.success()
      }
      synchronized(PlaceVisitLock.lock) {
        // A response from a previous enrollment must not affect its replacement.
        when (checkCurrent()) {
          false -> return Result.success()
          null -> return Result.retry()
          true -> when (outcome) {
            PlaceVisitSync.Outcome.ACK -> store.acknowledge(batch, System.currentTimeMillis())
            PlaceVisitSync.Outcome.RETRY -> return Result.retry()
            PlaceVisitSync.Outcome.PAIR_AGAIN -> error("handled above")
            PlaceVisitSync.Outcome.REJECTED -> {
              store.syncFailure(batch, "sync_rejected")
              return Result.failure()
            }
          }
        }
      }
    }
    return Result.retry()
  }
}
