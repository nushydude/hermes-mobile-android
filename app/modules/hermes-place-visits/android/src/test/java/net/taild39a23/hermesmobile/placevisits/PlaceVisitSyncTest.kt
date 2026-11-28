package net.taild39a23.hermesmobile.placevisits

import org.junit.Assert.*
import org.junit.Test

class PlaceVisitSyncTest {
  @Test fun tokenRequiresCanonical32ByteBase64Url() {
    assertTrue(PlaceVisitSync.validToken("pv1_" + "A".repeat(43)))
    assertFalse(PlaceVisitSync.validToken("pvc1_" + "A".repeat(43)))
    assertFalse(PlaceVisitSync.validToken("pv1_" + "A".repeat(42) + "B"))
    assertFalse(PlaceVisitSync.validToken("pv1_" + "A".repeat(42)))
  }

  @Test fun batchesEnforceCountAndUtf8ByteLimitIncludingEnvelope() {
    assertNull(PlaceVisitSync.payload(emptyList()))
    assertNotNull(PlaceVisitSync.payload(List(32) { "{}" }))
    assertNull(PlaceVisitSync.payload(List(33) { "{}" }))
    val overhead = "{\"records\":[]}".toByteArray().size
    assertNotNull(PlaceVisitSync.payload(listOf("a".repeat(16384 - overhead))))
    assertNull(PlaceVisitSync.payload(listOf("a".repeat(16385 - overhead))))
    assertNull(PlaceVisitSync.payload(listOf("é".repeat(8190))))
  }

  @Test fun schedulerAllowsOnlyOnePendingSuccessor() {
    assertTrue(PlaceVisitSync.needsSuccessor(emptyList()))
    assertTrue(PlaceVisitSync.needsSuccessor(listOf(androidx.work.WorkInfo.State.RUNNING)))
    assertFalse(PlaceVisitSync.needsSuccessor(listOf(androidx.work.WorkInfo.State.ENQUEUED)))
    assertFalse(PlaceVisitSync.needsSuccessor(listOf(androidx.work.WorkInfo.State.RUNNING, androidx.work.WorkInfo.State.BLOCKED)))
    assertTrue(PlaceVisitSync.needsSuccessor(listOf(androidx.work.WorkInfo.State.FAILED)))
  }

  @Test fun responseClassificationNeverRetriesRejectedOrRedirectedRequests() {
    assertEquals(PlaceVisitSync.Outcome.ACK, PlaceVisitSync.outcome(200, true))
    assertEquals(PlaceVisitSync.Outcome.REJECTED, PlaceVisitSync.outcome(200, false))
    assertEquals(PlaceVisitSync.Outcome.REJECTED, PlaceVisitSync.outcome(302, false))
    assertEquals(PlaceVisitSync.Outcome.REJECTED, PlaceVisitSync.outcome(400, false))
    assertEquals(PlaceVisitSync.Outcome.PAIR_AGAIN, PlaceVisitSync.outcome(401, false))
    assertEquals(PlaceVisitSync.Outcome.REJECTED, PlaceVisitSync.outcome(403, false))
    assertEquals(PlaceVisitSync.Outcome.RETRY, PlaceVisitSync.outcome(429, false))
    assertEquals(PlaceVisitSync.Outcome.RETRY, PlaceVisitSync.outcome(503, false))
  }
}
