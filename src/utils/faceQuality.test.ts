import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLutToRgba,
  assessFaceQuality,
  buildEnhancementLut,
  computeLaplacianVariance,
  computeLightingStats,
  isDuplicateSample,
} from './faceQuality';
import { DESCRIPTOR_LENGTH } from './faceMath';

function makeSolidRgba(r: number, g: number, b: number, count = 400): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

test('computeLightingStats detects dark frames and buildEnhancementLut lifts brightness', () => {
  const dark = makeSolidRgba(35, 35, 35);
  const stats = computeLightingStats(dark);
  assert.equal(stats.needsEnhancement, true);
  assert.ok(stats.meanLuminance < 40);

  const lut = buildEnhancementLut(stats);
  applyLutToRgba(dark, lut);
  const after = computeLightingStats(dark);
  assert.ok(after.meanLuminance > stats.meanLuminance + 30);
});

test('computeLightingStats leaves balanced high-contrast frames untouched', () => {
  const pixels = new Uint8ClampedArray(400 * 4);
  for (let i = 0; i < 400; i += 1) {
    const v = i % 2 === 0 ? 60 : 195;
    pixels[i * 4] = v;
    pixels[i * 4 + 1] = v;
    pixels[i * 4 + 2] = v;
    pixels[i * 4 + 3] = 255;
  }
  const stats = computeLightingStats(pixels);
  assert.equal(stats.needsEnhancement, false);
});

test('computeLaplacianVariance separates flat blurry patch from sharp edges', () => {
  const w = 16;
  const h = 16;
  const flat = makeSolidRgba(120, 120, 120, w * h);
  const sharp = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = (x + y) % 2 === 0 ? 20 : 230;
      const i = (y * w + x) * 4;
      sharp[i] = v;
      sharp[i + 1] = v;
      sharp[i + 2] = v;
      sharp[i + 3] = 255;
    }
  }
  assert.equal(computeLaplacianVariance(flat, w, h), 0);
  assert.ok(computeLaplacianVariance(sharp, w, h) > 5000);
});

test('assessFaceQuality flags small, dim, blurry, and clipped faces', () => {
  const good = assessFaceQuality({
    box: { x: 100, y: 100, width: 160, height: 180 },
    sourceWidth: 640,
    sourceHeight: 480,
    detectionScore: 0.92,
    luminance: 135,
    blurScore: 120,
  });
  assert.equal(good.ok, true);
  assert.equal(good.label, 'عالی');
  assert.equal(good.issues.length, 0);

  const poor = assessFaceQuality({
    box: { x: -10, y: 10, width: 45, height: 48 },
    sourceWidth: 640,
    sourceHeight: 480,
    detectionScore: 0.45,
    luminance: 32,
    blurScore: 8,
  });
  assert.equal(poor.ok, false);
  assert.equal(poor.label, 'ضعیف');
  assert.ok(poor.issues.length >= 4);
});

test('isDuplicateSample detects near-identical descriptors', () => {
  const makeVec = (v: number) => Array.from({ length: DESCRIPTOR_LENGTH }, (_, i) => (i === 0 ? v : 0));
  const existing = [{ descriptor: makeVec(0.2) }];
  assert.equal(isDuplicateSample(makeVec(0.22), existing), true);
  assert.equal(isDuplicateSample(makeVec(0.35), existing), false);
});
