import * as faceapi from '@vladmandic/face-api';
import type {
  DetectedFaceItem,
  DetectorModel,
  FaceBox,
  FacePoint,
  PersonRecord,
} from '../types/face';
import {
  computeContainedRect,
  cryptoId,
  matchFaceDescriptor,
  projectFaceBox,
} from '../utils/faceMath';

const MODEL_BASE_URL = '/models';

let loadPromise: Promise<void> | null = null;
let loadedSsd = false;
let modelsReady = false;

export function areBaseModelsLoaded(): boolean {
  return modelsReady;
}

export async function ensureFaceModels(
  needSsd = false,
  onProgress?: (label: string, percent: number) => void,
): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      onProgress?.('در حال آماده‌سازی موتور تشخیص چهره...', 20);
      await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_BASE_URL);
      onProgress?.('در حال بارگذاری نقاط کلیدی چهره...', 48);
      await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_BASE_URL);
      onProgress?.('در حال بارگذاری مدل شناسایی هویت...', 76);
      await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE_URL);
      modelsReady = true;
      onProgress?.('مدل‌ها آماده هستند', 100);
    })().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }

  await loadPromise;

  if (needSsd && !loadedSsd) {
    onProgress?.('در حال بارگذاری مدل دقت بالا...', 85);
    await faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_BASE_URL);
    loadedSsd = true;
    onProgress?.('مدل دقت بالا آماده است', 100);
  }
}

function getDetectorOptions(detector: DetectorModel) {
  if (detector === 'ssd' && loadedSsd) {
    return new faceapi.SsdMobilenetv1Options({ minConfidence: 0.48, maxResults: 12 });
  }
  return new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 });
}

/**
 * Crops a tight, well-padded square JPEG thumbnail of a detected face from a video or image element.
 */
export function cropFaceThumbnail(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  box: FaceBox,
  outputSize = 144,
): string {
  const sourceW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const sourceH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

  if (!sourceW || !sourceH) return '';

  const padding = Math.max(box.width, box.height) * 0.28;
  const side = Math.max(box.width, box.height) + padding * 2;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  const sx = Math.max(0, Math.min(sourceW - 1, cx - side / 2));
  const sy = Math.max(0, Math.min(sourceH - 1, cy - side / 2));
  const sw = Math.max(1, Math.min(sourceW - sx, side));
  const sh = Math.max(1, Math.min(sourceH - sy, side));

  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, outputSize, outputSize);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outputSize, outputSize);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/**
 * Detects all faces in a video frame or image element, computes 128D embeddings,
 * and matches them against the registered people database.
 */
export async function detectAndRecognizeFaces(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  people: readonly PersonRecord[],
  options: {
    detector: DetectorModel;
    threshold: number;
  },
): Promise<DetectedFaceItem[]> {
  await ensureFaceModels(options.detector === 'ssd');
  const detectorOpts = getDetectorOptions(options.detector);

  const detections = await faceapi
    .detectAllFaces(source, detectorOpts)
    .withFaceLandmarks()
    .withFaceDescriptors();

  return detections.map((det) => {
    const rawBox = det.detection.box;
    const box: FaceBox = {
      x: rawBox.x,
      y: rawBox.y,
      width: rawBox.width,
      height: rawBox.height,
    };
    const landmarks: FacePoint[] = det.landmarks.positions.map((p) => ({ x: p.x, y: p.y }));
    const descriptor = Array.from(det.descriptor);
    const thumbnail = cropFaceThumbnail(source, box);
    const match = matchFaceDescriptor(descriptor, people, options.threshold);

    return {
      id: cryptoId('face'),
      box,
      landmarks,
      descriptor,
      thumbnail,
      detectionScore: Math.round(det.detection.score * 100) / 100,
      match,
    };
  });
}

/**
 * Draws crisp biometric corner-bracket boxes, optional 68-point facial landmarks,
 * and high-contrast Persian identity labels aligned accurately over object-contain media.
 */
export function drawDetectionsOverlay(
  canvas: HTMLCanvasElement,
  detections: readonly DetectedFaceItem[],
  sourceWidth: number,
  sourceHeight: number,
  options: {
    mirror: boolean;
    showLandmarks: boolean;
  },
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const displayW = canvas.clientWidth;
  const displayH = canvas.clientHeight;
  if (displayW <= 0 || displayH <= 0) return;

  if (canvas.width !== Math.round(displayW * dpr) || canvas.height !== Math.round(displayH * dpr)) {
    canvas.width = Math.round(displayW * dpr);
    canvas.height = Math.round(displayH * dpr);
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, displayW, displayH);

  const rect = computeContainedRect(sourceWidth, sourceHeight, displayW, displayH);

  for (const det of detections) {
    const projected = projectFaceBox(det.box, rect, options.mirror);
    const isMatched = det.match.matched;
    const isCheckingLiveness = det.livenessStatus === 'checking';
    const isVerifiedLiveness = det.livenessStatus === 'verified';

    const strokeColor = isCheckingLiveness
      ? '#F59E0B'
      : isMatched
        ? '#10B981'
        : '#EF4444';
    const subtleFill = isCheckingLiveness
      ? 'rgba(245, 158, 11, 0.08)'
      : isMatched
        ? 'rgba(16, 185, 129, 0.08)'
        : 'rgba(239, 68, 68, 0.08)';
    const outlineStroke = isCheckingLiveness
      ? 'rgba(245, 158, 11, 0.45)'
      : isMatched
        ? 'rgba(16, 185, 129, 0.4)'
        : 'rgba(239, 68, 68, 0.4)';
    const badgeBg = isCheckingLiveness ? '#92400E' : isMatched ? '#065F46' : '#991B1B';
    const landmarkColor = isCheckingLiveness
      ? 'rgba(253, 230, 138, 0.85)'
      : isMatched
        ? 'rgba(167, 243, 208, 0.85)'
        : 'rgba(254, 202, 202, 0.85)';
    const tagBorder = isCheckingLiveness
      ? 'rgba(253, 230, 138, 0.55)'
      : isMatched
        ? 'rgba(167, 243, 208, 0.5)'
        : 'rgba(254, 202, 202, 0.5)';

    // Subtle full bounding outline
    ctx.fillStyle = subtleFill;
    ctx.fillRect(projected.x, projected.y, projected.width, projected.height);

    ctx.strokeStyle = outlineStroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(projected.x, projected.y, projected.width, projected.height);

    // Crisp corner brackets
    const cornerLen = Math.max(12, Math.min(28, projected.width * 0.22));
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.75;
    ctx.lineCap = 'square';

    const { x, y, width: w, height: h } = projected;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(x, y + cornerLen);
    ctx.lineTo(x, y);
    ctx.lineTo(x + cornerLen, y);
    // Top-right
    ctx.moveTo(x + w - cornerLen, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + cornerLen);
    // Bottom-left
    ctx.moveTo(x, y + h - cornerLen);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x + cornerLen, y + h);
    // Bottom-right
    ctx.moveTo(x + w - cornerLen, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x + w, y + h - cornerLen);
    ctx.stroke();

    // Optional 68-point facial landmark overlay
    if (options.showLandmarks && det.landmarks.length > 0) {
      ctx.fillStyle = landmarkColor;
      for (const pt of det.landmarks) {
        const px = options.mirror
          ? rect.offsetX + (rect.drawWidth - pt.x * rect.scaleX)
          : rect.offsetX + pt.x * rect.scaleX;
        const py = rect.offsetY + pt.y * rect.scaleY;
        ctx.beginPath();
        ctx.arc(px, py, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Label tag (anchored above box or inside top edge if close to ceiling)
    const confidenceText = isMatched ? ` · ${det.match.confidence}%` : '';
    const labelText = isCheckingLiveness
      ? 'لطفاً پلک بزنید یا سر را تکان دهید'
      : `${isVerifiedLiveness ? '✓ ' : ''}${det.match.personName}${confidenceText}`;
    ctx.font = '600 13px "Vazirmatn", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const textMetrics = ctx.measureText(labelText);
    const padX = 10;
    const tagH = 28;
    const tagW = Math.ceil(textMetrics.width) + padX * 2;
    const tagX = Math.max(8, Math.min(displayW - tagW - 8, x + w / 2 - tagW / 2));
    const tagY = y > tagH + 10 ? y - tagH - 6 : y + 6;

    // Rounded rectangle tag with crisp border and shadow for bright backgrounds
    const r = 6;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = badgeBg;
    ctx.beginPath();
    ctx.moveTo(tagX + r, tagY);
    ctx.lineTo(tagX + tagW - r, tagY);
    ctx.quadraticCurveTo(tagX + tagW, tagY, tagX + tagW, tagY + r);
    ctx.lineTo(tagX + tagW, tagY + tagH - r);
    ctx.quadraticCurveTo(tagX + tagW, tagY + tagH, tagX + tagW - r, tagY + tagH);
    ctx.lineTo(tagX + r, tagY + tagH);
    ctx.quadraticCurveTo(tagX, tagY + tagH, tagX, tagY + tagH - r);
    ctx.lineTo(tagX, tagY + r);
    ctx.quadraticCurveTo(tagX, tagY, tagX + r, tagY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = tagBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.fillText(labelText, tagX + tagW / 2, tagY + tagH / 2 + 0.5);
  }

  ctx.restore();
}

/**
 * Loads an image URL or File into an HTMLImageElement ready for detection.
 */
export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('بارگذاری تصویر انجام نشد.'));
    img.src = src;
  });
}
