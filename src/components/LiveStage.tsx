import { useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  FlipHorizontal2,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  ScanFace,
  Upload,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import type { LiveSourceMode, SamplePortraitAsset } from '../types/face';
import type { CameraErrorInfo } from '../utils/camera';
import { SAMPLE_PORTRAITS } from '../utils/sampleAssets';

interface LiveStageProps {
  sourceMode: LiveSourceMode;
  onChangeSourceMode: (mode: LiveSourceMode) => void;
  // Model state
  modelsLoading: boolean;
  modelProgressLabel: string;
  modelProgressPercent: number;
  modelError: string | null;
  onRetryModels: () => void;
  // Camera state
  cameraActive: boolean;
  cameraPaused: boolean;
  cameraError: CameraErrorInfo | null;
  cameraDevices: MediaDeviceInfo[];
  selectedDeviceId: string;
  mirrorCamera: boolean;
  onStartCamera: () => void;
  onStopCamera: () => void;
  onTogglePause: () => void;
  onToggleMirror: () => void;
  onSelectCamera: (deviceId: string) => void;
  // Image state
  imageSrc: string | null;
  imageLabel: string;
  imageAnalyzing: boolean;
  imageError: string | null;
  onSelectImageFile: (file: File) => void;
  onSelectSamplePortrait: (sample: SamplePortraitAsset) => void;
  // Refs for engine
  videoRef: React.RefObject<HTMLVideoElement | null>;
  imageRef: React.RefObject<HTMLImageElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  // Status summary
  detectedCount: number;
  matchedCount: number;
}

export function LiveStage({
  sourceMode,
  onChangeSourceMode,
  modelsLoading,
  modelProgressLabel,
  modelProgressPercent,
  modelError,
  onRetryModels,
  cameraActive,
  cameraPaused,
  cameraError,
  cameraDevices,
  selectedDeviceId,
  mirrorCamera,
  onStartCamera,
  onStopCamera,
  onTogglePause,
  onToggleMirror,
  onSelectCamera,
  imageSrc,
  imageLabel,
  imageAnalyzing,
  imageError,
  onSelectImageFile,
  onSelectSamplePortrait,
  videoRef,
  imageRef,
  canvasRef,
  detectedCount,
  matchedCount,
}: LiveStageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const captureInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onChangeSourceMode('image');
      onSelectImageFile(file);
    }
  };

  return (
    <section
      aria-label="پایش تصویر و وبکم"
      className="bg-white rounded-xl border border-[#E2E5EB] overflow-hidden flex flex-col"
    >
      {/* Workspace Toolbar */}
      <div className="px-4 py-3 border-b border-[#ECEEF2] flex flex-wrap items-center justify-between gap-3">
        {/* Source mode segmented control */}
        <div
          role="tablist"
          aria-label="انتخاب منبع تصویر"
          className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'webcam'}
            onClick={() => onChangeSourceMode('webcam')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              sourceMode === 'webcam'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            <span>وبکم زنده</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'image'}
            onClick={() => onChangeSourceMode('image')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              sourceMode === 'image'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>بررسی تصویر</span>
          </button>
        </div>

        {/* Contextual Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {sourceMode === 'webcam' ? (
            <>
              {cameraDevices.length > 1 && (
                <label className="sr-only" htmlFor="camera-select">
                  انتخاب دوربین
                </label>
              )}
              {cameraDevices.length > 1 && (
                <select
                  id="camera-select"
                  value={selectedDeviceId}
                  onChange={(e) => onSelectCamera(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D5D9E2] bg-white text-[12px] text-[#111827] max-w-[160px] truncate"
                >
                  {cameraDevices.map((dev, idx) => (
                    <option key={dev.deviceId} value={dev.deviceId}>
                      {dev.label || `دوربین ${idx + 1}`}
                    </option>
                  ))}
                </select>
              )}

              {cameraActive && (
                <>
                  <button
                    type="button"
                    onClick={onToggleMirror}
                    aria-pressed={mirrorCamera}
                    title="تصویر آینه‌ای"
                    aria-label="تغییر حالت آینه‌ای دوربین"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      mirrorCamera
                        ? 'border-[#0F766E]/40 bg-[#0F766E]/8 text-[#0F766E]'
                        : 'border-[#D5D9E2] bg-white text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>آینه‌ای</span>
                  </button>

                  <button
                    type="button"
                    onClick={onTogglePause}
                    aria-pressed={cameraPaused}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F9FAFB] text-[12px] font-medium text-[#111827] transition-colors whitespace-nowrap shrink-0"
                  >
                    {cameraPaused ? (
                      <>
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>ادامه پخش</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>توقف فریم</span>
                      </>
                    )}
                  </button>
                </>
              )}

              {cameraActive ? (
                <button
                  type="button"
                  onClick={onStopCamera}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DC2626]/30 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[12px] font-semibold text-[#B91C1C] transition-colors whitespace-nowrap shrink-0"
                >
                  <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>قطع وبکم</span>
                </button>
              ) : (
              <button
                type="button"
                onClick={onStartCamera}
                disabled={modelsLoading}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-50 text-[12px] font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>شروع وبکم</span>
              </button>
            )}
          </>
        ) : (
          <div className="flex items-center">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onSelectImageFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={modelsLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-50 text-[12px] font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>بارگذاری تصویر</span>
            </button>
          </div>
        )}
        </div>
      </div>

      {/* Optical Viewport */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`relative w-full min-h-[340px] sm:aspect-[4/3] sm:min-h-[420px] max-h-[540px] bg-[#0B0F17] flex items-center justify-center overflow-hidden transition-colors ${
          dragging ? 'ring-2 ring-inset ring-[#10B981]' : ''
        }`}
      >
        {/* Webcam Video Element */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-contain ${
            sourceMode === 'webcam' && cameraActive ? 'block' : 'hidden'
          } ${mirrorCamera ? '-scale-x-100' : ''}`}
        />

        {/* Static Image Element */}
        <img
          ref={imageRef}
          src={imageSrc || undefined}
          alt={imageLabel || 'تصویر مورد بررسی'}
          className={`w-full h-full object-contain ${
            sourceMode === 'image' && imageSrc ? 'block' : 'hidden'
          }`}
        />

        {/* Crisp Biometric Detection Overlay Canvas */}
        <canvas
          ref={canvasRef}
          data-testid="detection-canvas"
          className={`pointer-events-none absolute inset-0 w-full h-full ${
            (sourceMode === 'webcam' && cameraActive) || (sourceMode === 'image' && imageSrc)
              ? 'block'
              : 'hidden'
          }`}
        />

        {/* Drag-over prompt */}
        {dragging && (
          <div className="absolute inset-0 z-20 bg-[#0B0F17]/80 flex flex-col items-center justify-center text-white gap-2">
            <Upload className="w-8 h-8 text-[#10B981]" aria-hidden="true" />
            <p className="text-[15px] font-semibold">تصویر را اینجا رها کنید</p>
          </div>
        )}

        {/* Model Loading Overlay */}
        {modelsLoading && (
          <div className="absolute inset-0 z-30 bg-[#0B0F17]/90 flex flex-col items-center justify-center px-6 text-center">
            <Loader2 className="w-8 h-8 text-[#2DD4BF] animate-spin mb-4" aria-hidden="true" />
            <p className="text-[15px] font-medium text-white mb-2">{modelProgressLabel}</p>
            <div className="w-56 h-1.5 bg-white/15 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#2DD4BF] transition-all duration-300"
                style={{ width: `${Math.max(10, modelProgressPercent)}%` }}
              />
            </div>
            <p className="mt-3 text-[12px] text-slate-400">
              بارگذاری مدل‌ها به‌صورت محلی انجام می‌شود و تنها در اولین اجرا زمان می‌برد.
            </p>
          </div>
        )}

        {/* Model Error State */}
        {!modelsLoading && modelError && (
          <div className="absolute inset-0 z-30 bg-[#0B0F17]/95 flex flex-col items-center justify-center px-6 text-center">
            <AlertCircle className="w-9 h-9 text-[#F87171] mb-3" aria-hidden="true" />
            <h2 className="text-[16px] font-semibold text-white mb-1.5">خطا در بارگذاری مدل تشخیص</h2>
            <p className="text-[13px] text-slate-300 max-w-md mb-5 leading-relaxed">{modelError}</p>
            <button
              type="button"
              onClick={onRetryModels}
              className="px-4 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[13px] font-semibold transition-colors"
            >
              تلاش مجدد
            </button>
          </div>
        )}

        {/* Idle Webcam Prompt */}
        {!modelsLoading && !modelError && sourceMode === 'webcam' && !cameraActive && (
          <div className="relative z-10 w-full flex flex-col items-center justify-center px-5 py-8 text-center">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border border-white/15 bg-white/5 flex items-center justify-center mb-3.5 sm:mb-4 shrink-0">
              {cameraError ? (
                <CameraOff className="w-7 h-7 sm:w-8 sm:h-8 text-[#F87171]" aria-hidden="true" />
              ) : (
                <ScanFace className="w-7 h-7 sm:w-8 sm:h-8 text-[#2DD4BF]" aria-hidden="true" />
              )}
            </div>

            {cameraError ? (
              <>
                <h2 className="text-[16px] sm:text-[17px] font-semibold text-white mb-2">
                  دسترسی به وبکم برقرار نشد
                </h2>
                <p className="text-[13px] text-slate-200 max-w-md leading-relaxed mb-2">
                  {cameraError.message}
                </p>
                {cameraError.hint && (
                  <p className="text-[12px] text-slate-400 max-w-md leading-relaxed mb-5 sm:mb-6">
                    {cameraError.hint}
                  </p>
                )}
              </>
            ) : (
              <>
                <h2 className="text-[17px] sm:text-[18px] font-semibold text-white mb-2 text-balance">
                  آماده شناسایی چهره با وبکم
                </h2>
                <p className="text-[13px] text-slate-300 max-w-md leading-relaxed mb-5 sm:mb-6">
                  تمام پردازش‌های تصویر در مرورگر شما انجام می‌شود و هیچ ویدیویی به سرور ارسال
                  نمی‌شود. می‌توانید با وبکم یا تصویر آزمایشی شروع کنید.
                </p>
              </>
            )}

            <input
              ref={captureInputRef}
              type="file"
              accept="image/*"
              capture="user"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onChangeSourceMode('image');
                  onSelectImageFile(file);
                }
                e.target.value = '';
              }}
            />

            <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
              {cameraError?.code === 'iframe-blocked' && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[13px] sm:text-[14px] font-semibold transition-colors min-h-[44px] whitespace-nowrap"
                >
                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                  <span>باز کردن در تب جدید</span>
                </a>
              )}

              <button
                type="button"
                onClick={onStartCamera}
                className={`inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-lg text-white text-[13px] sm:text-[14px] font-semibold transition-colors min-h-[44px] whitespace-nowrap ${
                  cameraError?.code === 'iframe-blocked'
                    ? 'border border-white/20 bg-white/5 hover:bg-white/10 font-medium'
                    : 'bg-[#0F766E] hover:bg-[#0D655E]'
                }`}
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>{cameraError ? 'تلاش مجدد' : 'فعال‌سازی وبکم'}</span>
              </button>

              {cameraError && (
                <button
                  type="button"
                  onClick={() => captureInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-lg border border-white/20 bg-white/5 hover:bg-white/10 text-white text-[13px] sm:text-[14px] font-medium transition-colors min-h-[44px] whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>گرفتن عکس با دوربین</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onChangeSourceMode('image')}
                className="inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-lg border border-white/20 bg-white/5 hover:bg-white/10 text-white text-[13px] sm:text-[14px] font-medium transition-colors min-h-[44px] whitespace-nowrap"
              >
                <ImagePlus className="w-4 h-4" aria-hidden="true" />
                <span>آزمایش با تصویر</span>
              </button>
            </div>
          </div>
        )}

        {/* Idle Image Prompt */}
        {!modelsLoading && !modelError && sourceMode === 'image' && !imageSrc && (
          <div className="relative z-10 w-full flex flex-col items-center justify-center px-5 py-8 text-center">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border border-white/15 bg-white/5 flex items-center justify-center mb-3.5 sm:mb-4 shrink-0">
              <ImagePlus className="w-7 h-7 sm:w-8 sm:h-8 text-[#2DD4BF]" aria-hidden="true" />
            </div>
            <h2 className="text-[16px] sm:text-[17px] font-semibold text-white mb-2">
              یک تصویر انتخاب یا رها کنید
            </h2>
            <p className="text-[13px] text-slate-300 max-w-md leading-relaxed mb-5">
              برای آزمایش فوری بدون وبکم، یکی از تصاویر نمونه پایین را انتخاب کنید یا عکسی از دستگاه
              خود بارگذاری نمایید.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[13px] sm:text-[14px] font-semibold transition-colors min-h-[44px] whitespace-nowrap"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>انتخاب تصویر از دستگاه</span>
            </button>
          </div>
        )}

        {/* Subtle image analyzing spinner */}
        {imageAnalyzing && sourceMode === 'image' && (
          <div className="absolute inset-0 z-20 bg-[#0B0F17]/55 flex items-center justify-center">
            <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-lg bg-[#0B0F17]/90 border border-white/15 text-white text-[13px] font-medium">
              <Loader2 className="w-4 h-4 animate-spin text-[#2DD4BF]" aria-hidden="true" />
              <span>در حال تحلیل چهره‌ها...</span>
            </div>
          </div>
        )}

        {/* Image Error Banner */}
        {sourceMode === 'image' && imageError && !imageAnalyzing && (
          <div className="absolute bottom-3 inset-x-3 z-20 px-3.5 py-2.5 rounded-lg bg-[#7F1D1D]/95 border border-[#FCA5A5]/30 text-white text-[13px] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{imageError}</span>
          </div>
        )}
      </div>

      {/* Bottom contextual strip: summary line OR sample portrait picker in image mode */}
      {sourceMode === 'image' ? (
        <div className="px-4 py-3 bg-[#FAFBFD] border-t border-[#ECEEF2]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <span className="text-[12px] font-medium text-[#4B5563]">
              تصاویر نمونه برای آزمایش سریع
            </span>
            {imageSrc && (
              <span className="text-[12px] text-[#6B7280] tabular-nums">
                {detectedCount === 0
                  ? 'چهره‌ای در تصویر یافت نشد'
                  : `${detectedCount} چهره تشخیص داده شد · ${matchedCount} شناسایی‌شده`}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {SAMPLE_PORTRAITS.map((sample) => {
              const selected = imageSrc === sample.src;
              return (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => onSelectSamplePortrait(sample)}
                  className={`flex items-center gap-2.5 p-1.5 rounded-lg border text-right transition-colors ${
                    selected
                      ? 'border-[#0F766E] bg-[#0F766E]/6'
                      : 'border-[#E2E5EB] bg-white hover:border-[#C5CBD6]'
                  }`}
                >
                  <img
                    src={sample.src}
                    alt={sample.label}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-md object-cover shrink-0 bg-[#E5E7EB]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] font-semibold text-[#111827] truncate">
                      {sample.label}
                    </div>
                    <div className="text-[11px] text-[#6B7280] truncate">{sample.hint}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="px-4 py-2.5 bg-[#FAFBFD] border-t border-[#ECEEF2] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#4B5563]">
          <span>
            {cameraActive
              ? cameraPaused
                ? 'تصویر متوقف شده است · روی «ادامه پخش» بزنید'
                : detectedCount === 0
                  ? 'در حال بررسی تصویر وبکم برای یافتن چهره'
                  : `${detectedCount} چهره در کادر · ${matchedCount} فرد شناسایی‌شده`
              : 'وبکم غیرفعال است · پردازش فقط درون مرورگر انجام می‌شود'}
          </span>
          <span className="text-[#6B7280]">حریم خصوصی کامل · بدون ارسال تصویر به سرور</span>
        </div>
      )}
    </section>
  );
}
