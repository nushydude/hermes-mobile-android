package net.taild39a23.hermesmobile.sharing

import android.content.Context
import android.content.Intent
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File

@RunWith(RobolectricTestRunner::class)
class ShareInboxTest {
  private val context: Context = RuntimeEnvironment.getApplication()
  private val inbox = ShareInbox(context)
  private val directory = File(context.noBackupFilesDir, "hermes-share-inbox")
  private val notices = mutableListOf<String>()

  @Before @After fun reset() {
    ShareLock.deferred = null
    ShareLock.quota = null
    directory.deleteRecursively()
  }

  private fun text(value: String) = Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, value)
  /** As Android does for extras of a class that this app does not have. */
  private fun unreadable() = object : Intent(ACTION_SEND) {
    override fun getStringExtra(name: String?): String? = throw RuntimeException("Could not unmarshal")
  }
  private fun pending(launch: Intent? = null) = inbox.pending(launch) { notices.add(it) }
  private fun texts(launch: Intent? = null) = pending(launch).map { it["text"] }.toSet()

  @Test fun aShareThatCannotBeSavedDoesNotHideTheOthers() {
    assertNull(inbox.receive(text("First")))
    assertEquals(SHARE_NOT_SAVED, inbox.receive(unreadable()))
    assertEquals(setOf("First"), texts())

    val launch = unreadable()
    assertEquals(setOf("First"), texts(launch))
    assertEquals(listOf(SHARE_NOT_SAVED), notices)
    // The app reads the inbox again each time it opens. It tells the owner once.
    assertNull(inbox.receive(text("Second")))
    assertEquals(setOf("First", "Second"), texts(launch))
    assertEquals(listOf(SHARE_NOT_SAVED), notices)
  }

  @Test fun keepsTheChatThatWasChosenInTheShareSheet() {
    assertNull(inbox.receive(text("For a chat").putExtra(Intent.EXTRA_SHORTCUT_ID, "chat:travel")))
    assertNull(inbox.receive(text("For the inbox").putExtra(Intent.EXTRA_SHORTCUT_ID, "hermes_inbox")))
    assertEquals(mapOf("For a chat" to "travel", "For the inbox" to null), pending().associate { it["text"] to it["chat"] })
  }

  @Test fun aDamagedShareDoesNotHideTheOthers() {
    listOf("First", "Second").forEach { assertNull(inbox.receive(text(it))) }
    directory.listFiles()!!.first { it.readText().contains("First") }.writeText("{")
    val shares = pending()
    assertEquals(listOf("Second"), shares.filter { "error" !in it }.map { it["text"] })
    assertEquals(1, shares.count { "error" in it })
  }

  @Test fun aFullInboxKeepsOneShareWaiting() {
    repeat(20) { assertNull(inbox.receive(text("Share $it"))) }
    val launch = text("Waits")
    assertEquals(20, pending(launch).size)
    assertEquals(20, pending(launch).size)
    assertEquals(listOf(SHARE_WAITS), notices)
    assertEquals(SHARE_REFUSED, inbox.receive(text("Refused")))

    val first = pending().first { it["text"] == "Share 0" }
    inbox.discard(first["id"] as String)
    val left = texts()
    assertEquals(20, left.size)
    assertTrue("Waits" in left && "Share 0" !in left)
    // It is saved once, also when Android still has it as the intent that opened the app.
    assertEquals(20, pending(launch).size)
    assertNull(ShareLock.deferred)
  }

  @Test fun aWaitingShareThatFailsGivesUpItsPlace() {
    repeat(20) { assertNull(inbox.receive(text("Share $it"))) }
    ShareLock.deferred = unreadable()
    inbox.discard(pending().first()["id"] as String)
    assertEquals(19, pending().size)
    assertEquals(listOf(SHARE_NOT_SAVED), notices)
    assertNull(ShareLock.deferred)
  }
}
