# Place visits design, revision 1

The 27 November 2026 proposal was agreed for the saved-place Work visits pilot.
[Open the standalone preview](preview.html) or inspect the [editable fragment](preview.fragment.html).
Dates, names and times in the preview are synthetic. The current Android UI lives in
[Settings](../../../app/src/screens/SettingsScreen.tsx) and
[PlaceVisitsSettings](../../../app/src/components/PlaceVisitsSettings.tsx).

## Hermes Mobile

- The original proposal added **Place visits** to the Settings sheet. It uses the Warm Forest
  colors, body text, row spacing and touch targets.
- The top row gives the recording status and pause or resume action. Below it, show the location privacy copy, named places with their monitoring radius, **Add my current place**, and the Home Dashboard pairing state. Place setup asks for a name and a confirm action before saving the current fix. It can identify Work as the office place used by Weekly Review.
- Off or unpaired shows **Pair Home Dashboard** and **Enable recording** in order. Pairing does not prompt for location. Permission denial or insufficient accuracy shows why recording is unavailable and the available Android Settings action. Offline or queued states show the last successful sync and pending count. Revoked or cleared enrollment shows **Pair again**. Pausing keeps the last synced state and closes any in-progress interval with an unknown end.

## Home Dashboard

- Add a compact **Work visits** card to Weekly Review, after the guided review and before Full
  review lists. Use the existing Dashboard Card, heading and text styles. The card leaves the
  guided steps, review score and shared review response unchanged. The Weekly Review source is
  `client/src/pages/ReviewPage.tsx` in the separate Home Dashboard repository.
- Show the selected week in the dashboard timezone and a count of recorded Work days when records exist. A row labels its date, recorded approximate interval or intervals, missing end, and any known gap. A known gap can coexist with a recorded visit. Missing evidence reads **No visit recorded**. Empty setup, loading, stale/error and prior-history states keep Weekly Review usable. Week count and rows update when the data is reread. List rows wrap on narrow screens.
- **Manage visit history** leads to the owner-only Settings controls for enrollment, revocation and clearing. Confirm destructive clearing and indicate that pairing must be repeated. The layout sketch expands a short explanation in place to illustrate the controls. The screen implementation should link to the owning Settings surface.

## Preview and acceptance

The discussion preview shows active recording, pause/resume, sample place entry, a known tracking gap, and an unknown visit end. It uses fixed existing dark palettes and stacks the two surfaces on narrow layouts. The saved preview is a UI reference with synthetic interactions. Pairing, native permission dialogs, writes, sync and the boundary tests are application acceptance items in the [execution plan](../../plans/2026-11-27-place-visits.md).
