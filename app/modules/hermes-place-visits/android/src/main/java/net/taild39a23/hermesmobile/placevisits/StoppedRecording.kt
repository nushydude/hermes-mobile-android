package net.taild39a23.hermesmobile.placevisits

import android.content.Context

/**
 * Why recording or uploading has stopped by itself, for the notice on Home. Null while it works and
 * while the owner has it switched off. This repairs nothing.
 */
internal object StoppedRecording {
  fun read(context: Context): Map<String, String?> = synchronized(PlaceVisitLock.lock) {
    val device = when {
      CredentialStore.read(context) is CredentialReadResult.Unavailable -> "credential_unavailable"
      else -> PlaceVisitCapture.reason(context)
    }
    mapOf("visits" to visits(context, device), "automatic" to automatic(context, device))
  }
  private fun visits(context: Context, device: String?): String? {
    val store = PlaceVisitStore(context)
    val status = store.status()
    val recovery = status["recovery"] as String?
    return when {
      recovery == "pair_again" || recovery == "sync_rejected" -> recovery
      status["recording"] != true || (status["places"] as List<*>).isEmpty() -> null
      else -> device ?: if (store.captureInterrupted()) "geofence_unavailable" else null
    }
  }
  private fun automatic(context: Context, device: String?): String? {
    val status = AutomaticReadingStore(context).status()
    return status["reason"] as String?
      ?: if (status["enabled"] == true) device ?: status["captureReason"] as String? else null
  }
}
