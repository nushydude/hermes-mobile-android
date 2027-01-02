package net.taild39a23.hermesmobile.applock

import android.app.AlertDialog
import android.app.Dialog
import android.content.DialogInterface
import android.os.Bundle
import androidx.fragment.app.DialogFragment
import androidx.fragment.app.FragmentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class DialogCoverTest {
  /** What React Native shows for `Alert.alert`. */
  class Question : DialogFragment() {
    var closed = 0
    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog =
      AlertDialog.Builder(requireContext()).setMessage("Delete this chat?").create()
    override fun onDismiss(dialog: DialogInterface) {
      closed++
      super.onDismiss(dialog)
    }
  }

  private val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
  private val activity = controller.get()
  private val cover = DialogCover()

  private fun ask() = Question().also { it.showNow(activity.supportFragmentManager, null) }

  private val Question.visible get() = requireDialog().isShowing

  @Test fun hidesAnOpenDialogAndBringsItBackUnanswered() {
    val question = ask()
    assertTrue(question.visible)
    cover.apply(activity, true)
    assertFalse(question.visible)
    cover.apply(activity, false)
    assertTrue(question.visible)
    assertEquals(0, question.closed)
  }

  @Test fun hidesADialogThatOpensMeanwhile() {
    cover.apply(activity, true)
    val question = ask()
    assertFalse(question.visible)
    cover.apply(activity, false)
    assertTrue(question.visible)
  }

  @Test fun keepsItHiddenWhenTheAppReturns() {
    val question = ask()
    cover.apply(activity, true)
    controller.pause().stop().start().resume()
    assertFalse(question.visible)
    cover.apply(activity)
    assertFalse(question.visible)
    cover.apply(activity, false)
    assertTrue(question.visible)
  }

  @Test fun coversANewActivityToo() {
    cover.apply(activity, true)
    val next = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
    cover.apply(next)
    val question = Question().also { it.showNow(next.supportFragmentManager, null) }
    assertFalse(question.visible)
  }
}
