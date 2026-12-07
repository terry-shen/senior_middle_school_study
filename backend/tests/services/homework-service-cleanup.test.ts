import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import {
  addHomeworkImages,
  cleanupExpiredHomework,
  cleanupHomeworkTempDirs,
  cleanupOrphanHomeworkDirs,
} from '../../src/services/homework-service';
import { createTempBatchDir, submissionDir } from '../../src/services/homework-storage';
import { createHomeworkTestDb, HomeworkTestDb } from '../helpers/homework-test-db';

describe('homework service: cleanup', () => {
  let ctx: HomeworkTestDb;
  let studentId: number;
  let imageFile: string;

  beforeAll(async () => {
    ctx = await createHomeworkTestDb();
    studentId = (await ctx.prisma.student.create({ data: { studentId: 'S301', name: '钱七', passwordHash: 'x' } })).id;
    imageFile = path.join(path.dirname(ctx.root), 'source.jpg');
    await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 150, g: 150, b: 150 } } }).jpeg().toFile(imageFile);
  }, 30000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  test('deletes expired records and their files', async () => {
    const old = new Date('2026-11-20T02:00:00.000Z');
    const sub = await addHomeworkImages({
      studentId,
      homeworkDate: '2026-11-20',
      files: [{ path: imageFile, size: fs.statSync(imageFile).size }],
      now: old,
      client: ctx.prisma,
      root: ctx.root,
    });
    const dir = submissionDir(sub.id, ctx.root);
    expect(fs.existsSync(dir)).toBe(true);
    const result = await cleanupExpiredHomework({ now: new Date('2026-12-07T02:00:00.000Z'), client: ctx.prisma, root: ctx.root });
    expect(result.deleted).toBe(1);
    expect(await ctx.prisma.homeworkSubmission.findUnique({ where: { id: sub.id } })).toBeNull();
    expect(fs.existsSync(dir)).toBe(false);
  });

  test('removes orphan directories but keeps live ones', async () => {
    const live = await ctx.prisma.homeworkSubmission.findFirst({ select: { id: true } });
    if (live) fs.mkdirSync(submissionDir(live.id, ctx.root), { recursive: true });
    const orphan = submissionDir(99999, ctx.root);
    fs.mkdirSync(orphan, { recursive: true });
    fs.writeFileSync(path.join(orphan, 'orphan.jpg'), 'x');
    const removed = await cleanupOrphanHomeworkDirs({ client: ctx.prisma, root: ctx.root });
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(orphan)).toBe(false);
    if (live) expect(fs.existsSync(submissionDir(live.id, ctx.root))).toBe(true);
  });

  test('removes stale temp batches only', async () => {
    const stale = createTempBatchDir(ctx.root);
    const fresh = createTempBatchDir(ctx.root);
    const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
    fs.utimesSync(stale.dir, twoHoursAgo, twoHoursAgo);
    const removed = await cleanupHomeworkTempDirs({ root: ctx.root });
    expect(removed).toBe(1);
    expect(fs.existsSync(stale.dir)).toBe(false);
    expect(fs.existsSync(fresh.dir)).toBe(true);
  });
});
