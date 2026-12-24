import type { StoppedRecording } from "./placeVisitsNative";

const explanations: Record<string, string> = {
  foreground_permission_required: "Allow precise location while using the app.",
  background_permission_required:
    "Choose Allow all the time to record visits when the app is closed.",
  location_disabled: "Turn on Android location services to record visits.",
  location_fix_unavailable:
    "A sufficiently accurate location is unavailable. Try again near the place.",
  geofence_unavailable: "Android geofencing is unavailable on this device.",
  overlapping_places: "That place is too close to another saved place.",
  place_limit: "You can monitor up to eight places.",
  queue_full: "Sync pending visits before adding another place.",
  work_exists: "Remove the saved Work place before adding a different one.",
  invalid_place: "Enter a place name between 1 and 40 characters.",
  activity_unavailable: "Open Hermes Mobile to change location permissions.",
  not_paired: "Pair with Home Dashboard first.",
  no_places: "Add a place before enabling recording.",
  dashboard_update_required: "Update Home Dashboard to use this feature.",
  automatic_readings_disabled: "Enable automatic location readings in Home Dashboard Settings.",
  automatic_capture_unavailable: "Automatic location recording is unavailable on this device.",
  automatic_connection_unavailable: "Connect to Home Dashboard over Tailscale, then try again.",
  automatic_tls_error:
    "The secure connection to Home Dashboard could not be verified. Check its certificate and address, then retry upload.",
  automatic_sync_rejected: "Home Dashboard could not accept the readings. Check its Settings.",
  automatic_pair_again: "Pair again in Home Dashboard Settings.",
  automatic_turned_off: "Pairing again switched Automatic stops off. Turn it on again.",
  credential_unavailable:
    "Encrypted credential storage is temporarily unavailable on this phone. Try again in a moment.",
  invalid_pairing: "Create a fresh pairing code in Home Dashboard Settings.",
  pairing_failed: "Check Tailscale, then create a fresh pairing code in Home Dashboard Settings.",
  pairing_commit_failed:
    "Could not save the new pairing on this phone. Your local places and data were kept, but the scanned code cannot be reused — create a fresh pairing code in Home Dashboard Settings to try again.",
  pairing_rejected: "Create a fresh pairing code in Home Dashboard Settings.",
  pair_again: "Pair again in Home Dashboard Settings.",
  coverage_lost: "Some older visits could not sync. Home Dashboard may have a tracking gap.",
  sync_rejected:
    "Home Dashboard could not accept these visits. Open its Settings to check the connection.",
};

export function explanation(code: string | null | undefined) {
  return code && Object.hasOwn(explanations, code) ? explanations[code] : null;
}

const KINDS = ["visits", "automatic"] as const;
const NOT_STARTED = new Set(["geofence_unavailable", "automatic_capture_unavailable"]);
const UPLOADS = new Set(["sync_rejected", "automatic_tls_error", "automatic_sync_rejected"]);

/** One notice for each problem. A problem that stops both kinds of recording gives one notice. */
export function placeVisitNotices(stopped: StoppedRecording, dismissed: StoppedRecording) {
  const notices: { title: string; detail: string; kinds: (typeof KINDS)[number][] }[] = [];
  for (const kind of KINDS) {
    const code = stopped[kind];
    if (!code || code === dismissed[kind]) continue;
    const detail = NOT_STARTED.has(code)
      ? "Android did not start location capture. Open Place Visits to try again."
      : (explanation(code) ?? "Open Place Visits to see what it needs.");
    const same = notices.find((notice) => notice.detail === detail);
    if (same) {
      same.kinds.push(kind);
      same.title = "Location recording stopped";
    } else
      notices.push({
        title: `${kind === "visits" ? "Saved places" : "Automatic stops"}: ${UPLOADS.has(code) ? "uploads" : "recording"} stopped`,
        detail,
        kinds: [kind],
      });
  }
  return notices;
}

/** Forgets that a notice was dismissed once its problem is gone, so that the next one shows. */
export function stillDismissed(stopped: StoppedRecording, dismissed: StoppedRecording) {
  const keep = (kind: (typeof KINDS)[number]) =>
    stopped[kind] === dismissed[kind] ? dismissed[kind] : null;
  return { visits: keep("visits"), automatic: keep("automatic") };
}
