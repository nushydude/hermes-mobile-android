package net.taild39a23.hermesmobile.sharing

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicBoolean

class ShareQuotaTest {
  @Test fun retainedAndStagedFilesShareLimitAndDiscardRestoresCapacity() {
    val dir = kotlin.io.path.createTempDirectory("share-quota-").toFile()
    try {
      val saved = File(dir, "saved.bin").apply { writeBytes(ByteArray(6)) }
      val part = File(dir, "new.part")
      val quota = ShareQuota(dir, 10, 2) { 100 }
      val active = AtomicBoolean(true)
      FileOutputStream(part).use { out ->
        quota.write(part, out, ByteArray(2), 2, active)
        quota.write(part, out, ByteArray(2), 2, active)
        try { quota.write(part, out, ByteArray(1), 1, active); fail("Expected quota failure") } catch (_: ShareStorageFull) {}
        assertTrue(saved.delete())
        quota.finish(listOf(part))
        quota.write(part, out, ByteArray(1), 1, active)
      }
      assertEquals(5L, part.length())
    } finally { dir.deleteRecursively() }
  }

  @Test fun freeSpaceIsRecheckedAndCancellationPreventsLateWrites() {
    val dir = kotlin.io.path.createTempDirectory("share-quota-").toFile()
    try {
      var free = 10L
      val quota = ShareQuota(dir, 100, 4) { free }
      val active = AtomicBoolean(true)
      val part = File(dir, "late.part")
      quota.pin(listOf(part))
      quota.open(active) { FileOutputStream(part) }.use { out ->
        quota.write(part, out, ByteArray(2), 2, active)
        free = 4
        try { quota.write(part, out, ByteArray(1), 1, active); fail("Expected low storage") } catch (_: ShareStorageFull) {}
        active.set(false)
        quota.cleanup(listOf(part))
        assertTrue(part.exists())
        try { quota.write(part, out, ByteArray(1), 1, active); fail("Expected cancellation") } catch (_: IllegalStateException) {}
      }
      quota.finish(listOf(part))
      assertFalse(part.exists())
    } finally { dir.deleteRecursively() }
  }

  @Test fun bytesThatAreWrittenLeaveTheFreeSpaceOnlyOnce() {
    val dir = kotlin.io.path.createTempDirectory("share-quota-").toFile()
    try {
      val part = File(dir, "large.part")
      val quota = ShareQuota(dir, 1000, 40) { 100 - part.length() }
      val active = AtomicBoolean(true)
      FileOutputStream(part).use { out ->
        repeat(6) { quota.write(part, out, ByteArray(10), 10, active) }
        try { quota.write(part, out, ByteArray(1), 1, active); fail("Expected low storage") } catch (_: ShareStorageFull) {}
      }
      assertEquals(60L, part.length())
    } finally { dir.deleteRecursively() }
  }

  @Test fun blockedOutputDoesNotBlockTimeoutCleanup() {
    val dir = kotlin.io.path.createTempDirectory("share-quota-").toFile()
    val release = java.util.concurrent.CountDownLatch(1)
    val entered = java.util.concurrent.CountDownLatch(1)
    val part = File(dir, "blocked.part")
    val quota = ShareQuota(dir, 10, 0) { 100 }
    try {
      val start = System.nanoTime()
      try {
        BoundedWork(1).run(200, task = { active ->
          quota.pin(listOf(part))
          try {
            val out = object : java.io.OutputStream() {
              override fun write(value: Int) {}
              override fun write(bytes: ByteArray, offset: Int, length: Int) {
                entered.countDown()
                while (release.count > 0) try { release.await() } catch (_: InterruptedException) {}
              }
            }
            quota.write(part, out, ByteArray(4), 4, active)
          } finally { quota.finish(listOf(part)) }
        }, cleanup = { quota.cleanup(listOf(part)) })
        fail("Expected timeout")
      } catch (_: ShareWorkTimeout) {}
      assertEquals(0L, entered.count)
      assertTrue(java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start) < 2000)
      FileOutputStream(File(dir, "next.part")).use { out ->
        try { quota.write(File(dir, "next.part"), out, ByteArray(7), 7, AtomicBoolean(true)); fail("Expected reservation") }
        catch (_: ShareStorageFull) {}
      }
    } finally { release.countDown(); dir.deleteRecursively() }
  }

  @Test fun timedOutWorkerKeepsItsStagingBytesAccountedUntilItFinishes() {
    val dir = kotlin.io.path.createTempDirectory("share-quota-").toFile()
    val release = java.util.concurrent.CountDownLatch(1)
    val closed = java.util.concurrent.CountDownLatch(1)
    val cleaned = java.util.concurrent.CountDownLatch(1)
    val part = File(dir, "stalled.part")
    val quota = ShareQuota(dir, 10, 0) { 100 }
    try {
      try {
        BoundedWork(1).run(200, task = { active ->
          quota.pin(listOf(part))
          try {
            quota.open(active) { FileOutputStream(part) }.use { out ->
              quota.write(part, out, ByteArray(9), 9, active)
              while (release.count > 0) try { release.await() } catch (_: InterruptedException) {}
            }
          } finally { quota.finish(listOf(part)); closed.countDown() }
        }, cleanup = { quota.cleanup(listOf(part)); cleaned.countDown() })
        fail("Expected timeout")
      } catch (_: ShareWorkTimeout) {}
      assertTrue(cleaned.await(3, java.util.concurrent.TimeUnit.SECONDS))
      assertTrue(part.exists())
      val next = File(dir, "next.part")
      FileOutputStream(next).use { out ->
        try { quota.write(next, out, ByteArray(2), 2, AtomicBoolean(true)); fail("Expected quota failure") }
        catch (_: ShareStorageFull) {}
      }
      release.countDown()
      assertTrue(closed.await(3, java.util.concurrent.TimeUnit.SECONDS))
      assertFalse(part.exists())
    } finally { release.countDown(); dir.deleteRecursively() }
  }

  @Test fun abandonedFilesAreCountedAfterQuotaIsRecreated() {
    val dir = kotlin.io.path.createTempDirectory("share-quota-").toFile()
    try {
      File(dir, "abandoned.part").writeBytes(ByteArray(9))
      val quota = ShareQuota(dir, 10, 0) { 100 }
      val next = File(dir, "new.part")
      FileOutputStream(next).use { out ->
        try { quota.write(next, out, ByteArray(2), 2, AtomicBoolean(true)); fail("Expected quota failure") } catch (_: ShareStorageFull) {}
      }
    } finally { dir.deleteRecursively() }
  }
}
