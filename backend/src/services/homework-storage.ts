/**
 * Private homework photo storage.
 *
 * Homework files deliberately live outside /uploads. Every path is resolved
 * against HOMEWORK_DIR so a malformed storage key cannot escape the directory.
 */

import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

export const HOMEWORK_DIR =
  process.env.HOMEWORK_DIR?.trim() || path.resolve(process.cwd(), 'homework');
export const HOMEWORK_TEMP_DIRNAME = '.tmp';

export function resolveWithinRoot(root: string, relative: string): string {
  const rootResolved = path.resolve(root);
  const target = path.resolve(rootResolved, relative);
  const rel = path.relative(rootResolved, target);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    return target;
  }
  throw new Error('作业文件路径逃逸 HOMEWORK_DIR');
}

export function assertSubmissionId(id: number): void {
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('作业包 ID 非法');
  }
}

export function submissionDir(submissionId: number, root = HOMEWORK_DIR): string {
  assertSubmissionId(submissionId);
  return resolveWithinRoot(root, String(submissionId));
}

export function tempRoot(root = HOMEWORK_DIR): string {
  return resolveWithinRoot(root, HOMEWORK_TEMP_DIRNAME);
}

export function createTempBatchDir(root = HOMEWORK_DIR): { batchId: string; dir: string } {
  const batchId = randomUUID();
  const dir = resolveWithinRoot(tempRoot(root), batchId);
  fs.mkdirSync(dir, { recursive: true });
  return { batchId, dir };
}

export function storageKeyFor(submissionId: number, filename: string): string {
  assertSubmissionId(submissionId);
  const base = path.basename(filename);
  if (!base || base === '.' || base === '..' || base.includes('\0')) {
    throw new Error('作业文件名非法');
  }
  return `${submissionId}/${base}`;
}

export function imagePath(storageKey: string, root = HOMEWORK_DIR): string {
  return resolveWithinRoot(root, storageKey);
}

export function initHomeworkStorage(root = HOMEWORK_DIR): void {
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(tempRoot(root), { recursive: true });
}

export function safeRemoveDir(dir: string, root = HOMEWORK_DIR): void {
  const rootResolved = path.resolve(root);
  const target = resolveWithinRoot(root, path.resolve(dir));
  if (target === rootResolved) {
    throw new Error('拒绝删除作业根目录');
  }
  fs.rmSync(target, { recursive: true, force: true });
}

export function safeUnlink(file: string, root = HOMEWORK_DIR): void {
  const target = resolveWithinRoot(root, path.resolve(file));
  fs.rmSync(target, { force: true });
}

export function moveIntoSubmission(
  tempFile: string,
  submissionId: number,
  filename: string,
  root = HOMEWORK_DIR
): string {
  const dir = submissionDir(submissionId, root);
  fs.mkdirSync(dir, { recursive: true });
  const target = resolveWithinRoot(dir, filename);
  fs.renameSync(tempFile, target);
  return storageKeyFor(submissionId, filename);
}

export function listSubmissionDirectoryIds(root = HOMEWORK_DIR): number[] {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => Number(entry.name))
    .filter((id) => Number.isInteger(id) && id > 0);
}

export function listTempBatchDirs(root = HOMEWORK_DIR): string[] {
  const dir = tempRoot(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(dir, entry.name));
}
