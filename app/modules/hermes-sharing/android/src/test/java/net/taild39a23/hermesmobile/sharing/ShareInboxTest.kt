package net.taild39a23.hermesmobile.sharing

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File

@RunWith(RobolectricTestRunner::class)
class ShareInboxTest {
  private val context: Context = RuntimeEnvironment.getApplication()
  private val inbox = ShareInbox(context)
  private val directory = File(context.noBackupFilesDir, "hermes-share-inbox")
  private val notices = mutableListOf<String>()
  private val provider = Robolectric.setupContentProvider(FakeFiles::class.java, FakeFiles.AUTHORITY)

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
  private fun files(type: String, vararg uris: Uri) = Intent(Intent.ACTION_SEND_MULTIPLE).setType(type)
    .putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(*uris))
  @Suppress("UNCHECKED_CAST")
  private fun Map<String, Any>.listOf(kind: String) = this[kind] as List<Map<String, Any>>
  private fun saved(intent: Intent): Map<String, Any> {
    assertNull(inbox.receive(intent))
    return pending().single().also { inbox.discard(it["id"] as String) }
  }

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

  @Test fun keepsDocumentsWithTheirNameSizeAndStart() {
    val pdf = provider.add("Report.pdf", "application/pdf", "%PDF-1.7 synthetic".toByteArray())
    val other = provider.add("Other.pdf", "application/octet-stream", "%PDF-2.0".toByteArray())
    assertNull(inbox.receive(files("application/pdf", pdf, other)))
    val share = pending().single()
    assertNull(share["error"])
    assertEquals(emptyList<Any>(), share.listOf("images"))
    assertEquals(listOf("Report.pdf", "Other.pdf"), share.listOf("files").map { it["name"] })
    assertEquals(listOf(18L, 8L), share.listOf("files").map { it["size"] })
    val copies = share.listOf("files").map { File(Uri.parse(it["uri"] as String).path!!) }
    assertEquals("%PDF-1.7 synthetic", copies[0].readText())

    inbox.discard(share["id"] as String)
    assertEquals(emptyList<File>(), directory.listFiles()!!.toList())

    val note = provider.add("notes.md", "text/markdown", "# Zürich\n".toByteArray())
    val text = saved(Intent(Intent.ACTION_SEND).setType("text/markdown").putExtra(Intent.EXTRA_STREAM, note)
      .putExtra(Intent.EXTRA_TEXT, "Read this"))
    assertEquals("Read this", text["text"])
    assertEquals(listOf(listOf("text/plain", "# Zürich")), text.listOf("files").map { listOf(it["mime"], it["excerpt"]) })
  }

  @Test fun readsNoPrivateFileOfThisAppForAnotherApp() {
    val own = "${context.packageName}.FileSystemFileProvider"
    val files = Robolectric.setupContentProvider(FakeFiles::class.java, own)
    fun share(folder: String, authority: String = own): Map<String, Any> {
      val name = files.add("Chat.txt", "text/plain", "Synthetic".toByteArray()).lastPathSegment
      return saved(files("text/plain", Uri.parse("content://$authority/$folder/$name")))
    }
    val refused = "The other app named a private file of Hermes Mobile, so nothing was read."
    for (folder in listOf(
      "expo_files/SQLite", "cached_expo_files", "cached_expo_files/ImagePicker",
      "cached_expo_files/hermes-exports/..", "cached_expo_files/hermes-exports/%2E%2E", "cached_expo_files/hermes-exports%2F..%2Fa"
    )) share(folder).let {
      assertEquals(folder, refused, it["error"])
      assertEquals(folder, emptyList<Any>(), it.listOf("files"))
    }
    assertEquals(refused, share("expo_files/SQLite", "0@$own")["error"])
    // The owner shared this chat, and chose this app.
    assertEquals(listOf("Chat.txt"), share("cached_expo_files/hermes-exports").listOf("files").map { it["name"] })
  }

  @Test fun refusesADocumentByItsContent() {
    fun error(type: String, content: ByteArray, resolved: String? = type) =
      saved(files(type, provider.add("a", resolved, content))).let {
        assertEquals(emptyList<Any>(), it.listOf("files"))
        assertEquals(emptyList<File>(), directory.listFiles()!!.toList())
        it["error"]
      }
    val wrong = "The contents of a shared file do not match its type."
    assertEquals(wrong, error("application/pdf", "Not a PDF".toByteArray()))
    assertEquals(wrong, error("text/plain", ByteArray(40_000) { if (it == 39_999) 0 else 0x61 }))
    assertEquals("A shared file is empty.", error("text/plain", ByteArray(0)))
    assertEquals("This file type is unsupported or does not match the share.", error("text/plain", "a".toByteArray(), "image/png"))
    assertEquals(
      "A shared file is too large. The limit is 25 MB for an image, 16 MB for a document and 100 MB for all.",
      error("text/plain", ByteArray(MAX_DOCUMENT_BYTES.toInt() + 1) { 0x61 })
    )
  }

  @Test fun aLinkComesWithoutThePictureThatTheShareSheetShows() {
    val picture = provider.add("preview.png", "image/png", byteArrayOf(1))
    val link = text("https://example.com").setType("text/plain")
    link.clipData = ClipData.newRawUri(null, picture)
    val share = saved(link)
    assertNull(share["error"])
    assertEquals(listOf("https://example.com", emptyList<Any>()), listOf(share["text"], share["files"]))

    val pdf = Intent(Intent.ACTION_SEND).setType("application/pdf")
    pdf.clipData = ClipData.newRawUri(null, provider.add("Clip.pdf", "application/pdf", "%PDF-1.4".toByteArray()))
    assertEquals(listOf("Clip.pdf"), saved(pdf).listOf("files").map { it["name"] })
  }

  @Test fun readsAShareFromBeforeThereWereDocuments() {
    assertNull(inbox.receive(text("Old")))
    val manifest = directory.listFiles()!!.single()
    manifest.writeText(manifest.readText().replace(Regex(",\"files\":\\[]|\"files\":\\[],"), ""))
    assertFalse(manifest.readText().contains("files"))
    val share = pending().single()
    assertNull(share["error"])
    assertEquals(emptyList<Any>(), share["files"])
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
