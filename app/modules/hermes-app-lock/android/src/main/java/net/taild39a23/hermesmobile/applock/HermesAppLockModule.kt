package net.taild39a23.hermesmobile.applock

import android.app.Activity
import android.os.SystemClock
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Asks for the phone's own screen lock, and hides what the app's own cover does not reach. */
class HermesAppLockModule : Module() {
  private var hidden = false
  private val dialogs = DialogCover()
  private var waiting: Promise? = null

  private fun settle(passed: Boolean) {
    waiting?.resolve(passed)
    waiting = null
  }

  override fun definition() = ModuleDefinition {
    Name("HermesAppLock")

    Function("isSecure") { appContext.reactContext?.let(ScreenLock::isSecure) == true }

    // Also counts while the phone sleeps, and the owner of the phone's clock cannot turn it back.
    Function("uptime") { SystemClock.elapsedRealtime().toDouble() }

    AsyncFunction("hideInRecents") { hide: Boolean ->
      hidden = hide
      appContext.currentActivity?.let { ScreenLock.hideInRecents(it, hide) }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("coverDialogs") { cover: Boolean ->
      dialogs.apply(appContext.currentActivity, cover)
    }.runOnQueue(Queues.MAIN)

    View(CoveredView::class) {
      Prop("covered") { view: CoveredView, covered: Boolean -> view.keys.set(covered) }
    }

    AsyncFunction("ask") { title: String, promise: Promise ->
      val activity = appContext.currentActivity ?: throw IllegalStateException("activity_unavailable")
      val request = ScreenLock.request(activity, title) ?: throw IllegalStateException("screen_lock_unavailable")
      // Android shows only the newest one.
      settle(false)
      waiting = promise
      try {
        activity.startActivityForResult(request, REQUEST_CODE)
      } catch (e: RuntimeException) {
        waiting = null
        throw e
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, result ->
      if (result.requestCode == REQUEST_CODE) settle(result.resultCode == Activity.RESULT_OK)
    }

    // A new activity does not know the choice of the one before it.
    OnActivityEntersForeground {
      if (hidden) appContext.currentActivity?.let { ScreenLock.hideInRecents(it, true) }
      dialogs.apply(appContext.currentActivity)
    }

    OnDestroy { settle(false) }
  }

  private companion object {
    const val REQUEST_CODE = 0x4C4B
  }
}
