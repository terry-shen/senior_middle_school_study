# 每日作业拍照批改 Design

## Context

See `proposal.md` for motivation. The current system has no homework tables, routes, or UI. The constraints that shape this design:

- Backend is Express 5 + Prisma 5 + SQLite; `multer` and `sharp` are already installed.
- `backend/src/index.ts` exposes all of `/uploads` as public static content. Homework images must not go there.
- `deploy/backup.sh` archives `data/db` and `uploads` and keeps 14 days. Homework images must stay outside that archive.
- The existing activity-log cleanup is a scheduling and batching reference, but homework needs read-time expiry checks plus hourly physical cleanup.
- Production currently has 6 students and about 11GB free disk. Phone originals must never be stored as-is.

## Goals / Non-Goals

**Goals:**

- One private daily homework package per student, with no subject split.
- A short handoff: upload originals, admin downloads single images, admin returns one graded set, originals are replaced.
- Strict 7-day retention from submission, enforced at read time and by background cleanup.
- A storage boundary that keeps homework out of public static files and the 14-day backup archive.
- Race-safe grading so a student edit cannot silently lose a page.

**Non-Goals:**

- Online annotation, OCR, automatic grading, or teacher text comments.
- Subject-level assignments, multiple packages per day, or multiple teachers per subject.
- ZIP or bulk image download.
- Push notifications or real-time chat.
- Long-term homework archive or restore of expired images.

## Decisions

### D1: One package per student per Beijing calendar day

A package is identified by `(studentId, homeworkDate)`, where `homeworkDate` is a `YYYY-MM-DD` string in Asia/Shanghai. Students may choose today or the previous six calendar days. Reopening a date returns the same package.

`submittedAt` is the first successful image upload time and never changes. `expiresAt` is exactly `submittedAt + 7 days`; editing, grading, or re-grading never extends it.

**Alternative rejected:** one package per subject. The user explicitly chose one daily package, and it keeps the admin workflow short.

### D2: Two tables with a content version

```prisma
model HomeworkSubmission {
  id             Int       @id @default(autoincrement())
  studentId      Int       @map("student_id")
  homeworkDate   String    @map("homework_date")
  status         String    @default("pending") // pending | graded
  contentVersion Int       @default(1) @map("content_version")
  submittedAt    DateTime  @default(now()) @map("submitted_at")
  expiresAt      DateTime  @map("expires_at")
  gradedAt       DateTime? @map("graded_at")
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")
  student        Student   @relation("StudentHomeworkSubmissions", fields: [studentId], references: [id], onDelete: Cascade)
  images         HomeworkImage[]

  @@unique([studentId, homeworkDate])
  @@index([status, submittedAt])
  @@index([expiresAt])
  @@map("homework_submissions")
}

model HomeworkImage {
  id           Int      @id @default(autoincrement())
  submissionId Int      @map("submission_id")
  kind         String   // original | graded
  sortOrder    Int      @map("sort_order")
  storageKey   String   @unique @map("storage_key")
  mimeType     String   @map("mime_type")
  sizeBytes    Int      @map("size_bytes")
  width        Int
  height       Int
  createdAt    DateTime @default(now()) @map("created_at")
  submission   HomeworkSubmission @relation(fields: [submissionId], references: [id], onDelete: Cascade)

  @@index([submissionId, kind, sortOrder])
  @@map("homework_images")
}
```

`contentVersion` increments on every image add/delete and every grading replacement. Admin grading sends the version it loaded; a mismatch returns 409 and preserves current content.

### D3: Private directory outside `/uploads`

Use a dedicated `HOMEWORK_DIR` (default `/app/homework`), mounted from `data/homework` in Docker. Files live at `HOMEWORK_DIR/<submissionId>/<uuid>.jpg`. The public `/uploads` middleware is untouched, and no nginx location serves this directory.

`deploy/backup.sh` only archives `db` and `uploads`, so the dedicated directory is excluded by construction. Add an explicit comment in the script so a future refactor does not move homework under `uploads`.

### D4: Two-stage image normalization

The browser compresses selected photos before upload when it can decode them: longest edge 2000px, JPEG quality 0.82. This reduces mobile upload time. The server does not trust the client and always runs `sharp`:

- `rotate()` to apply EXIF orientation.
- `resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })`.
- `jpeg({ quality: 82, mozjpeg: true })`.
- Default sharp behavior drops EXIF and other metadata.
- `limitInputPixels` guards against decompression bombs.

Multer writes to `HOMEWORK_DIR/.tmp/<batchId>/`, sharp writes normalized files beside them, and only then are files moved into the final submission folder. If DB writes fail, the temp batch is removed. If a move fails, the DB is not committed. Orphan temp files older than one hour are swept.

Limits: 12 files per package, 10MB per source file, JPEG/PNG/WebP only. A batch that would exceed 12 is rejected before any file is saved.

**Alternative considered:** server-only compression. It simplifies the client but makes students upload several megabytes per photo over mobile data. Client compression plus server normalization is worth the extra client code.

### D5: Authenticated media endpoints, not public URLs

All homework APIs require a session. Student endpoints require the exact `student` role; the existing `requireStudent` middleware also admits admins, so homework routes check `role === 'student'` explicitly. Admin endpoints use `requireAdmin`.

Images are returned by `GET /api/homework/images/:id/content` after checking the submission is unexpired and the requester is the owner or an admin. Responses use `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.

The frontend cannot put a Bearer token on `<img src>`, so it fetches each image with `Authorization`, turns the blob into an object URL, and revokes it on unmount. Admin single-image download uses the same authenticated fetch and triggers a local save. This avoids putting tokens in query strings or logs.

**Alternative rejected:** `?token=` on image URLs. It leaks credentials through browser history, logs, and screenshots.

### D6: API surface

Student endpoints:

- `GET /api/homework/submissions` — own unexpired packages, newest first.
- `POST /api/homework/submissions` — multipart `homeworkDate`, `images`; creates or appends to that date's pending package. Rejects a graded package with 409.
- `GET /api/homework/submissions/:id` — owner or admin detail, including `contentVersion` and image metadata.
- `DELETE /api/homework/submissions/:id/images/:imageId` — owner, pending only. Deleting the last image deletes the package.
- `GET /api/homework/images/:id/content` — inline bytes, owner or admin, unexpired only.

Admin endpoints:

- `GET /api/homework/admin/submissions?date=&studentId=&status=&page=&limit=` — all unexpired packages, plus `summary.pending` and `summary.nearExpiry`.
- `POST /api/homework/admin/submissions/:id/grade` — multipart `images` and `expectedVersion`; replaces the whole image set, sets `graded`, and allows re-grading before expiry.
- `GET /api/homework/images/:id/download` — attachment with a filename such as `2026001_张三_2026-11-24_01.jpg`.

No ZIP endpoint and no batch download route.

Error behavior: 400 invalid date/limits, 403 role or ownership failure, 404 missing or hidden resource, 409 locked or version conflict, 410 expired, 413 oversized file, 422 undecodable/unsupported image.

### D7: Grading replacement transaction

Admin uploads are written and normalized into a temp batch first. The DB transaction then re-checks status, expiry, and `contentVersion`, deletes old `HomeworkImage` rows, inserts the new graded rows, and updates `status`, `gradedAt`, and `contentVersion`. After commit, old files are removed. If the transaction fails, the new temp files are removed and the old set stays intact.

This ordering means a failure never leaves a half-replaced image set. A failed old-file unlink leaves an orphan that the hourly sweep removes later; it is already unreachable through the API.

Student append/delete uses the same version increment. If an admin loaded version 3 and the student appended to produce version 4, the grading request returns 409 and asks the admin to refresh. This prevents a page added just before grading from being silently deleted with the originals.

### D8: Read-time expiry plus hourly physical cleanup

Every query includes `expiresAt: { gt: now }`. The media endpoint returns 410 for an expired package even if its files still exist. This makes the 7-day boundary strict without relying on cron timing.

A cleanup service starts 60 seconds after boot, then runs hourly. It selects at most 50 expired packages per batch, deletes their DB rows (cascade removes image rows), and removes each `HOMEWORK_DIR/<id>` directory. A second sweep removes `.tmp` batches older than one hour and final directories whose submission id no longer exists. Failures are logged and retried on the next run; they never block requests.

**Alternative rejected:** the daily 03:10 schedule used by activity logs. It can leave files on disk for almost an extra day and makes the storage promise less predictable.

### D9: Separate role pages and a shared media loader

Routes:

- `/homework` — student page. If an admin opens it, redirect to `/homework/review`.
- `/homework/review` — admin page behind the existing `requireAdmin` guard.

`Sidebar.tsx` adds 「我的作业」 to the student links unconditionally (AI remains conditional), and 「作业批改」 under the admin 学生管理 group. `App.tsx` lazy-loads both pages.

Frontend modules:

- `homework-api.ts` — typed list/detail/upload/delete/grade calls.
- `useAuthedImage.ts` — fetches image bytes with the bearer token, returns an object URL, revokes it on unmount.
- `HomeworkImageGrid.tsx` — responsive thumbnails, full-screen viewer, per-image download for admins.
- `StudentHomework.tsx` and `AdminHomeworkReview.tsx` — page-level state and actions.

Image fetches in a detail view run with a small concurrency limit (about 3) rather than firing 12 requests at once. List rows show date, status, count, and remaining time but no cover thumbnail; this avoids downloading full images just to render a list at the current six-student scale.

### D10: Student interaction

The student page has a date selector for today and the previous six days, plus two entry points: 「拍照」 (`capture="environment"`) and 「从相册选择」 (multiple). Selected files show local previews, remove buttons, and a submit button.

If the selected date already has a pending package, the same page shows its current images and switches to append/delete mode. If it is graded, images are read-only and the status is shown. Deleting the last image removes the package.

Before upload, the client compresses decodable images and shows per-file retry on failure. The upload uses `XMLHttpRequest` so a 12-photo mobile upload can show progress. A package shows `剩余 X 天 Y 小时`; the detail also shows the exact deletion time.

### D11: Admin interaction and download names

The admin page shows summary cards (`待批改`, `48 小时内到期`), filters for date/student/status, and a list sorted by submission time. Opening a row shows the current image set, the student, the homework date, submission time, expiry, and `contentVersion`.

Each image has a single download button. The server sets:

```
Content-Disposition: attachment; filename="<ascii-fallback>.jpg"; filename*=UTF-8''<encoded>
```

The generated name is `<studentId>_<name>_<homeworkDate>_<page>.jpg`, with page padded to two digits. The name is built from DB fields, never from a client filename, so path traversal and confusing names are impossible.

Grading uses a file picker plus previews and a confirm dialog. The dialog explicitly warns that all current images will be replaced. After success, the page refreshes the detail and shows the graded set; before expiry it offers 「重新上传批改图」. There is no ZIP button and no text-comment field.

### D12: Docker and backup configuration

`Dockerfile.api` creates `/app/homework` alongside `data`, `uploads`, and `logs`. `docker-compose.yml` mounts `./data/homework:/app/homework` and sets `HOMEWORK_DIR=/app/homework`.

`deploy/backup.sh` keeps its current roots (`db`, `uploads`) and gains an explicit comment that homework is intentionally excluded. The new volume is the only runtime storage change; no existing upload path or nginx route changes.

### D13: Cache and response headers

Media responses use `Cache-Control: private, no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, and `Content-Type: image/jpeg`. No ETag-based public caching is needed because images are short-lived and access-controlled.

The API metadata responses are ordinary JSON and may use the existing auth/no-cache behavior.

## Risks / Trade-offs

- **Late grading leaves little student viewing time** → Both pages show remaining time; admin flags packages under 48 hours. Expiry is never extended.
- **Backup restore can reference missing images** → Homework files are deliberately not backed up. Missing media returns 404; the UI shows a clear missing-image state. Expired records are cleaned normally.
- **A student edits while the admin grades** → `contentVersion` returns 409 and forces a refresh instead of silently losing a page.
- **Old files can remain after a failed unlink** → They are unreachable by API and removed by the hourly orphan sweep; the directory is never public.
- **HEIC photos from some phones cannot be decoded** → The client asks the student to use the camera or convert to JPEG; the server only accepts JPEG/PNG/WebP.
- **Storage grows if student count grows** → Current limits are 12 images per package and 7 days; at six students this is bounded. A per-student quota can be added later without changing the data model.
- **No push notification** → Status badges and pending counts require the student to open the page. This is intentional to keep scope small.

## Migration Plan

1. Back up the production database with the existing `deploy/backup.sh`.
2. Add the Prisma models and run `prisma db push`; this only creates new tables and indexes.
3. Build the API and web images; create `data/homework` on the server and mount it into the API container.
4. Deploy API and web, then verify upload, admin list, single download, grading replacement, student graded view, private media access, and backup exclusion.
5. Rollback is an image rollback; new tables and the homework directory can remain harmlessly, or the directory can be removed manually. Existing tables are untouched.

## Open Questions

None. The remaining choices are implementation details covered by the decisions above.


