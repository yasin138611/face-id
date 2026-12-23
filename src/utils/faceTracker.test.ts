import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBoxIoU, computeWeightedDescriptor, FaceTrackStabilizer } from './faceTracker';
import { DESCRIPTOR_LENGTH } from './faceMath';
import type { FaceMatchResult } from '../types/face';

function vec(v: number): number[] {
  return Array.from({ length: DESCRIPTOR_LENGTH }, (_, i) => (i === 0 ? v : 0));
}

function makeMatch(personId: string | null, distance: number, threshold = 0.5): FaceMatchResult {
  return {
    matched: Boolean(personId),
    personId,
    personName: personId ?? 'ناشناس',
    personRole: '',
    distance,
    confidence: 80,
    threshold,
  };
}

test('computeBoxIoU computes exact overlap ratios', () => {
  assert.equal(computeBoxIoU({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 }), 1);
  assert.equal(computeBoxIoU({ x: 0, y: 0, width: 100, height: 100 }, { x: 200, y: 200, width: 100, height: 100 }), 0);
  const partial = computeBoxIoU({ x: 0, y: 0, width: 100, height: 100 }, { x: 50, y: 0, width: 100, height: 100 });
  assert.ok(Math.abs(partial - 1 / 3) < 0.001);
});

test('computeWeightedDescriptor biases average toward higher-quality scores', () => {
  const avg = computeWeightedDescriptor([
    { descriptor: [0, 0], weight: 1 },
    { descriptor: [10, 0], weight: 3 },
  ]);
  assert.deepEqual(avg, [7.5, 0]);
});

test('FaceTrackStabilizer smooths descriptors across frames and resets on different face', () => {
  const tracker = new FaceTrackStabilizer({ confirmFrames: 2, maxHistory: 3, resetDistance: 0.5 });
  const box = { x: 100, y: 100, width: 120, height: 140 };

  const f1 = tracker.update([{ box, descriptor: vec(0.10), weight: 1 }], 1000)[0];
  assert.ok(Math.abs(f1.smoothedDescriptor[0] - 0.10) < 1e-6);
  assert.equal(f1.updateMatch(makeMatch('p1', 0.42)).confirmed, false);

  const f2 = tracker.update([{ box, descriptor: vec(0.20), weight: 1 }], 1250)[0];
  assert.equal(f2.trackId, f1.trackId);
  assert.ok(Math.abs(f2.smoothedDescriptor[0] - 0.15) < 1e-6);
  assert.equal(f2.updateMatch(makeMatch('p1', 0.40)).confirmed, true);

  // Completely different face steps into same box -> resets buffer immediately
  const f3 = tracker.update([{ box, descriptor: vec(0.95), weight: 1 }], 1500)[0];
  assert.ok(Math.abs(f3.smoothedDescriptor[0] - 0.95) < 1e-6);
  assert.equal(f3.hitCount, 1);
  assert.equal(f3.updateMatch(makeMatch('p2', 0.39)).confirmed, false);
});

test('FaceTrackStabilizer fast-confirms high-confidence matches immediately', () => {
  const tracker = new FaceTrackStabilizer({ confirmFrames: 2 });
  const f1 = tracker.update(
    [{ box: { x: 10, y: 10, width: 100, height: 100 }, descriptor: vec(0.05), weight: 1 }],
    1000,
  )[0];
  // distance 0.20 <= 0.50 * 0.62 (0.31) -> confirmed right away
  assert.equal(f1.updateMatch(makeMatch('p1', 0.20, 0.50)).confirmed, true);
});
