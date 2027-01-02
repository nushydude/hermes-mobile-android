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
import java.io.IOException
import java.util.concurrent.TimeUnit

internal object MobileTelemetrySync {
  private const val periodic = "mobile-telemetry-periodic-v1"
  const val GENERATION = "generation"
  private const val prefix = "/api/mobile-telemetry/v1"
  private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

  private val capabilityPattern = Regex("""^\s*\{\s*"mobileTelemetry"\s*:\s*true\s*\}\s*$""")

  internal fun validCapability(body: String): Boolean = capabilityPattern.matches(body)

  fun checkCapability(credential: CredentialStore.Credential) {
    val response = try {
      PlaceVisitSync.send(credential.origin, "$prefix/capability", "{}", credential.token)
    } catch (error: IOException) {
      throw IllegalStateException(
        if (AutomaticSyncPolicy.transportFailure(error) == AutomaticSyncPolicy.Failure.TLS)
          "mobile_telemetry_tls_error" else "mobile_telemetry_connection_unavailable",
      )
    }
    when (response.status) {
      200 -> if (!validCapability(response.body)) throw IllegalStateException("dashboard_update_required")
      401 -> throw IllegalStateException("mobile_telemetry_pair_again")
      403 -> throw IllegalStateException("mobile_telemetry_disabled")
      404 -> throw IllegalStateException("dashboard_update_required")
      else -> throw IllegalStateException("mobile_telemetry_unavailable")
    }
  }

  fun schedule(context: Context, now: Boolean = false) {
    val generation = MobileTelemetryStore(context).generation() ?: return
    val work = PeriodicWorkRequestBuilder<MobileTelemetrySyncWorker>(15, TimeUnit.MINUTES)
      .setConstraints(network)
      .setInputData(workDataOf(GENERATION to generation))
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
      .build()
    val manager = WorkManager.getInstance(context)
    val name = "$periodic-$generation"
    val restart = now && manager.getWorkInfosForUniqueWork(name).get(5, TimeUnit.SECONDS)
      .none { it.state == WorkInfo.State.RUNNING }
    manager.enqueueUniquePeriodicWork(
      name,
      if (restart) ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE else ExistingPeriodicWorkPolicy.KEEP,
      work,
    )
  }

  fun cancel(context: Context, generation: Long) {
    WorkManager.getInstance(context).cancelUniqueWork("$periodic-$generation")
  }
}

class MobileTelemetrySyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val context = applicationContext
    val store = MobileTelemetryStore(context)
    val generation = inputData.getLong(MobileTelemetrySync.GENERATION, -1)
    if (generation < 0) return Result.failure()

    while (!isStopped) {
      val batch = when (val res = store.nextBatch(generation)) {
        is MobileTelemetryBatchResult.Ready -> res.batch
        is MobileTelemetryBatchResult.Empty -> return Result.success()
        is MobileTelemetryBatchResult.Unavailable -> return Result.retry()
        is MobileTelemetryBatchResult.Stale -> {
          MobileTelemetrySync.cancel(context, generation)
          return Result.success()
        }
      }
      val (path, body) = if (batch.frictionJson != null) {
        "/api/mobile-telemetry/v1/friction" to batch.frictionJson
      } else {
        "/api/mobile-telemetry/v1/events" to ("{\"events\":[" + batch.eventsJson.joinToString(",") + "]}")
      }
      val response = try {
        PlaceVisitSync.send(batch.credential.origin, path, body, batch.credential.token)
      } catch (error: IOException) {
        return when (AutomaticSyncPolicy.transportFailure(error)) {
          AutomaticSyncPolicy.Failure.TLS -> {
            store.fail(batch, "mobile_telemetry_tls_error")
            Result.failure()
          }
          AutomaticSyncPolicy.Failure.RETRY -> Result.retry()
        }
      } catch (_: Exception) {
        store.fail(batch, "mobile_telemetry_sync_rejected")
        return Result.failure()
      }

      when {
        response.status == 200 && PlaceVisitSync.validAck(response.body) -> store.acknowledge(batch)
        response.status == 429 || response.status in 500..599 -> return Result.retry()
        response.status == 401 -> {
          if (CredentialStore.read(context) is CredentialReadResult.Unavailable) return Result.retry()
          PlaceVisitSync.revokeCredential(context, batch.credential)
          return Result.failure()
        }
        response.status == 403 || response.status == 404 -> {
          val reason = if (response.status == 403) "mobile_telemetry_disabled" else "dashboard_update_required"
          if (store.disableIfCurrent(batch, reason)) MobileTelemetrySync.cancel(context, generation)
          return Result.failure()
        }
        else -> {
          store.fail(batch, "mobile_telemetry_sync_rejected")
          return Result.failure()
        }
      }
    }
    return Result.retry()
  }
}
