import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Layers,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { FacePoseAngle, FaceSample, PersonRecord } from '../types/face';
import { detectAndRecognizeFaces, ensureFaceModels, loadImageElement } from '../services/faceEngine';
import { cryptoId, validatePersonForm } from '../utils/faceMath';
import { requestCameraStream, type CameraErrorInfo } from '../utils/camera';
import {
  ACCURACY_TIPS,
  ANGLE_GUIDES,
  ANGLE_LABEL_MAP,
  computeAngleCoverage,
  estimateFacePoseFromLandmarks,
} from '../utils/facePose';
import { isDuplicateSample } from '../utils/faceQuality';

interface EnrollModalProps {
  open: boolean;
  editingPerson: PersonRecord | null;
  initialSamples?: FaceSample[];
  onClose: () => void;
  onSave: (data: {
    id?: string;
    name: string;
    role: string;
    notes: string;
    isVip: boolean;
    samples: FaceSample[];
  }) => { ok: boolean; error?: string };
}

const MAX_SAMPLES_RECOMMENDED = 12;

export function EnrollModal({
  open,
  editingPerson,
  initialSamples = [],
  onClose,
  onSave,
}: EnrollModalProps) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [notes, setNotes] = useState('');
  const [isVip, setIsVip] = useState(false);
  const [samples, setSamples] = useState<FaceSample[]>([]);
  const [captureTab, setCaptureTab] = useState<'camera' | 'upload'>('camera');
  const [showTips, setShowTips] = useState(false);

  const [nameError, setNameError] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [processing, setProcessing] = useState(false);
  const [burstStatus, setBurstStatus] = useState<string | null>(null);
  const [flashActive, setFlashActive] = useState(false);

  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<CameraErrorInfo | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mobileCaptureInputRef = useRef<HTMLInputElement>(null);
  const burstCancelledRef = useRef(false);

  const coverage = useMemo(() => computeAngleCoverage(samples), [samples]);

  // Stop webcam stream cleanly
  const stopMiniCamera = () => {
    burstCancelledRef.current = true;
    setBurstStatus(null);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopMiniCamera();
      return;
    }

    burstCancelledRef.current = false;
    if (editingPerson) {
      setName(editingPerson.name);
      setRole(editingPerson.role);
      setNotes(editingPerson.notes);
      setIsVip(Boolean(editingPerson.isVip));
      setSamples([...editingPerson.samples]);
    } else {
      setName('');
      setRole('');
      setNotes('');
      setIsVip(false);
      setSamples([...initialSamples]);
    }

    setNameError(null);
    setSampleError(null);
    setFeedback(null);
    setCamError(null);
    setBurstStatus(null);
    setShowTips(false);
    setCaptureTab(initialSamples.length > 0 && !editingPerson ? 'upload' : 'camera');

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopMiniCamera();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      stopMiniCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingPerson]);

  if (!open) return null;

  const startMiniCamera = async () => {
    setCamError(null);
    setFeedback(null);
    try {
      await ensureFaceModels(true);
    } catch {
      setCamError({
        code: 'busy-or-error',
        message: 'مدل‌های تشخیص چهره هنوز آماده نیستند.',
        hint: 'چند لحظه صبر کنید و دوباره امتحان نمایید.',
      });
      return;
    }

    const result = await requestCameraStream({ idealWidth: 640, idealHeight: 480 });
    if (!result.ok) {
      setCamError(result.error);
      return;
    }

    try {
      streamRef.current = result.stream;
      if (videoRef.current) {
        videoRef.current.srcObject = result.stream;
        await videoRef.current.play();
      }
      setCamActive(true);
    } catch {
      result.stream.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setCamError({
        code: 'busy-or-error',
        message: 'پخش تصویر وبکم انجام نشد.',
        hint: 'می‌توانید از تب «بارگذاری عکس» استفاده کنید.',
      });
    }
  };

  const triggerShutterFlash = () => {
    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 160);
  };

  const captureSingleFrame = async (options?: {
    skipDuplicate?: boolean;
    existingSamples?: FaceSample[];
  }): Promise<{ ok: true; angle: FacePoseAngle; qualityLabel?: string } | { ok: false; error: string }> => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      return { ok: false, error: 'تصویر وبکم هنوز آماده نیست.' };
    }

    const found = await detectAndRecognizeFaces(video, [], {
      detector: 'ssd',
      threshold: 0.5,
      enhancedAccuracy: true,
      useFlipTTA: true,
      mirrorX: true,
    });
    if (found.length === 0) {
      return {
        ok: false,
        error: 'چهره‌ای در کادر دیده نشد. صورت را داخل بیضی راهنما قرار دهید.',
      };
    }
    if (found.length > 1) {
      return {
        ok: false,
        error: 'بیش از یک چهره در کادر است. فقط یک نفر روبه‌روی دوربین قرار گیرد.',
      };
    }

    const face = found[0];
    if (face.quality && !face.quality.ok) {
      const reason = face.quality.issues[0] || 'نور یا وضوح کافی نیست';
      return {
        ok: false,
        error: `کیفیت نمونه پایین است (${reason}). لطفاً نور و فاصله را اصلاح کنید.`,
      };
    }

    const compareList = options?.existingSamples ?? samples;
    if (options?.skipDuplicate && isDuplicateSample(face.descriptor, compareList)) {
      return {
        ok: false,
        error: 'این زاویه بسیار شبیه نمونه قبلی بود؛ لطفاً سر را کمی بیشتر بچرخانید.',
      };
    }

    const pose = estimateFacePoseFromLandmarks(face.landmarks, { mirrorX: true });
    const newSample: FaceSample = {
      id: cryptoId('sample'),
      descriptor: face.descriptor,
      thumbnail: face.thumbnail,
      createdAt: new Date().toISOString(),
      detectionScore: face.detectionScore,
      angle: pose.angle,
    };
    triggerShutterFlash();
    setSamples((prev) => [...prev, newSample]);
    if (options?.existingSamples) {
      options.existingSamples.push(newSample);
    }
    return { ok: true, angle: pose.angle, qualityLabel: face.quality?.label };
  };

  const handleCaptureFromCamera = async () => {
    if (!camActive || processing) return;
    if (samples.length >= MAX_SAMPLES_RECOMMENDED) {
      setFeedback({
        kind: 'error',
        text: `حداکثر ${MAX_SAMPLES_RECOMMENDED} نمونه برای هر فرد کافی است. برای اضافه کردن نمونه جدید، یکی از نمونه‌های قدیمی‌تر را حذف کنید.`,
      });
      return;
    }

    setProcessing(true);
    setFeedback(null);
    setSampleError(null);

    try {
      const res = await captureSingleFrame();
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error });
      } else {
        const qualitySuffix = res.qualityLabel ? ` (کیفیت: ${res.qualityLabel})` : '';
        setFeedback({
          kind: 'success',
          text: `نمونه زاویه «${ANGLE_LABEL_MAP[res.angle]}» ثبت شد${qualitySuffix}. برای دقت بهتر، زاویه‌های دیگر را هم بگیرید.`,
        });
      }
    } catch {
      setFeedback({ kind: 'error', text: 'خطا در تحلیل فریم دوربین.' });
    } finally {
      setProcessing(false);
    }
  };

  const handleBurstCapture = async () => {
    if (!camActive || processing) return;
    const remainingSlots = MAX_SAMPLES_RECOMMENDED - samples.length;
    if (remainingSlots <= 0) {
      setFeedback({
        kind: 'error',
        text: `ظرفیت ${MAX_SAMPLES_RECOMMENDED} نمونه تکمیل است.`,
      });
      return;
    }

    const shotCount = Math.min(3, remainingSlots);
    burstCancelledRef.current = false;
    setProcessing(true);
    setFeedback(null);
    setSampleError(null);

    const capturedAngles: string[] = [];
    const trackedExisting = [...samples];
    try {
      for (let i = 0; i < shotCount; i += 1) {
        if (burstCancelledRef.current || !streamRef.current) break;
        setBurstStatus(
          i === 0
            ? `آماده شات ${i + 1} از ${shotCount}...`
            : `سر را کمی بچرخانید · شات ${i + 1} از ${shotCount}...`,
        );
        await new Promise<void>((resolve) => window.setTimeout(resolve, i === 0 ? 700 : 1400));
        if (burstCancelledRef.current || !streamRef.current) break;
        const res = await captureSingleFrame({
          skipDuplicate: true,
          existingSamples: trackedExisting,
        });
        if (res.ok) {
          capturedAngles.push(ANGLE_LABEL_MAP[res.angle]);
        }
      }

      if (capturedAngles.length > 0) {
        setFeedback({
          kind: 'success',
          text: `${capturedAngles.length} نمونه پیاپی ثبت شد (${capturedAngles.join('، ')}).`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: 'در ثبت پیاپی چهره‌ای داخل کادر ثبت نشد. نور محیط و فاصله را بررسی کنید.',
        });
      }
    } catch {
      setFeedback({ kind: 'error', text: 'خطا در ثبت پیاپی از وبکم.' });
    } finally {
      setBurstStatus(null);
      setProcessing(false);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setProcessing(true);
    setFeedback(null);
    setSampleError(null);

    try {
      await ensureFaceModels(true);
      const remaining = MAX_SAMPLES_RECOMMENDED - samples.length;
      if (remaining <= 0) {
        setFeedback({
          kind: 'error',
          text: `حداکثر ${MAX_SAMPLES_RECOMMENDED} نمونه برای هر فرد مجاز است.`,
        });
        return;
      }

      const added: FaceSample[] = [];
      let skipped = 0;
      let multiFace = 0;
      let lowQuality = 0;

      for (const file of Array.from(files).slice(0, remaining)) {
        if (!file.type.startsWith('image/')) continue;
        const objectUrl = URL.createObjectURL(file);
        try {
          const img = await loadImageElement(objectUrl);
          const found = await detectAndRecognizeFaces(img, [], {
            detector: 'ssd',
            threshold: 0.5,
            enhancedAccuracy: true,
            useFlipTTA: true,
          });
          if (found.length === 0) {
            skipped += 1;
          } else if (found.length > 1) {
            multiFace += 1;
          } else if (found[0].quality && found[0].quality.score < 32) {
            lowQuality += 1;
          } else {
            const pose = estimateFacePoseFromLandmarks(found[0].landmarks);
            added.push({
              id: cryptoId('sample'),
              descriptor: found[0].descriptor,
              thumbnail: found[0].thumbnail,
              createdAt: new Date().toISOString(),
              detectionScore: found[0].detectionScore,
              angle: pose.angle,
            });
          }
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }

      if (added.length > 0) {
        setSamples((prev) => [...prev, ...added]);
        const notesParts = [`${added.length} نمونه چهره با دقت بالا استخراج شد.`];
        if (skipped > 0) notesParts.push(`${skipped} تصویر بدون چهره رد شد.`);
        if (multiFace > 0) notesParts.push(`${multiFace} تصویر چندچهره رد شد.`);
        if (lowQuality > 0) notesParts.push(`${lowQuality} تصویر خیلی تار/کم‌نور رد شد.`);
        setFeedback({ kind: 'success', text: notesParts.join(' ') });
      } else if (lowQuality > 0) {
        setFeedback({
          kind: 'error',
          text: 'کیفیت تصویر انتخاب‌شده خیلی پایین (تار یا کم‌نور) است. عکس واضح‌تری انتخاب کنید.',
        });
      } else if (multiFace > 0) {
        setFeedback({
          kind: 'error',
          text: 'تصویر انتخاب‌شده بیش از یک چهره دارد. لطفاً عکس تک‌نفره انتخاب کنید.',
        });
      } else {
        setFeedback({
          kind: 'error',
          text: 'هیچ چهره‌ای در تصویر یافت نشد. عکس واضح‌تری از چهره انتخاب کنید.',
        });
      }
    } catch {
      setFeedback({ kind: 'error', text: 'خطا در پردازش تصاویر انتخاب‌شده.' });
    } finally {
      setProcessing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validatePersonForm(name, samples.length);
    setNameError(validation.nameError);
    setSampleError(validation.sampleError);
    if (!validation.valid) return;

    const result = onSave({
      id: editingPerson?.id,
      name: name.trim(),
      role: role.trim(),
      notes: notes.trim(),
      isVip,
      samples,
    });
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.error || 'خطا در ذخیره اطلاعات.' });
      return;
    }

    stopMiniCamera();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="enroll-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B0F17]/60 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopMiniCamera();
          onClose();
        }
      }}
    >
      <div className="bg-white rounded-xl border border-[#E2E5EB] shadow-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#ECEEF2] flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 id="enroll-modal-title" className="text-[17px] font-semibold text-[#111827]">
              {editingPerson ? `ویرایش پروفایل ${editingPerson.name}` : 'ثبت چهره جدید'}
            </h2>
            <p className="text-[12px] text-[#6B7280] mt-0.5">
              ثبت چند زاویه مختلف باعث می‌شود تشخیص چهره در نور و زوایای متنوع دقیق‌تر باشد.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopMiniCamera();
              onClose();
            }}
            aria-label="بستن پنجره"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 p-5 space-y-5">
          {/* Identity Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="person-name-input"
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                نام و نام خانوادگی <span className="text-[#DC2626]">*</span>
              </label>
              <input
                id="person-name-input"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (nameError) setNameError(null);
                }}
                placeholder="مثال: سارا احمدی"
                className={`w-full px-3.5 py-2.5 rounded-lg border text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E] ${
                  nameError ? 'border-[#DC2626]' : 'border-[#D5D9E2]'
                }`}
              />
              {nameError && (
                <p role="alert" className="mt-1.5 text-[12px] text-[#B91C1C]">
                  {nameError}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="person-role-input"
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                سمت یا نسبت (اختیاری)
              </label>
              <input
                id="person-role-input"
                type="text"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="مثال: همکار، اعضای خانواده"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#D5D9E2] text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="person-notes-input"
              className="block text-[13px] font-medium text-[#111827] mb-1.5"
            >
              توضیحات (اختیاری)
            </label>
            <input
              id="person-notes-input"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="یادداشت کوتاه درباره این فرد"
              className="w-full px-3.5 py-2 rounded-lg border border-[#D5D9E2] text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
            />
          </div>

          <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
            <div>
              <span className="block text-[13px] font-medium text-[#111827]">
                فرد ویژه (هشدار و خوش‌آمدگویی اختصاصی)
              </span>
              <span className="block text-[11px] text-[#6B7280] mt-0.5">
                هنگام فعال بودن هشدار صوتی، با زنگ سه‌نتی متمایز و پیام ویژه اعلام می‌شود.
              </span>
            </div>
            <input
              type="checkbox"
              checked={isVip}
              onChange={(e) => setIsVip(e.target.checked)}
              className="w-4 h-4 accent-[#0F766E] rounded shrink-0"
            />
          </label>

          {/* Multi-Angle Coverage Guide */}
          <div className="pt-3 border-t border-[#ECEEF2] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-[#111827]">
                  تنوع زوایای چهره
                </h3>
                <p className="text-[12px] text-[#6B7280] mt-0.5 tabular-nums">
                  {coverage.qualityLabel} · {coverage.coveredCount} از {coverage.totalTargets} زاویه
                </p>
              </div>
              <button
                type="button"
                aria-expanded={showTips}
                onClick={() => setShowTips((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#0F766E] hover:text-[#0D655E] transition-colors whitespace-nowrap"
              >
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
                <span>راهنمای عکاسی دقیق</span>
                {showTips ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* 5 Recommended Angle Slots */}
            <div className="grid grid-cols-5 gap-2">
              {ANGLE_GUIDES.map((guide) => {
                const isCovered = coverage.coveredAngles.includes(guide.id);
                const isNext = coverage.recommendedNext?.id === guide.id;
                return (
                  <div
                    key={guide.id}
                    className={`rounded-lg border px-2 py-2 text-center transition-colors ${
                      isCovered
                        ? 'border-[#10B981]/50 bg-[#ECFDF5] text-[#065F46]'
                        : isNext
                          ? 'border-[#0F766E] bg-[#0F766E]/6 text-[#0F766E]'
                          : 'border-[#E2E5EB] bg-[#FAFBFD] text-[#6B7280]'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1 text-[11px] sm:text-[12px] font-semibold">
                      {isCovered && <Check className="w-3 h-3 shrink-0" aria-hidden="true" />}
                      <span className="truncate">{guide.shortLabel}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {coverage.recommendedNext && (
              <p className="text-[12px] text-[#374151]">
                <span className="font-semibold text-[#0F766E]">
                  پیشنهاد بعدی ({coverage.recommendedNext.label}):
                </span>{' '}
                {coverage.recommendedNext.instruction}
              </p>
            )}

            {/* Collapsible Accuracy Guide */}
            {showTips && (
              <div className="rounded-lg bg-[#FAFBFD] border border-[#E2E5EB] p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                {ACCURACY_TIPS.map((tip) => (
                  <div key={tip.title}>
                    <div className="font-semibold text-[#111827] mb-0.5">{tip.title}</div>
                    <p className="text-[#4B5563] leading-relaxed">{tip.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sample Capture Section */}
          <div className="pt-2 border-t border-[#ECEEF2]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <span className="text-[13px] font-semibold text-[#111827]">
                افزودن نمونه چهره
              </span>
              <div className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg">
                <button
                  type="button"
                  onClick={() => setCaptureTab('camera')}
                  className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                    captureTab === 'camera'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  برداشت از وبکم
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopMiniCamera();
                    setCaptureTab('upload');
                  }}
                  className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                    captureTab === 'upload'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  بارگذاری عکس
                </button>
              </div>
            </div>

            {captureTab === 'camera' ? (
              <div className="rounded-xl bg-[#0B0F17] overflow-hidden">
                <div className="relative aspect-[16/9] min-h-[210px] flex items-center justify-center overflow-hidden">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-contain -scale-x-100 ${
                      camActive ? 'block' : 'hidden'
                    }`}
                  />

                  {/* Subtle Oval Alignment Guide when camera is live */}
                  {camActive && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                    >
                      <div className="w-[34%] max-w-[170px] aspect-[3/4] rounded-[999px] border-2 border-dashed border-white/50 shadow-[0_0_0_9999px_rgba(11,15,23,0.32)]" />
                    </div>
                  )}

                  {/* Burst Countdown Overlay */}
                  {camActive && burstStatus && (
                    <div className="absolute top-3 inset-x-0 flex justify-center pointer-events-none">
                      <span className="px-3 py-1 rounded-md bg-[#0B0F17]/85 border border-white/15 text-white text-[12px] font-semibold">
                        {burstStatus}
                      </span>
                    </div>
                  )}

                  {/* Shutter Flash */}
                  {flashActive && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-white/55 transition-opacity"
                    />
                  )}

                  {!camActive && (
                    <div className="px-5 py-6 text-center">
                      {camError ? (
                        <div className="mb-3 max-w-sm mx-auto space-y-1">
                          <p className="text-[12px] text-[#FCA5A5] leading-relaxed">
                            {camError.message}
                          </p>
                          {camError.hint && (
                            <p className="text-[11px] text-slate-400 leading-relaxed">
                              {camError.hint}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-[13px] text-slate-300 mb-3">
                          وبکم را روشن کنید تا به‌صورت تکی یا پیاپی از زوایای مختلف نمونه بگیرید.
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={startMiniCamera}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[13px] font-semibold transition-colors"
                        >
                          <Camera className="w-4 h-4" aria-hidden="true" />
                          <span>{camError ? 'تلاش مجدد' : 'روشن کردن وبکم'}</span>
                        </button>
                        {camError && (
                          <button
                            type="button"
                            onClick={() => {
                              stopMiniCamera();
                              setCaptureTab('upload');
                            }}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/20 bg-white/5 hover:bg-white/10 text-white text-[13px] font-medium transition-colors"
                          >
                            <Upload className="w-4 h-4" aria-hidden="true" />
                            <span>بارگذاری عکس</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {camActive && (
                  <div className="px-3.5 py-2.5 bg-[#111827] border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={stopMiniCamera}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
                    >
                      <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>خاموش کردن</span>
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleBurstCapture()}
                        disabled={processing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/20 bg-white/10 hover:bg-white/15 disabled:opacity-60 text-white text-[12px] font-medium transition-colors whitespace-nowrap"
                      >
                        <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>ثبت پیاپی ۳ شات</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCaptureFromCamera}
                        disabled={processing}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-white text-[12px] font-semibold transition-colors whitespace-nowrap"
                      >
                        {processing && !burstStatus ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>ثبت این زاویه</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={mobileCaptureInputRef}
                  type="file"
                  accept="image/*"
                  capture="user"
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={processing}
                  className="w-full py-5 px-4 rounded-xl border border-dashed border-[#C5CBD6] bg-[#FAFBFD] hover:bg-[#F3F5F9] hover:border-[#0F766E]/50 transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
                >
                  {processing ? (
                    <Loader2 className="w-6 h-6 text-[#0F766E] animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="w-6 h-6 text-[#0F766E]" aria-hidden="true" />
                  )}
                  <span className="text-[13px] font-medium text-[#111827]">
                    {processing
                      ? 'در حال استخراج ویژگی و تشخیص زاویه...'
                      : 'انتخاب همزمان چند عکس تک‌نفره از زوایای مختلف'}
                  </span>
                  <span className="text-[12px] text-[#6B7280]">
                    زاویه هر چهره (روبه‌رو، چپ، راست، بالا، پایین) به‌صورت خودکار تشخیص داده می‌شود.
                  </span>
                </button>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => mobileCaptureInputRef.current?.click()}
                    disabled={processing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F9FAFB] disabled:opacity-60 text-[12px] font-medium text-[#374151] transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>گرفتن عکس جدید با دوربین گوشی</span>
                  </button>
                </div>
              </div>
            )}

            {/* Live feedback */}
            {feedback && (
              <div
                role={feedback.kind === 'error' ? 'alert' : 'status'}
                className={`mt-3 px-3 py-2 rounded-lg text-[12px] flex items-center gap-2 ${
                  feedback.kind === 'error'
                    ? 'bg-[#FEF2F2] text-[#B91C1C]'
                    : 'bg-[#ECFDF5] text-[#047857]'
                }`}
              >
                {feedback.kind === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {sampleError && (
              <p role="alert" className="mt-2 text-[12px] text-[#B91C1C]">
                {sampleError}
              </p>
            )}

            {/* Captured Samples Strip */}
            <div className="mt-4">
              <div className="flex items-center justify-between text-[12px] text-[#4B5563] mb-2">
                <span>نمونه‌های ثبت‌شده</span>
                <span className="tabular-nums">
                  {samples.length} از {MAX_SAMPLES_RECOMMENDED} نمونه
                </span>
              </div>
              {samples.length === 0 ? (
                <p className="text-[12px] text-[#6B7280] py-2">
                  هنوز نمونه‌ای اضافه نشده است.
                </p>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {samples.map((sample, idx) => (
                    <div key={sample.id} className="relative flex flex-col items-center gap-1">
                      <img
                        src={sample.thumbnail}
                        alt={`نمونه ${idx + 1}`}
                        className="w-16 h-16 rounded-lg object-cover bg-[#0B0F17] border border-[#E2E5EB]"
                      />
                      <span className="text-[11px] text-[#4B5563]">
                        {sample.angle ? ANGLE_LABEL_MAP[sample.angle] : `نمونه ${idx + 1}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSamples((prev) => prev.filter((s) => s.id !== sample.id))}
                        aria-label={`حذف نمونه ${idx + 1}`}
                        className="absolute -top-1.5 -left-1.5 w-6 h-6 rounded-full bg-[#111827] hover:bg-[#DC2626] text-white inline-flex items-center justify-center transition-colors shadow-sm"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-[#ECEEF2] flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => {
                stopMiniCamera();
                onClose();
              }}
              className="px-4 py-2 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F9FAFB] text-[13px] font-medium text-[#374151] transition-colors min-h-[40px]"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={processing}
              className="px-5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-60 text-white text-[13px] font-semibold transition-colors min-h-[40px]"
            >
              {editingPerson ? 'ذخیره تغییرات' : 'ثبت در بانک چهره‌ها'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
