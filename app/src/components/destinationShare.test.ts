import { describe, expect, it } from "vitest";
import {
  DEFAULT_DESTINATION_FORMAT,
  MAX_ADDRESS_LENGTH,
  MAX_MAP_URL_LENGTH,
  analyzeDestinationSource,
  buildDestinationShare,
  buildGoogleMapsSearchUrl,
  createShareLaunchGate,
  extractStructuredCandidates,
  isAllowedPublicMapUrl,
} from "./destinationShare";

describe("destinationShare validation and payload building", () => {
  it("uses map_link as the provisional default format", () => {
    expect(DEFAULT_DESTINATION_FORMAT).toBe("map_link");
  });

  it("builds a Google Maps search URL or exact address text from an address", () => {
    const address = "1600 Amphitheatre Pkwy, Mountain View, CA 94043";
    const asLink = buildDestinationShare(address, "map_link");
    expect(asLink).toEqual({
      ok: true,
      kind: "address",
      normalizedInput: address,
      supportsFormatToggle: true,
      effectiveFormat: "map_link",
      payload:
        "https://www.google.com/maps/search/?api=1&query=1600%20Amphitheatre%20Pkwy%2C%20Mountain%20View%2C%20CA%2094043",
      openInMapsUrl:
        "https://www.google.com/maps/search/?api=1&query=1600%20Amphitheatre%20Pkwy%2C%20Mountain%20View%2C%20CA%2094043",
    });

    const asText = buildDestinationShare(`  ${address}  `, "address_text");
    expect(asText).toEqual({
      ok: true,
      kind: "address",
      normalizedInput: address,
      supportsFormatToggle: true,
      effectiveFormat: "address_text",
      payload: address,
      openInMapsUrl: asLink.ok ? asLink.openInMapsUrl : "",
    });
  });

  it("encodes Unicode and punctuation safely without inventing coordinates or place IDs", () => {
    const unicodeAddress = "Café de Flore, 172 Bd Saint-Germain #4 & 5 (Paris) — 東京 / Ålesund";
    const built = buildDestinationShare(unicodeAddress, "map_link");
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.payload).toBe(buildGoogleMapsSearchUrl(unicodeAddress));
    expect(built.payload).toContain("Caf%C3%A9");
    expect(built.payload).toContain("%234%20%26%205");
    expect(built.payload).toContain("%E6%9D%B1%E4%BA%AC");
    expect(built.payload).toContain("%C3%85lesund");
    expect(built.payload).not.toContain("query_place_id");
    expect(decodeURIComponent(built.payload.split("query=")[1])).toBe(unicodeAddress);
  });

  it("joins multiline postal addresses cleanly for map links while preserving lines in address text", () => {
    const multiline = "Sydney Opera House\r\nBennelong Point\nSydney NSW 2000";
    const asLink = buildDestinationShare(multiline, "map_link");
    expect(asLink.ok).toBe(true);
    if (asLink.ok) {
      expect(decodeURIComponent(asLink.payload.split("query=")[1])).toBe(
        "Sydney Opera House, Bennelong Point, Sydney NSW 2000",
      );
    }
    const asText = buildDestinationShare(multiline, "address_text");
    expect(asText.ok).toBe(true);
    if (asText.ok) {
      expect(asText.payload).toBe("Sydney Opera House\nBennelong Point\nSydney NSW 2000");
    }
  });

  it("handles explicit coordinates in both formats and rejects out-of-range coordinates", () => {
    const valid = buildDestinationShare("-33.8568, 151.2153", "map_link");
    expect(valid).toEqual({
      ok: true,
      kind: "coordinates",
      normalizedInput: "-33.8568, 151.2153",
      supportsFormatToggle: true,
      effectiveFormat: "map_link",
      payload: "https://www.google.com/maps/search/?api=1&query=-33.8568%2C151.2153",
      openInMapsUrl: "https://www.google.com/maps/search/?api=1&query=-33.8568%2C151.2153",
    });

    const text = buildDestinationShare("+37.774900, -122.419400", "address_text");
    expect(text.ok).toBe(true);
    if (text.ok) {
      expect(text.kind).toBe("coordinates");
      expect(text.payload).toBe("37.774900, -122.419400");
    }

    const badLat = buildDestinationShare("91.0, 151.2");
    expect(badLat.ok).toBe(false);
    const badLng = buildDestinationShare("-33.85, 181.0");
    expect(badLng.ok).toBe(false);
  });

  it("shares valid public map links as-is and disables format toggling", () => {
    const urls = [
      "https://maps.app.goo.gl/AbCdEf123456",
      "https://www.google.com/maps/place/Sydney+Opera+House/@-33.8567844,151.2152967,17z",
      "https://maps.google.com/?q=-33.8568,151.2153",
      "https://goo.gl/maps/abc123",
      "https://maps.apple.com/?q=Cupertino",
      "https://waze.com/ul?ll=37.7749,-122.4194&navigate=yes",
      "https://www.openstreetmap.org/?mlat=-33.8568&mlon=151.2153",
    ];
    for (const url of urls) {
      expect(isAllowedPublicMapUrl(url)).toBe(true);
      const built = buildDestinationShare(` ${url} `, "address_text");
      expect(built).toEqual({
        ok: true,
        kind: "map_link",
        normalizedInput: url,
        supportsFormatToggle: false,
        effectiveFormat: "map_link",
        payload: url,
        openInMapsUrl: url,
      });
    }
  });

  it("rejects non-map URLs, non-HTTPS schemes, credentials, control characters, and mixed text+links", () => {
    const rejected = [
      "",
      "   \n\t  ",
      "http://maps.google.com/?q=Sydney",
      "https://example.com/maps?q=Sydney",
      "https://maps.google.com/",
      "https://www.google.com/maps",
      "https://www.google.com/search?q=Sydney",
      "https://my-host.ts.net/maps",
      "https://user:pass@maps.google.com/?q=Sydney",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "geo:0,0?q=Sydney",
      "https://maps.app.goo.gl/abc123 meet here at 6pm",
      "Meet here: https://maps.app.goo.gl/abc123",
      "123 Main St\u0000Sydney",
      "123 Main St\u202ESydney",
    ];
    for (const input of rejected) {
      expect(buildDestinationShare(input).ok).toBe(false);
    }
  });

  it("shows validation errors instead of truncating overly long inputs", () => {
    const overAddress = "a".repeat(MAX_ADDRESS_LENGTH + 1);
    const addressResult = buildDestinationShare(overAddress, "address_text");
    expect(addressResult.ok).toBe(false);

    const exactAddress = "a".repeat(MAX_ADDRESS_LENGTH);
    expect(buildDestinationShare(exactAddress, "address_text").ok).toBe(true);

    // 400 multibyte Unicode chars fit in 500 chars for address_text, but exceed 2048 when percent-encoded.
    const denseUnicode = "東".repeat(300);
    expect(buildDestinationShare(denseUnicode, "map_link").ok).toBe(false);
    const denseText = buildDestinationShare(denseUnicode, "address_text");
    expect(denseText.ok).toBe(true);
    if (denseText.ok) expect(denseText.payload).toBe(denseUnicode);

    const overUrl = `https://www.google.com/maps/search/?api=1&query=${"a".repeat(MAX_MAP_URL_LENGTH)}`;
    expect(buildDestinationShare(overUrl).ok).toBe(false);
  });
});

describe("destinationShare source analysis", () => {
  it("extracts a single public map link without surrounding chat commentary", () => {
    const msg =
      "Sure! The charger is right here: [Supercharger](https://maps.app.goo.gl/Tesla123). Let me know when you arrive!";
    const analysis = analyzeDestinationSource(msg, false);
    expect(analysis.mode).toBe("single_candidate");
    expect(analysis.initialText).toBe("https://maps.app.goo.gl/Tesla123");
    expect(analysis.candidates).toEqual([
      { kind: "map_link", value: "https://maps.app.goo.gl/Tesla123", label: "Supercharger" },
    ]);
  });

  it("does not double-count coordinates embedded inside a map link", () => {
    const msg =
      "Try https://www.google.com/maps/search/?api=1&query=-33.8568,151.2153 for parking.";
    const candidates = extractStructuredCandidates(msg);
    expect(candidates).toEqual([
      {
        kind: "map_link",
        value: "https://www.google.com/maps/search/?api=1&query=-33.8568,151.2153",
      },
    ]);
  });

  it("requires explicit user choice when multiple locations are present", () => {
    const msg =
      "Option 1: [Cafe A](https://maps.app.goo.gl/one)\nOption 2: 37.7749, -122.4194\nOption 3: https://maps.google.com/?q=Ferry+Building";
    const analysis = analyzeDestinationSource(msg, false);
    expect(analysis.mode).toBe("multiple_candidates");
    expect(analysis.initialText).toBe("");
    expect(analysis.candidates).toHaveLength(3);
    expect(analysis.candidates.map((c) => c.value)).toEqual([
      "https://maps.app.goo.gl/one",
      "37.7749, -122.4194",
      "https://maps.google.com/?q=Ferry+Building",
    ]);
  });

  it("requires choice even when a user selection contains multiple locations", () => {
    const selection = "https://maps.app.goo.gl/one or https://maps.app.goo.gl/two";
    const analysis = analyzeDestinationSource(selection, true);
    expect(analysis.mode).toBe("multiple_candidates");
    expect(analysis.initialText).toBe("");
  });

  it("uses user-selected address text directly without auto-extracting from prose", () => {
    const analysis = analyzeDestinationSource("  42 Wallaby Way, Sydney NSW  ", true);
    expect(analysis.mode).toBe("prefill_text");
    expect(analysis.initialText).toBe("42 Wallaby Way, Sydney NSW");
  });

  it("pre-fills a short standalone address message (including abbreviations) but avoids pre-filling long chat prose", () => {
    const shortMsg = analyzeDestinationSource("42 St. George Blvd. North, Sydney NSW", false);
    expect(shortMsg.mode).toBe("prefill_text");
    expect(shortMsg.initialText).toBe("42 St. George Blvd. North, Sydney NSW");

    const proseMsg = analyzeDestinationSource(
      "Try 42 Wallaby Way, Sydney NSW. Parking is easiest on the side street.",
      false,
    );
    expect(proseMsg.mode).toBe("manual_entry");
    expect(proseMsg.initialText).toBe("");
  });

  it("ignores non-map URLs and plain numbers in prose", () => {
    const msg = "See https://example.com/menu — items 1, 2 and $10, 20 look great.";
    expect(extractStructuredCandidates(msg)).toEqual([]);
  });
});

describe("createShareLaunchGate", () => {
  it("blocks rapid double-taps while in-flight and within cooldown", async () => {
    let clock = 1000;
    const gate = createShareLaunchGate({ cooldownMs: 500, now: () => clock });
    let resolveFirst!: () => void;
    let calls = 0;

    const first = gate.run(
      () => true,
      async () => {
        calls++;
        await new Promise<void>((resolve) => {
          resolveFirst = resolve;
        });
        return "ok";
      },
    );
    const second = await gate.run(
      () => true,
      async () => {
        calls++;
        return "duplicate";
      },
    );
    expect(second).toEqual({ status: "blocked" });
    expect(calls).toBe(1);

    resolveFirst();
    expect(await first).toEqual({ status: "ran", value: "ok" });

    // Within cooldown after immediate Android resolve, a second tap is still blocked.
    clock += 200;
    const tooSoon = await gate.run(
      () => true,
      async () => {
        calls++;
        return "too-soon";
      },
    );
    expect(tooSoon).toEqual({ status: "blocked" });
    expect(calls).toBe(1);

    // After cooldown expires, launching works again.
    clock += 400;
    const later = await gate.run(
      () => true,
      async () => {
        calls++;
        return "later";
      },
    );
    expect(later).toEqual({ status: "ran", value: "later" });
    expect(calls).toBe(2);
  });

  it("blocks launches when conversation is no longer current and resets cleanly", async () => {
    let current = false;
    let calls = 0;
    const gate = createShareLaunchGate({ cooldownMs: 500, now: () => 1000 });
    expect(
      await gate.run(
        () => current,
        async () => {
          calls++;
          return "stale";
        },
      ),
    ).toEqual({ status: "blocked" });
    expect(calls).toBe(0);

    current = true;
    expect(
      await gate.run(
        () => current,
        async () => {
          calls++;
          return "fresh";
        },
      ),
    ).toEqual({ status: "ran", value: "fresh" });
    gate.reset();
    expect(
      await gate.run(
        () => current,
        async () => {
          calls++;
          return "after-reset";
        },
      ),
    ).toEqual({ status: "ran", value: "after-reset" });
    expect(calls).toBe(2);
  });
});
