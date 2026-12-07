export async function compressHomeworkImage(file: File, maxEdge = 2000, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('无法读取该图片，请改用 JPEG、PNG 或 WebP');
  }
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器无法处理图片');
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('图片压缩失败'))), 'image/jpeg', quality);
  });
  const name = file.name.replace(/\.[^.]+$/, '') || 'homework';
  return new File([blob], `${name}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
}

export function formatRemaining(ms: number): string {
  if (ms <= 0) return '已过期';
  const totalHours = Math.floor(ms / 3_600_000);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days > 0) return `剩余 ${days} 天 ${hours} 小时`;
  const minutes = Math.max(1, Math.floor((ms % 3_600_000) / 60_000));
  return `剩余 ${hours} 小时 ${minutes} 分钟`;
}

export function beijingTodayKey(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(date);
}

export function recentHomeworkDates(days = 7): string[] {
  const result: string[] = [];
  const now = Date.now();
  for (let index = 0; index < days; index += 1) {
    result.push(beijingTodayKey(new Date(now - index * 86_400_000)));
  }
  return result;
}
