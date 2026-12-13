package net.taild39a23.hermesmobile.missioncontrol

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class HermesMissionControlModule : Module() {
  private fun appContextOrNull(): Context? = appContext.reactContext?.applicationContext

  override fun definition() = ModuleDefinition {
    Name("HermesMissionControl")

    AsyncFunction("updateSnapshot") { payload: Map<String, Any?> ->
      val context = appContextOrNull() ?: return@AsyncFunction false
      val parsed = MissionControlSnapshot.fromMap(payload)
      val snapshot = if (payload["updatedAtMs"] == null) {
        parsed.copy(updatedAtMs = System.currentTimeMillis())
      } else {
        parsed
      }
      val origin = payload["origin"] as? String
      if (!HermesWidgetProvider.saveSnapshot(context, snapshot, origin)) {
        return@AsyncFunction false
      }
      HermesWidgetProvider.requestUpdate(context)
      HermesQuickTileService.requestListeningState(context)
      true
    }

    AsyncFunction("clearSnapshot") { options: Map<String, Any?>? ->
      val context = appContextOrNull() ?: return@AsyncFunction false
      val snapshotEpoch = MissionControlSnapshot.parseLongOrNull(options?.get("snapshotEpoch"))
      val origin = options?.get("origin") as? String
      if (!HermesWidgetProvider.clearSnapshot(context, snapshotEpoch, origin)) {
        return@AsyncFunction false
      }
      HermesWidgetProvider.requestUpdate(context)
      HermesQuickTileService.requestListeningState(context)
      true
    }
  }
}
