import { Fragment, useEffect, useMemo, useState } from 'react';
import { CalendarCheck2, ChevronDown, ChevronUp, FileSpreadsheet, Search, Trash2 } from 'lucide-react';
import type { AttendanceRecord, AttendanceTriggerMode } from '../types/face';
import {
  EXIT_TIMEOUT_OPTIONS,
  PUNCH_COOLDOWN_OPTIONS,
  formatDurationClock,
  formatDurationPersian,
  formatPersianMonthLabel,
  getAttendanceDurationMinutes,
  getLocalDateKey,
  getLocalMonthKey,
  getRecordSessions,
  getSessionDurationMinutes,
  isPersonCurrentlyPresent,
  summarizeMonthlyAttendance,
} from '../utils/attendance';
import { formatPersianDate, formatPersianTime } from '../utils/faceMath';

interface AttendanceViewProps {
  records: AttendanceRecord[];
  attendanceEnabled: boolean;
  triggerMode: AttendanceTriggerMode;
  punchCooldownSeconds: number;
  exitTimeoutSeconds: number;
  onToggleAttendance: (enabled: boolean) => void;
  onChangeTriggerMode: (mode: AttendanceTriggerMode) => void;
  onChangePunchCooldown: (seconds: number) => void;
  onChangeExitTimeout: (seconds: number) => void;
  onExportMonthlyExcel: (monthKey: string) => void;
  onClearAttendance: () => void;
}

type ScopeFilter = 'today' | 'month';

export function AttendanceView({
  records,
  attendanceEnabled,
  triggerMode,
  punchCooldownSeconds,
  exitTimeoutSeconds,
  onToggleAttendance,
  onChangeTriggerMode,
  onChangePunchCooldown,
  onChangeExitTimeout,
  onExportMonthlyExcel,
  onClearAttendance,
}: AttendanceViewProps) {
  const todayKey = useMemo(() => getLocalDateKey(new Date()), []);
  const currentMonthKey = useMemo(() => getLocalMonthKey(new Date()), []);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentMonthKey]);
    for (const r of records) {
      if (r.dateKey.length >= 7) set.add(r.dateKey.slice(0, 7));
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [records, currentMonthKey]);

  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey);
  const [scope, setScope] = useState<ScopeFilter>('today');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasActivePresence = useMemo(
    () => records.some((r) => isPersonCurrentlyPresent(r)),
    [records],
  );

  // Refresh live duration clock every 15s while someone is currently present
  useEffect(() => {
    if (!hasActivePresence) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [hasActivePresence]);

  const monthRecords = useMemo(
    () => records.filter((r) => r.dateKey.startsWith(selectedMonth)),
    [records, selectedMonth],
  );

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base =
      scope === 'today' ? records.filter((r) => r.dateKey === todayKey) : monthRecords;

    return base
      .filter((r) => {
        if (!q) return true;
        return (
          r.personName.toLowerCase().includes(q) ||
          r.personRole.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPresent = isPersonCurrentlyPresent(a) ? 1 : 0;
        const bPresent = isPersonCurrentlyPresent(b) ? 1 : 0;
        if (aPresent !== bPresent) return bPresent - aPresent;
        return b.lastCheckOut.localeCompare(a.lastCheckOut);
      });
  }, [scope, records, monthRecords, todayKey, query]);

  const monthSummary = useMemo(
    () => summarizeMonthlyAttendance(monthRecords, undefined, nowMs),
    [monthRecords, nowMs],
  );

  const totalMonthMinutes = useMemo(
    () => monthSummary.reduce((sum, s) => sum + s.totalMinutes, 0),
    [monthSummary],
  );

  const todayPresentRecords = useMemo(
    () => records.filter((r) => r.dateKey === todayKey),
    [records, todayKey],
  );

  const currentlyInsideCount = useMemo(
    () =>
      new Set(
        todayPresentRecords.filter((r) => isPersonCurrentlyPresent(r)).map((r) => r.personId),
      ).size,
    [todayPresentRecords],
  );

  const todayUniqueCount = useMemo(
    () => new Set(todayPresentRecords.map((r) => r.personId)).size,
    [todayPresentRecords],
  );

  return (
    <section aria-label="حضور و غیاب و بازه‌های حضور" className="space-y-5">
      {/* Compact 3-Column Metrics Strip */}
      <div className="bg-white rounded-xl border border-[#E2E5EB] p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-[#ECEEF2]">
        <div className="pt-2 first:pt-0 sm:pt-0 sm:px-4 first:sm:pr-1">
          <div className="text-[12px] text-[#6B7280] mb-1">حاضر در لحظه</div>
          <div
            className={`text-[22px] font-bold tabular-nums ${
              currentlyInsideCount > 0 ? 'text-[#047857]' : 'text-[#111827]'
            }`}
          >
            {currentlyInsideCount} نفر
          </div>
        </div>
        <div className="pt-3 sm:pt-0 sm:px-4">
          <div className="text-[12px] text-[#6B7280] mb-1">
            حاضرین امروز · {formatPersianMonthLabel(selectedMonth)}
          </div>
          <div className="text-[22px] font-bold text-[#111827] tabular-nums">
            {todayUniqueCount} نفر
            <span className="text-[12px] font-normal text-[#6B7280] mr-2">
              ({monthSummary.length} در ماه)
            </span>
          </div>
        </div>
        <div className="pt-3 sm:pt-0 sm:px-4">
          <div className="text-[12px] text-[#6B7280] mb-1">مجموع حضور واقعی این ماه</div>
          <div className="text-[22px] font-bold text-[#0F766E] tabular-nums">
            {formatDurationPersian(totalMonthMinutes)}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white rounded-xl border border-[#E2E5EB] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px]">
          <div
            role="tablist"
            aria-label="بازه نمایش حضور و غیاب"
            className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'today'}
              onClick={() => setScope('today')}
              className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                scope === 'today'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              امروز
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'month'}
              onClick={() => setScope('month')}
              className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                scope === 'month'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              کل ماه
            </button>
          </div>

          <label htmlFor="attendance-month-select" className="sr-only">
            انتخاب ماه
          </label>
          <select
            id="attendance-month-select"
            value={selectedMonth}
            onChange={(e) => {
              setSelectedMonth(e.target.value);
              setScope('month');
            }}
            className="px-3 py-1.5 rounded-lg border border-[#D5D9E2] bg-white text-[13px] text-[#111827]"
          >
            {availableMonths.map((mk) => (
              <option key={mk} value={mk}>
                {formatPersianMonthLabel(mk)}
              </option>
            ))}
          </select>

          <div className="relative flex-1 max-w-xs min-w-[150px]">
            <Search
              className="w-4 h-4 text-[#9CA3AF] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="attendance-search" className="sr-only">
              جستجو در حضور و غیاب
            </label>
            <input
              id="attendance-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجوی نام فرد..."
              className="w-full pr-9 pl-3 py-1.5 rounded-lg border border-[#D5D9E2] text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="روش ثبت ورود و خروج"
            className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={triggerMode === 'punch'}
              onClick={() => onChangeTriggerMode('punch')}
              className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                triggerMode === 'punch'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              ورود/خروج با اسکن
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={triggerMode === 'presence'}
              onClick={() => onChangeTriggerMode('presence')}
              className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                triggerMode === 'presence'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              پایش پیوسته
            </button>
          </div>

          {triggerMode === 'punch' ? (
            <div className="inline-flex items-center gap-1.5 text-[12px] text-[#374151]">
              <label htmlFor="punch-cooldown-select" className="whitespace-nowrap text-[#4B5563]">
                فاصله مجاز دو اسکن:
              </label>
              <select
                id="punch-cooldown-select"
                value={punchCooldownSeconds}
                onChange={(e) => onChangePunchCooldown(Number(e.target.value))}
                className="px-2.5 py-1.5 rounded-lg border border-[#D5D9E2] bg-white text-[12px] text-[#111827]"
              >
                {PUNCH_COOLDOWN_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 text-[12px] text-[#374151]">
              <label htmlFor="exit-timeout-select" className="whitespace-nowrap text-[#4B5563]">
                ثبت خروج پس از:
              </label>
              <select
                id="exit-timeout-select"
                value={exitTimeoutSeconds}
                onChange={(e) => onChangeExitTimeout(Number(e.target.value))}
                className="px-2.5 py-1.5 rounded-lg border border-[#D5D9E2] bg-white text-[12px] text-[#111827]"
              >
                {EXIT_TIMEOUT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <label className="inline-flex items-center gap-2 text-[12px] text-[#374151] px-1 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={attendanceEnabled}
              onChange={(e) => onToggleAttendance(e.target.checked)}
              className="w-4 h-4 accent-[#0F766E] rounded"
            />
            <span>ثبت خودکار</span>
          </label>

          <button
            type="button"
            onClick={() => onExportMonthlyExcel(selectedMonth)}
            disabled={monthRecords.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-50 text-[12px] font-semibold text-white transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>خروجی اکسل ماهانه</span>
          </button>

          {confirmClear ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onClearAttendance();
                  setConfirmClear(false);
                }}
                className="px-3 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[12px] font-semibold transition-colors whitespace-nowrap"
              >
                تایید پاکسازی
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2 py-2 text-[12px] text-[#4B5563] hover:text-[#111827]"
              >
                لغو
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={records.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#B91C1C] disabled:opacity-50 text-[12px] font-medium text-[#374151] transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>پاکسازی</span>
            </button>
          )}
        </div>
      </div>

      {/* Table / Stacked Cards or Empty State */}
      {visibleRows.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E2E5EB] py-16 px-6 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#F3F4F6] flex items-center justify-center mx-auto mb-4">
            <CalendarCheck2 className="w-7 h-7 text-[#6B7280]" aria-hidden="true" />
          </div>
          <h2 className="text-[17px] font-semibold text-[#111827] mb-2">
            {scope === 'today'
              ? 'امروز هنوز ترددی ثبت نشده است'
              : 'سابقه‌ای برای این ماه وجود ندارد'}
          </h2>
          <p className="text-[13px] text-[#6B7280] max-w-md mx-auto leading-relaxed">
            {triggerMode === 'punch'
              ? 'اولین تشخیص چهره هر فرد به‌عنوان «ورود» ثبت می‌شود و تا زمانی که دوباره مقابل دوربین برگردد حاضر می‌ماند. با اسکن دوم، «خروج» و مدت دقیق حضور او محاسبه می‌شود.'
              : 'با دیدن چهره هر فرد، «ورود» به‌صورت خودکار باز می‌شود و پس از خروج او از مقابل دوربین (به اندازه مهلت تعیین‌شده)، «خروج» و مدت دقیق حضورش محاسبه خواهد شد.'}
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-[#E2E5EB] overflow-hidden">
          {/* Desktop view */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-[#ECEEF2] bg-[#FAFBFD] text-[12px] font-semibold text-[#4B5563]">
                  <th className="py-3 px-4">نام فرد</th>
                  <th className="py-3 px-4">وضعیت</th>
                  <th className="py-3 px-4">تاریخ</th>
                  <th className="py-3 px-4">بازه حضور (از کی تا کی)</th>
                  <th className="py-3 px-4">مدت حضور واقعی</th>
                  <th className="py-3 px-4">بازه‌ها</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F6] text-[13px]">
                {visibleRows.map((rec) => {
                  const sessions = getRecordSessions(rec);
                  const present = isPersonCurrentlyPresent(rec);
                  const mins = getAttendanceDurationMinutes(rec, nowMs);
                  const lastSession = sessions[sessions.length - 1];
                  const isExpanded = expandedId === rec.id;

                  return (
                    <Fragment key={rec.id}>
                      <tr className="hover:bg-[#FAFBFD] transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#111827]">{rec.personName}</div>
                          {rec.personRole && (
                            <div className="text-[12px] text-[#6B7280]">{rec.personRole}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`text-[12px] font-semibold ${
                              present ? 'text-[#047857]' : 'text-[#6B7280]'
                            }`}
                          >
                            {present ? 'حاضر در محیط' : 'خارج شده'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[#4B5563] tabular-nums whitespace-nowrap">
                          {formatPersianDate(rec.firstCheckIn)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-[#111827]">
                          <span>از </span>
                          <span className="font-mono ltr-num text-[#047857] font-medium">
                            {formatPersianTime(lastSession.checkIn)}
                          </span>
                          <span> تا </span>
                          {lastSession.status === 'active' ? (
                            <span className="text-[#047857] font-semibold">اکنون</span>
                          ) : (
                            <span className="font-mono ltr-num text-[#111827] font-medium">
                              {formatPersianTime(lastSession.checkOut || lastSession.lastSeen)}
                            </span>
                          )}
                          {sessions.length > 1 && (
                            <span className="text-[11px] text-[#6B7280] mr-2">
                              (آخرین بازه)
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-[#111827] tabular-nums whitespace-nowrap">
                          <span className="font-semibold">{formatDurationPersian(mins)}</span>
                          <span className="text-[11px] text-[#6B7280] font-mono ltr-num mr-2">
                            ({formatDurationClock(mins)})
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => setExpandedId(isExpanded ? null : rec.id)}
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0F766E] hover:text-[#0D655E] transition-colors"
                          >
                            <span className="tabular-nums">{sessions.length} بازه</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr key={`${rec.id}-sessions`} className="bg-[#FAFBFD]">
                          <td colSpan={6} className="px-6 py-3">
                            <div className="space-y-1.5 text-[12px] text-[#374151]">
                              {sessions.map((s, idx) => {
                                const sMins = getSessionDurationMinutes(s, nowMs);
                                return (
                                  <div
                                    key={s.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-[#ECEEF2] last:border-b-0"
                                  >
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-[#111827]">
                                        بازه {idx + 1}:
                                      </span>
                                      <span>
                                        از{' '}
                                        <span className="font-mono ltr-num text-[#047857] font-medium">
                                          {formatPersianTime(s.checkIn)}
                                        </span>{' '}
                                        تا{' '}
                                        {s.status === 'active' ? (
                                          <span className="text-[#047857] font-semibold">
                                            اکنون (فعال)
                                          </span>
                                        ) : (
                                          <span className="font-mono ltr-num text-[#111827] font-medium">
                                            {formatPersianTime(s.checkOut || s.lastSeen)}
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                    <span className="text-[#4B5563] tabular-nums">
                                      مدت: <strong className="text-[#111827]">{formatDurationPersian(sMins)}</strong>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile stacked list */}
          <ul className="md:hidden divide-y divide-[#F1F3F6]">
            {visibleRows.map((rec) => {
              const sessions = getRecordSessions(rec);
              const present = isPersonCurrentlyPresent(rec);
              const mins = getAttendanceDurationMinutes(rec, nowMs);
              const lastSession = sessions[sessions.length - 1];
              const isExpanded = expandedId === rec.id;

              return (
                <li key={rec.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[14px] font-semibold text-[#111827]">
                        {rec.personName}
                      </div>
                      <div className="text-[12px] text-[#6B7280] flex items-center gap-1.5 mt-0.5">
                        <span className={present ? 'text-[#047857] font-semibold' : ''}>
                          {present ? 'حاضر در محیط' : 'خارج شده'}
                        </span>
                        {rec.personRole && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{rec.personRole}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="text-[12px] text-[#6B7280] tabular-nums whitespace-nowrap">
                      {formatPersianDate(rec.firstCheckIn)}
                    </span>
                  </div>

                  <div className="text-[12px] text-[#374151]">
                    از{' '}
                    <span className="font-mono ltr-num text-[#047857] font-medium">
                      {formatPersianTime(lastSession.checkIn)}
                    </span>{' '}
                    تا{' '}
                    {lastSession.status === 'active' ? (
                      <span className="text-[#047857] font-semibold">اکنون</span>
                    ) : (
                      <span className="font-mono ltr-num text-[#111827] font-medium">
                        {formatPersianTime(lastSession.checkOut || lastSession.lastSeen)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-[12px] text-[#4B5563]">
                    <span>
                      مدت واقعی:{' '}
                      <strong className="text-[#111827]">{formatDurationPersian(mins)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : rec.id)}
                      className="text-[#0F766E] font-medium tabular-nums"
                    >
                      {sessions.length} بازه {isExpanded ? '▲' : '▼'}
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="pt-2 border-t border-[#ECEEF2] space-y-1 text-[12px] text-[#374151]">
                      {sessions.map((s, idx) => (
                        <div key={s.id} className="flex items-center justify-between gap-2">
                          <span>
                            {idx + 1}. از{' '}
                            <span className="font-mono ltr-num text-[#047857]">
                              {formatPersianTime(s.checkIn)}
                            </span>{' '}
                            تا{' '}
                            {s.status === 'active' ? (
                              <span className="text-[#047857] font-semibold">اکنون</span>
                            ) : (
                              <span className="font-mono ltr-num">
                                {formatPersianTime(s.checkOut || s.lastSeen)}
                              </span>
                            )}
                          </span>
                          <span className="tabular-nums text-[#6B7280]">
                            {formatDurationPersian(getSessionDurationMinutes(s, nowMs))}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
