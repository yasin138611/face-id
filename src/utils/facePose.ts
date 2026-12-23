import type { FacePoint, FacePoseAngle, FaceSample } from '../types/face';

export interface AngleGuideSpec {
  id: FacePoseAngle;
  label: string;
  shortLabel: string;
  instruction: string;
}

export const ANGLE_GUIDES: AngleGuideSpec[] = [
  {
    id: 'front',
    label: 'روبه‌رو',
    shortLabel: 'روبه‌رو',
    instruction: 'مستقیم به لنز دوربین نگاه کنید با حالت عادی چهره.',
  },
  {
    id: 'left',
    label: 'چرخش به چپ',
    shortLabel: 'چپ',
    instruction: 'سر را حدود ۲۰ تا ۳۰ درجه به سمت چپ بچرخانید.',
  },
  {
    id: 'right',
    label: 'چرخش به راست',
    shortLabel: 'راست',
    instruction: 'سر را حدود ۲۰ تا ۳۰ درجه به سمت راست بچرخانید.',
  },
  {
    id: 'up',
    label: 'کمی رو به بالا',
    shortLabel: 'بالا',
    instruction: 'چانه را حدود ۱۰ تا ۱۵ درجه بالا بگیرید.',
  },
  {
    id: 'down',
    label: 'کمی رو به پایین',
    shortLabel: 'پایین',
    instruction: 'سر را حدود ۱۰ تا ۱۵ درجه پایین بیاورید.',
  },
];

export const ANGLE_LABEL_MAP: Record<FacePoseAngle, string> = {
  front: 'روبه‌رو',
  left: 'چپ',
  right: 'راست',
  up: 'بالا',
  down: 'پایین',
};

export interface EstimatedPose {
  angle: FacePoseAngle;
  yawRatio: number; // ~0 = centered, negative = left, positive = right
  pitchRatio: number; // ~0.46 = centered, smaller = up, larger = down
}

export interface AngleCoverage {
  coveredAngles: FacePoseAngle[];
  missingAngles: FacePoseAngle[];
  coveredCount: number;
  totalTargets: number;
  percent: number;
  recommendedNext: AngleGuideSpec | null;
  qualityLabel: string;
}

/**
 * Estimates coarse head pose from standard 68-point facial landmarks.
 * Set `mirrorX = true` when evaluating landmarks from a horizontally mirrored webcam preview
 * so "left" and "right" match what the user sees on screen.
 */
export function estimateFacePoseFromLandmarks(
  landmarks: readonly FacePoint[],
  options?: { mirrorX?: boolean },
): EstimatedPose {
  if (landmarks.length < 36) {
    return { angle: 'front', yawRatio: 0, pitchRatio: 0.46 };
  }

  const jawLeft = landmarks[0];
  const jawRight = landmarks[16];
  const chin = landmarks[8];
  const noseTip = landmarks[30];
  const eyeOuterLeft = landmarks[36];
  const eyeOuterRight = landmarks[45];

  const faceMidX = (jawLeft.x + jawRight.x) / 2;
  const faceWidth = Math.max(1, Math.hypot(jawRight.x - jawLeft.x, jawRight.y - jawLeft.y));

  // Positive yawRatio means nose points toward the image's right edge
  let rawYaw = (noseTip.x - faceMidX) / (faceWidth / 2);
  if (options?.mirrorX) {
    rawYaw = -rawYaw;
  }

  const eyeLineY = (eyeOuterLeft.y + eyeOuterRight.y) / 2;
  const faceHeight = Math.max(1, chin.y - eyeLineY);
  const pitchRatio = (noseTip.y - eyeLineY) / faceHeight;

  let angle: FacePoseAngle = 'front';
  if (rawYaw <= -0.17) {
    angle = 'left';
  } else if (rawYaw >= 0.17) {
    angle = 'right';
  } else if (pitchRatio <= 0.37) {
    angle = 'up';
  } else if (pitchRatio >= 0.56) {
    angle = 'down';
  }

  return {
    angle,
    yawRatio: Math.round(rawYaw * 100) / 100,
    pitchRatio: Math.round(pitchRatio * 100) / 100,
  };
}

/**
 * Summarizes how well a person's enrolled samples cover the 5 recommended head poses.
 */
export function computeAngleCoverage(samples: readonly FaceSample[]): AngleCoverage {
  const seen = new Set<FacePoseAngle>();
  for (const s of samples) {
    if (s.angle) {
      seen.add(s.angle);
    } else if (samples.length > 0) {
      // Legacy samples without angle metadata count conservatively as frontal
      seen.add('front');
    }
  }

  const coveredAngles = ANGLE_GUIDES.filter((g) => seen.has(g.id)).map((g) => g.id);
  const missingAngles = ANGLE_GUIDES.filter((g) => !seen.has(g.id)).map((g) => g.id);
  const coveredCount = coveredAngles.length;
  const totalTargets = ANGLE_GUIDES.length;
  const percent = Math.round((coveredCount / totalTargets) * 100);
  const recommendedNext =
    ANGLE_GUIDES.find((g) => !seen.has(g.id)) ?? null;

  let qualityLabel = 'نیاز به نمونه';
  if (coveredCount >= 5) {
    qualityLabel = 'عالی (تنوع کامل)';
  } else if (coveredCount >= 3) {
    qualityLabel = 'بسیار خوب';
  } else if (coveredCount === 2) {
    qualityLabel = 'خوب — زاویه بیشتر بگیرید';
  } else if (coveredCount === 1 || samples.length > 0) {
    qualityLabel = 'پایه — ۲ زاویه دیگر اضافه کنید';
  }

  return {
    coveredAngles,
    missingAngles,
    coveredCount,
    totalTargets,
    percent,
    recommendedNext,
    qualityLabel,
  };
}

export const ACCURACY_TIPS: { title: string; detail: string }[] = [
  {
    title: '۵ زاویه کلیدی',
    detail: 'روبه‌رو، کمی چپ (۲۰ تا ۳۰ درجه)، کمی راست، کمی بالا و کمی پایین. از نیم‌رخ کامل ۹۰ درجه پرهیز کنید.',
  },
  {
    title: 'نور یکنواخت از روبه‌رو',
    detail: 'نور پشت سر (پنجره پشتتان) باعث تاریک شدن صورت و افت شدید دقت تشخیص می‌شود.',
  },
  {
    title: 'تنوع طبیعی چهره',
    detail: 'اگر معمولاً عینک می‌زنید یا لبخند می‌زنید، یک نمونه با عینک یا لبخند و یک نمونه با حالت عادی ثبت کنید.',
  },
  {
    title: 'فاصله و وضوح مناسب',
    detail: 'چهره باید صاف، بدون تاری حرکت و با فاصله حدود ۵۰ تا ۸۰ سانتی‌متر از وبکم داخل کادر باشد.',
  },
];
