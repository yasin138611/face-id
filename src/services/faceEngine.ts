import * as faceapi from '@vladmandic/face-api';
import type {
  DetectedFaceItem,
  DetectorModel,
  FaceBox,
  FacePoint,
  FaceQualityInfo,
  PersonRecord,
} from '../types/face';
import {
  averageDescriptors,
  computeContainedRect,
  cryptoId,
  matchFaceDescriptor,
  projectFaceBox,
} from '../utils/faceMath';
import { estimateFacePoseFromLandmarks } from '../utils/facePose';
import {
  applyLutToRgba,
  assessFaceQuality,
  buildEnhancementLut,
  computeLaplacianVariance,
  computeLightingStats,
} from '../utils/faceQuality';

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
      onProgress?.('در حال آماده‌سازی موتور تشخیص چهره...', 18);
      await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_BASE_URL);
      onProgress?.('در حال بارگذاری نقاط کلیدی چهره...', 42);
      await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_BASE_URL);
      onProgress?.('در حال بارگذاری مدل شناسایی هویت...', 68);
      await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE_URL);
      modelsReady = true;
      if (!needSsd) {
        onProgress?.('مدل‌ها آماده هستند', 100);
      }
    })().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }

  await loadPromise;

  if (needSsd && !loadedSsd) {
    onProgress?.('در حال بارگذاری مدل دقت بالا (SSD)...', 84);
    await faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_BASE_URL);
    loadedSsd = true;
    onProgress?.('مدل دقت بالا آماده است', 100);
  }
}

function getDetectorOptions(detector: DetectorModel) {
  if (detector === 'ssd' && loadedSsd) {
    return new faceapi.SsdMobilenetv1Options({ minConfidence: 0.50, maxResults: 12 });
  }
  // Upgraded input resolution & threshold for cleaner boxes and fewer false detections
  return new faceapi.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.50 });
}

function getSourceDimensions(source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement): {
  width: number;
  height: number;
} {
  if (source instanceof HTMLVideoElement) {
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (source instanceof HTMLImageElement) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  return { width: source.width, height: source.height };
}

/**
 * Evaluates frame lighting and returns a contrast/gamma-enhanced canvas only when
 * the scene is genuinely dark, overexposed, or flat.
 */
function maybeCreateEnhancedCanvas(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  forceEnhance = false,
): { canvas: HTMLCanvasElement; enhanced: boolean } | null {
  const { width: srcW, height: srcH } = getSourceDimensions(source);
  if (!srcW || !srcH) return null;

  // Quick downscaled probe for lighting stats
  const probeW = Math.min(240, srcW);
  const probeH = Math.max(1, Math.round((srcH / srcW) * probeW));
  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = probeW;
  probeCanvas.height = probeH;
  const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
  if (!probeCtx) return null;

  probeCtx.drawImage(source, 0, 0, probeW, probeH);
  const probeData = probeCtx.getImageData(0, 0, probeW, probeH);
  const stats = computeLightingStats(probeData.data);

  if (!stats.needsEnhancement && !forceEnhance) {
    return null;
  }

  // Cap processing resolution at 960px wide so CPU enhancement stays fast
  const maxW = 960;
  const targetW = srcW > maxW ? maxW : srcW;
  const targetH = Math.max(1, Math.round((srcH / srcW) * targetW));
  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return null;

  outCtx.drawImage(source, 0, 0, targetW, targetH);
  const imgData = outCtx.getImageData(0, 0, targetW, targetH);
  const lut = buildEnhancementLut(stats);
  applyLutToRgba(imgData.data, lut);
  outCtx.putImageData(imgData, 0, 0);

  return { canvas: outCanvas, enhanced: true };
}

/**
 * Crops a tight, well-padded square JPEG thumbnail of a detected face from a video or image element.
 */
export function cropFaceThumbnail(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  box: FaceBox,
  outputSize = 144,
): string {
  const { width: sourceW, height: sourceH } = getSourceDimensions(source);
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
  return canvas.toDataURL('image/jpeg', 0.84);
}

/**
 * Computes lighting and sharpness quality metrics on the face region itself.
 */
function measureFaceRegionQuality(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  box: FaceBox,
  detectionScore: number,
): FaceQualityInfo {
  const { width: sourceW, height: sourceH } = getSourceDimensions(source);
  const sampleSize = 96;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !sourceW || !sourceH) {
    return assessFaceQuality({
      box,
      sourceWidth: sourceW,
      sourceHeight: sourceH,
      detectionScore,
      luminance: 128,
      blurScore: 60,
    });
  }

  const sx = Math.max(0, Math.min(sourceW - 1, box.x));
  const sy = Math.max(0, Math.min(sourceH - 1, box.y));
  const sw = Math.max(1, Math.min(sourceW - sx, box.width));
  const sh = Math.max(1, Math.min(sourceH - sy, box.height));
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sampleSize, sampleSize);

  const imgData = ctx.getImageData(0, 0, sampleSize, sampleSize);
  const lightStats = computeLightingStats(imgData.data);
  const blurScore = computeLaplacianVariance(imgData.data, sampleSize, sampleSize);

  return assessFaceQuality({
    box,
    sourceWidth: sourceW,
    sourceHeight: sourceH,
    detectionScore,
    luminance: lightStats.meanLuminance,
    blurScore,
  });
}

/**
 * Horizontal-flip Test-Time Augmentation (TTA): crops the face with generous padding,
 * flips it horizontally, extracts a second aligned 128D embedding, and averages both.
 * Significantly stabilizes recognition under asymmetric side lighting and slight head tilt.
 */
async function extractFlipAugmentedDescriptor(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  box: FaceBox,
  baseDescriptor: number[],
  detectorOpts: faceapi.SsdMobilenetv1Options | faceapi.TinyFaceDetectorOptions,
): Promise<number[]> {
  const { width: sourceW, height: sourceH } = getSourceDimensions(source);
  if (!sourceW || !sourceH) return baseDescriptor;

  const padding = Math.max(box.width, box.height) * 0.45;
  const side = Math.max(box.width, box.height) + padding * 2;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const sx = Math.max(0, Math.min(sourceW - 1, cx - side / 2));
  const sy = Math.max(0, Math.min(sourceH - 1, cy - side / 2));
  const sw = Math.max(1, Math.min(sourceW - sx, side));
  const sh = Math.max(1, Math.min(sourceH - sy, side));

  const cropSize = 224;
  const flipped = document.createElement('canvas');
  flipped.width = cropSize;
  flipped.height = cropSize;
  const ctx = flipped.getContext('2d');
  if (!ctx) return baseDescriptor;

  ctx.translate(cropSize, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, cropSize, cropSize);

  try {
    const det = await faceapi
      .detectSingleFace(flipped, detectorOpts)
      .withFaceLandmarks()
      .withFaceDescriptor();
    if (!det || det.descriptor.length !== baseDescriptor.length) {
      return baseDescriptor;
    }
    return averageDescriptors([baseDescriptor, Array.from(det.descriptor)]);
  } catch {
    return baseDescriptor;
  }
}

/**
 * Detects all faces in a video frame or image element, optionally applies adaptive
 * low-light enhancement and horizontal-flip TTA averaging, measures per-face quality,
 * and matches against the registered people database.
 */
export async function detectAndRecognizeFaces(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  people: readonly PersonRecord[],
  options: {
    detector: DetectorModel;
    threshold: number;
    enhancedAccuracy?: boolean;
    useFlipTTA?: boolean;
    mirrorX?: boolean;
  },
): Promise<DetectedFaceItem[]> {
  await ensureFaceModels(options.detector === 'ssd');
  const detectorOpts = getDetectorOptions(options.detector);
  const { width: origW, height: origH } = getSourceDimensions(source);

  let activeInput: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement = source;
  let lightingEnhanced = false;
  let scaleBackX = 1;
  let scaleBackY = 1;

  if (options.enhancedAccuracy !== false) {
    const enhanced = maybeCreateEnhancedCanvas(source, false);
    if (enhanced) {
      activeInput = enhanced.canvas;
      lightingEnhanced = true;
      scaleBackX = origW > 0 ? origW / enhanced.canvas.width : 1;
      scaleBackY = origH > 0 ? origH / enhanced.canvas.height : 1;
    }
  }

  let detections = await faceapi
    .detectAllFaces(activeInput, detectorOpts)
    .withFaceLandmarks()
    .withFaceDescriptors();

  // Rescue pass: if zero faces found and we haven't tried lighting boost yet, force it once
  if (detections.length === 0 && options.enhancedAccuracy !== false && !lightingEnhanced) {
    const rescue = maybeCreateEnhancedCanvas(source, true);
    if (rescue) {
      const rescueDets = await faceapi
        .detectAllFaces(rescue.canvas, detectorOpts)
        .withFaceLandmarks()
        .withFaceDescriptors();
      if (rescueDets.length > 0) {
        detections = rescueDets;
        activeInput = rescue.canvas;
        lightingEnhanced = true;
        scaleBackX = origW > 0 ? origW / rescue.canvas.width : 1;
        scaleBackY = origH > 0 ? origH / rescue.canvas.height : 1;
      }
    }
  }

  const results: DetectedFaceItem[] = [];
  for (const det of detections) {
    const rawBox = det.detection.box;
    const box: FaceBox = {
      x: rawBox.x * scaleBackX,
      y: rawBox.y * scaleBackY,
      width: rawBox.width * scaleBackX,
      height: rawBox.height * scaleBackY,
    };
    const landmarks: FacePoint[] = det.landmarks.positions.map((p) => ({
      x: p.x * scaleBackX,
      y: p.y * scaleBackY,
    }));

    const baseDescriptor = Array.from(det.descriptor);
    const descriptor = options.useFlipTTA
      ? await extractFlipAugmentedDescriptor(activeInput, rawBox, baseDescriptor, detectorOpts)
      : baseDescriptor;

    const detectionScore = Math.round(det.detection.score * 100) / 100;
    const thumbnail = cropFaceThumbnail(source, box);
    const quality = measureFaceRegionQuality(source, box, detectionScore);
    const pose = estimateFacePoseFromLandmarks(landmarks, { mirrorX: options.mirrorX });
    const match = matchFaceDescriptor(descriptor, people, options.threshold, {
      queryAngle: pose.angle,
    });

    results.push({
      id: cryptoId('face'),
      box,
      landmarks,
      descriptor,
      thumbnail,
      detectionScore,
      match,
      quality,
      lightingEnhanced,
    });
  }

  return results;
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
    const isAmbiguous = Boolean(det.match.isAmbiguous && !isMatched);
    const isPending = Boolean(det.trackPending && !isCheckingLiveness);

    const strokeColor =
      isCheckingLiveness || isAmbiguous
        ? '#F59E0B'
        : isPending
          ? '#94A3B8'
          : isMatched
            ? '#10B981'
            : '#EF4444';
    const subtleFill =
      isCheckingLiveness || isAmbiguous
        ? 'rgba(245, 158, 11, 0.08)'
        : isPending
          ? 'rgba(148, 163, 184, 0.08)'
          : isMatched
            ? 'rgba(16, 185, 129, 0.08)'
            : 'rgba(239, 68, 68, 0.08)';
    const outlineStroke =
      isCheckingLiveness || isAmbiguous
        ? 'rgba(245, 158, 11, 0.45)'
        : isPending
          ? 'rgba(148, 163, 184, 0.45)'
          : isMatched
            ? 'rgba(16, 185, 129, 0.4)'
            : 'rgba(239, 68, 68, 0.4)';
    const badgeBg =
      isCheckingLiveness || isAmbiguous
        ? '#92400E'
        : isPending
          ? '#334155'
          : isMatched
            ? '#065F46'
            : '#991B1B';
    const landmarkColor =
      isCheckingLiveness || isAmbiguous
        ? 'rgba(253, 230, 138, 0.85)'
        : isPending
          ? 'rgba(226, 232, 240, 0.8)'
          : isMatched
            ? 'rgba(167, 243, 208, 0.85)'
            : 'rgba(254, 202, 202, 0.85)';
    const tagBorder =
      isCheckingLiveness || isAmbiguous
        ? 'rgba(253, 230, 138, 0.55)'
        : isPending
          ? 'rgba(226, 232, 240, 0.45)'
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
    ctx.moveTo(x, y + cornerLen);
    ctx.lineTo(x, y);
    ctx.lineTo(x + cornerLen, y);
    ctx.moveTo(x + w - cornerLen, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + cornerLen);
    ctx.moveTo(x, y + h - cornerLen);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x + cornerLen, y + h);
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
      : isPending
        ? 'در حال تأیید چهره...'
        : isAmbiguous
          ? 'نامطمئن · زاویه واضح‌تر'
          : `${isVerifiedLiveness ? '✓ ' : ''}${det.match.personName}${confidenceText}`;
    ctx.font = '600 13px "Vazirmatn", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const textMetrics = ctx.measureText(labelText);
    const padX = 10;
    const tagH = 28;
    const tagW = Math.ceil(textMetrics.width) + padX * 2;
    const tagX = Math.max(8, Math.min(displayW - tagW - 8, x + w / 2 - tagW / 2));
    const tagY = y > tagH + 10 ? y - tagH - 6 : y + 6;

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
