# ADR 0009: Review Android shares before adding them to a draft

- **Status:** Accepted
- **Decision date:** 17 November 2026
- **Recorded:** 17 November 2026
- **Decision makers:** Owner and implementer

## Context

The approved usability batch includes sharing text, URLs and images from Android apps into an
existing Hermes session or an explicitly new one. External URI grants can expire, apps can supply
unexpected content, and a share must not overwrite a draft or send itself.

## Decision

Use a local Expo Android module and a private, durable inbox under `noBackupFilesDir` to receive
supported shares. Show a review sheet with editable text and an explicit destination. New chat uses
gateway defaults. Add the content to the selected session's existing draft only after the owner
chooses Add to draft; submission remains a separate action. Plain text can be drafted offline;
images first use the existing gateway image-upload route.

Since December 2026 the inbox also takes PDFs, text files and JSON files. The sheet shows the name, the
size and the start of a text. **Copy to PC and add to draft** uploads the file and attaches it to the
chosen chat, and the draft then names the copy on the PC. The same path serves **File from this phone** in the composer,
which takes any type of file, because there the owner picks it and Hermes only stores it.

Validate content URIs, MIME types and image signatures. Refuse an address of this app's own files, except a
chat that was shared as a file, because only this app could read them for the other app. A PDF must have the mark of one, and a text no
zero bytes unless it is UTF-16. Bound text to 100,000 characters, each image to 25 MiB, each document to
the 16 MiB that Hermes takes, a share to 10 files and 100 MiB, and committed inbox entries to 20. Use a 15-second
whole-share provider deadline and at most two daemon provider workers. The aggregate native inbox
image-copy budget is 240 MiB, including retained and in-progress copies. Writes leave a 64 MiB
free-space reserve. A timed-out provider's reservation remains charged until it closes staging
files. Only the caller can commit staged images. Persist the shared draft and import identity before
deleting the original inbox item. Preserve draft-image references through alias and cache
reconciliation, and require an oversized merged draft to be reduced before sending.

## Alternatives

Relying on the sender's temporary URI grant after navigation or process death can lose access.
Automatically choosing a conversation or sending incoming content would bypass the owner's review.
The first version took no documents, because the verified submit path had only images. Hermes now has an
upload for files, which its own web app uses.

## Consequences

Hermes keeps a file that is attached, also when the draft is discarded and no message uses it. An upload
that was cut off or cancelled before it was attached goes after seven days. If a second image or file of a share fails,
another try copies only what is missing, unless the app was closed in between.

Independent draft preview copies use the app cache and are outside the native inbox budget.
Android may evict those copies. Uploaded attachment references remain in the saved draft.
A permanently stalled provider can occupy up to two bounded workers until the process restarts.
If both workers are occupied, further image shares show a busy error and text shares remain usable.
An Android intent redelivered after process recreation can appear as another
reviewable item, but it does not automatically send a prompt. One extra share can wait only in memory
when the inbox is full, so it may need to be shared again.

## Evidence

[PLAN.md](../../PLAN.md) and [PC_SETUP.md](../../PC_SETUP.md) record the owner-approved batch,
limits and release checks. See [the local native module](../../app/modules/hermes-sharing/) and
[share chooser](../../app/src/sharing/IncomingShareSheet.tsx). Native unit and host tests passed;
actual cold/warm Android delivery, URI grants and image handling remain owner phone acceptance.
