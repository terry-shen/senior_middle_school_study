const API_BASE = '/api';

export type HomeworkStatus = 'pending' | 'graded';
export type HomeworkImageKind = 'original' | 'graded';

export interface HomeworkImage {
  id: number;
  kind: HomeworkImageKind;
  sortOrder: number;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  storageKey: string;
  createdAt: string;
}

export interface HomeworkSubmission {
  id: number;
  homeworkDate: string;
  status: HomeworkStatus;
  needsRegrade: boolean;
  contentVersion: number;
  submittedAt: string;
  expiresAt: string;
  gradedAt: string | null;
  remainingMs: number;
  originalCount: number;
  gradedCount: number;
  newOriginalCount: number;
  images: HomeworkImage[];
  imageCount?: number;
  student?: { id: number; studentNo: string; name: string };
}

export interface HomeworkSummary {
  pending: number;
  needsRegrade: number;
  nearExpiry: number;
}

export interface AdminHomeworkList {
  items: HomeworkSubmission[];
  total: number;
  page: number;
  limit: number;
  summary: HomeworkSummary;
}

function headers(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `请求失败（${res.status}）`);
  return body as T;
}

export async function listStudentHomework(token: string): Promise<HomeworkSubmission[]> {
  const res = await fetch(`${API_BASE}/homework/submissions`, { headers: headers(token) });
  return (await parse<{ items: HomeworkSubmission[] }>(res)).items;
}

export async function getStudentHomework(token: string, id: number): Promise<HomeworkSubmission> {
  const res = await fetch(`${API_BASE}/homework/submissions/${id}`, { headers: headers(token) });
  return (await parse<{ submission: HomeworkSubmission }>(res)).submission;
}

export async function deleteHomeworkImage(token: string, submissionId: number, imageId: number): Promise<void> {
  const res = await fetch(`${API_BASE}/homework/submissions/${submissionId}/images/${imageId}`, {
    method: 'DELETE',
    headers: headers(token),
  });
  await parse<{ success: boolean }>(res);
}

function uploadForm<T>(
  path: string,
  token: string,
  fields: Record<string, string>,
  files: File[],
  onProgress?: (percent: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}${path}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      let body: { error?: string; submission?: T } = {};
      try {
        body = JSON.parse(xhr.responseText || '{}');
      } catch {
        body = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.submission) {
        resolve(body.submission);
      } else {
        reject(new Error(body.error || `上传失败（${xhr.status}）`));
      }
    };
    xhr.onerror = () => reject(new Error('网络错误，上传失败'));
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    for (const file of files) form.append('images', file);
    xhr.send(form);
  });
}

export function uploadStudentHomework(
  token: string,
  homeworkDate: string,
  files: File[],
  onProgress?: (percent: number) => void
): Promise<HomeworkSubmission> {
  return uploadForm('/homework/submissions', token, { homeworkDate }, files, onProgress);
}

export async function listAdminHomework(
  token: string,
  filters: { date?: string; studentId?: number; status?: string; page?: number; limit?: number }
): Promise<AdminHomeworkList> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const res = await fetch(`${API_BASE}/homework/admin/submissions?${params.toString()}`, {
    headers: headers(token),
  });
  return parse<AdminHomeworkList>(res);
}

export async function getAdminHomework(token: string, id: number): Promise<HomeworkSubmission> {
  const res = await fetch(`${API_BASE}/homework/admin/submissions/${id}`, { headers: headers(token) });
  return (await parse<{ submission: HomeworkSubmission }>(res)).submission;
}

export function gradeHomework(
  token: string,
  id: number,
  expectedVersion: number,
  files: File[],
  onProgress?: (percent: number) => void
): Promise<HomeworkSubmission> {
  return uploadForm(
    `/homework/admin/submissions/${id}/grade`,
    token,
    { expectedVersion: String(expectedVersion) },
    files,
    onProgress
  );
}

export async function fetchHomeworkImage(token: string, imageId: number): Promise<Blob> {
  const res = await fetch(`${API_BASE}/homework/images/${imageId}/content`, { headers: headers(token) });
  if (!res.ok) throw new Error(`图片加载失败（${res.status}）`);
  return res.blob();
}

export async function downloadHomeworkImage(
  token: string,
  imageId: number
): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(`${API_BASE}/homework/images/${imageId}/download`, { headers: headers(token) });
  if (!res.ok) throw new Error(`下载失败（${res.status}）`);
  const disposition = res.headers.get('Content-Disposition') || '';
  const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const plain = disposition.match(/filename="?([^";]+)"?/i)?.[1];
  let filename = 'homework.jpg';
  if (utf8) filename = decodeURIComponent(utf8);
  else if (plain) filename = plain;
  return { blob: await res.blob(), filename };
}
