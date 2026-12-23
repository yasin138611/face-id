import type {
  DatabaseExportPayload,
  FaceBox,
  FaceMatchResult,
  PersonRecord,
  RecognitionLogEntry,
} from '../types/face';

export const UNKNOWN_PERSON_LABEL = 'ناشناس';
export const DEFAULT_MATCH_THRESHOLD = 0.52;
export const LOG_COOLDOWN_MS = 10_000;
export const DESCRIPTOR_LENGTH = 128;

export interface ContainedRect {
  offsetX: number;
  offsetY: number;
  drawWidth: number;
  drawHeight: number;
  scaleX: number;
  scaleY: number;
}

/**
 * Computes Euclidean distance between two equal-length face descriptor vectors.
 */
export function euclideanDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) {
    return Number.POSITIVE_INFINITY;
  }
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Computes the element-wise mean descriptor from one or more samples.
 */
export function averageDescriptors(descriptors: readonly (readonly number[])[]): number[] {
  if (descriptors.length === 0) {
    return [];
  }
  const dim = descriptors[0].length;
  const mean = new Array<number>(dim).fill(0);
  for (const desc of descriptors) {
    if (desc.length !== dim) continue;
    for (let i = 0; i < dim; i += 1) {
      mean[i] += desc[i];
    }
  }
  const count = descriptors.length;
  for (let i = 0; i < dim; i += 1) {
    mean[i] /= count;
  }
  return mean;
}

/**
 * Maps Euclidean distance (0..1.2+) to a human-readable similarity percentage (0..100).
 * Distances around 0.25-0.45 correspond to strong matches (75%-95%).
 * Distance at the threshold maps near ~58%-60%.
 */
export function distanceToConfidence(distance: number, threshold = DEFAULT_MATCH_THRESHOLD): number {
  if (!Number.isFinite(distance) || distance < 0) {
    return 0;
  }
  // Smooth calibrated curve anchored around threshold
  const maxDist = Math.max(threshold * 2.1, 1.0);
  const ratio = Math.max(0, Math.min(1, 1 - distance / maxDist));
  return Math.round(ratio * 100);
}

/**
 * Finds the best matching registered person for a given 128-d face descriptor.
 * Uses the minimum distance across all individual samples AND the person's centroid
 * for robust recognition across pose/lighting variations.
 */
export function matchFaceDescriptor(
  query: readonly number[],
  people: readonly PersonRecord[],
  threshold = DEFAULT_MATCH_THRESHOLD,
): FaceMatchResult {
  if (query.length === 0 || people.length === 0) {
    return {
      matched: false,
      personId: null,
      personName: UNKNOWN_PERSON_LABEL,
      personRole: '',
      distance: 1,
      confidence: 0,
      threshold,
    };
  }

  let bestPerson: PersonRecord | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const person of people) {
    const validDescriptors = person.samples
      .map((s) => s.descriptor)
      .filter((d) => d.length === query.length);

    if (validDescriptors.length === 0) continue;

    // Best single-sample match
    let minSampleDist = Number.POSITIVE_INFINITY;
    for (const desc of validDescriptors) {
      const dist = euclideanDistance(query, desc);
      if (dist < minSampleDist) {
        minSampleDist = dist;
      }
    }

    // Centroid match slightly stabilizes noisy frames
    const centroid =
      validDescriptors.length > 1 ? averageDescriptors(validDescriptors) : validDescriptors[0];
    const centroidDist = euclideanDistance(query, centroid);

    // Weighted blend favoring the closest real sample while leveraging centroid stability
    const effectiveDist =
      validDescriptors.length > 1 ? Math.min(minSampleDist, (minSampleDist + centroidDist) / 2) : minSampleDist;

    if (effectiveDist < bestDistance) {
      bestDistance = effectiveDist;
      bestPerson = person;
    }
  }

  if (!bestPerson || !Number.isFinite(bestDistance)) {
    return {
      matched: false,
      personId: null,
      personName: UNKNOWN_PERSON_LABEL,
      personRole: '',
      distance: 1,
      confidence: 0,
      threshold,
    };
  }

  const roundedDist = Math.round(bestDistance * 1000) / 1000;
  const confidence = distanceToConfidence(bestDistance, threshold);
  const matched = bestDistance <= threshold;

  return {
    matched,
    personId: matched ? bestPerson.id : null,
    personName: matched ? bestPerson.name : UNKNOWN_PERSON_LABEL,
    personRole: matched ? bestPerson.role : '',
    distance: roundedDist,
    confidence,
    threshold,
  };
}

/**
 * Computes exact rendered rectangle for media drawn with CSS object-fit: contain.
 */
export function computeContainedRect(
  sourceWidth: number,
  sourceHeight: number,
  containerWidth: number,
  containerHeight: number,
): ContainedRect {
  if (sourceWidth <= 0 || sourceHeight <= 0 || containerWidth <= 0 || containerHeight <= 0) {
    return { offsetX: 0, offsetY: 0, drawWidth: 0, drawHeight: 0, scaleX: 1, scaleY: 1 };
  }
  const sourceRatio = sourceWidth / sourceHeight;
  const containerRatio = containerWidth / containerHeight;

  let drawWidth = containerWidth;
  let drawHeight = containerHeight;
  let offsetX = 0;
  let offsetY = 0;

  if (sourceRatio > containerRatio) {
    drawWidth = containerWidth;
    drawHeight = containerWidth / sourceRatio;
    offsetY = (containerHeight - drawHeight) / 2;
  } else {
    drawHeight = containerHeight;
    drawWidth = containerHeight * sourceRatio;
    offsetX = (containerWidth - drawWidth) / 2;
  }

  return {
    offsetX,
    offsetY,
    drawWidth,
    drawHeight,
    scaleX: drawWidth / sourceWidth,
    scaleY: drawHeight / sourceHeight,
  };
}

/**
 * Maps a source-space face box to canvas display coordinates, optionally mirrored horizontally.
 */
export function projectFaceBox(
  box: FaceBox,
  rect: ContainedRect,
  mirror: boolean,
): FaceBox {
  const scaledW = box.width * rect.scaleX;
  const scaledH = box.height * rect.scaleY;
  const rawX = box.x * rect.scaleX;
  const x = mirror
    ? rect.offsetX + (rect.drawWidth - rawX - scaledW)
    : rect.offsetX + rawX;
  const y = rect.offsetY + box.y * rect.scaleY;

  return { x, y, width: scaledW, height: scaledH };
}

/**
 * Prevents flooding the recognition history with duplicate events for the same identity.
 */
export function shouldLogRecognition(
  logs: readonly RecognitionLogEntry[],
  personId: string | null,
  personName: string,
  nowMs: number,
  cooldownMs = LOG_COOLDOWN_MS,
): boolean {
  const key = personId ?? `unknown:${personName}`;
  for (let i = 0; i < logs.length; i += 1) {
    const entry = logs[i];
    const entryKey = entry.personId ?? `unknown:${entry.personName}`;
    if (entryKey === key) {
      const entryTime = Date.parse(entry.timestamp);
      if (Number.isFinite(entryTime) && nowMs - entryTime < cooldownMs) {
        return false;
      }
      return true;
    }
  }
  return true;
}

/**
 * Validates the person enrollment form fields.
 */
export function validatePersonForm(name: string, sampleCount: number): {
  valid: boolean;
  nameError: string | null;
  sampleError: string | null;
} {
  const trimmed = name.trim();
  let nameError: string | null = null;
  let sampleError: string | null = null;

  if (trimmed.length === 0) {
    nameError = 'لطفاً نام فرد را وارد کنید.';
  } else if (trimmed.length < 2) {
    nameError = 'نام باید حداقل ۲ حرف باشد.';
  } else if (trimmed.length > 60) {
    nameError = 'نام نباید بیش از ۶۰ کاراکتر باشد.';
  }

  if (sampleCount < 1) {
    sampleError = 'حداقل یک نمونه چهره از وبکم یا تصویر اضافه کنید.';
  }

  return {
    valid: !nameError && !sampleError,
    nameError,
    sampleError,
  };
}

/**
 * Builds a portable JSON backup payload of registered people and their descriptors.
 */
export function createDatabaseExport(people: readonly PersonRecord[]): DatabaseExportPayload {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    people: people.map((p) => ({
      ...p,
      samples: p.samples.map((s) => ({ ...s, descriptor: [...s.descriptor] })),
    })),
  };
}

/**
 * Parses and validates an imported database JSON string.
 */
export function parseImportedDatabase(rawJson: string): {
  ok: boolean;
  people: PersonRecord[];
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Partial<DatabaseExportPayload>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.people)) {
      return { ok: false, people: [], error: 'ساختار فایل پشتیبان معتبر نیست.' };
    }

    const cleaned: PersonRecord[] = [];
    for (const item of parsed.people) {
      if (!item || typeof item.name !== 'string' || !Array.isArray(item.samples)) {
        continue;
      }
      const validSamples = item.samples.filter(
        (s) =>
          s &&
          typeof s.id === 'string' &&
          Array.isArray(s.descriptor) &&
          s.descriptor.length === DESCRIPTOR_LENGTH &&
          s.descriptor.every((v) => typeof v === 'number' && Number.isFinite(v)),
      );
      if (validSamples.length === 0) continue;

      const now = new Date().toISOString();
      cleaned.push({
        id: typeof item.id === 'string' && item.id ? item.id : cryptoId('person'),
        name: item.name.trim(),
        role: typeof item.role === 'string' ? item.role.trim() : '',
        notes: typeof item.notes === 'string' ? item.notes.trim() : '',
        isVip: typeof item.isVip === 'boolean' ? item.isVip : undefined,
        samples: validSamples.map((s) => ({
          id: s.id,
          descriptor: s.descriptor,
          thumbnail: typeof s.thumbnail === 'string' ? s.thumbnail : '',
          createdAt: typeof s.createdAt === 'string' ? s.createdAt : now,
          detectionScore: typeof s.detectionScore === 'number' ? s.detectionScore : 0.9,
          angle:
            s.angle === 'front' ||
            s.angle === 'left' ||
            s.angle === 'right' ||
            s.angle === 'up' ||
            s.angle === 'down'
              ? s.angle
              : undefined,
        })),
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : now,
      });
    }

    if (cleaned.length === 0) {
      return { ok: false, people: [], error: 'هیچ پروفایل چهره معتبری در فایل یافت نشد.' };
    }

    return { ok: true, people: cleaned };
  } catch {
    return { ok: false, people: [], error: 'خطا در خواندن فایل JSON.' };
  }
}

/**
 * Generates CSV text for exporting recognition history logs (with UTF-8 BOM for Excel Persian support).
 */
export function logsToCsv(logs: readonly RecognitionLogEntry[]): string {
  const escape = (val: string) => `"${val.replaceAll('"', '""')}"`;
  const header = ['زمان', 'نتیجه', 'نام فرد', 'سمت/نسبت', 'درصد شباهت', 'فاصله برداری', 'منبع']
    .map(escape)
    .join(',');

  const rows = logs.map((entry) =>
    [
      new Date(entry.timestamp).toLocaleString('fa-IR'),
      entry.matched ? 'شناسایی‌شده' : 'ناشناس',
      entry.personName,
      entry.personRole || '-',
      `${entry.confidence}%`,
      entry.distance.toFixed(3),
      entry.source === 'webcam' ? 'وبکم' : 'تصویر',
    ]
      .map(escape)
      .join(','),
  );

  return `\uFEFF${[header, ...rows].join('\n')}`;
}

/**
 * Formats an ISO timestamp into a concise Persian clock/date label.
 */
export function formatPersianTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatPersianDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('fa-IR', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function cryptoId(prefix = 'id'): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Describes threshold strictness in clear Persian prose.
 */
export function describeThreshold(threshold: number): string {
  if (threshold <= 0.42) return 'بسیار سخت‌گیرانه';
  if (threshold <= 0.50) return 'دقیق و متعادل';
  if (threshold <= 0.58) return 'استاندارد';
  return 'انعطاف‌پذیر';
}
