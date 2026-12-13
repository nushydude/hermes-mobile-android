package net.taild39a23.hermesmobile.placevisits

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.IOException
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal sealed class CredentialReadResult {
  data class Present(val credential: CredentialStore.Credential) : CredentialReadResult()
  object Absent : CredentialReadResult() {
    override fun toString() = "Absent"
  }
  data class Unavailable(val cause: Throwable) : CredentialReadResult()
}

internal interface CredentialBackend {
  fun encrypt(plaintext: ByteArray): ByteArray
  fun decrypt(ciphertext: ByteArray): ByteArray
  fun writeAtomic(file: File, bytes: ByteArray)
  fun readAtomicIfExists(file: File): ByteArray?
  fun deleteAtomic(file: File)
}

/** Credentials are encrypted with a non-exportable device key and kept outside backup. */
internal object CredentialStore {
  internal data class Credential(val origin: String, val token: String)
  private data class Cached(
    val path: String,
    val mtime: Long,
    val length: Long,
    val credential: Credential,
    val backend: CredentialBackend,
  )

  private const val alias = "hermes-place-visits-v1"
  private const val fileName = "place-visits-credential-v1"
  private const val stagedFileName = "place-visits-credential-v1.staged"
  private val cacheLock = Any()
  private var cached: Cached? = null

  private val defaultBackend: CredentialBackend = object : CredentialBackend {
    private fun key(): SecretKey {
      val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      (store.getKey(alias, null) as? SecretKey)?.let { return it }
      return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
        init(
          KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build()
        )
        generateKey()
      }
    }

    override fun encrypt(plaintext: ByteArray): ByteArray {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key())
      return cipher.iv + cipher.doFinal(plaintext)
    }

    override fun decrypt(ciphertext: ByteArray): ByteArray {
      require(ciphertext.size in 29..4096)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, ciphertext.copyOfRange(0, 12)))
      return cipher.doFinal(ciphertext.copyOfRange(12, ciphertext.size))
    }

    override fun writeAtomic(file: File, bytes: ByteArray) {
      val atomic = AtomicFile(file)
      val stream = atomic.startWrite()
      try {
        stream.write(bytes)
        atomic.finishWrite(stream)
      } catch (e: Exception) {
        atomic.failWrite(stream)
        throw e
      }
    }

    override fun readAtomicIfExists(file: File): ByteArray? {
      val parent = file.parentFile
      if (parent != null && parent.exists() && !parent.canRead()) {
        throw IOException("Credential directory unreadable")
      }
      val bak = File(file.path + ".bak")
      if (!file.exists() && !bak.exists()) return null
      return AtomicFile(file).readFully()
    }

    override fun deleteAtomic(file: File) {
      AtomicFile(file).delete()
    }
  }

  @Volatile private var activeBackend: CredentialBackend = defaultBackend

  internal fun setBackendForTest(backend: CredentialBackend?) {
    synchronized(cacheLock) {
      cached = null
      activeBackend = backend ?: defaultBackend
    }
  }

  internal fun fingerprint(credential: Credential): String =
    MessageDigest.getInstance("SHA-256")
      .digest((credential.origin + "\u0000" + credential.token).toByteArray(Charsets.UTF_8))
      .joinToString("") { "%02x".format(it) }

  private fun rawFile(dir: File) = File(dir, fileName)
  private fun stagedFile(dir: File) = File(dir, stagedFileName)

  private fun encode(origin: String, token: String): ByteArray {
    require(PlaceVisitPolicy.validOrigin(origin) && PlaceVisitSync.validToken(token))
    val plaintext = """{"origin":"$origin","token":"$token"}""".toByteArray(Charsets.UTF_8)
    return activeBackend.encrypt(plaintext)
  }

  internal fun parseCredentialJson(raw: String): Credential {
    val trimmed = raw.trim()
    require(trimmed.startsWith("{") && trimmed.endsWith("}"))
    val body = trimmed.substring(1, trimmed.length - 1).trim()
    val fields = mutableMapOf<String, String>()
    var index = 0
    fun skipWs() {
      while (index < body.length && body[index].isWhitespace()) index++
    }
    fun readString(): String {
      require(index < body.length && body[index] == '"')
      index++
      val sb = StringBuilder()
      while (index < body.length) {
        val ch = body[index++]
        when (ch) {
          '"' -> return sb.toString()
          '\\' -> {
            require(index < body.length)
            when (val esc = body[index++]) {
              '"', '\\', '/' -> sb.append(esc)
              else -> throw IllegalArgumentException("unsupported_escape")
            }
          }
          else -> {
            require(!ch.isISOControl())
            sb.append(ch)
          }
        }
      }
      throw IllegalArgumentException("unterminated_string")
    }
    while (index < body.length) {
      skipWs()
      val key = readString()
      skipWs()
      require(index < body.length && body[index++] == ':')
      skipWs()
      val value = readString()
      require(!fields.containsKey(key))
      fields[key] = value
      skipWs()
      if (index < body.length) {
        require(body[index++] == ',')
        skipWs()
        require(index < body.length)
      }
    }
    require(fields.size == 2)
    val origin = fields["origin"] ?: throw IllegalArgumentException("missing_origin")
    val token = fields["token"] ?: throw IllegalArgumentException("missing_token")
    require(PlaceVisitPolicy.validOrigin(origin) && PlaceVisitSync.validToken(token))
    return Credential(origin, token)
  }

  private fun decode(bytes: ByteArray): Credential {
    val plaintext = activeBackend.decrypt(bytes)
    return parseCredentialJson(String(plaintext, Charsets.UTF_8))
  }

  fun save(context: Context, origin: String, token: String) = save(context.noBackupFilesDir, origin, token)

  internal fun save(dir: File, origin: String, token: String) {
    val backend = activeBackend
    val bytes = encode(origin, token)
    val raw = rawFile(dir)
    backend.writeAtomic(raw, bytes)
    synchronized(cacheLock) {
      cached = if (raw.exists()) {
        Cached(raw.absolutePath, raw.lastModified(), raw.length(), Credential(origin, token), backend)
      } else null
    }
  }

  /** Encrypts and writes the replacement credential to a staging file without touching active state. */
  internal fun stage(context: Context, origin: String, token: String) =
    stage(context.noBackupFilesDir, origin, token)

  internal fun stage(dir: File, origin: String, token: String) {
    val staged = stagedFile(dir)
    try {
      val bytes = encode(origin, token)
      activeBackend.writeAtomic(staged, bytes)
    } catch (e: Exception) {
      runCatching { activeBackend.deleteAtomic(staged) }
      throw e
    }
  }

  /** Atomically replaces the active credential file from a previously staged credential. */
  internal fun promoteStaged(context: Context, expectedOrigin: String, expectedToken: String) =
    promoteStaged(context.noBackupFilesDir, expectedOrigin, expectedToken)

  internal fun promoteStaged(dir: File, expectedOrigin: String, expectedToken: String) {
    val backend = activeBackend
    val staged = stagedFile(dir)
    val bytes = backend.readAtomicIfExists(staged) ?: throw IllegalStateException("missing_staged_credential")
    val credential = decode(bytes)
    require(credential.origin == expectedOrigin && credential.token == expectedToken)
    val raw = rawFile(dir)
    backend.writeAtomic(raw, bytes)
    synchronized(cacheLock) {
      cached = if (raw.exists()) {
        Cached(raw.absolutePath, raw.lastModified(), raw.length(), credential, backend)
      } else null
    }
    runCatching { backend.deleteAtomic(staged) }
  }

  internal fun discardStaged(context: Context) = discardStaged(context.noBackupFilesDir)

  internal fun discardStaged(dir: File) {
    runCatching { activeBackend.deleteAtomic(stagedFile(dir)) }
  }

  fun read(context: Context): CredentialReadResult = try {
    read(context.noBackupFilesDir)
  } catch (e: Exception) {
    synchronized(cacheLock) { cached = null }
    CredentialReadResult.Unavailable(e)
  }

  internal fun read(dir: File): CredentialReadResult {
    return try {
      val backend = activeBackend
      val raw = rawFile(dir)
      val path = raw.absolutePath
      val mtime = raw.lastModified()
      val length = raw.length()
      synchronized(cacheLock) {
        val hit = cached
        if (hit != null && hit.backend === backend && length > 0L && hit.path == path && hit.mtime == mtime && hit.length == length) {
          return CredentialReadResult.Present(hit.credential)
        }
      }
      val bytes = backend.readAtomicIfExists(raw)
      if (bytes == null) {
        synchronized(cacheLock) { cached = null }
        return CredentialReadResult.Absent
      }
      val credential = decode(bytes)
      synchronized(cacheLock) {
        cached = if (raw.exists()) Cached(path, raw.lastModified(), raw.length(), credential, backend) else null
      }
      CredentialReadResult.Present(credential)
    } catch (e: Exception) {
      synchronized(cacheLock) { cached = null }
      CredentialReadResult.Unavailable(e)
    }
  }

  fun load(context: Context): Credential? = (read(context) as? CredentialReadResult.Present)?.credential

  fun hasCredentials(context: Context): Boolean = read(context) is CredentialReadResult.Present

  fun clear(context: Context) = clear(context.noBackupFilesDir)

  internal fun clear(dir: File) {
    synchronized(cacheLock) { cached = null }
    activeBackend.deleteAtomic(rawFile(dir))
    runCatching { activeBackend.deleteAtomic(stagedFile(dir)) }
  }
}
