import { Router, Request, Response } from 'express';
import multer from 'multer';
import * as fs from 'fs';
import * as path from 'path';
import { requireAdmin, requireAuth, requireStudent } from '../middleware/permission';


import prisma from '../lib/prisma';
import { HOMEWORK_DIR } from '../services/homework-storage';
import {
  HOMEWORK_MAX_IMAGES,
  HOMEWORK_MAX_SOURCE_BYTES,
  HomeworkError,
  addHomeworkImages,
  cleanupHomeworkTempDirs,
  cleanupOrphanHomeworkDirs,
  cleanupExpiredHomework,
  deleteHomeworkImage,
  getAdminSubmission,
  getHomeworkImageForUser,
  getStudentSubmission,
  gradeHomeworkSubmission,
  homeworkDownloadFilename,
  listAdminSubmissions,
  listStudentSubmissions,
} from '../services/homework-service';

const router = Router();
const incomingDir = path.join(HOMEWORK_DIR, '.tmp', 'incoming');
fs.mkdirSync(incomingDir, { recursive: true });

const upload = multer({
  dest: incomingDir,
  limits: { fileSize: HOMEWORK_MAX_SOURCE_BYTES, files: HOMEWORK_MAX_IMAGES },
});

function sendError(res: Response, error: unknown) {
  if (error instanceof HomeworkError) {
    return res.status(error.status).json({ success: false, code: error.code, error: error.message });
  }
  const multerCode = (error as { code?: string })?.code;
  if (multerCode === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, code: 'FILE_TOO_LARGE', error: '单张图片不能超过 10MB' });
  }
  if (multerCode === 'LIMIT_FILE_COUNT') {
    return res.status(400).json({ success: false, code: 'TOO_MANY_IMAGES', error: `每个作业包最多 ${HOMEWORK_MAX_IMAGES} 张图片` });
  }
  console.error('Homework request failed:', error);
  return res.status(500).json({ success: false, error: '作业请求失败' });
}

function uploadedFiles(req: Request): Express.Multer.File[] {
  return (req.files as Express.Multer.File[] | undefined) ?? [];
}

function removeUploads(files: Express.Multer.File[]) {
  for (const file of files) fs.rmSync(file.path, { force: true });
}

router.get('/submissions', requireAuth, async (req: Request, res: Response) => {
  if (!req.user || req.user.role !== 'student') {
    return res.status(403).json({ success: false, error: '仅学生可查看自己的作业' });
  }
  try {
    const items = await listStudentSubmissions(req.user.id, new Date());
    return res.json({ success: true, items });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/submissions', requireStudent, upload.array('images', HOMEWORK_MAX_IMAGES), async (req: Request, res: Response) => {
  const files = uploadedFiles(req);
  try {
    if (!req.user || req.user.role !== 'student') {
      return res.status(403).json({ success: false, error: '仅学生可提交作业' });
    }
    const homeworkDate = String(req.body?.homeworkDate ?? '').trim();
    const submission = await addHomeworkImages({
      studentId: req.user.id,
      homeworkDate,
      files,
    });
    return res.status(201).json({ success: true, submission });
  } catch (error) {
    return sendError(res, error);
  } finally {
    removeUploads(files);
  }
});

function positiveInt(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new HomeworkError(400, 'INVALID_ID', 'ID 非法');
  return parsed;
}

router.get('/submissions/:id', requireAuth, async (req: Request, res: Response) => {
  if (!req.user || req.user.role !== 'student') {
    return res.status(403).json({ success: false, error: '仅学生可查看自己的作业' });
  }
  try {
    const submission = await getStudentSubmission(req.user.id, positiveInt(req.params.id), new Date());
    return res.json({ success: true, submission });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/submissions/:id/images/:imageId', requireStudent, async (req: Request, res: Response) => {
  try {
    if (!req.user || req.user.role !== 'student') {
      return res.status(403).json({ success: false, error: '仅学生可删除作业图片' });
    }
    await deleteHomeworkImage({
      studentId: req.user.id,
      submissionId: positiveInt(req.params.id),
      imageId: positiveInt(req.params.imageId),
    });
    return res.json({ success: true });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/images/:id/content', requireAuth, async (req: Request, res: Response) => {
  try {
    if (!req.user) return res.status(401).json({ success: false, error: '请先登录' });
    const access = await getHomeworkImageForUser({
      userId: req.user.id,
      role: req.user.role,
      imageId: positiveInt(req.params.id),
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type(access.mimeType);
    return res.sendFile(access.filePath);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/images/:id/download', requireAuth, async (req: Request, res: Response) => {
  try {
    if (!req.user) return res.status(401).json({ success: false, error: '请先登录' });
    const access = await getHomeworkImageForUser({
      userId: req.user.id,
      role: req.user.role,
      imageId: positiveInt(req.params.id),
    });
    const student = await prisma.student.findUnique({
      where: { id: access.image.submission.studentId },
      select: { studentId: true, name: true },
    });
    if (!student) throw new HomeworkError(404, 'NOT_FOUND', '学生不存在');
    const filename = homeworkDownloadFilename(student, access.image.submission, access.image);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Pragma', 'no-cache');
    return res.download(access.filePath, filename);
  } catch (error) {
    return sendError(res, error);
  }
});

function optionalPositiveInt(value: unknown): number | undefined {
  if (value === undefined || value === '') return undefined;
  return positiveInt(String(value));
}

router.get('/admin/submissions', requireAdmin, async (req: Request, res: Response) => {
  try {
    const result = await listAdminSubmissions({
      date: typeof req.query.date === 'string' ? req.query.date : undefined,
      studentId: optionalPositiveInt(req.query.studentId),
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      page: optionalPositiveInt(req.query.page),
      limit: optionalPositiveInt(req.query.limit),
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/admin/submissions/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const submission = await getAdminSubmission(positiveInt(req.params.id), new Date());
    return res.json({ success: true, submission });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/admin/submissions/:id/grade', requireAdmin, upload.array('images', HOMEWORK_MAX_IMAGES), async (req: Request, res: Response) => {
  const files = uploadedFiles(req);
  try {
    const expectedVersion = Number(req.body?.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion <= 0) {
      throw new HomeworkError(400, 'INVALID_VERSION', '内容版本非法');
    }
    const submission = await gradeHomeworkSubmission({
      submissionId: positiveInt(req.params.id),
      expectedVersion,
      files,
    });
    return res.json({ success: true, submission });
  } catch (error) {
    return sendError(res, error);
  } finally {
    removeUploads(files);
  }
});

router.post('/cleanup/run', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const expired = await cleanupExpiredHomework({});
    const orphans = await cleanupOrphanHomeworkDirs({});
    const temps = await cleanupHomeworkTempDirs({});
    return res.json({ success: true, ...expired, orphans, temps });
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
