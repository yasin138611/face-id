import type { FaceBox, FaceMatchResult } from '../types/face';
import { euclideanDistance } from './faceMath';

export interface TrackedDescriptorEntry {
  descriptor: number[];
  weight: number;
}

export interface FaceTrack {
  id: string;
  box: FaceBox;
  lastSeenMs: number;
  entries: TrackedDescriptorEntry[];
  hitCount: number;
  lastPersonKey: string | null;
  consistentFrames: number;
}

export interface FaceTrackerConfig {
  maxAgeMs?: number;
  maxHistory?: number;
  minIoU?: number;
  resetDistance?: number;
  confirmFrames?: number;
}

export interface TrackerUpdateInput {
  box: FaceBox;
  descriptor: number[];
  weight?: number;
}

export interface TrackerUpdateOutput {
  trackId: string;
  smoothedDescriptor: number[];
  hitCount: number;
  confirmed: boolean;
  updateMatch: (match: FaceMatchResult) => { confirmed: boolean; consistentFrames: number };
}

const DEFAULT_CONFIG: Required<FaceTrackerConfig> = {
  maxAgeMs: 1600,
  maxHistory: 4,
  minIoU: 0.28,
  resetDistance: 0.62,
  confirmFrames: 2,
};

/**
 * Computes Intersection-over-Union (0..1) between two bounding boxes.
 */
export function computeBoxIoU(a: FaceBox, b: FaceBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const unionArea = a.width * a.height + b.width * b.height - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

/**
 * Computes score-weighted average descriptor from rolling frame entries.
 */
export function computeWeightedDescriptor(entries: readonly TrackedDescriptorEntry[]): number[] {
  if (entries.length === 0) return [];
  const dim = entries[0].descriptor.length;
  const out = new Array<number>(dim).fill(0);
  let totalWeight = 0;

  for (const entry of entries) {
    if (entry.descriptor.length !== dim) continue;
    const w = Math.max(0.1, entry.weight);
    for (let i = 0; i < dim; i += 1) {
      out[i] += entry.descriptor[i] * w;
    }
    totalWeight += w;
  }

  if (totalWeight <= 0) return [...entries[0].descriptor];
  for (let i = 0; i < dim; i += 1) {
    out[i] /= totalWeight;
  }
  return out;
}

/**
 * Stateful multi-frame face tracker that stabilizes webcam recognition by averaging
 * recent descriptors per face track and confirming consistent identity votes across frames.
 */
export class FaceTrackStabilizer {
  private tracks: FaceTrack[] = [];
  private nextId = 1;
  private config: Required<FaceTrackerConfig>;

  constructor(config?: FaceTrackerConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  clear(): void {
    this.tracks = [];
  }

  update(detections: readonly TrackerUpdateInput[], nowMs: number): TrackerUpdateOutput[] {
    // Drop expired tracks
    this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= this.config.maxAgeMs);

    const usedTrackIds = new Set<string>();
    const results: TrackerUpdateOutput[] = [];

    for (const det of detections) {
      const weight = Math.max(0.1, det.weight ?? 1);
      let bestTrack: FaceTrack | null = null;
      let bestIoU = this.config.minIoU;

      for (const track of this.tracks) {
        if (usedTrackIds.has(track.id)) continue;
        const iou = computeBoxIoU(det.box, track.box);
        if (iou >= bestIoU) {
          bestIoU = iou;
          bestTrack = track;
        }
      }

      if (bestTrack) {
        const runningAvg = computeWeightedDescriptor(bestTrack.entries);
        const distFromTrack = euclideanDistance(det.descriptor, runningAvg);
        // Reset buffer if a completely different person stepped into the same box
        if (distFromTrack > this.config.resetDistance) {
          bestTrack.entries = [{ descriptor: [...det.descriptor], weight }];
          bestTrack.hitCount = 1;
          bestTrack.lastPersonKey = null;
          bestTrack.consistentFrames = 0;
        } else {
          bestTrack.entries.push({ descriptor: [...det.descriptor], weight });
          if (bestTrack.entries.length > this.config.maxHistory) {
            bestTrack.entries.shift();
          }
          bestTrack.hitCount += 1;
        }
        bestTrack.box = { ...det.box };
        bestTrack.lastSeenMs = nowMs;
      } else {
        bestTrack = {
          id: `trk_${this.nextId++}`,
          box: { ...det.box },
          lastSeenMs: nowMs,
          entries: [{ descriptor: [...det.descriptor], weight }],
          hitCount: 1,
          lastPersonKey: null,
          consistentFrames: 0,
        };
        this.tracks.push(bestTrack);
      }

      usedTrackIds.add(bestTrack.id);
      const trackRef = bestTrack;
      const smoothedDescriptor = computeWeightedDescriptor(trackRef.entries);

      results.push({
        trackId: trackRef.id,
        smoothedDescriptor,
        hitCount: trackRef.hitCount,
        confirmed: trackRef.hitCount >= this.config.confirmFrames,
        updateMatch: (match: FaceMatchResult) => {
          const personKey = match.matched && match.personId ? match.personId : 'unknown';
          if (trackRef.lastPersonKey === personKey) {
            trackRef.consistentFrames += 1;
          } else {
            trackRef.lastPersonKey = personKey;
            trackRef.consistentFrames = 1;
          }
          const confirmed =
            trackRef.consistentFrames >= this.config.confirmFrames ||
            (match.matched && match.distance <= match.threshold * 0.62);
          return {
            confirmed,
            consistentFrames: trackRef.consistentFrames,
          };
        },
      });
    }

    return results;
  }
}
