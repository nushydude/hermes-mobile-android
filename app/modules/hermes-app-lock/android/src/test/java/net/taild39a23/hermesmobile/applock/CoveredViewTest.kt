package net.taild39a23.hermesmobile.applock

import android.app.Activity
import android.view.KeyEvent
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class CoveredViewTest {
  private val controller = Robolectric.buildActivity(Activity::class.java).create()
  private val activity = controller.get()
  private val field = EditText(activity)
  private val under = FrameLayout(activity).apply { addView(field) }
  private val cover = KeyCover(under)
  private val onTop = EditText(activity)
  private val root = FrameLayout(activity).apply { addView(under); addView(onTop) }

  init {
    activity.setContentView(root)
    // Lays the views out. Android sends no keys to a view that has no place yet.
    controller.start().postCreate(null).resume().visible().windowFocusChanged(true)
  }

  private fun press(key: Int) {
    activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, key))
    activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, key))
  }

  /** Where Tab and the arrow keys can go. */
  private fun reachable() = root.getFocusables(View.FOCUS_FORWARD)

  @Test fun keysDoNotReachWhatIsCovered() {
    assertEquals(listOf<View>(field, onTop), reachable())
    assertTrue(field.requestFocus())
    press(KeyEvent.KEYCODE_A)
    assertEquals("a", field.text.toString())

    cover.set(true)
    assertFalse(field.hasFocus())
    press(KeyEvent.KEYCODE_A)
    assertEquals("a", field.text.toString())
    assertEquals(listOf<View>(onTop), reachable())
    assertFalse(field.requestFocus())

    cover.set(false)
    press(KeyEvent.KEYCODE_B)
    assertEquals("ab", field.text.toString())
  }

  @Test fun givesTheFocusBackOnlyToAFieldThatHadIt() {
    onTop.requestFocus()
    cover.set(true)
    cover.set(false)
    assertTrue(onTop.hasFocus())

    field.requestFocus()
    cover.set(true)
    under.removeView(field)
    cover.set(false)
    assertFalse(field.hasFocus())
  }
}
