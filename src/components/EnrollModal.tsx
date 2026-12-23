import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Loader2,
  Trash2,
  Upload,
  X,
  AlertCircle,
} from 'lucide-react';
import type { FaceSample, PersonRecord } from '../types/face';
import { detectAndRecognizeFaces, ensureFaceModels, loadImageElement } from '../services/faceEngine';
import { cryptoId, validatePersonForm } from '../utils/faceMath';
import { requestCameraStream, type CameraErrorInfo } from '../utils/camera';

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
    samples: FaceSample[];
  }) => { ok: boolean; error?: string };
}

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
  const [samples, setSamples] = useState<FaceSample[]>([]);
  const [captureTab, setCaptureTab] = useState<'camera' | 'upload'>('upload');

  const [nameError, setNameError] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [processing, setProcessing] = useState(false);

  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<CameraErrorInfo | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Stop webcam stream cleanly
  const stopMiniCamera = () => {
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

    if (editingPerson) {
      setName(editingPerson.name);
      setRole(editingPerson.role);
      setNotes(editingPerson.notes);
      setSamples([...editingPerson.samples]);
    } else {
      setName('');
      setRole('');
      setNotes('');
      setSamples([...initialSamples]);
    }

    setNameError(null);
    setSampleError(null);
    setFeedback(null);
    setCamError(null);
    setCaptureTab(initialSamples.length > 0 || editingPerson ? 'upload' : 'camera');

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
      await ensureFaceModels(false);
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

  const handleCaptureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !camActive || video.readyState < 2) return;
    setProcessing(true);
    setFeedback(null);
    setSampleError(null);

    try {
      const found = await detectAndRecognizeFaces(video, [], {
        detector: 'tiny',
        threshold: 0.5,
      });
      if (found.length === 0) {
        setFeedback({
          kind: 'error',
          text: 'چهره‌ای در کادر دیده نشد. مستقیم به دوربین نگاه کنید و نور محیط را بررسی نمایید.',
        });
      } else if (found.length > 1) {
        setFeedback({
          kind: 'error',
          text: 'بیش از یک چهره در کادر است. لطفاً فقط یک نفر روبه‌روی دوربین قرار گیرد.',
        });
      } else {
        const face = found[0];
        const newSample: FaceSample = {
          id: cryptoId('sample'),
          descriptor: face.descriptor,
          thumbnail: face.thumbnail,
          createdAt: new Date().toISOString(),
          detectionScore: face.detectionScore,
        };
        setSamples((prev) => [...prev, newSample]);
        setFeedback({
          kind: 'success',
          text: 'نمونه چهره با موفقیت ثبت شد. ثبت ۲ تا ۳ زاویه متفاوت دقت تشخیص را بیشتر می‌کند.',
        });
      }
    } catch {
      setFeedback({ kind: 'error', text: 'خطا در تحلیل فریم دوربین.' });
    } finally {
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
      const added: FaceSample[] = [];
      let skipped = 0;
      let multiFace = 0;

      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) continue;
        const objectUrl = URL.createObjectURL(file);
        try {
          const img = await loadImageElement(objectUrl);
          const found = await detectAndRecognizeFaces(img, [], {
            detector: 'ssd',
            threshold: 0.5,
          });
          if (found.length === 0) {
            skipped += 1;
          } else if (found.length > 1) {
            multiFace += 1;
          } else {
            added.push({
              id: cryptoId('sample'),
              descriptor: found[0].descriptor,
              thumbnail: found[0].thumbnail,
              createdAt: new Date().toISOString(),
              detectionScore: found[0].detectionScore,
            });
          }
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }

      if (added.length > 0) {
        setSamples((prev) => [...prev, ...added]);
        const notesParts = [`${added.length} نمونه چهره استخراج شد.`];
        if (skipped > 0) notesParts.push(`${skipped} تصویر بدون چهره رد شد.`);
        if (multiFace > 0) notesParts.push(`${multiFace} تصویر چندچهره رد شد.`);
        setFeedback({ kind: 'success', text: notesParts.join(' ') });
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
      <div className="bg-white rounded-xl border border-[#E2E5EB] shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#ECEEF2] flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 id="enroll-modal-title" className="text-[17px] font-semibold text-[#111827]">
              {editingPerson ? `ویرایش پروفایل ${editingPerson.name}` : 'ثبت چهره جدید'}
            </h2>
            <p className="text-[12px] text-[#6B7280] mt-0.5">
              اطلاعات فرد و حداقل یک نمونه واضح از چهره او را ثبت کنید.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopMiniCamera();
              onClose();
            }}
            aria-label="بستن پنجره"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors"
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
                <div className="relative aspect-[16/9] flex items-center justify-center">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-contain -scale-x-100 ${
                      camActive ? 'block' : 'hidden'
                    }`}
                  />
                  {!camActive && (
                    <div className="px-5 text-center">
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
                          وبکم را فعال کنید تا از زاویه‌های مختلف نمونه چهره بردارید.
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
                  <div className="px-3.5 py-2.5 bg-[#111827] border-t border-white/10 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={stopMiniCamera}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
                    >
                      <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>خاموش کردن</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCaptureFromCamera}
                      disabled={processing}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-white text-[12px] font-semibold transition-colors"
                    >
                      {processing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>ثبت نمونه از تصویر فعلی</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    void handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={processing}
                  className="w-full py-6 px-4 rounded-xl border border-dashed border-[#C5CBD6] bg-[#FAFBFD] hover:bg-[#F3F5F9] hover:border-[#0F766E]/50 transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
                >
                  {processing ? (
                    <Loader2 className="w-6 h-6 text-[#0F766E] animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="w-6 h-6 text-[#0F766E]" aria-hidden="true" />
                  )}
                  <span className="text-[13px] font-medium text-[#111827]">
                    {processing ? 'در حال استخراج ویژگی چهره...' : 'انتخاب یک یا چند تصویر تک‌نفره'}
                  </span>
                  <span className="text-[12px] text-[#6B7280]">
                    تصاویر واضح با نور مناسب بهترین دقت شناسایی را می‌دهند.
                  </span>
                </button>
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
                <span className="tabular-nums">{samples.length} نمونه</span>
              </div>
              {samples.length === 0 ? (
                <p className="text-[12px] text-[#6B7280] py-3">
                  هنوز نمونه‌ای اضافه نشده است.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2.5">
                  {samples.map((sample, idx) => (
                    <div key={sample.id} className="relative group">
                      <img
                        src={sample.thumbnail}
                        alt={`نمونه ${idx + 1}`}
                        className="w-16 h-16 rounded-lg object-cover bg-[#0B0F17] border border-[#E2E5EB]"
                      />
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
