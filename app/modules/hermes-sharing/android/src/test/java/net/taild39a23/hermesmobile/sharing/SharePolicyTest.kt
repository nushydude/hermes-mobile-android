package net.taild39a23.hermesmobile.sharing

import org.junit.Assert.*
import org.junit.Test

class SharePolicyTest {
  @Test fun rejectsPathsAndNonCanonicalIds() {
    assertTrue(SharePolicy.validId("01234567-89ab-4def-8123-456789abcdef"))
    assertFalse(SharePolicy.validId("../../secret"))
    assertFalse(SharePolicy.validId("1-1-1-1-1"))
    assertTrue(SharePolicy.contentUri("content"))
    assertFalse(SharePolicy.contentUri("file"))
    assertFalse(SharePolicy.contentUri("https"))
  }

  @Test fun verifiesResolverAndAdvertisedMimeWithoutAllowingOtherFiles() {
    assertEquals("image/png", SharePolicy.mime("image/png", "image/*"))
    assertEquals("image/heic", SharePolicy.mime("IMAGE/HEIC", "image/heic"))
    assertNull(SharePolicy.mime("application/pdf", "image/*"))
    assertNull(SharePolicy.mime("image/png", "image/jpeg"))
    assertNull(SharePolicy.mime(null, "image/*"))
    assertNull(SharePolicy.mime("image/png", "text/plain"))
  }

  @Test fun aDocumentIsAPdfOrTextAndNeverAPicture() {
    assertEquals(PDF, SharePolicy.documentMime("application/pdf", "application/pdf"))
    assertEquals(PDF, SharePolicy.documentMime("application/octet-stream", "application/pdf"))
    assertEquals(PLAIN_TEXT, SharePolicy.documentMime(null, "text/*"))
    assertEquals(PLAIN_TEXT, SharePolicy.documentMime("Text/CSV; charset=utf-8", "text/csv"))
    assertEquals(PLAIN_TEXT, SharePolicy.documentMime("application/json", "application/json"))
    assertNull(SharePolicy.documentMime("image/png", "text/plain"))
    assertNull(SharePolicy.documentMime("video/mp4", "application/pdf"))
    assertNull(SharePolicy.documentMime("application/octet-stream", null))
  }

  @Test fun checksTheContentOfADocument() {
    assertTrue(SharePolicy.pdfHeaderMatches("junk\n%PDF-1.7".toByteArray()))
    assertFalse(SharePolicy.pdfHeaderMatches("PK".toByteArray()))
    fun isText(bytes: ByteArray) = SharePolicy.partIsText(bytes, bytes, bytes.size)
    assertTrue(isText("Zürich\n".toByteArray()))
    assertFalse(isText(byteArrayOf(0x50, 0x4b, 0, 0)))
    assertTrue(isText("\uFEFFZürich".toByteArray(Charsets.UTF_16LE)))
    assertTrue(isText("\uFEFFZürich".toByteArray(Charsets.UTF_16BE)))
    // Only what was read counts, and not the rest of the buffer.
    assertTrue(SharePolicy.partIsText("ab".toByteArray(), byteArrayOf(0x61, 0x62, 0), 2))
  }

  @Test fun showsTheStartOfAText() {
    assertEquals("Zürich", SharePolicy.excerpt("\uFEFFZürich".toByteArray(Charsets.UTF_16LE)))
    assertEquals("a b\nc", SharePolicy.excerpt("\uFEFF a\t\u0007b\nc ".toByteArray()))
    // The last character came only in part.
    assertEquals("Z", SharePolicy.excerpt("Zü".toByteArray().copyOf(2)))
    assertEquals(300, SharePolicy.excerpt("x".repeat(1024).toByteArray()).length)
  }

  @Test fun keepsTheEndingOfALongName() {
    assertEquals("a_b_c.pdf", SharePolicy.fileName(" a/b\\c.pdf "))
    assertEquals("x".repeat(116) + ".pdf", SharePolicy.fileName("x".repeat(200) + ".pdf"))
    assertEquals("x".repeat(120), SharePolicy.fileName("x".repeat(200)))
    assertNull(SharePolicy.fileName("  "))
    assertNull(SharePolicy.fileName(null))
  }

  @Test fun rejectsWrongBinaryTypesAndAcceptsSupportedImageSignatures() {
    fun ascii(value: String) = value.toByteArray(Charsets.US_ASCII)
    val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    assertTrue(SharePolicy.imageHeaderMatches("image/png", png))
    assertTrue(SharePolicy.imageHeaderMatches("image/jpeg", byteArrayOf(0xff.toByte(),0xd8.toByte(),0xff.toByte())))
    assertTrue(SharePolicy.imageHeaderMatches("image/gif", ascii("GIF89a")))
    assertTrue(SharePolicy.imageHeaderMatches("image/webp", ascii("RIFF0000WEBP")))
    assertTrue(SharePolicy.imageHeaderMatches("image/heic", ascii("0000ftypheic0000")))
    assertTrue(SharePolicy.imageHeaderMatches("image/heif", ascii("0000ftypmif10000")))
    assertFalse(SharePolicy.imageHeaderMatches("image/png", ascii("%PDF-1.7")))
    assertFalse(SharePolicy.imageHeaderMatches("image/jpeg", png))
    assertFalse(SharePolicy.imageHeaderMatches("image/heic", ascii("0000ftypavif0000")))
    assertFalse(SharePolicy.imageHeaderMatches("image/png", byteArrayOf()))
  }
}
