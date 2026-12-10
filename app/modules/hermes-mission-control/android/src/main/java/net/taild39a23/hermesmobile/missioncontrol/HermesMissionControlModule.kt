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
      val snapshot = MissionControlSnapshot.fromMap(payload)
      HermesWidgetProvider.saveSnapshot(context, snapshot)
      HermesWidgetProvider.requestUpdate(context)
      HermesQuickTileService.requestListeningState(context)
      true
    }

    AsyncFunction("clearSnapshot") {
      val context = appContextOrNull() ?: return@AsyncFunction false
      HermesWidgetProvider.clearSnapshot(context)
      HermesWidgetProvider.requestUpdate(context)
      HermesQuickTileService.requestListeningState(context)
      true
    }
  }
}
