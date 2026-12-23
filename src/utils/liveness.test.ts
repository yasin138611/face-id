import test from 'node:test';
import assert from 'node:assert/strict';
import type { FacePoint } from '../types/face';
import {
  computeAverageEarFromLandmarks,
  computeEyeAspectRatio,
  createInitialLivenessState,
  updateLivenessState,
} from './liveness';

function make68Landmarks(eyeOpenHeight: number, noseX = 100, noseY = 146): FacePoint[] {
  const pts: FacePoint[] = Array.from({ length: 68 }, () => ({ x: 100, y: 100 }));
  // Jaw + chin
  pts[0] = { x: 40, y: 100 };
  pts[16] = { x: 160, y: 100 };
  pts[8] = { x: 100, y: 200 };
  // Nose tip
  pts[30] = { x: noseX, y: noseY };
  // Left eye (36..41) width=30
  pts[36] = { x: 60, y: 100 };
  pts[37] = { x: 70, y: 100 - eyeOpenHeight };
  pts[38] = { x: 80, y: 100 - eyeOpenHeight };
  pts[39] = { x: 90, y: 100 };
  pts[40] = { x: 80, y: 100 + eyeOpenHeight };
  pts[41] = { x: 70, y: 100 + eyeOpenHeight };
  // Right eye (42..47) width=30
  pts[42] = { x: 110, y: 100 };
  pts[43] = { x: 120, y: 100 - eyeOpenHeight };
  pts[44] = { x: 130, y: 100 - eyeOpenHeight };
  pts[45] = { x: 140, y: 100 };
  pts[46] = { x: 130, y: 100 + eyeOpenHeight };
  pts[47] = { x: 120, y: 100 + eyeOpenHeight };
  return pts;
}

test('computeEyeAspectRatio distinguishes open vs closed eyes', () => {
  const open = make68Landmarks(5); // EAR = 10 / 30 = 0.333
  const closed = make68Landmarks(1.5); // EAR = 3 / 30 = 0.1
  assert.ok(computeEyeAspectRatio(open.slice(36, 42)) > 0.3);
  assert.ok(computeEyeAspectRatio(closed.slice(36, 42)) < 0.15);
  assert.ok(computeAverageEarFromLandmarks(open) > computeAverageEarFromLandmarks(closed));
});

test('updateLivenessState verifies on real blink cycle', () => {
  let state = createInitialLivenessState(1000);
  state = updateLivenessState(state, make68Landmarks(5), 1100);
  assert.equal(state.verified, false);

  // Static photo stays unverified
  state = updateLivenessState(state, make68Landmarks(5), 1400);
  assert.equal(state.verified, false);

  // Eye closes
  state = updateLivenessState(state, make68Landmarks(1.5), 1700);
  assert.equal(state.blinkSawClosed, true);
  assert.equal(state.verified, false);

  // Eye reopens -> verified!
  state = updateLivenessState(state, make68Landmarks(5), 2000);
  assert.equal(state.verified, true);
  assert.equal(state.method, 'blink');
});

test('updateLivenessState verifies on small head turn and expires after absence', () => {
  let state = createInitialLivenessState(1000);
  state = updateLivenessState(state, make68Landmarks(5, 100, 146), 1100);
  assert.equal(state.verified, false);

  state = updateLivenessState(state, make68Landmarks(5, 112, 146), 1500);
  assert.equal(state.verified, true);
  assert.equal(state.method, 'head-turn');

  // After > 3.5s absence, resets cleanly
  state = updateLivenessState(state, make68Landmarks(5, 100, 146), 6000);
  assert.equal(state.verified, false);
});
