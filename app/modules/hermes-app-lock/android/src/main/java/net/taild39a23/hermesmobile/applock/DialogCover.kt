package net.taild39a23.hermesmobile.applock

import android.app.Activity
import androidx.fragment.app.DialogFragment
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentManager
import java.lang.ref.WeakReference

/**
 * Android's own dialogs are windows above the app, so the cover that the app draws does not reach
 * them. This hides them meanwhile. They are not closed, because closing one can count as an answer.
 */
internal class DialogCover : FragmentManager.FragmentLifecycleCallbacks() {
  private var covered = false
  private var watched = WeakReference<FragmentManager>(null)

  /** Without [cover], applies the last choice to an activity that can be new. */
  fun apply(activity: Activity?, cover: Boolean = covered) {
    covered = cover
    val manager = (activity as? FragmentActivity)?.supportFragmentManager ?: return
    if (watched.get() !== manager) {
      manager.registerFragmentLifecycleCallbacks(this, true)
      watched = WeakReference(manager)
    }
    manager.fragments.forEach(::show)
  }

  // A dialog shows itself each time that it starts.
  override fun onFragmentStarted(manager: FragmentManager, fragment: Fragment) = show(fragment)

  private fun show(fragment: Fragment) {
    val dialog = (fragment as? DialogFragment)?.dialog ?: return
    if (covered) dialog.hide() else dialog.show()
  }
}
