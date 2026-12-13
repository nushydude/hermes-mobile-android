package net.taild39a23.hermesmobile.placevisits

import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.security.KeyStoreException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class PlaceVisitRecoveryTest {
  private lateinit var tempDir: File
  private val originA = "https://alpha.example.ts.net"
  private val originB = "https://beta.example.ts.net"
  private val tokenA = "pv1_" + "a".repeat(42) + "A"
  private val tokenB = "pv1_" + "b".repeat(42) + "A"
  private val codeB = "pvc1_" + "c".repeat(42) + "A"
  private val credA = CredentialStore.Credential(originA, tokenA)
  private val credB = CredentialStore.Credential(originB, tokenB)

  private class TestCredentialBackend : CredentialBackend {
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

  private class InMemoryAutomaticStorage : AutomaticReadingStorage {
    val meta = mutableMapOf<String, String>()
    val readings = mutableListOf<Triple<String, Long, String>>()

    override fun <T> transaction(block: (AutomaticReadingStorage.Tx) -> T): T {
      val metaSnapshot = meta.toMutableMap()
      val readingsSnapshot = readings.toMutableList()
      val tx = object : AutomaticReadingStorage.Tx {
        override fun get(key: String, fallback: String): String = meta[key] ?: fallback
        override fun put(key: String, value: Any) { meta[key] = value.toString() }
        override fun readingCount(): Int = readings.size
        override fun hasReadingAt(captured: Long): Boolean = readings.any { it.second == captured }
        override fun insertReading(id: String, captured: Long, payload: String) {
          readings.add(Triple(id, captured, payload))
        }
        override fun deleteReadingsBefore(cutoff: Long): Int {
          val before = readings.size
          readings.removeAll { it.second < cutoff }
          return before - readings.size
        }
        override fun trimExcessReadings(keepNewest: Int): Int {
          if (readings.size <= keepNewest) return 0
          val sorted = readings.sortedByDescending { it.second }
          val kept = sorted.take(keepNewest).toMutableList()
          val removed = readings.size - kept.size
          readings.clear()
          readings.addAll(kept)
          return removed
        }
        override fun fetchBatch(limit: Int): List<Pair<String, String>> =
          readings.sortedBy { it.second }.take(limit).map { it.first to it.third }
        override fun deleteReading(id: String) {
          readings.removeAll { it.first == id }
        }
        override fun deleteAllReadings() {
          readings.clear()
        }
      }
      return try {
        block(tx)
      } catch (t: Throwable) {
        meta.clear(); meta.putAll(metaSnapshot)
        readings.clear(); readings.addAll(readingsSnapshot)
        throw t
      }
    }
  }

  private class Harness(
    private val dir: File,
    val automaticStore: AutomaticReadingStore,
  ) : EnrollmentStores {
    var placeVisitGeneration: Long = 1L
    var savedPlaces = mutableListOf("Work")
    var outboxCount = 2
    var legacyOwnerTag: String = ""
    var revoked = false
    var failResetVisits: Boolean = false

    override fun readCredential(): CredentialReadResult = CredentialStore.read(dir)
    override fun stageCredential(origin: String, token: String) = CredentialStore.stage(dir, origin, token)
    override fun promoteStagedCredential(origin: String, token: String) = CredentialStore.promoteStaged(dir, origin, token)
    override fun discardStagedCredential() = CredentialStore.discardStaged(dir)
    override fun clearCredential() = CredentialStore.clear(dir)
    override fun bindLegacyVisitOwner(ownerKey: String) {
      if (legacyOwnerTag.isEmpty()) legacyOwnerTag = ownerKey
    }
    override fun resetPlaceVisits(credential: CredentialStore.Credential): Long {
      if (failResetVisits) throw IOException("simulated sqlite failure")
      placeVisitGeneration += 1
      savedPlaces.clear()
      outboxCount = 0
      legacyOwnerTag = CredentialStore.fingerprint(credential)
      revoked = false
      return placeVisitGeneration
    }
    override fun revokePlaceVisits(): Long {
      placeVisitGeneration += 1
      revoked = true
      return placeVisitGeneration
    }
    override fun pendingVisitBatchGeneration(): Long? = if (outboxCount > 0) placeVisitGeneration else null
    override fun activeAutomaticGeneration(): Long? = automaticStore.activeGenerationForCleanup()
    override fun reconcileAutomatic() {
      automaticStore.status()
    }
  }

  private lateinit var backend: TestCredentialBackend

  @Before fun setUp() {
    tempDir = Files.createTempDirectory("place-visits-recovery-test").toFile()
    backend = TestCredentialBackend()
    CredentialStore.setBackendForTest(backend)
  }

  @After fun tearDown() {
    CredentialStore.setBackendForTest(null)
    tempDir.deleteRecursively()
  }

  @Test fun saveFailureAfterValidRedemptionPreservesOldCredentialAndLocalData() {
    CredentialStore.save(tempDir, originA, tokenA)
    val autoStorage = InMemoryAutomaticStorage()
    var now = 1_700_000_000_000L
    val autoStore = AutomaticReadingStore({ CredentialStore.read(tempDir) }, autoStorage) { now }
    val autoGen = autoStore.enable(credA)
    autoStore.addReadings(autoGen, listOf(ReadingInput(now + 1_000, -33.8, 151.2, 20f)))
    val harness = Harness(tempDir, autoStore)

    // Inject Keystore/IO write failure during stage after HTTP /redeem succeeded.
    backend.failWrite = { file -> if (file.name.endsWith(".staged")) IOException("disk full") else null }

    val error = assertThrows(IllegalStateException::class.java) {
      PlaceVisitSync.pairWithStores(originB, codeB, harness) { _, _, _ ->
        PlaceVisitSync.Response(200, """{"token":"$tokenB"}""")
      }
    }
    assertEquals("pairing_commit_failed", error.message)

    // Old credential, places, outbox, and automatic readings + consent remain intact.
    assertEquals(CredentialReadResult.Present(credA), CredentialStore.read(tempDir))
    assertEquals(listOf("Work"), harness.savedPlaces)
    assertEquals(2, harness.outboxCount)
    assertEquals(true, autoStore.status()["enabled"])
    assertEquals(1, autoStore.status()["pendingCount"])
    assertFalse(File(tempDir, "place-visits-credential-v1.staged").exists())

    // Also verify failure during promoteStaged leaves credA and local data intact.
    backend.failWrite = { file -> if (file.name == "place-visits-credential-v1") KeyStoreException("locked") else null }
    val promoteErr = assertThrows(IllegalStateException::class.java) {
      PlaceVisitSync.pairWithStores(originB, codeB, harness) { _, _, _ ->
        PlaceVisitSync.Response(200, """{"token":"$tokenB"}""")
      }
    }
    assertEquals("pairing_commit_failed", promoteErr.message)
    assertEquals(CredentialReadResult.Present(credA), CredentialStore.read(tempDir))
    assertEquals(listOf("Work"), harness.savedPlaces)
    assertEquals(2, harness.outboxCount)
    assertEquals(true, autoStore.status()["enabled"])
    assertEquals(1, autoStore.status()["pendingCount"])
    assertFalse(File(tempDir, "place-visits-credential-v1.staged").exists())
  }

  @Test fun transientReadFailureOnColdCacheFailsClosedAndRecoversWithoutLosingConsentOrReadings() {
    assertEquals(CredentialReadResult.Absent, CredentialStore.read(tempDir))
    CredentialStore.save(tempDir, originA, tokenA)
    val autoStorage = InMemoryAutomaticStorage()
    var now = 1_700_000_000_000L
    val autoStore = AutomaticReadingStore({ CredentialStore.read(tempDir) }, autoStorage) { now }
    val autoGen = autoStore.enable(credA)
    autoStore.captureResult(autoGen, true)
    autoStore.addReadings(
      autoGen,
      listOf(
        ReadingInput(now + 1_000, -33.8, 151.2, 20f),
        ReadingInput(now + 2_000, -33.81, 151.21, 25f),
      ),
    )
    assertEquals(2, autoStore.status()["pendingCount"])

    // Simulate cold cache + transient Keystore decrypt error.
    CredentialStore.setBackendForTest(backend)
    backend.failDecrypt = { KeyStoreException("transient keystore lock") }
    val readResult = CredentialStore.read(tempDir)
    assertTrue(readResult is CredentialReadResult.Unavailable)

    // AutomaticReadingStore must fail closed without disabling consent, advancing generation, or deleting readings.
    assertNull(autoStore.generation())
    assertEquals(AutomaticBatchResult.Unavailable, autoStore.batchResult(autoGen))
    assertNull(autoStore.batch(autoGen))
    assertFalse(autoStore.captureFailed(autoGen))
    autoStore.addReadings(autoGen, listOf(ReadingInput(now + 3_000, -33.82, 151.22, 15f)))

    val statusDuringOutage = autoStore.status()
    assertEquals(true, statusDuringOutage["enabled"])
    assertEquals(2, statusDuringOutage["pendingCount"])
    assertNull(statusDuringOutage["reason"])

    // Scoped revocation must also refuse while credential identity is uncertain.
    val harness = Harness(tempDir, autoStore)
    assertFalse(PlaceVisitSync.revokeCredentialWithStores(harness, credA, autoGen) != null)
    assertEquals(2, autoStore.status()["pendingCount"])

    // Keystore recovers: consent, original generation, and queued readings are still intact and uploadable.
    backend.failDecrypt = null
    assertEquals(CredentialReadResult.Present(credA), CredentialStore.read(tempDir))
    assertEquals(autoGen, autoStore.generation())
    val ready = autoStore.batchResult(autoGen) as AutomaticBatchResult.Ready
    assertEquals(credA, ready.batch.credential)
    assertEquals(2, ready.batch.readings.size)
    autoStore.acknowledge(ready.batch)
    assertEquals(0, autoStore.status()["pendingCount"])
  }

  @Test fun confirmedAbsentAndSuccessfulReplacementFenceAndCleanOldData() {
    CredentialStore.save(tempDir, originA, tokenA)
    val autoStorage = InMemoryAutomaticStorage()
    var now = 1_700_000_000_000L
    val autoStore = AutomaticReadingStore({ CredentialStore.read(tempDir) }, autoStorage) { now }
    val oldAutoGen = autoStore.enable(credA)
    autoStore.addReadings(oldAutoGen, listOf(ReadingInput(now + 1_000, -33.8, 151.2, 20f)))
    val harness = Harness(tempDir, autoStore)
    val oldTicket = PlaceVisitSync.enrollmentTicket()
    val oldVisitBatchGen = harness.placeVisitGeneration

    // Successful replacement with credB wipes old places/visits/outbox and old v2 readings.
    val newGen = PlaceVisitSync.pairWithStores(originB, codeB, harness) { _, _, _ ->
      PlaceVisitSync.Response(200, """{"token":"$tokenB"}""")
    }
    assertEquals(2L, newGen)
    assertEquals(CredentialReadResult.Present(credB), CredentialStore.read(tempDir))
    assertTrue(harness.savedPlaces.isEmpty())
    assertEquals(0, harness.outboxCount)
    assertEquals(false, autoStore.status()["enabled"])
    assertEquals("automatic_pair_again", autoStore.status()["reason"])
    assertEquals(0, autoStore.status()["pendingCount"])

    // Stale 401 revocation from credA cannot revoke replacement credB.
    assertNull(
      PlaceVisitSync.revokeCredentialWithStores(
        stores = harness,
        credential = credA,
        automaticGeneration = oldAutoGen,
        enrollmentTicket = oldTicket,
        visitBatchGeneration = oldVisitBatchGen,
      ),
    )
    assertEquals(CredentialReadResult.Present(credB), CredentialStore.read(tempDir))
    assertFalse(harness.revoked)

    // Confirmed Absent (e.g. credential file deleted) fences & clears active automatic readings.
    val newAutoGen = autoStore.enable(credB)
    autoStore.addReadings(newAutoGen, listOf(ReadingInput(now + 5_000, -33.9, 151.3, 15f)))
    CredentialStore.clear(tempDir)
    assertEquals(CredentialReadResult.Absent, CredentialStore.read(tempDir))
    assertEquals(AutomaticBatchResult.Stale, autoStore.batchResult(newAutoGen))
    assertEquals(false, autoStore.status()["enabled"])
    assertEquals("automatic_pair_again", autoStore.status()["reason"])
    assertEquals(0, autoStore.status()["pendingCount"])
  }

  @Test fun oldGenerationReadingsCannotBeUploadedAfterPartialCrashDuringReplacement() {
    CredentialStore.save(tempDir, originA, tokenA)
    val autoStorage = InMemoryAutomaticStorage()
    var now = 1_700_000_000_000L
    val autoStore = AutomaticReadingStore({ CredentialStore.read(tempDir) }, autoStorage) { now }
    val oldAutoGen = autoStore.enable(credA)
    autoStore.addReadings(oldAutoGen, listOf(ReadingInput(now + 1_000, -33.8, 151.2, 20f)))
    val harness = Harness(tempDir, autoStore)
    harness.failResetVisits = true

    // Simulate crash/failure right after credential promotion, before SQLite wipe completes.
    val err = assertThrows(IllegalStateException::class.java) {
      PlaceVisitSync.pairWithStores(originB, codeB, harness) { _, _, _ ->
        PlaceVisitSync.Response(200, """{"token":"$tokenB"}""")
      }
    }
    assertEquals("pairing_commit_failed", err.message)

    // New credential is committed; old v2 readings are immediately fenced & inaccessible to new enrollment.
    assertEquals(CredentialReadResult.Present(credB), CredentialStore.read(tempDir))
    assertEquals(AutomaticBatchResult.Stale, autoStore.batchResult(oldAutoGen))
    assertNull(autoStore.batch(oldAutoGen))
    assertEquals(false, autoStore.status()["enabled"])
    assertEquals(0, autoStore.status()["pendingCount"])
  }

  @Test fun credentialJsonParserAcceptsLegacySlashEscapingAndRejectsInvalidPayloads() {
    val parsed = CredentialStore.parseCredentialJson("""{"token":"$tokenA","origin":"https:\/\/alpha.example.ts.net"}""")
    assertEquals(credA, parsed)
    assertThrows(IllegalArgumentException::class.java) {
      CredentialStore.parseCredentialJson("""{"origin":"$originA","token":"$tokenA","extra":"x"}""")
    }
  }
}
