package net.taild39a23.hermesmobile.placevisits

import java.io.File
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Encrypts with a key in memory, because the Android Keystore exists only on a device. */
internal class TestCredentialBackend : CredentialBackend {
  private val key: SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
  var failEncrypt: (() -> Throwable)? = null
  var failDecrypt: (() -> Throwable)? = null
  var failWrite: ((File) -> Throwable?)? = null
  var failRead: ((File) -> Throwable?)? = null

  override fun encrypt(plaintext: ByteArray): ByteArray {
    failEncrypt?.invoke()?.let { throw it }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key)
    return cipher.iv + cipher.doFinal(plaintext)
  }

  override fun decrypt(ciphertext: ByteArray): ByteArray {
    failDecrypt?.invoke()?.let { throw it }
    require(ciphertext.size in 29..4096)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, ciphertext.copyOfRange(0, 12)))
    return cipher.doFinal(ciphertext.copyOfRange(12, ciphertext.size))
  }

  override fun writeAtomic(file: File, bytes: ByteArray) {
    failWrite?.invoke(file)?.let { throw it }
    file.parentFile?.mkdirs()
    val tmp = File(file.path + ".tmp")
    tmp.writeBytes(bytes)
    if (file.exists()) file.delete()
    check(tmp.renameTo(file)) { "rename failed" }
  }

  override fun readAtomicIfExists(file: File): ByteArray? {
    failRead?.invoke(file)?.let { throw it }
    return if (file.exists()) file.readBytes() else null
  }

  override fun deleteAtomic(file: File) {
    file.delete()
    File(file.path + ".tmp").delete()
  }
}
