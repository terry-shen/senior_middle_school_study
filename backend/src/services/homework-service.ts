import { HomeworkImage, HomeworkSubmission, Prisma, PrismaClient } from '@prisma/client';
import prisma from '../lib/prisma';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { normalizeHomeworkImage } from './homework-image';
import {
  HOMEWORK_NEAR_EXPIRY_HOURS,
  computeHomeworkExpiry,
  isAllowedHomeworkDate,
} from './homework-date';
import {
  createTempBatchDir,
  imagePath,
  listSubmissionDirectoryIds,
  listTempBatchDirs,
  moveIntoSubmission,
  safeRemoveDir,
  safeUnlink,
  submissionDir,
} from './homework-storage';

export const HOMEWORK_MAX_IMAGES = 12;
export const HOMEWORK_MAX_SOURCE_BYTES = 10 * 1024 * 1024;

export type HomeworkStatus = 'pending' | 'graded';

export interface HomeworkImageView {
  id: number;
  kind: 'original' | 'graded';
  sortOrder: number;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  storageKey: string;
  createdAt: Date;
}

export interface HomeworkSubmissionView {
  id: number;
  homeworkDate: string;
  status: HomeworkStatus;
  needsRegrade: boolean;
  contentVersion: number;
  submittedAt: Date;
  expiresAt: Date;
  gradedAt: Date | null;
  remainingMs: number;
  originalCount: number;
  gradedCount: number;
  newOriginalCount: number;
  images: HomeworkImageView[];
}

export interface HomeworkStudentView {
  id: number;
  studentNo: string;
  name: string;
}

export interface HomeworkAdminSubmissionView extends HomeworkSubmissionView {
  student: HomeworkStudentView;
  imageCount: number;
}

export class HomeworkError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'HomeworkError';
  }
}

export function toHomeworkSubmissionView(
  submission: HomeworkSubmission & { images: HomeworkImage[] },
  now: Date
): HomeworkSubmissionView {
  const newOriginalCount = submission.gradedAt
    ? submission.images.filter(
        (image) => image.kind === 'original' && image.createdAt.getTime() > submission.gradedAt!.getTime()
      ).length
    : 0;
  return {
    id: submission.id,
    homeworkDate: submission.homeworkDate,
    status: submission.status as HomeworkStatus,
    needsRegrade: submission.needsRegrade,
    contentVersion: submission.contentVersion,
    submittedAt: submission.submittedAt,
    expiresAt: submission.expiresAt,
    gradedAt: submission.gradedAt,
    remainingMs: Math.max(0, submission.expiresAt.getTime() - now.getTime()),
    originalCount: submission.images.filter((image) => image.kind === 'original').length,
    gradedCount: submission.images.filter((image) => image.kind === 'graded').length,
    newOriginalCount,
    images: submission.images
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((image) => ({
        id: image.id,
        kind: image.kind as 'original' | 'graded',
        sortOrder: image.sortOrder,
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
        width: image.width,
        height: image.height,
        storageKey: image.storageKey,
        createdAt: image.createdAt,
      })),
  };
}

export async function listStudentSubmissions(
  studentId: number,
  now: Date,
  client: PrismaClient = prisma
): Promise<HomeworkSubmissionView[]> {
  const rows = await client.homeworkSubmission.findMany({
    where: { studentId, expiresAt: { gt: now } },
    include: { images: true },
    orderBy: [{ homeworkDate: 'desc' }, { submittedAt: 'desc' }],
  });
  return rows.map((row) => toHomeworkSubmissionView(row, now));
}

export async function getStudentSubmission(
  studentId: number,
  submissionId: number,
  now: Date,
  client: PrismaClient = prisma
): Promise<HomeworkSubmissionView> {
  const row = await client.homeworkSubmission.findUnique({
    where: { id: submissionId },
    include: { images: true },
  });
  if (!row) throw new HomeworkError(404, 'NOT_FOUND', '作业不存在');
  if (row.studentId !== studentId) throw new HomeworkError(403, 'FORBIDDEN', '无权访问该作业');
  if (row.expiresAt.getTime() <= now.getTime()) {
    throw new HomeworkError(410, 'EXPIRED', '作业已过期');
  }
  return toHomeworkSubmissionView(row, now);
}

export interface HomeworkUploadFile {
  path: string;
  size: number;
  mimetype?: string;
}

interface PreparedHomeworkImage {
  tempPath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

async function prepareUploadBatch(
  files: HomeworkUploadFile[],
  root: string
): Promise<{ dir: string; images: PreparedHomeworkImage[] }> {
  const batch = createTempBatchDir(root);
  try {
    const images: PreparedHomeworkImage[] = [];
    for (const file of files) {
      const stat = fs.statSync(file.path);
      if (stat.size > HOMEWORK_MAX_SOURCE_BYTES) {
        throw new HomeworkError(413, 'FILE_TOO_LARGE', '单张图片不能超过 10MB');
      }
      const normalized = await normalizeHomeworkImage(fs.readFileSync(file.path));
      const filename = `${randomUUID()}.jpg`;
      const tempPath = path.join(batch.dir, filename);
      fs.writeFileSync(tempPath, normalized.buffer);
      images.push({
        tempPath,
        filename,
        mimeType: normalized.mimeType,
        sizeBytes: normalized.sizeBytes,
        width: normalized.width,
        height: normalized.height,
      });
    }
    return { dir: batch.dir, images };
  } catch (error) {
    safeRemoveDir(batch.dir, root);
    if (error instanceof HomeworkError) throw error;
    throw new HomeworkError(422, 'INVALID_IMAGE', '图片格式不支持或无法解码');
  }
}

export async function addHomeworkImages(input: {
  studentId: number;
  homeworkDate: string;
  files: HomeworkUploadFile[];
  now?: Date;
  client?: PrismaClient;
  root?: string;
}): Promise<HomeworkSubmissionView> {
  const now = input.now ?? new Date();
  const client = input.client ?? prisma;
  const root = input.root ?? process.env.HOMEWORK_DIR ?? path.resolve(process.cwd(), 'homework');
  if (!isAllowedHomeworkDate(input.homeworkDate, now)) {
    throw new HomeworkError(400, 'INVALID_DATE', '作业日期超出允许范围');
  }
  if (input.files.length === 0) throw new HomeworkError(400, 'NO_FILES', '请选择至少一张图片');

  const existing = await client.homeworkSubmission.findUnique({
    where: { studentId_homeworkDate: { studentId: input.studentId, homeworkDate: input.homeworkDate } },
    include: { images: true },
  });
  if (existing && existing.expiresAt.getTime() <= now.getTime()) {
    throw new HomeworkError(410, 'EXPIRED', '作业已过期');
  }
  const originalImages = existing?.images.filter((image) => image.kind === 'original') ?? [];
  if (originalImages.length + input.files.length > HOMEWORK_MAX_IMAGES) {
    throw new HomeworkError(400, 'TOO_MANY_IMAGES', `每个作业包最多 ${HOMEWORK_MAX_IMAGES} 张原图`);
  }

  const batch = await prepareUploadBatch(input.files, root);
  let submissionId = existing?.id;
  try {
    if (!submissionId) {
      const created = await client.homeworkSubmission.create({
        data: {
          studentId: input.studentId,
          homeworkDate: input.homeworkDate,
          submittedAt: now,
          expiresAt: computeHomeworkExpiry(now),
          status: 'pending',
          contentVersion: 1,
        },
      });
      submissionId = created.id;
    }

    const startOrder = originalImages.length
      ? Math.max(...originalImages.map((image) => image.sortOrder)) + 1
      : 1;
    const moved = batch.images.map((image, index) => ({
      ...image,
      sortOrder: startOrder + index,
      storageKey: moveIntoSubmission(image.tempPath, submissionId as number, image.filename, root),
    }));

    await client.$transaction(async (tx) => {
      await tx.homeworkImage.createMany({
        data: moved.map((image) => ({
          submissionId: submissionId as number,
          kind: 'original',
          sortOrder: image.sortOrder,
          storageKey: image.storageKey,
          mimeType: image.mimeType,
          sizeBytes: image.sizeBytes,
          width: image.width,
          height: image.height,
          createdAt: now,
        })),
      });
      if (existing) {
        await tx.homeworkSubmission.update({
          where: { id: submissionId },
          data: {
            contentVersion: { increment: 1 },
            ...(existing.status === 'graded' ? { needsRegrade: true } : {}),
          },
        });
      }
    });

    const row = await client.homeworkSubmission.findUnique({
      where: { id: submissionId },
      include: { images: true },
    });
    if (!row) throw new HomeworkError(404, 'NOT_FOUND', '作业不存在');
    return toHomeworkSubmissionView(row, now);
  } catch (error) {
    if (error instanceof HomeworkError) throw error;
    throw new HomeworkError(500, 'SAVE_FAILED', '作业保存失败');
  } finally {
    safeRemoveDir(batch.dir, root);
  }
}

export async function deleteHomeworkImage(input: {
  studentId: number;
  submissionId: number;
  imageId: number;
  now?: Date;
  client?: PrismaClient;
  root?: string;
}): Promise<void> {
  const now = input.now ?? new Date();
  const client = input.client ?? prisma;
  const root = input.root ?? process.env.HOMEWORK_DIR ?? path.resolve(process.cwd(), 'homework');
  const submission = await client.homeworkSubmission.findUnique({
    where: { id: input.submissionId },
    include: { images: true },
  });
  if (!submission) throw new HomeworkError(404, 'NOT_FOUND', '作业不存在');
  if (submission.studentId !== input.studentId) throw new HomeworkError(403, 'FORBIDDEN', '无权访问该作业');
  if (submission.expiresAt.getTime() <= now.getTime()) throw new HomeworkError(410, 'EXPIRED', '作业已过期');
  const image = submission.images.find((row) => row.id === input.imageId);
  if (!image) throw new HomeworkError(404, 'NOT_FOUND', '图片不存在');
  const isNewOriginal =
    image.kind === 'original' &&
    submission.gradedAt !== null &&
    image.createdAt.getTime() > submission.gradedAt.getTime();
  if (submission.status === 'graded' && !isNewOriginal) {
    throw new HomeworkError(409, 'GRADED', '已参与上次批改的图片不能删除');
  }

  const isLast = submission.images.length === 1;
  const remainingNewOriginals = submission.images.filter(
    (row) =>
      row.id !== image.id &&
      row.kind === 'original' &&
      submission.gradedAt !== null &&
      row.createdAt.getTime() > submission.gradedAt.getTime()
  ).length;
  const clearRegrade = submission.status === 'graded' && remainingNewOriginals === 0;
  await client.$transaction(async (tx) => {
    await tx.homeworkImage.delete({ where: { id: image.id } });
    if (isLast) {
      await tx.homeworkSubmission.delete({ where: { id: submission.id } });
    } else {
      await tx.homeworkSubmission.update({
        where: { id: submission.id },
        data: { contentVersion: { increment: 1 }, ...(clearRegrade ? { needsRegrade: false } : {}) },
      });
    }
  });

  if (isLast) {
    safeRemoveDir(submissionDir(submission.id, root), root);
  } else {
    safeUnlink(imagePath(image.storageKey, root), root);
  }
}

export interface HomeworkAccessibleImage {
  image: HomeworkImage & { submission: HomeworkSubmission };
  filePath: string;
  mimeType: string;
}

export async function getHomeworkImageForUser(input: {
  userId: number;
  role: string;
  imageId: number;
  now?: Date;
  client?: PrismaClient;
  root?: string;
}): Promise<HomeworkAccessibleImage> {
  const now = input.now ?? new Date();
  const client = input.client ?? prisma;
  const root = input.root ?? process.env.HOMEWORK_DIR ?? path.resolve(process.cwd(), 'homework');
  const image = await client.homeworkImage.findUnique({
    where: { id: input.imageId },
    include: { submission: true },
  });
  if (!image) throw new HomeworkError(404, 'NOT_FOUND', '图片不存在');
  if (image.submission.expiresAt.getTime() <= now.getTime()) {
    throw new HomeworkError(410, 'EXPIRED', '作业已过期');
  }
  if (input.role !== 'admin' && image.submission.studentId !== input.userId) {
    throw new HomeworkError(403, 'FORBIDDEN', '无权访问该图片');
  }
  const filePath = imagePath(image.storageKey, root);
  if (!fs.existsSync(filePath)) throw new HomeworkError(404, 'NOT_FOUND', '图片文件不存在');
  return { image, filePath, mimeType: 'image/jpeg' };
}

export async function listAdminSubmissions(input: {
  date?: string;
  studentId?: number;
  status?: string;
  page?: number;
  limit?: number;
  now?: Date;
  client?: PrismaClient;
}): Promise<{
  items: HomeworkAdminSubmissionView[];
  total: number;
  page: number;
  limit: number;
  summary: { pending: number; needsRegrade: number; nearExpiry: number };
}> {
  const now = input.now ?? new Date();
  const client = input.client ?? prisma;
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const limit = Math.min(50, Math.max(1, Math.floor(input.limit ?? 20)));
  const where: Prisma.HomeworkSubmissionWhereInput = { expiresAt: { gt: now } };
  if (input.date) where.homeworkDate = input.date;
  if (input.studentId) where.studentId = input.studentId;
  if (input.status) {
    if (input.status === 'needs_regrade') {
      where.status = 'graded';
      where.needsRegrade = true;
    } else if (input.status === 'pending' || input.status === 'graded') {
      where.status = input.status;
    } else {
      throw new HomeworkError(400, 'INVALID_STATUS', '批改状态非法');
    }
  }

  const nearExpiryBefore = new Date(now.getTime() + HOMEWORK_NEAR_EXPIRY_HOURS * 3600_000);
  const [rows, total, pending, needsRegrade, nearExpiry] = await Promise.all([
    client.homeworkSubmission.findMany({
      where,
      include: { images: true, student: { select: { id: true, studentId: true, name: true } } },
      orderBy: [{ submittedAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    client.homeworkSubmission.count({ where }),
    client.homeworkSubmission.count({ where: { expiresAt: { gt: now }, status: 'pending' } }),
    client.homeworkSubmission.count({ where: { expiresAt: { gt: now }, status: 'graded', needsRegrade: true } }),
    client.homeworkSubmission.count({
      where: {
        expiresAt: { gt: now, lte: nearExpiryBefore },
        OR: [{ status: 'pending' }, { status: 'graded', needsRegrade: true }],
      },
    }),
  ]);

  return {
    total,
    page,
    limit,
    summary: { pending, needsRegrade, nearExpiry },
    items: rows.map((row) => ({
      ...toHomeworkSubmissionView(row, now),
      imageCount: row.images.length,
      student: {
        id: row.student.id,
        studentNo: row.student.studentId,
        name: row.student.name,
      },
    })),
  };
}

export async function getAdminSubmission(
  submissionId: number,
  now: Date,
  client: PrismaClient = prisma
): Promise<HomeworkAdminSubmissionView> {
  const row = await client.homeworkSubmission.findUnique({
    where: { id: submissionId },
    include: { images: true, student: { select: { id: true, studentId: true, name: true } } },
  });
  if (!row) throw new HomeworkError(404, 'NOT_FOUND', '作业不存在');
  if (row.expiresAt.getTime() <= now.getTime()) throw new HomeworkError(410, 'EXPIRED', '作业已过期');
  return {
    ...toHomeworkSubmissionView(row, now),
    imageCount: row.images.length,
    student: { id: row.student.id, studentNo: row.student.studentId, name: row.student.name },
  };
}

export function homeworkDownloadFilename(
  student: { studentId: string; name: string },
  submission: { homeworkDate: string },
  image: { sortOrder: number; kind: string }
): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|\r\n]/g, '_').trim() || '未命名';
  const page = String(image.sortOrder).padStart(2, '0');
  const kind = image.kind === 'graded' ? '批改' : '原图';
  return `${safe(student.studentId)}_${safe(student.name)}_${safe(submission.homeworkDate)}_${kind}_${page}.jpg`;
}

async function replaceGradedRows(
  client: PrismaClient,
  submissionId: number,
  expectedVersion: number,
  now: Date,
  images: Array<{ storageKey: string; sortOrder: number; mimeType: string; sizeBytes: number; width: number; height: number }>
): Promise<HomeworkImage[]> {
  return client.$transaction(async (tx) => {
    const current = await tx.homeworkSubmission.findUnique({ where: { id: submissionId } });
    if (!current) throw new HomeworkError(404, 'NOT_FOUND', '作业不存在');
    if (current.expiresAt.getTime() <= now.getTime()) throw new HomeworkError(410, 'EXPIRED', '作业已过期');
    if (current.contentVersion !== expectedVersion) {
      throw new HomeworkError(409, 'VERSION_CONFLICT', '作业内容已更新，请刷新后重试');
    }
    const oldImages = await tx.homeworkImage.findMany({ where: { submissionId, kind: 'graded' } });
    await tx.homeworkImage.deleteMany({ where: { submissionId, kind: 'graded' } });
    await tx.homeworkImage.createMany({
      data: images.map((image) => ({ submissionId, kind: 'graded', ...image, createdAt: now })),
    });
    await tx.homeworkSubmission.update({
      where: { id: submissionId },
      data: {
        status: 'graded',
        needsRegrade: false,
        gradedAt: now,
        contentVersion: { increment: 1 },
      },
    });
    return oldImages;
  });
}

export async function gradeHomeworkSubmission(input: {
  submissionId: number;
  expectedVersion: number;
  files: HomeworkUploadFile[];
  now?: Date;
  client?: PrismaClient;
  root?: string;
}): Promise<HomeworkSubmissionView> {
  const now = input.now ?? new Date();
  const client = input.client ?? prisma;
  const root = input.root ?? process.env.HOMEWORK_DIR ?? path.resolve(process.cwd(), 'homework');
  if (input.files.length === 0) throw new HomeworkError(400, 'NO_FILES', '请选择至少一张批改图');
  if (input.files.length > HOMEWORK_MAX_IMAGES) {
    throw new HomeworkError(400, 'TOO_MANY_IMAGES', `每次最多上传 ${HOMEWORK_MAX_IMAGES} 张批改图`);
  }
  const before = await client.homeworkSubmission.findUnique({ where: { id: input.submissionId } });
  if (!before) throw new HomeworkError(404, 'NOT_FOUND', '作业不存在');
  if (before.expiresAt.getTime() <= now.getTime()) throw new HomeworkError(410, 'EXPIRED', '作业已过期');

  const batch = await prepareUploadBatch(input.files, root);
  const moved: string[] = [];
  let oldImages: HomeworkImage[] = [];
  try {
    const rows = batch.images.map((image, index) => {
      const storageKey = moveIntoSubmission(image.tempPath, input.submissionId, image.filename, root);
      moved.push(storageKey);
      return {
        storageKey,
        sortOrder: index + 1,
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
        width: image.width,
        height: image.height,
      };
    });
    oldImages = await replaceGradedRows(client, input.submissionId, input.expectedVersion, now, rows);
  } catch (error) {
    for (const key of moved) safeUnlink(imagePath(key, root), root);
    if (error instanceof HomeworkError) throw error;
    throw new HomeworkError(500, 'SAVE_FAILED', '批改图保存失败');
  } finally {
    safeRemoveDir(batch.dir, root);
  }

  for (const image of oldImages) {
    try {
      safeUnlink(imagePath(image.storageKey, root), root);
    } catch {
      // The row is already gone; the orphan sweep will retry the file.
    }
  }

  const row = await client.homeworkSubmission.findUnique({
    where: { id: input.submissionId },
    include: { images: true },
  });
  if (!row) throw new HomeworkError(404, 'NOT_FOUND', '作业不存在');
  return toHomeworkSubmissionView(row, now);
}

export async function cleanupExpiredHomework(input: {
  now?: Date;
  batchSize?: number;
  client?: PrismaClient;
  root?: string;
}): Promise<{ deleted: number; failed: number }> {
  const now = input.now ?? new Date();
  const client = input.client ?? prisma;
  const root = input.root ?? process.env.HOMEWORK_DIR ?? path.resolve(process.cwd(), 'homework');
  const rows = await client.homeworkSubmission.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: Math.min(100, Math.max(1, input.batchSize ?? 50)),
  });
  let deleted = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await client.homeworkSubmission.delete({ where: { id: row.id } });
      safeRemoveDir(submissionDir(row.id, root), root);
      deleted += 1;
    } catch (error) {
      failed += 1;
      console.error(`Homework cleanup failed for submission ${row.id}:`, error);
    }
  }
  return { deleted, failed };
}

export async function cleanupOrphanHomeworkDirs(input: {
  client?: PrismaClient;
  root?: string;
}): Promise<number> {
  const client = input.client ?? prisma;
  const root = input.root ?? process.env.HOMEWORK_DIR ?? path.resolve(process.cwd(), 'homework');
  const rows = await client.homeworkSubmission.findMany({ select: { id: true } });
  const live = new Set(rows.map((row) => row.id));
  let removed = 0;
  for (const id of listSubmissionDirectoryIds(root)) {
    if (!live.has(id)) {
      safeRemoveDir(submissionDir(id, root), root);
      removed += 1;
    }
  }
  return removed;
}

export async function cleanupHomeworkTempDirs(input: {
  now?: Date;
  maxAgeMs?: number;
  root?: string;
}): Promise<number> {
  const now = input.now ?? new Date();
  const root = input.root ?? process.env.HOMEWORK_DIR ?? path.resolve(process.cwd(), 'homework');
  const cutoff = now.getTime() - (input.maxAgeMs ?? 3600_000);
  let removed = 0;
  for (const dir of listTempBatchDirs(root)) {
    try {
      if (fs.statSync(dir).mtimeMs < cutoff) {
        safeRemoveDir(dir, root);
        removed += 1;
      }
    } catch {
      // A concurrent upload may have removed it already.
    }
  }
  return removed;
}
