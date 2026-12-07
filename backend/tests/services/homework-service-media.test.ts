import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import {
  addHomeworkImages,
  deleteHomeworkImage,
  getHomeworkImageForUser,
} from '../../src/services/homework-service';
import { imagePath, submissionDir } from '../../src/services/homework-storage';
import { createHomeworkTestDb, HomeworkTestDb } from '../helpers/homework-test-db';

describe('homework service: delete and media access', () => {
  let ctx: HomeworkTestDb;
  let ownerId: number;
  let otherId: number;
  let imageFile: string;
  const now = new Date('2026-12-07T02:00:00.000Z');

  beforeAll(async () => {
    ctx = await createHomeworkTestDb();
    ownerId = (await ctx.prisma.student.create({ data: { studentId: 'S101', name: '王五', passwordHash: 'x' } })).id;
    otherId = (await ctx.prisma.student.create({ data: { studentId: 'S102', name: '赵六', passwordHash: 'x' } })).id;
    imageFile = path.join(path.dirname(ctx.root), 'source.jpg');
    await sharp({ create: { width: 50, height: 50, channels: 3, background: { r: 200, g: 200, b: 200 } } })
      .jpeg()
      .toFile(imageFile);
  }, 30000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  const upload = (count: number) =>
    Array.from({ length: count }, () => ({ path: imageFile, size: fs.statSync(imageFile).size }));

  test('deletes one image and then the empty package', async () => {
    const sub = await addHomeworkImages({ studentId: ownerId, homeworkDate: '2026-12-07', files: upload(2), now, client: ctx.prisma, root: ctx.root });
    const [first, second] = sub.images;
    await deleteHomeworkImage({ studentId: ownerId, submissionId: sub.id, imageId: first.id, now, client: ctx.prisma, root: ctx.root });
    expect(fs.existsSync(imagePath(first.storageKey, ctx.root))).toBe(false);
    const after = await ctx.prisma.homeworkSubmission.findUnique({ where: { id: sub.id }, include: { images: true } });
    expect(after?.contentVersion).toBe(2);
    expect(after?.images).toHaveLength(1);

    await deleteHomeworkImage({ studentId: ownerId, submissionId: sub.id, imageId: second.id, now, client: ctx.prisma, root: ctx.root });
    expect(await ctx.prisma.homeworkSubmission.findUnique({ where: { id: sub.id } })).toBeNull();
    expect(fs.existsSync(submissionDir(sub.id, ctx.root))).toBe(false);
  });

  test('allows the owner and admin, but rejects another student and expired access', async () => {
    const sub = await addHomeworkImages({ studentId: ownerId, homeworkDate: '2026-12-06', files: upload(1), now, client: ctx.prisma, root: ctx.root });
    const imageId = sub.images[0].id;
    const own = await getHomeworkImageForUser({ userId: ownerId, role: 'student', imageId, now, client: ctx.prisma, root: ctx.root });
    expect(fs.existsSync(own.filePath)).toBe(true);
    await expect(getHomeworkImageForUser({ userId: ownerId, role: 'student', imageId: 9999, now, client: ctx.prisma, root: ctx.root })).rejects.toMatchObject({ status: 404 });

    const other = await addHomeworkImages({ studentId: otherId, homeworkDate: '2026-12-06', files: upload(1), now, client: ctx.prisma, root: ctx.root });
    await expect(getHomeworkImageForUser({ userId: ownerId, role: 'student', imageId: other.images[0].id, now, client: ctx.prisma, root: ctx.root })).rejects.toMatchObject({ status: 403 });
    const admin = await getHomeworkImageForUser({ userId: 1, role: 'admin', imageId: other.images[0].id, now, client: ctx.prisma, root: ctx.root });
    expect(admin.mimeType).toBe('image/jpeg');

    await ctx.prisma.homeworkSubmission.update({ where: { id: other.id }, data: { expiresAt: new Date(now.getTime() - 1) } });
    await expect(getHomeworkImageForUser({ userId: 1, role: 'admin', imageId: other.images[0].id, now, client: ctx.prisma, root: ctx.root })).rejects.toMatchObject({ status: 410 });
  });
});
