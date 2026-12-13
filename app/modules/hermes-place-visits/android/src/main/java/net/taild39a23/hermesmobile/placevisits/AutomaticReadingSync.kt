package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.runBlocking
import java.util.concurrent.TimeUnit

internal object AutomaticReadingSync {
  /** Keeps the periodic and manual workers from uploading the same batch concurrently. */
  val transportLock = Any()
  private const val periodic = "automatic-readings-periodic-v2"
  private const val immediate = "automatic-readings-immediate-v2"
  const val GENERATION = "generation"
  private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
  fun schedule(context: Context) {
    val generation = AutomaticReadingStore(context).generation() ?: return
    val work = PeriodicWorkRequestBuilder<AutomaticReadingWorker>(15, TimeUnit.MINUTES)
      .setConstraints(network)
      .setInputData(workDataOf(GENERATION to generation))
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
    WorkManager.getInstance(context).enqueueUniquePeriodicWork("$periodic-$generation", ExistingPeriodicWorkPolicy.KEEP, work)
  }
  fun retry(context: Context) {
    val generation = AutomaticReadingStore(context).retry() ?: return
    val work = OneTimeWorkRequestBuilder<AutomaticReadingWorker>().setConstraints(network)
      .setInputData(workDataOf(GENERATION to generation))
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
    WorkManager.getInstance(context).enqueueUniqueWork("$immediate-$generation", ExistingWorkPolicy.KEEP, work)
  }
  fun cancel(context: Context, generation: Long) {
    val manager = WorkManager.getInstance(context)
    manager.cancelUniqueWork("$periodic-$generation")
    manager.cancelUniqueWork("$immediate-$generation")
  }
}

class AutomaticReadingWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val context = applicationContext
    val store = AutomaticReadingStore(context)
    val generation = inputData.getLong(AutomaticReadingSync.GENERATION, -1)
    if (generation < 0) return Result.failure()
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
          PlaceVisitSync.post(batch.credential.origin, "/api/place-visits/v2/readings", body, batch.credential.token)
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
