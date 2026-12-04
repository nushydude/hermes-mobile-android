# Place Visits v1 wire contract

Home Dashboard owns the saved-place surface at `/api/place-visits/v1`. All responses are no-store.
Requests use fixed paths and JSON bodies with exact keys. Saved-place sync records contain labels,
coarse visit times and opaque IDs. The synthetic [wire fixture](place-visits-v1-fixture.json) is
byte-identical to the Dashboard test fixture. The separate
[Automatic Stops v2 contract](automatic-stops-dashboard-handoff.md) covers consented coordinates.

| Method and path after prefix | Authority and result |
| --- | --- |
| `GET /status` | Paired dashboard owner browser. Returns `{enabled, paired, lastSyncAt}`. Timestamp is an epoch millisecond integer or null. When disabled return enabled false, paired false and null. |
| `POST /pairing` | Paired owner browser with existing CSRF rules, accepts `{}`. Enabled only, requires exact configured HTTPS Serve origin, returns `{qr, expiresAt}` (epoch ms). A new code supersedes old outstanding codes. Refuse while a device is paired. |
| `POST /redeem` | Native only on the exact configured HTTPS Serve host. `{code}` returns `{token}`. Challenges and tokens use separate prefixes and a 32-byte base64url secret. Challenges expire after five minutes, are single-use and are stored only as verifiers. |
| `POST /sync` | Native only on the exact configured HTTPS Serve host. `Authorization: Bearer pv1_<secret>`. Accepts a batch and returns `{ok:true}` only after atomic durable acknowledgement. |
| `GET /week?start=YYYY-MM-DD` | Paired owner browser. Start must be a Monday in dashboard time. Returns `{start, days:[{date, gap, visits:[{start,end,state}]}]}`, with seven days. Limit eligible dates to the current week and retained history. |
| `POST /revoke` or `POST /clear` | Paired owner browser and CSRF. Accept `{}`, return `{ok:true}`. Revoke stops future uploads and preserves retained records. Clear also deletes all visit, gap and place data. Both invalidate outstanding enrollments and old credentials. |

The QR is a JSON string `{"type":"home-dashboard-place-visits","version":1,"origin":"https://example.ts.net","code":"pvc1_<secret>"}`. Only accept an exact HTTPS origin with a DNS name ending in `.ts.net`, an optional explicit port, no user info, no path, query or fragment. Confirm it visibly before redemption. TLS validation stays on. Never follow redirects. The enrolled phone can submit v1 sync batches. The same credential is used for the separately enabled v2 capability check and readings upload. Dashboard review reads require the owner's browser session.

## Sync body

`{records:[...]}` contains 1–32 entries and at most 16 KiB. Place and visit IDs are canonical lowercase UUID v4. Revision is a positive safe integer, capped at 2,147,483,647. Timestamp fields are UTC epoch milliseconds floored to the 300,000 ms boundary. Place metadata precedes dependent visits in the same batch.

- Place `{type:"place",id,revision,name,kind,active}`. Name is a trimmed, nonempty label of at most 40 UTF-16 code units without control characters. Kind is `"work"` or `"other"`, fixed per ID after creation. Active is boolean. Archive the old ID before making a new Work place; retain historical Work rows.
- Visit `{type:"visit",id,revision,placeId,start,end,state}`. State is `"open"`, `"complete"` or `"unknown_end"`. End is null for open or unknown end and a timestamp at or after start for complete. Start and place ID never change. A terminal visit cannot be reopened. A complete or unknown-end snapshot may be the first delivery. Require either start or completed end within the seven-day upload horizon, with small clock tolerance at the future end. An already delivered open record can receive an unknown-end update while it is retained. No record or portion of a visit can become visible beyond the history retention cut-off.
- Gap `{type:"gap",id,revision,start,end}`. Start and end are inclusive bucket timestamps. End must be at or after start and within the seven-day upload horizon. A gap may cover up to seven days. A replacement can extend an observed gap, preserving start. One day may display both a known gap and a recorded visit. If a long interruption resumes, bound the transmitted gap to the period the protocol accepts and preserve uncertainty in the mobile status.

Treat records as snapshots keyed by enrollment and record ID within type. Exact same-revision repeats are acknowledged, stale revisions are ignored, and conflicting same revisions or invalid transitions are rejected. Batch validation failures roll back the batch. Rate bounds, age, revocation and retention are enforced on the server rather than trusting phone settings. Revoke preserves the earlier device's records even if a new enrollment is created.

Failures return `{error:"stable_code"}` without secrets or private values. Sync backs off after transient connection failures, timeouts, 429 and 5xx. A certificate verification failure stops sync. A 401 requires re-pairing. A 403 or other terminal error stops automatic retries and shows settings recovery. A missing route means update Home Dashboard before pairing. The Dashboard disable switch fails closed and exposes no history to disabled browser routes.
