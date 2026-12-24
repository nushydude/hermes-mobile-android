package net.taild39a23.hermesmobile.connectivity

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import com.facebook.react.modules.websocket.WebSocketModule
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reports the default network's VPN transport. Android does not identify a
 * VPN provider here, and no default network means the status is unknown.
 * It also makes React Native's WebSockets notice a route that died silently.
 */
class HermesConnectivityModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private val lock = Any()
  private var callback: ConnectivityManager.NetworkCallback? = null
  private var callbackManager: ConnectivityManager? = null
  private var observing = false
  private var lastPublished = false
  private var previousState: Boolean? = null
  private var previousVpnNetwork: Network? = null

  private fun manager(): ConnectivityManager? =
    appContext.reactContext?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

  private fun vpnSnapshot(): Pair<Boolean?, Network?> {
    return try {
      val service = manager() ?: return null to null
      val network = service.activeNetwork ?: return null to null
      val capabilities = service.getNetworkCapabilities(network) ?: return null to null
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) to network
    } catch (_: RuntimeException) {
      null to null
    }
  }

  private fun publish() {
    // Query the current network after the callback returns. The network
    // provided by onLost can already have been replaced.
    handler.post {
      synchronized(lock) {
        if (!observing) return@post
        val (state, network) = if (callback == null) null to null else vpnSnapshot()
        // A lost default network can briefly be unknown before Android attaches the new VPN.
        val routeChanged = state == true && previousVpnNetwork != null && previousVpnNetwork != network
        if (lastPublished && previousState == state && !routeChanged) return@post
        previousState = state
        if (state != null) previousVpnNetwork = if (state) network else null
        lastPublished = true
        sendEvent("onVpnChanged", mapOf("active" to state, "routeChanged" to routeChanged))
      }
    }
  }

  private fun startObserving() {
    synchronized(lock) {
      if (observing) return
      observing = true
      lastPublished = false
      try {
        val service = manager()
        if (service != null) {
          val listener = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = publish()
            override fun onLost(network: Network) = publish()
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = publish()
          }
          service.registerDefaultNetworkCallback(listener)
          callback = listener
          callbackManager = service
        }
      } catch (_: RuntimeException) {
        // Keep the feature usable as an unknown state on restricted devices.
      }
    }
    publish()
  }

  private fun stopObserving() {
    synchronized(lock) {
      observing = false
      callback?.let { listener ->
        try {
          callbackManager?.unregisterNetworkCallback(listener)
        } catch (_: RuntimeException) {
          // Android may already have removed the callback.
        }
      }
      callback = null
      callbackManager = null
      lastPublished = false
      previousVpnNetwork = null
    }
  }

  override fun definition() = ModuleDefinition {
    Name("HermesConnectivity")
    Events("onVpnChanged")
    OnCreate { WebSocketModule.setCustomClientBuilder { it.failDeadSockets() } }
    AsyncFunction("getVpnState") { vpnSnapshot().first }
    OnStartObserving("onVpnChanged") { startObserving() }
    OnStopObserving("onVpnChanged") { stopObserving() }
    OnDestroy { stopObserving() }
  }
}
