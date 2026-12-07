## Context

See `proposal.md` for motivation. The current homework package locks all student mutations once `status = 'graded'`. Grading already replaces only the graded image group and keeps originals, so append-after-grading can reuse the existing storage and versioning.

## Goals / Non-Goals

**Goals:**

- Let a student add missing pages without losing the previous graded set.
- Make the new pages visible to the admin as work awaiting another review.
- Keep deletion safe: a student cannot remove pages already covered by the last grade.

**Non-Goals:**

- Multiple grading rounds with history; only the latest graded set is retained.
- Changing retention, upload limits, private storage, or ZIP policy.

## Decisions

### D1: Add `needsRegrade` to the submission

Add `needsRegrade Boolean @default(false)` mapped to `needs_regrade`. It is derived workflow state, not a new image kind. A submission with `status = 'graded'` and `needsRegrade = true` is shown as 「待重新批改」.

### D2: Appending is allowed after grading

`addHomeworkImages` no longer rejects `status = 'graded'`. It appends `kind = 'original'` rows, checks only the original-image count for the 12-image cap, increments `contentVersion`, and sets `needsRegrade = true`. Existing originals and the last graded group are untouched. `submittedAt` and `expiresAt` never change.

### D3: Deletion is limited to pages created after the last grade

A student may delete an original only when `createdAt > gradedAt`. Old originals and all graded images remain immutable. Deleting the last such new page sets `needsRegrade = false`; the package and its last graded set stay. Deleting when the package has no images at all still removes the empty package. Both append and delete increment `contentVersion`.

### D4: Re-grading clears the flag

The existing grading transaction replaces only `kind = 'graded'` rows, sets `status = 'graded'`, sets `gradedAt = now`, and sets `needsRegrade = false`. It also increments `contentVersion`. A stale `expectedVersion` still returns 409, so a page added during grading is never silently lost.

### D5: `newOriginalCount` is derived

Responses add `newOriginalCount`, computed as originals with `createdAt > gradedAt`; when `gradedAt` is null it is 0. Lists and detail use it for badges and the admin filter. No extra table or counter is needed.

### D6: UI keeps the same upload surface

The student upload panel is shown for both pending and graded packages. For graded packages, the heading explains that new pages will be sent for re-review, and delete buttons appear only on images whose `createdAt` is later than `gradedAt`. The admin page adds a 「待重新批改」 filter and badge, shows the new-page count, and labels the previous graded group 「上次批改」.

## Risks / Trade-offs

- **Old pages accidentally deleted** → Server-side `createdAt > gradedAt` check is authoritative; the UI only hides buttons.
- **Student keeps appending** → Original count remains capped at 12; each append increments the version.
- **Admin grades a stale view** → `expectedVersion` conflict returns 409.
- **`gradedAt` moves on re-grade** → Previously new pages become old pages, which is correct because they are now covered by the new grade.
