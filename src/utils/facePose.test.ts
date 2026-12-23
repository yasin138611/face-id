import test from 'node:test';
import assert from 'node:assert/strict';
import type { FacePoint, FaceSample } from '../types/face';
import { computeAngleCoverage, estimateFacePoseFromLandmarks } from './facePose';

function makeLandmarks(noseX: number, noseY: number): FacePoint[] {
  const pts: FacePoint[] = Array.from({ length: 68 }, () => ({ x: 100, y: 100 }));
  pts[0] = { x: 40, y: 100 }; // jaw left
  pts[16] = { x: 160, y: 100 }; // jaw right
  pts[8] = { x: 100, y: 200 }; // chin
  pts[36] = { x: 70, y: 100 }; // left eye outer
  pts[45] = { x: 130, y: 100 }; // right eye outer
  pts[30] = { x: noseX, y: noseY }; // nose tip
  return pts;
}

function makeSample(id: string, angle?: FaceSample['angle']): FaceSample {
  return {
    id,
    descriptor: [],
    thumbnail: '',
    createdAt: '2026-12-23T08:00:00.000Z',
    detectionScore: 0.95,
    angle,
  };
}

test('estimateFacePoseFromLandmarks classifies front, left, right, up, and down poses', () => {
  assert.equal(estimateFacePoseFromLandmarks(makeLandmarks(100, 146)).angle, 'front');
  assert.equal(estimateFacePoseFromLandmarks(makeLandmarks(82, 146)).angle, 'left');
  assert.equal(estimateFacePoseFromLandmarks(makeLandmarks(118, 146)).angle, 'right');
  // Mirroring flips left/right for selfie preview intuitiveness
  assert.equal(estimateFacePoseFromLandmarks(makeLandmarks(82, 146), { mirrorX: true }).angle, 'right');
  assert.equal(estimateFacePoseFromLandmarks(makeLandmarks(100, 128)).angle, 'up');
  assert.equal(estimateFacePoseFromLandmarks(makeLandmarks(100, 168)).angle, 'down');
  // Guards short arrays gracefully
  assert.equal(estimateFacePoseFromLandmarks([]).angle, 'front');
});

test('computeAngleCoverage tracks unique angles, duplicates, and legacy samples', () => {
  const empty = computeAngleCoverage([]);
  assert.equal(empty.coveredCount, 0);
  assert.equal(empty.recommendedNext?.id, 'front');

  const partial = computeAngleCoverage([
    makeSample('s1', 'front'),
    makeSample('s2', 'front'),
    makeSample('s3', 'left'),
  ]);
  assert.equal(partial.coveredCount, 2);
  assert.equal(partial.percent, 40);
  assert.equal(partial.recommendedNext?.id, 'right');

  const full = computeAngleCoverage([
    makeSample('s1', 'front'),
    makeSample('s2', 'left'),
    makeSample('s3', 'right'),
    makeSample('s4', 'up'),
    makeSample('s5', 'down'),
  ]);
  assert.equal(full.coveredCount, 5);
  assert.equal(full.percent, 100);
  assert.equal(full.recommendedNext, null);

  const legacy = computeAngleCoverage([makeSample('legacy')]);
  assert.equal(legacy.coveredCount, 1);
  assert.deepEqual(legacy.coveredAngles, ['front']);
});
