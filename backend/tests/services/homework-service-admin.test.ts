import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import {
  addHomeworkImages,
  deleteHomeworkImage,
  getAdminSubmission,
  gradeHomeworkSubmission,
  homeworkDownloadFilename,
  listAdminSubmissions,
} from '../../src/services/homework-service';
import { imagePath } from '../../src/services/homework-storage';
import { createHomeworkTestDb, HomeworkTestDb } from '../helpers/homework-test-db';

describe('homework service: admin grading', () => {
  let ctx: HomeworkTestDb;
  let studentId: number;
  let imageFile: string;
  const now = new Date('2026-12-07T02:00:00.000Z');

  beforeAll(async () => {
    ctx = await createHomeworkTestDb();
    studentId = (await ctx.prisma.student.create({ data: { studentId: 'S201', name: '张三', passwordHash: 'x' } })).id;
    imageFile = path.join(path.dirname(ctx.root), 'source.jpg');
    await sharp({ create: { width: 50, height: 50, channels: 3, background: { r: 180, g: 180, b: 180 } } }).jpeg().toFile(imageFile);
  }, 30000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  const upload = (count: number) =>
    Array.from({ length: count }, () => ({ path: imageFile, size: fs.statSync(imageFile).size }));

  test('keeps originals and adds a graded group without extending expiry', async () => {
    const sub = await addHomeworkImages({ studentId, homeworkDate: '2026-12-07', files: upload(2), now, client: ctx.prisma, root: ctx.root });
    const oldKeys = sub.images.map((image) => image.storageKey);
    const graded = await gradeHomeworkSubmission({ submissionId: sub.id, expectedVersion: 1, files: upload(1), now: new Date(now.getTime() + 60000), client: ctx.prisma, root: ctx.root });
    expect(graded.status).toBe('graded');
    expect(graded.contentVersion).toBe(2);
    expect(graded.originalCount).toBe(2);
    expect(graded.gradedCount).toBe(1);
    expect(graded.images.filter((image) => image.kind === 'original')).toHaveLength(2);
    expect(graded.images.filter((image) => image.kind === 'graded')).toHaveLength(1);
    expect(graded.expiresAt.toISOString()).toBe(sub.expiresAt.toISOString());
    expect(oldKeys.every((key) => fs.existsSync(imagePath(key, ctx.root)))).toBe(true);
  });

  test('returns 409 on a stale version and leaves the original set intact', async () => {
    const sub = await addHomeworkImages({ studentId, homeworkDate: '2026-12-06', files: upload(2), now, client: ctx.prisma, root: ctx.root });
    await expect(gradeHomeworkSubmission({ submissionId: sub.id, expectedVersion: 99, files: upload(1), now, client: ctx.prisma, root: ctx.root })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    const current = await ctx.prisma.homeworkSubmission.findUnique({ where: { id: sub.id }, include: { images: true } });
    expect(current?.images).toHaveLength(2);
    expect(current?.images.every((image) => image.kind === 'original')).toBe(true);
  });

  test('re-grades before expiry without extending it and builds a safe filename', async () => {
    const sub = await addHomeworkImages({ studentId, homeworkDate: '2026-12-05', files: upload(1), now, client: ctx.prisma, root: ctx.root });
    const first = await gradeHomeworkSubmission({ submissionId: sub.id, expectedVersion: 1, files: upload(1), now, client: ctx.prisma, root: ctx.root });
    const firstGradedKey = first.images.find((image) => image.kind === 'graded')!.storageKey;
    const second = await gradeHomeworkSubmission({ submissionId: sub.id, expectedVersion: first.contentVersion, files: upload(2), now: new Date(now.getTime() + 120000), client: ctx.prisma, root: ctx.root });
    expect(fs.existsSync(imagePath(firstGradedKey, ctx.root))).toBe(false);
    expect(second.status).toBe('graded');
    expect(second.originalCount).toBe(1);
    expect(second.gradedCount).toBe(2);
    expect(second.expiresAt.toISOString()).toBe(sub.expiresAt.toISOString());
    const original = second.images.find((image) => image.kind === 'original')!;
    const graded = second.images.find((image) => image.kind === 'graded')!;
    expect(homeworkDownloadFilename({ studentId: 'S201', name: '张三' }, second, original)).toBe('S201_张三_2026-12-05_原图_01.jpg');
    expect(homeworkDownloadFilename({ studentId: 'S201', name: '张三' }, second, graded)).toBe('S201_张三_2026-12-05_批改_01.jpg');
  });

  test('appends new pages and clears needsRegrade when the last new page is deleted', async () => {
    const sub = await addHomeworkImages({ studentId, homeworkDate: '2026-12-04', files: upload(2), now, client: ctx.prisma, root: ctx.root });
    const first = await gradeHomeworkSubmission({ submissionId: sub.id, expectedVersion: 1, files: upload(1), now: new Date(now.getTime() + 60000), client: ctx.prisma, root: ctx.root });
    const appended = await addHomeworkImages({
      studentId,
      homeworkDate: '2026-12-04',
      files: upload(1),
      now: new Date(now.getTime() + 120000),
      client: ctx.prisma,
      root: ctx.root,
    });
    expect(appended.needsRegrade).toBe(true);
    expect(appended.newOriginalCount).toBe(1);
    expect(appended.originalCount).toBe(3);

    const oldOriginal = first.images.find((image) => image.kind === 'original')!;
    await expect(
      deleteHomeworkImage({ studentId, submissionId: sub.id, imageId: oldOriginal.id, now: new Date(now.getTime() + 180000), client: ctx.prisma, root: ctx.root })
    ).rejects.toMatchObject({ status: 409, code: 'GRADED' });

    const newOriginal = await ctx.prisma.homeworkImage.findFirst({
      where: { submissionId: sub.id, kind: 'original' },
      orderBy: { createdAt: 'desc' },
    });
    await deleteHomeworkImage({ studentId, submissionId: sub.id, imageId: newOriginal!.id, now: new Date(now.getTime() + 180000), client: ctx.prisma, root: ctx.root });
    const after = await getAdminSubmission(sub.id, new Date(now.getTime() + 180000), ctx.prisma);
    expect(after.status).toBe('graded');
    expect(after.needsRegrade).toBe(false);
    expect(after.originalCount).toBe(2);
    expect(after.gradedCount).toBe(1);
  });

  test('re-grading after an append clears needsRegrade and keeps expiry', async () => {
    const sub = await addHomeworkImages({ studentId, homeworkDate: '2026-12-03', files: upload(1), now, client: ctx.prisma, root: ctx.root });
    const first = await gradeHomeworkSubmission({ submissionId: sub.id, expectedVersion: 1, files: upload(1), now: new Date(now.getTime() + 60000), client: ctx.prisma, root: ctx.root });
    const appended = await addHomeworkImages({
      studentId,
      homeworkDate: '2026-12-03',
      files: upload(1),
      now: new Date(now.getTime() + 120000),
      client: ctx.prisma,
      root: ctx.root,
    });
    expect(appended.needsRegrade).toBe(true);
    const regraded = await gradeHomeworkSubmission({
      submissionId: sub.id,
      expectedVersion: appended.contentVersion,
      files: upload(1),
      now: new Date(now.getTime() + 180000),
      client: ctx.prisma,
      root: ctx.root,
    });
    expect(regraded.needsRegrade).toBe(false);
    expect(regraded.newOriginalCount).toBe(0);
    expect(regraded.originalCount).toBe(2);
    expect(regraded.gradedCount).toBe(1);
    expect(regraded.expiresAt.toISOString()).toBe(first.expiresAt.toISOString());
  });

  test('filters the admin list and reports pending and near expiry', async () => {
    const result = await listAdminSubmissions({ status: 'pending', studentId, now, client: ctx.prisma });
    expect(result.items.every((item) => item.status === 'pending')).toBe(true);
    expect(result.summary.pending).toBeGreaterThanOrEqual(1);
    expect(result.summary.nearExpiry).toBe(0);
    const detail = await getAdminSubmission(result.items[0].id, now, ctx.prisma);
    expect(detail.student.studentNo).toBe('S201');
  });
});
