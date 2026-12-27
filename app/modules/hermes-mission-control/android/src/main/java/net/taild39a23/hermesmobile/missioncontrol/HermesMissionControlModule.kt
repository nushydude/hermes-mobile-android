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
      if (!HermesWidgetProvider.saveSnapshot(context, snapshot)) {
        return@AsyncFunction false
      }
      if (snapshot.attentionCount == 0) CommuteBrief.withdraw(context)
      HermesWidgetProvider.requestUpdate(context)
      HermesQuickTileService.requestListeningState(context)
      true
    }

    AsyncFunction("clearSnapshot") { options: Map<String, Any?>? ->
      val context = appContextOrNull() ?: return@AsyncFunction false
      val snapshotEpoch = MissionControlSnapshot.parseLongOrNull(options?.get("snapshotEpoch"))
      if (!HermesWidgetProvider.clearSnapshot(context, snapshotEpoch)) {
        return@AsyncFunction false
      }
      CommuteBrief.withdraw(context)
      HermesWidgetProvider.requestUpdate(context)
      HermesQuickTileService.requestListeningState(context)
      true
    }
  }
}
