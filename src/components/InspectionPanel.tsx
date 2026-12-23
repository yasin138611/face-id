import { SlidersHorizontal, UserCheck, UserPlus, UserRoundSearch } from 'lucide-react';
import type { AppSettings, AttendanceRecord, DetectedFaceItem } from '../types/face';
import { describeThreshold, formatPersianTime } from '../utils/faceMath';
import {
  EXIT_TIMEOUT_OPTIONS,
  PUNCH_COOLDOWN_OPTIONS,
  getRecordSessions,
  isPersonCurrentlyPresent,
} from '../utils/attendance';

interface InspectionPanelProps {
  detections: DetectedFaceItem[];
  settings: AppSettings;
  peopleCount: number;
  hasActiveSource: boolean;
  todayAttendance: AttendanceRecord[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onQuickEnroll: (face: DetectedFaceItem) => void;
  onInspectPerson: (personId: string) => void;
  onManualPunch: (person: { id: string; name: string; role: string }) => void;
  onLoadDemoProfiles: () => void;
  demoLoading: boolean;
}

export function InspectionPanel({
  detections,
  settings,
  peopleCount,
  hasActiveSource,
  todayAttendance,
  onUpdateSettings,
  onQuickEnroll,
  onInspectPerson,
  onManualPunch,
  onLoadDemoProfiles,
  demoLoading,
}: InspectionPanelProps) {
  return (
    <aside
      aria-label="نتایج شناسایی و تنظیمات"
      className="bg-white rounded-xl border border-[#E2E5EB] flex flex-col divide-y divide-[#ECEEF2]"
    >
      {/* Detected Faces Results */}
      <div className="p-5 flex-1">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h2 className="text-[15px] font-semibold text-[#111827]">نتیجه شناسایی</h2>
          <span className="text-[12px] text-[#6B7280] tabular-nums">
            {detections.length === 0 ? 'بدون چهره' : `${detections.length} چهره`}
          </span>
        </div>

        {detections.length === 0 ? (
          <div className="py-8 text-center">
            <div className="w-11 h-11 rounded-full bg-[#F3F4F6] flex items-center justify-center mx-auto mb-3">
              <UserRoundSearch className="w-5 h-5 text-[#6B7280]" aria-hidden="true" />
            </div>
            <p className="text-[13px] font-medium text-[#374151] mb-1">
              {hasActiveSource ? 'چهره‌ای در تصویر دیده نشد' : 'منتظر شروع پایش'}
            </p>
            <p className="text-[12px] text-[#6B7280] leading-relaxed max-w-[260px] mx-auto">
              {hasActiveSource
                ? 'صورت باید رو به دوربین باشد و نور کافی در محیط وجود داشته باشد.'
                : 'پس از فعال‌سازی وبکم یا انتخاب تصویر، نام فرد و میزان شباهت اینجا نمایش داده می‌شود.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-4">
            {detections.map((face) => {
              const { match } = face;
              const isMatched = match.matched;

              return (
                <li
                  key={face.id}
                  data-testid={isMatched ? 'detected-match' : 'detected-unknown'}
                  className="pb-4 border-b border-[#F1F3F6] last:border-b-0 last:pb-0"
                >
                  <div className="flex items-start gap-3">
                    {face.thumbnail ? (
                      <img
                        src={face.thumbnail}
                        alt={match.personName}
                        className="w-14 h-14 rounded-lg object-cover bg-[#0B0F17] shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-lg bg-[#F3F4F6] flex items-center justify-center shrink-0">
                        <UserRoundSearch className="w-6 h-6 text-[#9CA3AF]" aria-hidden="true" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[15px] font-semibold text-[#111827] truncate">
                          {match.personName}
                        </h3>
                        <span
                          className={`text-[12px] font-semibold shrink-0 ${
                            face.trackPending
                              ? 'text-[#475569]'
                              : match.isAmbiguous
                                ? 'text-[#92400E]'
                                : isMatched
                                  ? 'text-[#047857]'
                                  : 'text-[#B91C1C]'
                          }`}
                        >
                          {face.trackPending
                            ? 'در حال تأیید'
                            : match.isAmbiguous
                              ? 'نامطمئن'
                              : isMatched
                                ? 'شناسایی شد'
                                : 'ناشناس'}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#6B7280]">
                        {match.personRole && (
                          <>
                            <span>{match.personRole}</span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        {peopleCount > 0 ? (
                          <>
                            <span>
                              شباهت{' '}
                              <span className="font-mono ltr-num text-[#111827] font-medium">
                                {match.confidence}%
                              </span>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              فاصله{' '}
                              <span className="font-mono ltr-num text-[#374151]">
                                {match.distance.toFixed(2)}
                              </span>
                            </span>
                          </>
                        ) : (
                          <span>هنوز فردی در بانک چهره‌ها ثبت نشده</span>
                        )}
                      </div>

                      {/* Confidence Bar */}
                      {peopleCount > 0 && (
                        <div className="mt-2 h-1.5 w-full bg-[#ECEEF2] rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-200 ${
                              face.livenessStatus === 'checking'
                                ? 'bg-[#F59E0B]'
                                : isMatched
                                  ? 'bg-[#10B981]'
                                  : 'bg-[#DC2626]'
                            }`}
                            style={{ width: `${Math.max(4, match.confidence)}%` }}
                          />
                        </div>
                      )}

                      {/* Ambiguity / Lighting / Quality Subtle Feedback */}
                      {match.isAmbiguous && match.runnerUpName && (
                        <p className="mt-2 text-[11px] font-medium text-[#92400E]">
                          شباهت نزدیک بین دو پروفایل — کمی رو به دوربین و واضح‌تر قرار بگیرید.
                        </p>
                      )}
                      {!match.isAmbiguous && face.quality && !face.quality.ok && (
                        <p className="mt-1.5 text-[11px] text-[#6B7280]">
                          کیفیت تصویر: {face.quality.issues[0] || face.quality.label}
                        </p>
                      )}
                      {face.lightingEnhanced && (
                        <p className="mt-1 text-[11px] text-[#0F766E]">
                          بهبود خودکار نور و کنتراست اعمال شد
                        </p>
                      )}

                      {/* Liveness Anti-Spoof Status */}
                      {settings.livenessEnabled && face.livenessStatus === 'checking' && (
                        <p className="mt-2 text-[11px] font-medium text-[#92400E]">
                          برای تأیید زنده بودن چهره، پلک بزنید یا سر را کمی تکان دهید.
                        </p>
                      )}
                      {settings.livenessEnabled && face.livenessStatus === 'verified' && (
                        <p className="mt-2 text-[11px] font-medium text-[#047857]">
                          {face.livenessMethod === 'blink'
                            ? 'چهره زنده تأیید شد (تشخیص پلک)'
                            : 'چهره زنده تأیید شد (حرکت سر)'}
                        </p>
                      )}

                      {/* Today's punch status for recognized person */}
                      {settings.attendanceMode && isMatched && match.personId && (() => {
                        const rec = todayAttendance.find((r) => r.personId === match.personId);
                        if (!rec) {
                          return (
                            <p className="mt-2 text-[11px] text-[#6B7280]">
                              امروز هنوز ورودی ثبت نشده است.
                            </p>
                          );
                        }
                        const present = isPersonCurrentlyPresent(rec);
                        const sessions = getRecordSessions(rec);
                        const last = sessions[sessions.length - 1];
                        return (
                          <p
                            className={`mt-2 text-[11px] font-medium ${
                              present ? 'text-[#047857]' : 'text-[#4B5563]'
                            }`}
                          >
                            {present
                              ? `حاضر از ${formatPersianTime(last.checkIn)}`
                              : `خروج ثبت‌شده در ${formatPersianTime(last.checkOut || last.lastSeen)}`}
                          </p>
                        );
                      })()}

                      {/* Direct Action */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        {isMatched && match.personId ? (
                          <>
                            {settings.attendanceMode && (() => {
                              const rec = todayAttendance.find((r) => r.personId === match.personId);
                              const present = rec ? isPersonCurrentlyPresent(rec) : false;
                              return (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onManualPunch({
                                      id: match.personId!,
                                      name: match.personName,
                                      role: match.personRole,
                                    })
                                  }
                                  className={`inline-flex items-center px-2.5 py-1 rounded-md text-[12px] font-semibold transition-colors ${
                                    present
                                      ? 'bg-[#111827] hover:bg-[#374151] text-white'
                                      : 'bg-[#0F766E] hover:bg-[#0D655E] text-white'
                                  }`}
                                >
                                  {present ? 'ثبت خروج' : 'ثبت ورود'}
                                </button>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => onInspectPerson(match.personId!)}
                              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#0F766E] hover:text-[#0D655E] transition-colors"
                            >
                              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>مشاهده پروفایل</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onQuickEnroll(face)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F766E]/30 bg-[#0F766E]/6 hover:bg-[#0F766E]/12 text-[12px] font-semibold text-[#0F766E] transition-colors"
                          >
                            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>ثبت این چهره</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* Helpful empty-database nudge */}
        {peopleCount === 0 && (
          <div className="mt-5 pt-4 border-t border-[#ECEEF2]">
            <p className="text-[12px] text-[#4B5563] leading-relaxed mb-2.5">
              برای اینکه برنامه بتواند نام افراد را تشخیص دهد، ابتدا حداقل یک نفر را ثبت کنید یا از
              پروفایل‌های نمونه آماده استفاده نمایید.
            </p>
            <button
              type="button"
              onClick={onLoadDemoProfiles}
              disabled={demoLoading}
              className="w-full py-2 px-3 rounded-lg border border-[#D5D9E2] bg-[#FAFBFD] hover:bg-[#F1F3F6] disabled:opacity-60 text-[12px] font-semibold text-[#111827] transition-colors"
            >
              {demoLoading
                ? 'در حال استخراج ویژگی چهره‌های نمونه...'
                : 'افزودن ۲ پروفایل نمونه (سارا و علی)'}
            </button>
          </div>
        )}
      </div>

      {/* Recognition Settings */}
      <div className="p-5 bg-[#FAFBFD] rounded-b-xl space-y-4">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#111827]">
          <SlidersHorizontal className="w-4 h-4 text-[#4B5563]" aria-hidden="true" />
          <span>تنظیمات تطابق</span>
        </div>

        {/* Threshold Slider */}
        <div>
          <div className="flex items-center justify-between text-[12px] mb-1.5">
            <label htmlFor="threshold-range" className="text-[#374151] font-medium">
              آستانه حساسیت
            </label>
            <span className="text-[#4B5563] tabular-nums">
              {describeThreshold(settings.threshold)} ·{' '}
              <span className="font-mono ltr-num text-[#111827]">
                {settings.threshold.toFixed(2)}
              </span>
            </span>
          </div>
          <input
            id="threshold-range"
            type="range"
            min={0.35}
            max={0.7}
            step={0.01}
            value={settings.threshold}
            onChange={(e) => onUpdateSettings({ threshold: Number(e.target.value) })}
            className="w-full accent-[#0F766E] h-1.5 bg-[#D5D9E2] rounded-lg"
          />
          <div className="flex justify-between text-[11px] text-[#6B7280] mt-1">
            <span>سخت‌گیرانه</span>
            <span>انعطاف‌پذیر</span>
          </div>
        </div>

        {/* Detector Model Choice */}
        <div>
          <span className="block text-[12px] text-[#374151] font-medium mb-1.5">موتور تشخیص</span>
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#EAECEF] rounded-lg">
            <button
              type="button"
              onClick={() => onUpdateSettings({ detector: 'tiny' })}
              className={`py-1.5 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                settings.detector === 'tiny'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              سریع (سبک)
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ detector: 'ssd' })}
              className={`py-1.5 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                settings.detector === 'ssd'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              دقیق (SSD)
            </button>
          </div>
        </div>

        {/* Toggles */}
        <div className="space-y-2.5 pt-1">
          <label className="flex items-center justify-between gap-2 text-[12px] text-[#374151] cursor-pointer">
            <span>تقویت هوشمند (تثبیت و نور کم)</span>
            <input
              type="checkbox"
              checked={settings.enhancedAccuracy}
              onChange={(e) => onUpdateSettings({ enhancedAccuracy: e.target.checked })}
              className="w-4 h-4 accent-[#0F766E] rounded"
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-[12px] text-[#374151] cursor-pointer">
            <span>نمایش نقاط کلیدی چهره</span>
            <input
              type="checkbox"
              checked={settings.showLandmarks}
              onChange={(e) => onUpdateSettings({ showLandmarks: e.target.checked })}
              className="w-4 h-4 accent-[#0F766E] rounded"
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-[12px] text-[#374151] cursor-pointer">
            <span>ثبت خودکار در تاریخچه</span>
            <input
              type="checkbox"
              checked={settings.autoLog}
              onChange={(e) => onUpdateSettings({ autoLog: e.target.checked })}
              className="w-4 h-4 accent-[#0F766E] rounded"
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-[12px] text-[#374151] cursor-pointer">
            <span>ثبت خودکار حضور و غیاب روزانه</span>
            <input
              type="checkbox"
              checked={settings.attendanceMode}
              onChange={(e) => onUpdateSettings({ attendanceMode: e.target.checked })}
              className="w-4 h-4 accent-[#0F766E] rounded"
            />
          </label>
          {settings.attendanceMode && (
            <div className="pr-3 border-r border-[#D5D9E2] space-y-2 text-[12px]">
              <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#EAECEF] rounded-md">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ attendanceTriggerMode: 'punch' })}
                  className={`py-1 px-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    settings.attendanceTriggerMode === 'punch'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#4B5563]'
                  }`}
                >
                  ورود / خروج با اسکن
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ attendanceTriggerMode: 'presence' })}
                  className={`py-1 px-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    settings.attendanceTriggerMode === 'presence'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#4B5563]'
                  }`}
                >
                  پایش پیوسته
                </button>
              </div>
              {settings.attendanceTriggerMode === 'punch' ? (
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="panel-punch-cooldown" className="text-[#4B5563]">
                    فاصله مجاز بین دو اسکن
                  </label>
                  <select
                    id="panel-punch-cooldown"
                    value={settings.attendancePunchCooldownSeconds}
                    onChange={(e) =>
                      onUpdateSettings({
                        attendancePunchCooldownSeconds: Number(e.target.value),
                      })
                    }
                    className="px-2 py-1 rounded-md border border-[#D5D9E2] bg-white text-[11px] text-[#111827]"
                  >
                    {PUNCH_COOLDOWN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="panel-exit-timeout" className="text-[#4B5563]">
                    مهلت ثبت خروج
                  </label>
                  <select
                    id="panel-exit-timeout"
                    value={settings.attendanceExitSeconds}
                    onChange={(e) =>
                      onUpdateSettings({ attendanceExitSeconds: Number(e.target.value) })
                    }
                    className="px-2 py-1 rounded-md border border-[#D5D9E2] bg-white text-[11px] text-[#111827]"
                  >
                    {EXIT_TIMEOUT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
          <label className="flex items-center justify-between gap-2 text-[12px] text-[#374151] cursor-pointer">
            <span>تشخیص زنده بودن (ضد تقلب)</span>
            <input
              type="checkbox"
              checked={settings.livenessEnabled}
              onChange={(e) => onUpdateSettings({ livenessEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#0F766E] rounded"
            />
          </label>
          <div className="pt-2 border-t border-[#E5E8EE] space-y-2.5">
            <label className="flex items-center justify-between gap-2 text-[12px] text-[#374151] cursor-pointer">
              <span>هشدار صوتی و خوش‌آمدگویی</span>
              <input
                type="checkbox"
                checked={settings.alertsEnabled}
                onChange={(e) => onUpdateSettings({ alertsEnabled: e.target.checked })}
                className="w-4 h-4 accent-[#0F766E] rounded"
              />
            </label>
            {settings.alertsEnabled && (
              <div className="pr-3 space-y-2 border-r border-[#D5D9E2]">
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#4B5563] cursor-pointer">
                  <span>هشدار برای فرد ناشناس</span>
                  <input
                    type="checkbox"
                    checked={settings.alertUnknown}
                    onChange={(e) => onUpdateSettings({ alertUnknown: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#0F766E] rounded"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#4B5563] cursor-pointer">
                  <span>خواندن نام و پیام با صدا</span>
                  <input
                    type="checkbox"
                    checked={settings.speakGreeting}
                    onChange={(e) => onUpdateSettings({ speakGreeting: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#0F766E] rounded"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
