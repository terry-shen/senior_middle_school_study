import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  createTempBatchDir,
  initHomeworkStorage,
  resolveWithinRoot,
  safeRemoveDir,
  submissionDir,
} from '../../src/services/homework-storage';

describe('homework storage paths', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'homework-storage-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('resolves a storage key inside the homework root', () => {
    const full = resolveWithinRoot(root, '12/photo.jpg');
    expect(full).toBe(path.join(root, '12', 'photo.jpg'));
  });

  it('rejects traversal and absolute storage keys', () => {
    expect(() => resolveWithinRoot(root, '../outside.jpg')).toThrow(/逃逸/);
    expect(() => resolveWithinRoot(root, '12/../../outside.jpg')).toThrow(/逃逸/);
    expect(() => resolveWithinRoot(root, path.resolve(root, '..', 'outside.jpg'))).toThrow(/逃逸/);
    expect(() => resolveWithinRoot(root, '/etc/passwd')).toThrow(/逃逸/);
  });

  it('builds one directory per submission and rejects invalid ids', () => {
    expect(submissionDir(42, root)).toBe(path.join(root, '42'));
    expect(() => submissionDir(0, root)).toThrow(/非法/);
    expect(() => submissionDir(-1, root)).toThrow(/非法/);
    expect(() => submissionDir(1.5, root)).toThrow(/非法/);
  });

  it('creates a unique temp batch under .tmp and removes only that batch', () => {
    initHomeworkStorage(root);

    const first = createTempBatchDir(root);
    const second = createTempBatchDir(root);

    expect(first.batchId).not.toBe(second.batchId);
    expect(first.dir).toBe(path.join(root, '.tmp', first.batchId));
    expect(fs.statSync(first.dir).isDirectory()).toBe(true);
    expect(fs.statSync(second.dir).isDirectory()).toBe(true);

    safeRemoveDir(first.dir, root);

    expect(fs.existsSync(first.dir)).toBe(false);
    expect(fs.existsSync(second.dir)).toBe(true);
  });

  it('refuses to remove the homework root or a path outside it', () => {
    initHomeworkStorage(root);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'homework-outside-'));

    try {
      expect(() => safeRemoveDir(root, root)).toThrow(/拒绝/);
      expect(() => safeRemoveDir(outside, root)).toThrow(/逃逸|拒绝/);
      expect(fs.existsSync(outside)).toBe(true);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
