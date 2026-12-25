package net.taild39a23.hermesmobile.sharing

import android.content.ClipData
import android.content.Intent
import android.net.Uri

/** Android's share sheet for a file of this app. Only the app that the owner chooses can read it. */
internal fun shareFileIntent(uri: Uri, mime: String, name: String): Intent {
  val send = Intent(Intent.ACTION_SEND)
    .setType(mime)
    .putExtra(Intent.EXTRA_STREAM, uri)
    .putExtra(Intent.EXTRA_SUBJECT, name)
    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  // The permission to read is for the clip and not for the extra.
  send.clipData = ClipData.newRawUri(name, uri)
  return Intent.createChooser(send, null)
}
