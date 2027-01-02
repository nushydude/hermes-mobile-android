package net.taild39a23.hermesmobile.sharing

import android.content.Intent
import android.net.Uri
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ShareFileTest {
  private val uri = Uri.parse("content://net.example.files/exports/Travel.md")

  @Suppress("DEPRECATION")
  @Test fun letsTheChosenAppReadTheFile() {
    val chooser = shareFileIntent(uri, "text/markdown", "Travel.md")
    assertEquals(Intent.ACTION_CHOOSER, chooser.action)
    val send = chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)!!
    assertEquals(Intent.ACTION_SEND, send.action)
    assertEquals("text/markdown", send.type)
    assertEquals(uri, send.getParcelableExtra(Intent.EXTRA_STREAM))
    assertEquals("Travel.md", send.getStringExtra(Intent.EXTRA_SUBJECT))
    // Android passes the permission on only when the share sheet has it too.
    for (intent in listOf(chooser, send)) {
      assertEquals(uri, intent.clipData!!.getItemAt(0).uri)
      assertEquals(
        Intent.FLAG_GRANT_READ_URI_PERMISSION,
        intent.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION),
      )
    }
  }
}
