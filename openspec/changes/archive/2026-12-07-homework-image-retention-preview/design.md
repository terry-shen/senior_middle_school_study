## Context

See `proposal.md` for motivation. The existing `homework-photo-review` implementation already stores `HomeworkImage.kind` as `original` or `graded`, but `replaceGradedRows` currently deletes every image for a submission before inserting the graded set. The image content endpoint already authorizes the owner or an admin; the download endpoint is admin-only and the UI exposes separate download buttons.

## Goals / Non-Goals

**Goals:**

- Keep originals for the full 7-day window, while graded images remain replaceable.
- One shared lightbox for students and admins, with group-local navigation and single-image save.
- No schema migration and no change to retention, upload limits, or storage location.

**Non-Goals:**

- ZIP/bulk download, text comments, image annotation, or longer retention.
- Changing how images are compressed, stored, or expired.

## Decisions

### D1: Grading replaces only the graded group

Inside the existing grading transaction, delete only rows where `kind = 'graded'`, then insert the new graded rows. Original rows, their files, and their `sortOrder` remain untouched. `contentVersion` still increments, so a concurrent student edit returns 409 and prevents a stale grading write.

### D2: Keep one `images` array plus per-kind counts

The API continues to return a single `images` array; each item has `kind` and a `sortOrder` scoped to its own group. Add `originalCount` and `gradedCount` to list/detail responses so cards can show both without downloading images. No duplicate arrays are needed.

### D3: Save endpoint is owner-or-admin, filename encodes the group

Reuse `GET /api/homework/images/:id/download` but apply the same ownership rule as the content endpoint: the owning student or an admin. The filename is built from DB fields:

```
<studentNo>_<name>_<homeworkDate>_<原图|批改>_<page>.jpg
```

Page is the image's `sortOrder` padded to two digits. `Content-Disposition` remains `attachment`; `Cache-Control` remains `private, no-store`. There is still no ZIP endpoint.

### D4: Shared lightbox owns save and navigation

Add `HomeworkLightbox.tsx` with props for the current group, start index, token, and a download handler. It renders a modal with the full image, previous/next controls, keyboard arrows/Escape, a page indicator, and one save button. It receives only one group at a time, so navigation cannot mix originals and graded images.

### D5: Pages group images by kind

`StudentHomework` and `AdminHomeworkReview` render two labeled sections when both groups exist: 「原图」 and 「批改图」. Clicking a thumbnail opens the lightbox for that group at that index. Remove the row-level download buttons; save is only inside the lightbox. Cards show `原图 N 张 · 批改图 M 张` after grading.

### D6: Retention and cleanup stay unchanged

Both kinds remain under the same submission directory and are deleted together when `expiresAt` passes. The existing read-time filter, hourly cleanup, and backup exclusion remain authoritative. Storage is expected to roughly double within the 7-day window.

## Risks / Trade-offs

- **Storage doubles** → Keep the 12-image and 10MB limits; current six-student scale remains bounded.
- **A student deletes an original after grading** → Student mutations are already rejected once status is `graded`; only admins can re-grade.
- **Lightbox loads many blobs** → Load only the active group's images; thumbnails keep using the existing authenticated blob loader.
- **Filename collisions** → Include the kind and page number, which are unique within a submission.
