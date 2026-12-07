import sharp from 'sharp';
import { normalizeHomeworkImage } from '../../src/services/homework-image';

async function makeJpeg(width: number, height: number, orientation?: number) {
  let pipeline = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 240, g: 240, b: 240 },
    },
  }).jpeg();
  if (orientation) pipeline = pipeline.withMetadata({ orientation });
  return pipeline.toBuffer();
}

describe('homework image normalization', () => {
  it('applies EXIF orientation, limits the long edge, and removes metadata', async () => {
    const input = await makeJpeg(3000, 1000, 6);
    const result = await normalizeHomeworkImage(input, { maxEdge: 1200 });

    expect(result.mimeType).toBe('image/jpeg');
    expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(1200);
    expect(result.width).toBe(400);
    expect(result.height).toBe(1200);
    expect(result.sizeBytes).toBe(result.buffer.length);

    const metadata = await sharp(result.buffer).metadata();
    expect(metadata.format).toBe('jpeg');
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
  });

  it('rejects unsupported image formats', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>'
    );
    await expect(normalizeHomeworkImage(svg)).rejects.toThrow(/格式/);
  });

  it('rejects images over the pixel limit', async () => {
    const input = await makeJpeg(200, 200);
    await expect(
      normalizeHomeworkImage(input, { limitInputPixels: 1000 })
    ).rejects.toThrow();
  });
});
