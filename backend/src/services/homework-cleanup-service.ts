import {
  cleanupExpiredHomework,
  cleanupHomeworkTempDirs,
  cleanupOrphanHomeworkDirs,
} from './homework-service';

let running = false;

async function runCleanup() {
  if (running) return;
  running = true;
  try {
    const expired = await cleanupExpiredHomework({});
    const orphans = await cleanupOrphanHomeworkDirs({});
    const temps = await cleanupHomeworkTempDirs({});
    if (expired.deleted || expired.failed || orphans || temps) {
      console.log(
        `Homework cleanup: expired=${expired.deleted}, failed=${expired.failed}, orphans=${orphans}, temps=${temps}`
      );
    }
  } catch (error) {
    console.error('Homework cleanup task failed:', error);
  } finally {
    running = false;
  }
}

export function startHomeworkCleanup(): void {
  setTimeout(runCleanup, 60_000);
  setInterval(runCleanup, 3_600_000);
}
