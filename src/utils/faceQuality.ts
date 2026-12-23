import type { FaceBox, FaceQualityInfo, FaceSample } from '../types/face';
import { euclideanDistance } from './faceMath';

export interface ImageLightingStats {
  meanLuminance: number; // 0..255
  contrast: number; // std dev 0..127
  lowPercentile: number; // ~5th percentile luminance
  highPercentile: number; // ~95th percentile luminance
  needsEnhancement: boolean;
}

export const DUPLICATE_SAMPLE_DISTANCE = 0.08;
export const MIN_ENROLL_FACE_PX = 72;
export const MIN_ENROLL_BLUR_SCORE = 26;

/**
 * Computes luminance mean, contrast (std dev), and 5th/95th percentiles from RGBA pixel data.
 */
export function computeLightingStats(rgba: ArrayLike<number>): ImageLightingStats {
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount === 0) {
    return {
      meanLuminance: 128,
      contrast: 50,
      lowPercentile: 10,
      highPercentile: 240,
      needsEnhancement: false,
    };
  }

  const hist = new Uint32Array(256);
  let sum = 0;
  let sumSq = 0;
  // Subsample large buffers evenly for speed
  const step = Math.max(1, Math.floor(pixelCount / 16_000));
  let sampled = 0;

  for (let p = 0; p < pixelCount; p += step) {
    const i = p * 4;
    const lum = Math.min(255, Math.max(0, Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2])));
    hist[lum] += 1;
    sum += lum;
    sumSq += lum * lum;
    sampled += 1;
  }

  const mean = sum / sampled;
  const variance = Math.max(0, sumSq / sampled - mean * mean);
  const contrast = Math.sqrt(variance);

  const lowTarget = sampled * 0.05;
  const highTarget = sampled * 0.95;
  let accum = 0;
  let lowPercentile = 0;
  let highPercentile = 255;
  let foundLow = false;

  for (let v = 0; v < 256; v += 1) {
    accum += hist[v];
    if (!foundLow && accum >= lowTarget) {
      lowPercentile = v;
      foundLow = true;
    }
    if (accum >= highTarget) {
      highPercentile = v;
      break;
    }
  }

  const needsEnhancement =
    mean < 86 || mean > 205 || contrast < 32 || (highPercentile - lowPercentile < 90 && mean < 120);

  return {
    meanLuminance: Math.round(mean * 10) / 10,
    contrast: Math.round(contrast * 10) / 10,
    lowPercentile,
    highPercentile,
    needsEnhancement,
  };
}

/**
 * Builds a 256-entry RGB lookup table that gently lifts shadows / brightens dim frames
 * and stretches flat contrast without clipping highlights or altering normal well-lit frames.
 */
export function buildEnhancementLut(stats: ImageLightingStats): Uint8Array {
  const lut = new Uint8Array(256);
  // On dim frames, keep black point low so shadow details are lifted by gamma rather than crushed to 0.
  const lo = stats.meanLuminance < 86 ? Math.min(stats.lowPercentile, 10) : Math.min(stats.lowPercentile, 80);
  const hi = Math.max(stats.highPercentile, lo + 64);
  const span = Math.max(64, hi - lo);

  // Target gamma: <1 lifts shadows (dark frames), >1 slightly tames harsh overexposure
  let gamma = 1.0;
  if (stats.meanLuminance < 86) {
    gamma = Math.max(0.45, 0.42 + (stats.meanLuminance / 86) * 0.45);
  } else if (stats.meanLuminance > 205) {
    gamma = 1.28;
  }

  for (let v = 0; v < 256; v += 1) {
    const stretched = Math.max(0, Math.min(1, (v - lo) / span));
    const corrected = Math.pow(stretched, gamma);
    lut[v] = Math.round(Math.max(0, Math.min(255, corrected * 255)));
  }

  return lut;
}

/**
 * Applies a precomputed LUT to an RGBA ImageData buffer in place (preserves alpha).
 */
export function applyLutToRgba(rgba: Uint8ClampedArray, lut: Uint8Array): void {
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = lut[rgba[i]];
    rgba[i + 1] = lut[rgba[i + 1]];
    rgba[i + 2] = lut[rgba[i + 2]];
  }
}

/**
 * Estimates image sharpness via 2D discrete Laplacian variance on RGBA pixels.
 * Higher values mean crisper facial edges; low values indicate motion/focus blur.
 */
export function computeLaplacianVariance(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): number {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return 0;
  }

  const gray = new Float32Array(width * height);
  for (let p = 0; p < width * height; p += 1) {
    const i = p * 4;
    gray[p] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const rowOffset = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = rowOffset + x;
      const lap =
        gray[idx - width] + gray[idx + width] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  return Math.round(Math.max(0, sumSq / count - mean * mean) * 10) / 10;
}

/**
 * Evaluates whether a detected face sample is crisp, bright, and large enough
 * for reliable enrollment or high-confidence matching.
 */
export function assessFaceQuality(input: {
  box: FaceBox;
  sourceWidth: number;
  sourceHeight: number;
  detectionScore: number;
  luminance: number;
  blurScore: number;
}): FaceQualityInfo {
  const issues: string[] = [];
  let score = 100;

  const minSide = Math.min(input.box.width, input.box.height);
  if (minSide < MIN_ENROLL_FACE_PX) {
    issues.push('چهره خیلی دور یا کوچک است');
    score -= minSide < 50 ? 38 : 22;
  } else if (minSide < 96) {
    score -= 8;
  }

  if (input.detectionScore < 0.58) {
    issues.push('وضوح تشخیص چهره پایین است');
    score -= 28;
  } else if (input.detectionScore < 0.72) {
    score -= 12;
  }

  if (input.luminance < 52) {
    issues.push('نور محیط روی صورت خیلی کم است');
    score -= 26;
  } else if (input.luminance < 75) {
    issues.push('نور چهره کمی کم است');
    score -= 10;
  } else if (input.luminance > 222) {
    issues.push('نور بیش از حد روی صورت افتاده');
    score -= 22;
  }

  if (input.blurScore > 0 && input.blurScore < MIN_ENROLL_BLUR_SCORE) {
    issues.push('تصویر کمی تار است');
    score -= input.blurScore < 14 ? 30 : 16;
  }

  // Edge clipping check
  if (input.sourceWidth > 0 && input.sourceHeight > 0) {
    const outLeft = input.box.x < -4;
    const outTop = input.box.y < -4;
    const outRight = input.box.x + input.box.width > input.sourceWidth + 4;
    const outBottom = input.box.y + input.box.height > input.sourceHeight + 4;
    if (outLeft || outTop || outRight || outBottom) {
      issues.push('بخشی از چهره خارج از کادر است');
      score -= 18;
    }
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const label: FaceQualityInfo['label'] = clamped >= 75 ? 'عالی' : clamped >= 52 ? 'خوب' : 'ضعیف';

  return {
    score: clamped,
    ok: clamped >= 52,
    label,
    issues,
    luminance: Math.round(input.luminance),
    blurScore: Math.round(input.blurScore),
  };
}

/**
 * Checks whether a candidate enrollment descriptor is nearly identical to an already saved sample,
 * helping users build genuinely diverse multi-angle profiles instead of repeating the same frame.
 */
export function isDuplicateSample(
  candidate: readonly number[],
  existingSamples: readonly Pick<FaceSample, 'descriptor'>[],
  minDistance = DUPLICATE_SAMPLE_DISTANCE,
): boolean {
  for (const sample of existingSamples) {
    if (euclideanDistance(candidate, sample.descriptor) < minDistance) {
      return true;
    }
  }
  return false;
}
