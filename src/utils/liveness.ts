import type { FacePoint } from '../types/face';
import { estimateFacePoseFromLandmarks } from './facePose';

export const EAR_BLINK_CLOSED_THRESHOLD = 0.21;
export const EAR_BLINK_OPEN_THRESHOLD = 0.25;
export const HEAD_TURN_DELTA_THRESHOLD = 0.095;
export const LIVENESS_EXPIRY_MS = 18_000;

export interface LivenessTrackerState {
  blinkSawClosed: boolean;
  baselineYaw: number | null;
  baselinePitch: number | null;
  verified: boolean;
  method: 'blink' | 'head-turn' | null;
  verifiedAtMs: number | null;
  lastSeenMs: number;
  lastEar: number;
}

export function createInitialLivenessState(nowMs = Date.now()): LivenessTrackerState {
  return {
    blinkSawClosed: false,
    baselineYaw: null,
    baselinePitch: null,
    verified: false,
    method: null,
    verifiedAtMs: null,
    lastSeenMs: nowMs,
    lastEar: 0.3,
  };
}

function dist(a: FacePoint, b: FacePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Computes Eye Aspect Ratio (EAR) for a 6-point eye landmark contour:
 * p0 = outer corner, p1/p2 = upper lid, p3 = inner corner, p4/p5 = lower lid.
 */
export function computeEyeAspectRatio(eye: readonly FacePoint[]): number {
  if (eye.length < 6) return 0.3;
  const vertical1 = dist(eye[1], eye[5]);
  const vertical2 = dist(eye[2], eye[4]);
  const horizontal = Math.max(0.001, dist(eye[0], eye[3]));
  return (vertical1 + vertical2) / (2 * horizontal);
}

/**
 * Extracts average EAR across left (36..41) and right (42..47) eyes from 68 landmarks.
 */
export function computeAverageEarFromLandmarks(landmarks: readonly FacePoint[]): number {
  if (landmarks.length < 48) return 0.3;
  const leftEye = landmarks.slice(36, 42);
  const rightEye = landmarks.slice(42, 48);
  return (computeEyeAspectRatio(leftEye) + computeEyeAspectRatio(rightEye)) / 2;
}

/**
 * Updates a per-identity liveness state machine from a live video frame's 68 landmarks.
 * Marks the face live once either:
 *   1) A full blink cycle occurs (open -> closed -> open), OR
 *   2) A small natural head turn/tilt occurs relative to the initial baseline pose.
 */
export function updateLivenessState(
  prev: LivenessTrackerState,
  landmarks: readonly FacePoint[],
  nowMs: number,
  options?: { mirrorX?: boolean },
): LivenessTrackerState {
  // Expire stale verification after timeout or absence (> 3 seconds away)
  const absentTooLong = nowMs - prev.lastSeenMs > 3500;
  const verificationExpired =
    prev.verified && prev.verifiedAtMs !== null && nowMs - prev.verifiedAtMs > LIVENESS_EXPIRY_MS;

  const state: LivenessTrackerState =
    absentTooLong || verificationExpired
      ? createInitialLivenessState(nowMs)
      : { ...prev, lastSeenMs: nowMs };

  if (landmarks.length < 48) {
    return state;
  }

  const ear = computeAverageEarFromLandmarks(landmarks);
  const pose = estimateFacePoseFromLandmarks(landmarks, { mirrorX: options?.mirrorX });
  state.lastEar = Math.round(ear * 1000) / 1000;

  if (state.baselineYaw === null || state.baselinePitch === null) {
    state.baselineYaw = pose.yawRatio;
    state.baselinePitch = pose.pitchRatio;
    return state;
  }

  if (state.verified) {
    return state;
  }

  // Check blink sequence: closed dip followed by reopening
  if (ear < EAR_BLINK_CLOSED_THRESHOLD) {
    state.blinkSawClosed = true;
  } else if (state.blinkSawClosed && ear >= EAR_BLINK_OPEN_THRESHOLD) {
    state.verified = true;
    state.method = 'blink';
    state.verifiedAtMs = nowMs;
    return state;
  }

  // Check small intentional head movement (anti-static photo check)
  const yawDelta = Math.abs(pose.yawRatio - state.baselineYaw);
  const pitchDelta = Math.abs(pose.pitchRatio - state.baselinePitch);
  if (yawDelta >= HEAD_TURN_DELTA_THRESHOLD || pitchDelta >= 0.085) {
    state.verified = true;
    state.method = 'head-turn';
    state.verifiedAtMs = nowMs;
    return state;
  }

  return state;
}
