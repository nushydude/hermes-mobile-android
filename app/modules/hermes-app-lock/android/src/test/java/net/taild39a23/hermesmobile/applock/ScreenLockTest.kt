package net.taild39a23.hermesmobile.applock

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.view.WindowManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
class ScreenLockTest {
  private val context: Application = RuntimeEnvironment.getApplication()
  private val keyguard = shadowOf(context.getSystemService(KeyguardManager::class.java))

  @Test fun asksOnlyWhenThePhoneHasAScreenLock() {
    keyguard.setIsDeviceSecure(false)
    assertFalse(ScreenLock.isSecure(context))
    assertNull(ScreenLock.request(context, "Unlock Hermes"))
    keyguard.setIsDeviceSecure(true)
    assertTrue(ScreenLock.isSecure(context))
    assertNotNull(ScreenLock.request(context, "Unlock Hermes"))
  }

  private fun secureFlag(activity: Activity) =
    activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE

  @Test fun beforeAndroid13TheWindowIsSecureOnlyWhileItIsHidden() {
    val sdk = android.os.Build.VERSION.SDK_INT
    ReflectionHelpers.setStaticField(android.os.Build.VERSION::class.java, "SDK_INT", 32)
    try {
      val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
      ScreenLock.hideInRecents(activity, true)
      assertEquals(WindowManager.LayoutParams.FLAG_SECURE, secureFlag(activity))
      ScreenLock.hideInRecents(activity, false)
      assertEquals(0, secureFlag(activity))
    } finally {
      ReflectionHelpers.setStaticField(android.os.Build.VERSION::class.java, "SDK_INT", sdk)
    }
  }

  class RecentsActivity : Activity() {
    val asked = mutableListOf<Boolean>()
    override fun setRecentsScreenshotEnabled(enabled: Boolean) {
      asked += enabled
    }
  }

  @Test fun fromAndroid13OnlyTheAppSwitcherIsBlank() {
    val activity = Robolectric.buildActivity(RecentsActivity::class.java).setup().get()
    ScreenLock.hideInRecents(activity, true)
    assertEquals(0, secureFlag(activity))
    ScreenLock.hideInRecents(activity, false)
    assertEquals(listOf(false, true), activity.asked)
  }
}
