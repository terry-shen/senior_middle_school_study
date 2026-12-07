import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { HomeworkError, addHomeworkImages, getStudentSubmission, listStudentSubmissions } from '../../src/services/homework-service';
import { imagePath } from '../../src/services/homework-storage';
import { createHomeworkTestDb, HomeworkTestDb } from '../helpers/homework-test-db';

describe('homework service: student submissions', () => {
  let ctx: HomeworkTestDb;
  let studentId: number;
  let otherStudentId: number;
  let imageFile: string;
  const now = new Date('2026-12-07T02:00:00.000Z');

  beforeAll(async () => {
    ctx = await createHomeworkTestDb();
    const student = await ctx.prisma.student.create({
      data: { studentId: 'S001', name: '张三', passwordHash: 'x' },
    });
    studentId = student.id;
    const other = await ctx.prisma.student.create({
      data: { studentId: 'S002', name: '李四', passwordHash: 'x' },
    });
    otherStudentId = other.id;
    imageFile = path.join(path.dirname(ctx.root), 'source.jpg');
    await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: 255, g: 255, b: 255 } } })
      .jpeg()
      .toFile(imageFile);
  }, 30000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  const upload = (count: number) =>
    Array.from({ length: count }, () => ({
      path: imageFile,
      size: fs.statSync(imageFile).size,
      mimetype: 'image/jpeg',
    }));

  test('creates a daily package, appends images and keeps first submission time', async () => {
    const created = await addHomeworkImages({
      studentId,
      homeworkDate: '2026-12-07',
      files: upload(2),
      now,
      client: ctx.prisma,
      root: ctx.root,
    });
    expect(created.status).toBe('pending');
    expect(created.contentVersion).toBe(1);
    expect(created.images).toHaveLength(2);
    expect(created.expiresAt.toISOString()).toBe('2026-12-14T02:00:00.000Z');
    expect(created.images.every((image) => fs.existsSync(imagePath(image.storageKey, ctx.root)))).toBe(true);

    const appended = await addHomeworkImages({
      studentId,
      homeworkDate: '2026-12-07',
      files: upload(1),
      now: new Date(now.getTime() + 3600_000),
      client: ctx.prisma,
      root: ctx.root,
    });
    expect(appended.id).toBe(created.id);
    expect(appended.contentVersion).toBe(2);
    expect(appended.images.map((image) => image.sortOrder)).toEqual([1, 2, 3]);
    expect(appended.submittedAt.toISOString()).toBe(now.toISOString());
  });

  test('rejects a package over 12 images before writing anything', async () => {
    await expect(
      addHomeworkImages({
        studentId,
        homeworkDate: '2026-12-07',
        files: upload(11),
        now,
        client: ctx.prisma,
        root: ctx.root,
      })
    ).rejects.toMatchObject({ status: 400, code: 'TOO_MANY_IMAGES' });
    const count = await ctx.prisma.homeworkImage.count();
    expect(count).toBe(3);
  });

  test('hides expired packages and rejects another student', async () => {
    const created = await addHomeworkImages({
      studentId: otherStudentId,
      homeworkDate: '2026-12-06',
      files: upload(1),
      now,
      client: ctx.prisma,
      root: ctx.root,
    });
    await ctx.prisma.homeworkSubmission.update({
      where: { id: created.id },
      data: { expiresAt: new Date(now.getTime() - 1) },
    });
    expect(await listStudentSubmissions(otherStudentId, now, ctx.prisma)).toHaveLength(0);
    await expect(getStudentSubmission(studentId, created.id, now, ctx.prisma)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
  });

  test('allows a graded package to receive new original pages', async () => {
    const created = await addHomeworkImages({
      studentId,
      homeworkDate: '2026-12-06',
      files: upload(1),
      now,
      client: ctx.prisma,
      root: ctx.root,
    });
    await ctx.prisma.homeworkSubmission.update({
      where: { id: created.id },
      data: { status: 'graded', gradedAt: now },
    });
    const appended = await addHomeworkImages({
      studentId,
      homeworkDate: '2026-12-06',
      files: upload(1),
      now: new Date(now.getTime() + 1000),
      client: ctx.prisma,
      root: ctx.root,
    });
    expect(appended.status).toBe('graded');
    expect(appended.needsRegrade).toBe(true);
    expect(appended.originalCount).toBe(2);
    expect(appended.gradedCount).toBe(0);
  });
});
