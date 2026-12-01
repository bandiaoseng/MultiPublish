import type { NativeImage } from 'electron';

const SIZE = 32;
const MAX_DIFFERENCE = 0.1;

function difference(expected: NativeImage, actual: NativeImage) {
  const a = expected.resize({ width: SIZE, height: SIZE, quality: 'best' }).toBitmap();
  const b = actual.resize({ width: SIZE, height: SIZE, quality: 'best' }).toBitmap();
  if (a.length !== SIZE * SIZE * 4 || b.length !== a.length) return Infinity;
  let total = 0;
  for (let i = 0; i < a.length; i++) if (i % 4 !== 3) total += Math.abs(a[i] - b[i]);
  return total / (SIZE * SIZE * 3 * 255);
}

/** Compare actual saved pixels; only XHS's observed 3:4 -> 4:3 center crop is allowed. */
export function savedCoverMatches(expected: NativeImage, actual: NativeImage, platform: string) {
  if (expected.isEmpty() || actual.isEmpty()) return false;
  if (difference(expected, actual) < MAX_DIFFERENCE) return true;
  const source = expected.getSize(), saved = actual.getSize();
  const sourceRatio = source.width / source.height, savedRatio = saved.width / saved.height;
  if (platform !== 'xiaohongshu' || Math.abs(sourceRatio - 3 / 4) > 0.01 || Math.abs(savedRatio - 4 / 3) > 0.01) return false;
  const height = Math.round(source.width / savedRatio);
  if (height <= 0 || height > source.height || height / source.height < 0.5) return false;
  const cropped = expected.crop({ x: 0, y: Math.floor((source.height - height) / 2), width: source.width, height });
  return difference(cropped, actual) < MAX_DIFFERENCE;
}
