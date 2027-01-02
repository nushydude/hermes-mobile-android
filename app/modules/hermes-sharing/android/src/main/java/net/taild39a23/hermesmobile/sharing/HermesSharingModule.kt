package net.taild39a23.hermesmobile.sharing

import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val EVENT = "onSharesChanged"

class HermesSharingModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HermesSharing")
    Events(EVENT)

    OnNewIntent { intent ->
      if (isShare(intent)) {
        // Copy while the activity's URI grants are alive; never read their bytes on the UI thread.
        appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
          notifyChanged(try { inbox().receive(intent) } catch (_: Exception) { SHARE_NOT_SAVED })
        }
      }
    }

    AsyncFunction("getPendingShares") Coroutine { ->
      val launchIntent = appContext.currentActivity?.intent?.takeIf { isShare(it) }
      withContext(Dispatchers.IO) { inbox().pending(launchIntent) { notifyChanged(it) } }
    }

    AsyncFunction("discardShare") Coroutine { id: String ->
      withContext(Dispatchers.IO) { inbox().discard(id) }
      sendEvent(EVENT)
    }

    AsyncFunction("copyPickedFile") Coroutine { uri: Uri ->
      withContext(Dispatchers.IO) { copyPickedFile(context(), uri) }
    }

    AsyncFunction("setRecentChats") { offered: List<RecentChat>, others: List<RecentChat> ->
      ChatShortcuts.show(context(), offered, others)
    }

    AsyncFunction("shareFile") { uri: Uri, mime: String, name: String ->
      appContext.throwingActivity.startActivity(shareFileIntent(uri, mime, name))
    }.runOnQueue(Queues.MAIN)
  }

  private fun context() = requireNotNull(appContext.reactContext) { "Application context unavailable" }
  private fun inbox() = ShareInbox(context())
  private fun notifyChanged(error: String?) = sendEvent(EVENT, mapOf("error" to error))
  private fun isShare(intent: Intent) = intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE
}
