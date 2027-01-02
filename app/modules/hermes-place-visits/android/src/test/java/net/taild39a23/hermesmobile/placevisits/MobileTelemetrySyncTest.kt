package net.taild39a23.hermesmobile.placevisits

import org.junit.Assert.*
import org.junit.Test

class MobileTelemetrySyncTest {
  @Test fun validatesCapabilityPayloadStrictly() {
    assertTrue(MobileTelemetrySync.validCapability("""{"mobileTelemetry":true}"""))
    assertFalse(MobileTelemetrySync.validCapability("""{"mobileTelemetry":false}"""))
    assertFalse(MobileTelemetrySync.validCapability("""{"ok":true}"""))
    assertFalse(MobileTelemetrySync.validCapability("not json"))
  }
}
