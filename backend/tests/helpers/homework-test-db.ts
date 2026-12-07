import { execSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

export interface HomeworkTestDb {
  prisma: PrismaClient;
  root: string;
  cleanup: () => Promise<void>;
}

export async function createHomeworkTestDb(): Promise<HomeworkTestDb> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'homework-test-'));
  const dbPath = path.join(base, 'test.db');
  const url = `file:${dbPath.replace(/\\/g, '/')}`;
  const repoRoot = path.resolve(__dirname, '../..');
  execSync('npx prisma db push --skip-generate', {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const root = path.join(base, 'homework');
  return {
    prisma,
    root,
    cleanup: async () => {
      await prisma.$disconnect();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}
