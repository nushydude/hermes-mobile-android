package net.taild39a23.hermesmobile.placevisits

import org.junit.Assert.*
import org.junit.Test

class PlaceVisitPolicyTest {
  @Test fun originIsExactTlsTailscaleDnsOrigin() {
    assertTrue(PlaceVisitPolicy.validOrigin("https://dashboard.example.ts.net:8444"))
    for (origin in listOf("http://dashboard.example.ts.net", "https://example.ts.net/", "https://example.ts.net?x=1", "https://u@example.ts.net", "https://example.ts.net.evil.com", "https://example.ts.net:0", "https://example.ts.net:443#x", "https://EXAMPLE.ts.net")) {
      assertFalse(origin, PlaceVisitPolicy.validOrigin(origin))
    }
  }
  @Test fun namesAndCodesAreBounded() {
    assertTrue(PlaceVisitPolicy.validName("Work"))
    assertFalse(PlaceVisitPolicy.validName(" Work"))
    assertFalse(PlaceVisitPolicy.validName("x\ny"))
    assertFalse(PlaceVisitPolicy.validName("x".repeat(41)))
    assertTrue(PlaceVisitPolicy.validCode("pvc1_" + "A".repeat(43)))
    assertFalse(PlaceVisitPolicy.validCode("pvc1_" + "A".repeat(42) + "B"))
    assertFalse(PlaceVisitPolicy.validCode("pvc1_short"))
  }
  @Test fun floorsEpochToFiveMinutes() {
    assertEquals(300_000L, PlaceVisitPolicy.bucket(599_999L))
    assertEquals(-300_000L, PlaceVisitPolicy.bucket(-1L))
  }
  @Test fun resetGapRevisionStartsAtOneAndSubsequentRevisionsIncrement() {
    assertEquals(1, PlaceVisitPolicy.nextGapRevision(""))
    assertEquals(1, PlaceVisitPolicy.nextGapRevision("invalid"))
    assertEquals(2, PlaceVisitPolicy.nextGapRevision("1"))
  }
  @Test fun wireHorizonUsesBucketedRecordTimeWithTransitMargin() {
    val now = 1_800_000_123_456L
    val edge = PlaceVisitPolicy.bucket(now - 7L * 86_400_000)
    assertTrue(PlaceVisitPolicy.wireExpired("visit", "open", edge, null, false, now))
    assertFalse(PlaceVisitPolicy.wireExpired("visit", "open", edge + 300_000, null, false, now))
    assertFalse(PlaceVisitPolicy.wireExpired("visit", "complete", edge, edge + 300_000, false, now))
    assertFalse(PlaceVisitPolicy.wireExpired("visit", "unknown_end", edge, null, true, now))
    assertTrue(PlaceVisitPolicy.wireExpired("gap", "", edge, edge, false, now))
  }
  @Test fun fenceHandleIdentityChangesWithGeneration() {
    assertNotEquals(PlaceVisitPolicy.fenceIdentity(1), PlaceVisitPolicy.fenceIdentity(2))
    assertEquals(PlaceVisitPolicy.fenceIdentity(1), PlaceVisitPolicy.fenceIdentity(1))
  }
}
