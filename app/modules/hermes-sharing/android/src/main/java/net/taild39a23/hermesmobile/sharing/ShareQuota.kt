package net.taild39a23.hermesmobile.sharing

import java.io.File
import java.io.OutputStream
import java.util.concurrent.atomic.AtomicBoolean

internal class ShareStorageFull : Exception()

/** Reservations remain charged until the provider closes all staging files. */
internal class ShareQuota(
  private val directory: File,
  private val maxBytes: Long,
  private val reserveBytes: Long,
  private val usableBytes: () -> Long = { directory.usableSpace }
) {
  private val lock = Any()
  private val pinned = mutableSetOf<File>()
  private val pendingCleanup = mutableSetOf<File>()
  private val reservations = mutableMapOf<File, Long>()
  private var cachedSizes: Map<File, Long>? = null
  private var version = 0L

  private fun scanDirectory(): Map<File, Long> =
    (directory.listFiles() ?: throw IllegalStateException("Could not inspect share inbox"))
      .filter { it.isFile }.associateWith { it.length() }

  fun write(file: File, output: OutputStream, data: ByteArray, count: Int, active: AtomicBoolean) {
    var forceScan = false
    while (true) {
      val (before, existingSizes) = synchronized(lock) { version to cachedSizes }
      val scanned = if (forceScan || existingSizes == null) scanDirectory() else existingSizes
      val free = usableBytes()
      var retryWithScan = false
      val reserved = synchronized(lock) {
        check(active.get()) { "Share reading was cancelled" }
        if (before != version) false else {
          if (forceScan || cachedSizes == null) cachedSizes = scanned
          // A reserved byte may already be visible in the file length; count it once.
          var used = 0L
          var notYetVisible = 0L
          for (item in scanned.keys + reservations.keys) {
            val size = scanned[item] ?: 0L
            val reservation = reservations[item] ?: 0L
            val charge = maxOf(size, reservation)
            used = if (used > Long.MAX_VALUE - charge) Long.MAX_VALUE else used + charge
            val pending = maxOf(0L, reservation - size)
            notYetVisible = if (notYetVisible > Long.MAX_VALUE - pending) Long.MAX_VALUE else notYetVisible + pending
          }
          val overQuota = used > maxBytes || count.toLong() > maxBytes - used
          val lowDisk = free < reserveBytes ||
            notYetVisible > free - reserveBytes || count.toLong() > free - reserveBytes - notYetVisible
          // Sizes from an earlier scan miss bytes that were written since, and those also left the
          // free space. Look again before refusing, or they count twice.
          if ((overQuota || lowDisk) && !forceScan && existingSizes != null) {
            retryWithScan = true
            false
          } else if (overQuota || lowDisk) {
            throw ShareStorageFull()
          } else {
            reservations[file] = (reservations[file] ?: 0L) + count
            version++
            true
          }
        }
      }
      if (reserved) break
      if (retryWithScan) forceScan = true
    }
    // Never hold the accounting lock across disk I/O: timeout cleanup must remain prompt.
    output.write(data, 0, count)
  }

  fun pin(files: List<File>) = synchronized(lock) { pinned.addAll(files); version++; Unit }
  fun finish(files: List<File>) {
    val remove = synchronized(lock) {
      val result = files.filter { pendingCleanup.remove(it) }
      files.forEach { pinned.remove(it); reservations.remove(it) }
      cachedSizes = null
      version++
      result
    }
    remove.forEach { it.delete() }
  }
  fun cleanup(files: List<File>) {
    val remove = synchronized(lock) {
      cachedSizes = null
      files.filter { if (it in pinned) { pendingCleanup.add(it); false } else true }
    }
    remove.forEach { it.delete() }
  }
  fun <T> open(active: AtomicBoolean, action: () -> T): T {
    check(active.get()) { "Share reading was cancelled" }
    return action()
  }
}
