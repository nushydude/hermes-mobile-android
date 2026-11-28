import { describe, expect, it } from "vitest";
import { readPlaceVisitsPairing } from "./placeVisitsPairing";

const pairing = {
  type: "home-dashboard-place-visits",
  version: 1,
  origin: "https://dashboard.example.ts.net:8444",
  code: "pvc1_" + "A".repeat(43),
};

describe("Place visits pairing", () => {
  it("accepts an exact private HTTPS origin with a custom Serve port", () => {
    expect(readPlaceVisitsPairing(JSON.stringify(pairing))).toEqual({
      origin: pairing.origin,
      code: pairing.code,
    });
  });

  it.each([
    "http://dashboard.example.ts.net",
    "https://dashboard.example.ts.net/",
    "https://dashboard.example.ts.net/api",
    "https://dashboard.example.ts.net?redirect=evil.example",
    "https://dashboard.example.ts.net#fragment",
    "https://user@dashboard.example.ts.net",
    "https://dashboard.example.ts.net.evil.example",
    "https://dashboard..ts.net",
    "https://127.0.0.1",
  ])("rejects %s", (origin) => {
    expect(readPlaceVisitsPairing(JSON.stringify({ ...pairing, origin }))).toBeNull();
  });

  it("refuses other credentials, protocol versions and unexpected fields", () => {
    for (const value of [
      null,
      {},
      { ...pairing, version: 2 },
      { ...pairing, code: "pv1_" + "A".repeat(43) },
      { ...pairing, code: pairing.code + "\n" },
      { ...pairing, code: "pvc1_" + "A".repeat(42) + "B" },
      { ...pairing, token: "another credential" },
    ]) {
      expect(readPlaceVisitsPairing(JSON.stringify(value))).toBeNull();
    }
  });
});
