package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

internal object PlaceVisitSync {
  private const val workName = "place-visits-sync-v1"
  private const val prefix = "/api/place-visits/v1"
  private val tokenPattern = Regex("pv1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]")
  internal fun validToken(token: String) = tokenPattern.matches(token)

  private var pairAttempt = 0L

  // Public errors are deliberately stable and never contain a response, URL, or credential.
  fun pair(context: Context, origin: String, code: String): Long {
    if (!PlaceVisitPolicy.validOrigin(origin) || !PlaceVisitPolicy.validCode(code))
      throw IllegalArgumentException("invalid_pairing")
    val ticket = synchronized(PlaceVisitLock.lock) { ++pairAttempt }
    val generation = try {
      val response = post(origin, "$prefix/redeem", JSONObject().put("code", code).toString(), null)
      if (response.status == 404) throw IllegalStateException("dashboard_update_required")
      if (response.status != 200) throw IllegalStateException("pairing_failed")
      val json = JSONObject(response.body)
      require(json.length() == 1)
      val token = json.getString("token")
      require(validToken(token))
      synchronized(PlaceVisitLock.lock) {
        check(ticket == pairAttempt)
        CredentialStore.clear(context)
        val generation = PlaceVisitStore(context).enrollmentChanged()
        CredentialStore.save(context, origin, token)
        generation
      }
    } catch (e: IllegalStateException) {
      if (e.message == "dashboard_update_required") throw e
      throw IllegalStateException("pairing_failed")
    } catch (_: Exception) { throw IllegalStateException("pairing_failed") }
    schedule(context)
    return generation
  }

  private val schedulerLock = Any()
  private val scheduler = java.util.concurrent.Executors.newSingleThreadExecutor()
  private var schedulerActive = false
  private var schedulerDirty = false

  // Coalesce callers on one background thread. Never hold the store lock while waiting on WorkManager.
  fun schedule(context: Context) {
    val app = context.applicationContext
    synchronized(schedulerLock) {
      schedulerDirty = true
      if (schedulerActive) return
      schedulerActive = true
      scheduler.execute {
        while (true) {
          synchronized(schedulerLock) {
            if (!schedulerDirty) { schedulerActive = false; return@execute }
            schedulerDirty = false
          }
          try { enqueueIfNeeded(app) } catch (_: Exception) {
            // The outbox remains durable; another change or app-open recovery can retry.
          }
        }
      }
    }
  }

  private fun enqueueIfNeeded(context: Context) {
    val pending = synchronized(PlaceVisitLock.lock) {
      val store = PlaceVisitStore(context)
      store.status()["recovery"] !in setOf("pair_again", "sync_rejected") &&
        CredentialStore.hasCredentials(context) && store.pendingBatch() != null
    }
    if (!pending) return
    val manager = WorkManager.getInstance(context)
    val states = manager.getWorkInfosForUniqueWork(workName).get(5, TimeUnit.SECONDS).map { it.state }
    if (!needsSuccessor(states)) return
    val request = OneTimeWorkRequestBuilder<PlaceVisitSyncWorker>()
      .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
    manager.enqueueUniqueWork(workName, ExistingWorkPolicy.APPEND_OR_REPLACE, request).result.get(5, TimeUnit.SECONDS)
  }

  internal fun needsSuccessor(states: List<androidx.work.WorkInfo.State>) =
    states.none { it == androidx.work.WorkInfo.State.ENQUEUED || it == androidx.work.WorkInfo.State.BLOCKED }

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
        val credential = CredentialStore.load(applicationContext) ?: return Result.success()
        val batch = store.pendingBatch() ?: return Result.success()
        credential to batch
      }
      val (credential, batch) = snapshot
      fun current(): Boolean = CredentialStore.load(applicationContext) == credential &&
        store.pendingBatch()?.generation == batch.generation
      val body = PlaceVisitSync.payload(batch.records)
      if (body == null) {
        synchronized(PlaceVisitLock.lock) {
          if (!current()) return Result.success()
          store.syncFailure(batch, "sync_rejected")
        }
        return Result.failure()
      }
      val response = try {
        PlaceVisitSync.post(credential.origin, "/api/place-visits/v1/sync", body, credential.token)
      } catch (_: javax.net.ssl.SSLHandshakeException) {
        synchronized(PlaceVisitLock.lock) {
          if (!current()) return Result.success()
          store.syncFailure(batch, "sync_rejected")
        }
        return Result.failure()
      } catch (_: java.io.IOException) {
        return synchronized(PlaceVisitLock.lock) { if (current()) Result.retry() else Result.success() }
      } catch (_: Exception) {
        synchronized(PlaceVisitLock.lock) {
          if (!current()) return Result.success()
          store.syncFailure(batch, "sync_rejected")
        }
        return Result.failure()
      }
      var revokedGeneration: Long? = null
      var automaticGeneration: Long? = null
      synchronized(PlaceVisitLock.lock) {
        // A response from a previous enrollment must not affect its replacement.
        if (!current()) return Result.success()
        when (PlaceVisitSync.outcome(response.status, PlaceVisitSync.validAck(response.body))) {
          PlaceVisitSync.Outcome.ACK -> store.acknowledge(batch, System.currentTimeMillis())
          PlaceVisitSync.Outcome.RETRY -> return Result.retry()
          PlaceVisitSync.Outcome.PAIR_AGAIN -> {
            // Persist the capture fence first, so a crash cannot leave recording enabled.
            automaticGeneration = runCatching { AutomaticReadingStore(applicationContext).generation() }.getOrNull()
            revokedGeneration = store.revoked()
            CredentialStore.clear(applicationContext)
          }
          PlaceVisitSync.Outcome.REJECTED -> {
            store.syncFailure(batch, "sync_rejected")
            return Result.failure()
          }
        }
      }
      revokedGeneration?.let { generation ->
        runCatching { AutomaticReadingStore(applicationContext).status() }
        automaticGeneration?.let {
          runCatching { AutomaticReadingSync.cancel(applicationContext, it) }
          try { kotlinx.coroutines.runBlocking { AutomaticReadingCapture.stop(applicationContext, it) } } catch (_: Exception) { }
        }
        try { kotlinx.coroutines.runBlocking { PlaceVisitCapture.removeIfGeneration(applicationContext, generation) } }
        catch (_: Exception) { /* The persisted generation already fences late events. */ }
        return Result.failure()
      }
    }
    return Result.retry()
  }
}
