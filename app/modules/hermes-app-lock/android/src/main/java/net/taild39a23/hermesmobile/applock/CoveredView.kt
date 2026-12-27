package net.taild39a23.hermesmobile.applock

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference

/** Keeps the keys of a connected keyboard away from everything in this view. */
internal class KeyCover(private val covered: ViewGroup) {
  /** The text field that the owner was typing in. */
  private var field: WeakReference<View>? = null

  fun set(on: Boolean) {
    covered.descendantFocusability =
      if (on) ViewGroup.FOCUS_BLOCK_DESCENDANTS else ViewGroup.FOCUS_BEFORE_DESCENDANTS
    if (on) {
      val focused = covered.findFocus() ?: return
      field = WeakReference(focused)
      focused.clearFocus()
      // Without this, the keyboard on the screen stays open above the lock.
      covered.context.getSystemService(InputMethodManager::class.java)
        ?.hideSoftInputFromWindow(covered.windowToken, 0)
    } else {
      // Only the lock can have had the focus meanwhile, for example its button.
      field?.get()?.takeIf { it.isAttachedToWindow }?.requestFocus()
      field = null
    }
  }
}

/** What the lock covers. It does not place its children, because React Native does. */
internal class CoveredView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  val keys = KeyCover(this)

  init {
    // As in the views of React Native.
    clipChildren = false
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) =
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit
}
