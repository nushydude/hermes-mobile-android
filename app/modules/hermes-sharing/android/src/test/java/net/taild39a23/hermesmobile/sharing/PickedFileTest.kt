package net.taild39a23.hermesmobile.sharing

import android.content.Context
import android.content.Intent
import android.net.Uri
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.util.concurrent.CountDownLatch

@RunWith(RobolectricTestRunner::class)
class PickedFileTest {
  private val context: Context = RuntimeEnvironment.getApplication()
  private val provider = Robolectric.setupContentProvider(FakeFiles::class.java, FakeFiles.AUTHORITY)
  private fun copies() = context.cacheDir.listFiles()!!.filter { it.name.startsWith("hermes-picked-") }

  @Test fun copiesAFileOfAnyTypeAndGivesTheRightToReadItBack() {
    val content = ByteArray(70_000) { it.toByte() }
    val uri = provider.add("Plan/2026.zip", "application/zip", content)
    context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    val picked = copyPickedFile(context, uri)
    assertEquals(listOf("Plan_2026.zip", 70_000L, null), listOf(picked["name"], picked["size"], picked["error"]))
    assertArrayEquals(content, File(Uri.parse(picked["uri"] as String).path!!).readBytes())
    assertEquals(1, copies().size)
    assertEquals(emptyList<Any>(), context.contentResolver.persistedUriPermissions)
  }

  @Test fun saysWhyAFileIsNotTakenAndLeavesNothing() {
    fun error(uri: Uri) = copyPickedFile(context, uri)["error"]
    val unreadable = "Could not read the file. Try again, or save it on the phone first."
    assertEquals("The file is empty.", error(provider.add("a.txt", null, ByteArray(0))))
    assertEquals(
      "The file is larger than 16 MB. Hermes takes no more in one file.",
      error(provider.add("a.bin", null, ByteArray(MAX_DOCUMENT_BYTES.toInt() + 1)))
    )
    assertEquals(unreadable, error(Uri.parse("content://${FakeFiles.AUTHORITY}/gone")))
    assertEquals(unreadable, error(Uri.fromFile(File(context.filesDir, "own"))))
    assertEquals(emptyList<File>(), copies())
  }

  @Test fun doesNotWaitForeverForAnotherApp() {
    val release = CountDownLatch(1)
    provider.onOpen = { release.await() }
    val uri = provider.add("cloud.pdf", "application/pdf", "%PDF-".toByteArray())
    try {
      assertEquals(
        "Reading the file took too long. Try again, or save it on the phone first.",
        copyPickedFile(context, uri, BoundedWork(1), 50)["error"]
      )
    } finally { release.countDown() }
    assertEquals(emptyList<File>(), copies())
  }
}
