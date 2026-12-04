package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Credentials are encrypted with a non-exportable device key and kept outside backup. */
internal object CredentialStore {
  internal data class Credential(val origin: String, val token: String)
  private data class Cached(val path: String, val mtime: Long, val length: Long, val credential: Credential)
  private const val alias = "hermes-place-visits-v1"
  private val cacheLock = Any()
  private var cached: Cached? = null
  private fun rawFile(context: Context) = File(context.noBackupFilesDir, "place-visits-credential-v1")
  private fun file(context: Context) = AtomicFile(rawFile(context))

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
      generateKey()
    }
  }

  fun save(context: Context, origin: String, token: String) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val plaintext = JSONObject().put("origin", origin).put("token", token).toString().toByteArray(Charsets.UTF_8)
    val bytes = cipher.iv + cipher.doFinal(plaintext)
    val raw = rawFile(context)
    val file = AtomicFile(raw)
    val stream = file.startWrite()
    try { stream.write(bytes); file.finishWrite(stream) } catch (e: Exception) { file.failWrite(stream); throw e }
    synchronized(cacheLock) {
      cached = if (raw.exists()) Cached(raw.absolutePath, raw.lastModified(), raw.length(), Credential(origin, token)) else null
    }
  }

  fun load(context: Context): Credential? = try {
    val raw = rawFile(context)
    val path = raw.absolutePath
    val mtime = raw.lastModified()
    val length = raw.length()
    synchronized(cacheLock) {
      val hit = cached
      if (hit != null && length > 0L && hit.path == path && hit.mtime == mtime && hit.length == length) return hit.credential
    }
    val bytes = AtomicFile(raw).readFully()
    require(bytes.size in 29..4096)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
    val json = JSONObject(String(cipher.doFinal(bytes.copyOfRange(12, bytes.size)), Charsets.UTF_8))
    val origin = json.getString("origin")
    val token = json.getString("token")
    require(PlaceVisitPolicy.validOrigin(origin) && PlaceVisitSync.validToken(token))
    val credential = Credential(origin, token)
    synchronized(cacheLock) { cached = Cached(path, raw.lastModified(), raw.length(), credential) }
    credential
  } catch (_: Exception) {
    synchronized(cacheLock) { cached = null }
    null
  }

  fun hasCredentials(context: Context) = load(context) != null
  fun clear(context: Context) {
    synchronized(cacheLock) { cached = null }
    file(context).delete()
  }
}
