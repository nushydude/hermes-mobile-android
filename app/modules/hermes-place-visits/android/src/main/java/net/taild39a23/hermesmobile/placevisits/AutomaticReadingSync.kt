package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.runBlocking
import java.util.concurrent.TimeUnit

internal object AutomaticReadingSync {
  /** Keeps a replaced worker that is still finishing and its successor from uploading the same batch. */
  val transportLock = Any()
  private const val periodic = "automatic-readings-periodic-v2"
  private const val expiry = "automatic-readings-expiry-v2"
  const val GENERATION = "generation"
  private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
  /**
   * Uploads every 15 minutes. After failures the wait for the next attempt grows to hours, so [now]
   * starts again at once, unless an upload is running. A second job removes expired readings, because
   * the upload waits for a network.
   */
  fun schedule(context: Context, now: Boolean = false) {
    val generation = AutomaticReadingStore(context).generation() ?: return
    val work = PeriodicWorkRequestBuilder<AutomaticReadingWorker>(15, TimeUnit.MINUTES)
      .setConstraints(network)
      .setInputData(workDataOf(GENERATION to generation))
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
    val manager = WorkManager.getInstance(context)
    val name = "$periodic-$generation"
    val restart = now && manager.getWorkInfosForUniqueWork(name).get(5, TimeUnit.SECONDS)
      .none { it.state == WorkInfo.State.RUNNING }
    manager.enqueueUniquePeriodicWork(
      name, if (restart) ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE else ExistingPeriodicWorkPolicy.KEEP, work,
    )
    manager.enqueueUniquePeriodicWork(
      "$expiry-$generation", ExistingPeriodicWorkPolicy.KEEP,
      PeriodicWorkRequestBuilder<AutomaticReadingExpiryWorker>(6, TimeUnit.HOURS)
        .setInputData(workDataOf(GENERATION to generation)).build(),
    )
  }
  fun retry(context: Context) {
    AutomaticReadingStore(context).retry() ?: return
    schedule(context, now = true)
  }
  fun cancel(context: Context, generation: Long) {
    val manager = WorkManager.getInstance(context)
    manager.cancelUniqueWork("$periodic-$generation")
    manager.cancelUniqueWork("$expiry-$generation")
  }
}

/** Removes readings older than 72 hours, also when nothing captures, uploads or opens the app. */
class AutomaticReadingExpiryWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val generation = inputData.getLong(AutomaticReadingSync.GENERATION, -1)
    runCatching {
      if (!AutomaticReadingStore(applicationContext).expire(generation)) AutomaticReadingSync.cancel(applicationContext, generation)
    }
    return Result.success()
  }
}

class AutomaticReadingWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val context = applicationContext
    val store = AutomaticReadingStore(context)
    val generation = inputData.getLong(AutomaticReadingSync.GENERATION, -1)
    if (generation < 0) return Result.failure()
    runCatching { runBlocking { AutomaticReadingCapture.reconcile(context) } }
    runCatching { runBlocking { PlaceVisitCapture.repair(context) } }
    while (!isStopped) {
      synchronized(AutomaticReadingSync.transportLock) {
        if (isStopped) return Result.retry()
        val batch = when (val batchResult = store.batchResult(generation)) {
          is AutomaticBatchResult.Ready -> batchResult.batch
          is AutomaticBatchResult.Empty -> return Result.success()
          is AutomaticBatchResult.Unavailable -> return Result.retry()
          is AutomaticBatchResult.Stale -> {
            AutomaticReadingSync.cancel(context, generation)
            return Result.success()
          }
        }
        val body = "{\"readings\":[" + batch.readings.joinToString(",") { it.second } + "]}"
        val response = try {
          if (isStopped) return Result.retry()
          when (CredentialStore.read(context)) {
            is CredentialReadResult.Unavailable -> return Result.retry()
            is CredentialReadResult.Absent -> {
              AutomaticReadingSync.cancel(context, generation)
              return Result.success()
            }
            is CredentialReadResult.Present -> if (store.generation() != generation) return Result.success()
          }
          PlaceVisitSync.send(batch.credential.origin, "/api/place-visits/v2/readings", body, batch.credential.token)
        } catch (error: java.io.IOException) {
          return when (AutomaticSyncPolicy.transportFailure(error)) {
            AutomaticSyncPolicy.Failure.TLS -> { store.fail(batch, "automatic_tls_error"); Result.failure() }
            AutomaticSyncPolicy.Failure.RETRY -> Result.retry()
          }
        } catch (_: Exception) {
          store.fail(batch, "automatic_sync_rejected")
          return Result.failure()
        }
        when {
          response.status == 200 && PlaceVisitSync.validAck(response.body) ->
            store.acknowledge(batch)
          response.status == 429 || response.status in 500..599 -> return Result.retry()
          AutomaticSyncPolicy.auth(response.status) == AutomaticSyncPolicy.Auth.PAIR_AGAIN -> {
            if (CredentialStore.read(context) is CredentialReadResult.Unavailable) return Result.retry()
            PlaceVisitSync.revokeCredential(context, batch.credential, generation)
            return Result.failure()
          }
          AutomaticSyncPolicy.auth(response.status) in setOf(AutomaticSyncPolicy.Auth.DISABLED, AutomaticSyncPolicy.Auth.UPDATE_REQUIRED) -> {
            val reason = if (response.status == 403) "automatic_readings_disabled" else "dashboard_update_required"
            if (store.disableIfCurrent(batch, reason)) {
              runCatching { AutomaticReadingSync.cancel(context, generation) }
              runCatching { runBlocking { AutomaticReadingCapture.stop(context, generation) } }
            }
            return Result.failure()
          }
          else -> {
            store.fail(batch, "automatic_sync_rejected")
            return Result.failure()
          }
        }
      }
    }
    return Result.retry()
  }
}
