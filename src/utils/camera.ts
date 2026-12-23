export type CameraIssueCode =
  | 'file-protocol'
  | 'insecure-context'
  | 'iframe-blocked'
  | 'unsupported'
  | 'permission-denied'
  | 'not-found'
  | 'busy-or-error';

export interface CameraErrorInfo {
  code: CameraIssueCode;
  message: string;
  hint?: string;
}

export interface CameraEnvironment {
  protocol: string;
  hostname: string;
  isSecureContext: boolean;
  isInIframe: boolean;
  hasMediaDevices: boolean;
  hasLegacyGetUserMedia: boolean;
}

type LegacyGetUserMedia = (
  constraints: MediaStreamConstraints,
  onSuccess: (stream: MediaStream) => void,
  onError: (err: unknown) => void,
) => void;

type NavigatorWithLegacy = Navigator & {
  getUserMedia?: LegacyGetUserMedia;
  webkitGetUserMedia?: LegacyGetUserMedia;
  mozGetUserMedia?: LegacyGetUserMedia;
};

export function isLocalhostHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
}

export function getCameraEnvironment(): CameraEnvironment {
  const win = window;
  const nav = navigator as NavigatorWithLegacy;
  let isInIframe = false;
  try {
    isInIframe = win.self !== win.top;
  } catch {
    isInIframe = true;
  }

  return {
    protocol: win.location.protocol,
    hostname: win.location.hostname,
    isSecureContext: Boolean(win.isSecureContext),
    isInIframe,
    hasMediaDevices: Boolean(nav.mediaDevices && typeof nav.mediaDevices.getUserMedia === 'function'),
    hasLegacyGetUserMedia: Boolean(
      nav.getUserMedia || nav.webkitGetUserMedia || nav.mozGetUserMedia,
    ),
  };
}

/**
 * Pure diagnostic helper that maps the browser environment to an accurate,
 * actionable Persian explanation when webcam APIs are missing.
 */
export function diagnoseUnavailableCamera(env: CameraEnvironment): CameraErrorInfo | null {
  if (env.hasMediaDevices || env.hasLegacyGetUserMedia) {
    return null;
  }

  if (env.protocol === 'file:') {
    return {
      code: 'file-protocol',
      message: 'فایل برنامه به‌صورت مستقیم (file://) باز شده است و مرورگر در این حالت اجازه دسترسی به وبکم را نمی‌دهد.',
      hint: 'پروژه را با دستور npm run dev اجرا کنید و از آدرس http://localhost:3000 باز نمایید.',
    };
  }

  if (!env.isSecureContext && !isLocalhostHostname(env.hostname)) {
    return {
      code: 'insecure-context',
      message:
        'مرورگرها برای حفظ امنیت، دسترسی به وبکم را روی آدرس‌های غیرامن HTTP مسدود می‌کنند.',
      hint: `برنامه را با آدرس https:// یا روی سیستم خود با http://localhost باز کنید (آدرس فعلی: ${env.protocol}//${env.hostname}).`,
    };
  }

  if (env.isInIframe) {
    return {
      code: 'iframe-blocked',
      message:
        'این صفحه داخل یک قاب پیش‌نمایش (iframe) باز شده که اجازه دسترسی به دوربین را مسدود کرده است.',
      hint: 'برای فعال شدن وبکم، برنامه را مستقیماً در یک تب جدید مرورگر باز کنید.',
    };
  }

  return {
    code: 'unsupported',
    message:
      'مرورگر فعلی یا محیط اجرا اجازه دسترسی زنده به وبکم را نمی‌دهد.',
    hint: 'از یک مرورگر به‌روز مثل Chrome، Edge یا Firefox استفاده کنید یا با دکمه «گرفتن عکس با دوربین» تصویر بگیرید.',
  };
}

/**
 * Maps a getUserMedia rejection error to a clear Persian explanation.
 */
export function mapCameraError(err: unknown, env?: CameraEnvironment): CameraErrorInfo {
  const name =
    err && typeof err === 'object' && 'name' in err && typeof err.name === 'string'
      ? err.name
      : '';

  if (name === 'SecurityError') {
    if (env?.isInIframe) {
      return {
        code: 'iframe-blocked',
        message: 'قاب پیش‌نمایش فعلی دسترسی امنیتی به دوربین را محدود کرده است.',
        hint: 'لینک برنامه را در یک تب جدید مرورگر باز کنید.',
      };
    }
    return {
      code: 'insecure-context',
      message: 'مرورگر به‌دلیل محدودیت امنیتی اجازه باز کردن دوربین را نداد.',
      hint: 'از آدرس https:// یا http://localhost استفاده کنید.',
    };
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      code: 'permission-denied',
      message: 'اجازه دسترسی به دوربین داده نشد.',
      hint: env?.isInIframe
        ? 'در تنظیمات سایت مرورگر مجوز دوربین را Allow کنید یا برنامه را در تب جدید باز نمایید.'
        : 'روی آیکون قفل کنار نوار آدرس کلیک کنید، مجوز Camera را روی Allow بگذارید و صفحه را تازه‌سازی کنید.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'not-found',
      message: 'هیچ وبکم یا دوربینی روی این دستگاه شناسایی نشد.',
      hint: 'اتصال وبکم را بررسی کنید یا از بخش «بررسی تصویر» استفاده نمایید.',
    };
  }

  return {
    code: 'busy-or-error',
    message: 'راه‌اندازی وبکم با خطا مواجه شد.',
    hint: 'مطمئن شوید برنامه دیگری (مثل Zoom، Meet یا Telegram) از دوربین استفاده نمی‌کند، سپس دوباره تلاش کنید.',
  };
}

function callGetUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
  const nav = navigator as NavigatorWithLegacy;
  if (nav.mediaDevices && typeof nav.mediaDevices.getUserMedia === 'function') {
    return nav.mediaDevices.getUserMedia(constraints);
  }
  const legacy = nav.getUserMedia || nav.webkitGetUserMedia || nav.mozGetUserMedia;
  if (legacy) {
    return new Promise<MediaStream>((resolve, reject) => {
      legacy.call(nav, constraints, resolve, reject);
    });
  }
  return Promise.reject(new DOMException('Camera API unavailable', 'NotSupportedError'));
}

/**
 * Requests a live camera stream with progressive constraint fallbacks so older
 * USB webcams and mobile browsers work reliably.
 */
export async function requestCameraStream(options?: {
  deviceId?: string;
  idealWidth?: number;
  idealHeight?: number;
}): Promise<{ ok: true; stream: MediaStream } | { ok: false; error: CameraErrorInfo }> {
  const env = getCameraEnvironment();
  const unavailable = diagnoseUnavailableCamera(env);
  if (unavailable) {
    return { ok: false, error: unavailable };
  }

  const width = options?.idealWidth ?? 1280;
  const height = options?.idealHeight ?? 720;

  const attempts: MediaStreamConstraints[] = options?.deviceId
    ? [
        {
          video: {
            deviceId: { exact: options.deviceId },
            width: { ideal: width },
            height: { ideal: height },
          },
          audio: false,
        },
        { video: { deviceId: { ideal: options.deviceId } }, audio: false },
        { video: true, audio: false },
      ]
    : [
        {
          video: { facingMode: 'user', width: { ideal: width }, height: { ideal: height } },
          audio: false,
        },
        { video: { facingMode: 'user' }, audio: false },
        { video: true, audio: false },
      ];

  let lastError: unknown = null;
  for (const constraints of attempts) {
    try {
      const stream = await callGetUserMedia(constraints);
      return { ok: true, stream };
    } catch (err) {
      lastError = err;
      const errName =
        err && typeof err === 'object' && 'name' in err && typeof err.name === 'string'
          ? err.name
          : '';
      // Do not retry if the user explicitly denied permission or security blocked it
      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        break;
      }
    }
  }

  return { ok: false, error: mapCameraError(lastError, env) };
}
