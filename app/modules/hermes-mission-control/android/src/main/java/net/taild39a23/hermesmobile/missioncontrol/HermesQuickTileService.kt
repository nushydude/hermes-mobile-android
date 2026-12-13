package net.taild39a23.hermesmobile.missioncontrol

import android.annotation.TargetApi
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

@TargetApi(Build.VERSION_CODES.N)
class HermesQuickTileService : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    refreshTile()
  }

  override fun onClick() {
    super.onClick()
    val snapshot = HermesWidgetProvider.loadSnapshot(applicationContext)
    val intent = HermesWidgetProvider.buildLaunchIntent(applicationContext, snapshot)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val pendingIntent = PendingIntent.getActivity(
        this,
        TILE_REQUEST_CODE,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      startActivityAndCollapse(pendingIntent)
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(intent)
    }
  }

  private fun refreshTile() {
    val tile = qsTile ?: return
    val nowMs = System.currentTimeMillis()
    val snapshot = HermesWidgetProvider.loadSnapshot(applicationContext)
    tile.state = if (snapshot.isActive(nowMs)) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
    tile.label = TILE_LABEL
    val subtitle = snapshot.formatTileSubtitle(nowMs)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      tile.subtitle = subtitle
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      tile.stateDescription = subtitle
    }
    tile.updateTile()
  }

  companion object {
    private const val TILE_LABEL = "Hermes Ops"
    private const val TILE_REQUEST_CODE = 4107

    fun requestListeningState(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
      try {
        TileService.requestListeningState(
          context,
          ComponentName(context, HermesQuickTileService::class.java),
        )
      } catch (_: Exception) {
        // Tile may not be added or device policy may restrict updates.
      }
    }
  }
}
