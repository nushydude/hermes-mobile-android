# Home Dashboard task · Automatic stops

This handoff proposes Dashboard processing for the opt-in Automatic Stops feature.
The Android source implements v2 capability checking, capture and upload. The Dashboard processing,
retention, local query and release proposals below require evidence from that repository.
Use the [saved-place ADR](../adr/0013-private-place-visits.md) for the related v1 boundary.

## Pilot outcome

After a real outing, the owner can open **Place visits**, recognise the stops, fix a wrong match, and see why anything is missing. Start with the existing one-phone pairing and keep the current saved Work geofence and Weekly Review contract. Automatic readings require their own Dashboard capability flag and a separate, explicit phone opt-in. The app will compare capture budgets on Android independently of Dashboard processing.

## Mobile request contract

Use the existing paired HTTPS origin and revocable device bearer credential. The paired credential only authorizes device operations on these paths. Accept readings only when the new server-side capability is enabled for the current enrollment. Keep the existing v1 pairing and visit endpoints compatible.

| Endpoint | Successful exchange |
| --- | --- |
| `POST /api/place-visits/v2/capability` | JSON request `{}`. Return HTTP 200 and exactly `{"automaticReadings":true}` when enabled. HTTP 403 means disabled, 404 means an older Dashboard, and 401 means the credential needs renewal. |
| `POST /api/place-visits/v2/readings` | JSON request with a non-empty `readings` array of at most 32 items. Return HTTP 200 and exactly `{"ok":true}` after the entire batch has been durably accepted or identified as already accepted. |

```json
{
  "readings": [
    {
      "id": "02d4f9db-b364-4b33-ad2c-82ded36c024e",
      "capturedAt": 1795826700000,
      "latitude": -37.65,
      "longitude": 145.03,
      "accuracyMeters": 27.5
    }
  ]
}
```

These values are synthetic. `capturedAt` is UTC Unix milliseconds. Validate UUID shape, time, coordinates, accuracy, body size, and rate. Device identity comes from the authenticated enrollment, never from the JSON. Deduplicate by enrollment and reading UUID. A retry after a lost acknowledgement must be safe, including if some readings in the retried batch were previously accepted. Reject conflicting reuse of an ID. Handle a just-expired reading without poisoning newer readings in the same batch. Agree on clock skew, expiry disposition, validation errors and throttling with the mobile chat before freezing the contract. The phone retries transport failures, 429 and 5xx; actionable rejection and unsupported/disabled capability are exposed in the phone status. Never echo coordinates or credentials in errors.

## Android source behavior

- Automatic Stops requires its own consent and exact location permissions, the current Dashboard
  enrollment and an enabled capability response. Capture requests balanced-power Android location
  updates every two minutes with batch delivery allowed up to ten minutes. Android controls actual
  delivery.
- The backup-excluded queue prunes readings older than 72 hours on store activity, and every six hours
  without a network. It keeps at most 2,160 readings. WorkManager runs one periodic upload every 15 minutes while the phone has a
  connection. After failures it waits longer, from 30 seconds up to 5 hours. Retry, opening the app
  or the VPN returning starts it at once, unless an upload is running. A batch
  holds up to 32 rows. An exact success acknowledgement clears those rows.
- Transient transport failures, 429 and 5xx retry. A certificate or host name
  error stops upload and surfaces recovery. A 401 invalidates the matching enrollment. A 403 or 404
  from upload disables Automatic Stops and drops its unsent readings. Manual pause also drops
  unsent readings and fences new uploads. A request already in flight can still reach Dashboard.
  Capture registration and upload have separate recovery controls.

See the [native capture](../../app/modules/hermes-place-visits/android/src/main/java/net/taild39a23/hermesmobile/placevisits/AutomaticReadingCapture.kt),
[queue](../../app/modules/hermes-place-visits/android/src/main/java/net/taild39a23/hermesmobile/placevisits/AutomaticReadingStore.kt)
and [worker](../../app/modules/hermes-place-visits/android/src/main/java/net/taild39a23/hermesmobile/placevisits/AutomaticReadingSync.kt)
for the implementation.

## Processing and retention

1. Store accepted readings in a capped, owner-private, backup-excluded store. Queue processing after ingest and catch up after restart. Track capture time and receipt time independently, including late or out-of-order batches.
2. Detect likely stops from timestamp, distance and reported accuracy. Commit the visit, explicit coverage gap, or compact open-stop checkpoint together with the processed marker. Use stable visit IDs, preserve owner corrections during retries/reprocessing, and do not mistake a gap for a missed visit. Test that a crash before commit yields exactly one result after retry.
3. Run place naming as a separate job. Build a small local place index from the free Victoria OpenStreetMap extract with attribution. Use nearby candidates and prior corrections for the loopback local model. Keep a stop unnamed or ask the owner when evidence is weak. Local model failure must not block stop detection. No paid map service or outbound requests containing private locations.
4. Use a proposed hard limit of 72 hours for raw readings, including failed or unprocessed data, and 90 days for ordinary stop summaries. If raw data expires before processing, record a coverage gap without retaining the coordinates. Verify deletion, restart, restore, revocation, dedupe, backup/log exclusion, and bounded retention. Explicitly saved trip memories or notes can have their own disclosed lifecycle in a later phase.

## Owner interface and local queries

- Private **Place visits** day timeline with approximate times, durations, and editable place names. Support merge, split and delete, plus distinct states for uncertain matches and coverage gaps.
- Show the latest capture known to the Dashboard, last batch receipt, how far stop detection has processed, and real naming-job state. Design and verify queued, running, waiting for readings, disabled, retry, model unavailable, and no map match. The current contract has no phone heartbeat. Silence alone cannot distinguish a paused phone, lost network, or an Android capture gap. Use the Dashboard UI kit for existing headers, cards and responsive patterns.
- Provide bounded, read-only visit and coverage tools for Home Ask's loopback local model and explicitly authorized local MCP clients. Return place labels, approximate times, confidence and private source links. Exclude raw coordinates, pairing, deletion and recording controls. The current v1 privacy decision excludes MCP and both local and remote Home Ask paths share an access surface. Establish a distinct local location-history grant; prove remote/cloud Hermes credentials and generic bridge routes cannot fetch readings, visit summaries, or leaked copies before release.

## Integration order

Qualify one paired app end-to-end with synthetic fixtures and then a screen-locked outing. Include a drive-by, ambiguous adjacent shops, an offline stretch and crash/retry recovery. Then test one trip day linked to one confirmed expense using references to existing records and separate Trips and Finance permissions. A stop can suggest a match; existing financial records own expenses. Test deletion/expiry of derived links. Defer place-linked tasks and proactive reminders until after the pilot. Place notes, repeat-outing estimates, service/refuel context and trip memories are follow-ups.

No deployment is requested by this handoff alone. Share proposed contract changes, staged verification results, and the Dashboard candidate identity with the owner and the mobile chat before release.
