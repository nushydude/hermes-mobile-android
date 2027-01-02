package net.taild39a23.hermesmobile.sharing

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/** The files of another app. */
class FakeFiles : ContentProvider() {
  private class Entry(val name: String?, val type: String?, val file: File)
  private val entries = mutableMapOf<String, Entry>()
  /** Runs before a file opens. */
  var onOpen: () -> Unit = {}

  fun add(name: String?, type: String?, content: ByteArray): Uri {
    val file = File.createTempFile("fake", null).apply { deleteOnExit(); writeBytes(content) }
    entries[file.name] = Entry(name, type, file)
    return Uri.parse("content://$AUTHORITY/${file.name}")
  }

  override fun onCreate() = true
  override fun getType(uri: Uri) = entries[uri.lastPathSegment]?.type
  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    onOpen()
    val entry = entries[uri.lastPathSegment] ?: throw FileNotFoundException()
    return ParcelFileDescriptor.open(entry.file, ParcelFileDescriptor.MODE_READ_ONLY)
  }
  override fun query(uri: Uri, columns: Array<String>?, where: String?, values: Array<String>?, order: String?): Cursor =
    MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME)).apply { entries[uri.lastPathSegment]?.let { addRow(arrayOf(it.name)) } }
  override fun insert(uri: Uri, values: ContentValues?): Uri? = null
  override fun update(uri: Uri, values: ContentValues?, where: String?, args: Array<String>?) = 0
  override fun delete(uri: Uri, where: String?, args: Array<String>?) = 0

  companion object { const val AUTHORITY = "fake.files" }
}
