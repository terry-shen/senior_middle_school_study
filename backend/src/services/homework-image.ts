import sharp from 'sharp';

export const HOMEWORK_IMAGE_MAX_EDGE = 2400;
export const HOMEWORK_IMAGE_QUALITY = 82;
export const HOMEWORK_IMAGE_MAX_INPUT_PIXELS = 50_000_000;

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);

export interface NormalizeHomeworkImageOptions {
  maxEdge?: number;
  quality?: number;
  limitInputPixels?: number;
}

export interface NormalizedHomeworkImage {
  buffer: Buffer;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Normalize a student or admin supplied image. The client may pre-compress,
 * but the server always re-encodes so orientation and metadata are trusted
 * only after sharp has processed the bytes.
 */
export async function normalizeHomeworkImage(
  input: Buffer,
  options: NormalizeHomeworkImageOptions = {}
): Promise<NormalizedHomeworkImage> {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new Error('图片内容为空');
  }

  const limitInputPixels = options.limitInputPixels ?? HOMEWORK_IMAGE_MAX_INPUT_PIXELS;
  const maxEdge = options.maxEdge ?? HOMEWORK_IMAGE_MAX_EDGE;
  const quality = options.quality ?? HOMEWORK_IMAGE_QUALITY;

  let format: string | undefined;
  try {
    const metadata = await sharp(input, { limitInputPixels }).metadata();
    format = metadata.format;
  } catch {
    throw new Error('图片无法解码或像素过大');
  }

  if (!format || !ALLOWED_FORMATS.has(format)) {
    throw new Error('不支持的图片格式，仅允许 JPEG、PNG、WebP');
  }

  let output: { width: number; height: number; size: number };
  let buffer: Buffer;
  try {
    const result = await sharp(input, { limitInputPixels })
      .rotate()
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    output = result.info;
    buffer = result.data;
  } catch {
    throw new Error('图片处理失败');
  }

  return {
    buffer,
    mimeType: 'image/jpeg',
    width: output.width,
    height: output.height,
    sizeBytes: buffer.length,
  };
}
