package net.taild39a23.hermesmobile.applock

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.view.WindowManager

internal object ScreenLock {
  private fun keyguard(context: Context) =
    context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager

  /** Whether the phone has a PIN, pattern or password. */
  fun isSecure(context: Context): Boolean = keyguard(context)?.isDeviceSecure == true

  /**
   * Android's own screen, which also takes a fingerprint or face if the owner set one up. The newer
   * BiometricPrompt needs a permission and does not offer the PIN on every version that the app supports.
   */
  @Suppress("DEPRECATION")
  fun request(context: Context, title: String): Intent? =
    keyguard(context)?.createConfirmDeviceCredentialIntent(title, null)

  /** Before Android 13 this also stops screenshots, because there is no separate setting. */
  fun hideInRecents(activity: Activity, hide: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(!hide)
    } else if (hide) {
      activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }
}
