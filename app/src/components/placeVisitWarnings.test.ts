import { describe, expect, it } from "vitest";
import type { StoppedRecording } from "./placeVisitsNative";
import { placeVisitNotices, stillDismissed } from "./placeVisitWarnings";

const none: StoppedRecording = { visits: null, automatic: null };
const titles = (visits: string | null, automatic: string | null, dismissed = none) =>
  placeVisitNotices({ visits, automatic }, dismissed).map((notice) => notice.title);

describe("placeVisitNotices", () => {
  it("says nothing while recording works or is off", () => {
    expect(titles(null, null)).toEqual([]);
  });
  it("gives each stopped state one notice that explains it", () => {
    for (const code of ["pair_again", "location_disabled", "geofence_unavailable"])
      expect(titles(code, null)).toEqual(["Saved places: recording stopped"]);
    for (const code of [
      "automatic_pair_again",
      "automatic_turned_off",
      "automatic_readings_disabled",
      "dashboard_update_required",
      "automatic_capture_unavailable",
    ])
      expect(titles(null, code)).toEqual(["Automatic stops: recording stopped"]);
    expect(titles("sync_rejected", null)).toEqual(["Saved places: uploads stopped"]);
    for (const code of ["automatic_tls_error", "automatic_sync_rejected"])
      expect(titles(null, code)).toEqual(["Automatic stops: uploads stopped"]);
    expect(titles("sync_rejected", "automatic_tls_error")).toHaveLength(2);
    expect(placeVisitNotices({ visits: "new_code", automatic: null }, none)[0].detail).toMatch(
      /Open Place Visits/,
    );
  });
  it("gives one notice for a problem that stops both", () => {
    for (const [visits, automatic] of [
      ["pair_again", "automatic_pair_again"],
      ["geofence_unavailable", "automatic_capture_unavailable"],
      ["background_permission_required", "background_permission_required"],
    ])
      expect(titles(visits, automatic)).toEqual(["Location recording stopped"]);
  });
  it("hides a dismissed notice until its problem is gone or another one appears", () => {
    const dismissed = { visits: "pair_again", automatic: null };
    expect(titles("pair_again", null, dismissed)).toEqual([]);
    expect(titles("sync_rejected", null, dismissed)).toHaveLength(1);
    expect(titles("pair_again", "automatic_tls_error", dismissed)).toHaveLength(1);
    expect(stillDismissed({ visits: "pair_again", automatic: null }, dismissed)).toEqual(dismissed);
    expect(stillDismissed(none, dismissed)).toEqual(none);
    expect(stillDismissed({ visits: "sync_rejected", automatic: null }, dismissed)).toEqual(none);
  });
});
