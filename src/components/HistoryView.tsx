import { useMemo, useState } from 'react';
import { Clock, Download, FileSpreadsheet, Search, Trash2, UserRound } from 'lucide-react';
import type { RecognitionLogEntry } from '../types/face';
import { formatPersianDate, formatPersianTime } from '../utils/faceMath';

interface HistoryViewProps {
  logs: RecognitionLogEntry[];
  onExportExcel: () => void;
  onExportCsv: () => void;
  onClearLogs: () => void;
}

type LogFilter = 'all' | 'matched' | 'unknown';

export function HistoryView({
  logs,
  onExportExcel,
  onExportCsv,
  onClearLogs,
}: HistoryViewProps) {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter === 'matched' && !entry.matched) return false;
      if (filter === 'unknown' && entry.matched) return false;
      if (!q) return true;
      return (
        entry.personName.toLowerCase().includes(q) ||
        entry.personRole.toLowerCase().includes(q)
      );
    });
  }, [logs, filter, query]);

  return (
    <section aria-label="تاریخچه شناسایی" className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white rounded-xl border border-[#E2E5EB] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px]">
          <div
            role="tablist"
            aria-label="فیلتر وضعیت شناسایی"
            className="inline-flex items-center p-1 bg-[#F1F3F6] rounded-lg"
          >
            {(
              [
                { id: 'all', label: 'همه' },
                { id: 'matched', label: 'شناسایی‌شده' },
                { id: 'unknown', label: 'ناشناس' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                onClick={() => setFilter(item.id)}
                className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                  filter === item.id
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 max-w-xs min-w-[180px]">
            <Search
              className="w-4 h-4 text-[#9CA3AF] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="history-search" className="sr-only">
              جستجو در تاریخچه
            </label>
            <input
              id="history-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="فیلتر بر اساس نام..."
              className="w-full pr-9 pl-3 py-1.5 rounded-lg border border-[#D5D9E2] text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportExcel}
            disabled={logs.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-50 text-[12px] font-semibold text-white transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>خروجی اکسل (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={onExportCsv}
            disabled={logs.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F9FAFB] disabled:opacity-50 text-[12px] font-medium text-[#374151] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>

          {confirmClear ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onClearLogs();
                  setConfirmClear(false);
                }}
                className="px-3 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[12px] font-semibold transition-colors whitespace-nowrap"
              >
                پاک کردن همه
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
              disabled={logs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#B91C1C] disabled:opacity-50 text-[12px] font-medium text-[#374151] transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>پاکسازی تاریخچه</span>
            </button>
          )}
        </div>
      </div>

      {/* Table / Empty State */}
      {logs.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E2E5EB] py-16 px-6 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#F3F4F6] flex items-center justify-center mx-auto mb-4">
            <Clock className="w-7 h-7 text-[#6B7280]" aria-hidden="true" />
          </div>
          <h2 className="text-[17px] font-semibold text-[#111827] mb-2">
            هنوز رویداد شناسایی ثبت نشده است
          </h2>
          <p className="text-[13px] text-[#6B7280] max-w-md mx-auto leading-relaxed">
            هنگامی که وبکم فعال باشد یا تصویری بررسی شود، نتیجه شناسایی افراد به‌صورت خودکار (با
            فاصله زمانی مناسب برای جلوگیری از تکرار) اینجا ثبت می‌شود.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E2E5EB] py-12 px-6 text-center">
          <p className="text-[14px] font-medium text-[#374151]">
            موردی مطابق فیلتر انتخاب‌شده یافت نشد.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-[#E2E5EB] overflow-x-auto">
          <table className="w-full text-right border-collapse min-w-[640px]">
            <thead>
              <tr className="border-b border-[#ECEEF2] bg-[#FAFBFD] text-[12px] font-semibold text-[#4B5563]">
                <th className="py-3 px-4">چهره</th>
                <th className="py-3 px-4">نام فرد</th>
                <th className="py-3 px-4">وضعیت</th>
                <th className="py-3 px-4">شباهت</th>
                <th className="py-3 px-4">منبع</th>
                <th className="py-3 px-4">زمان ثبت</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F6] text-[13px]">
              {filtered.map((entry) => (
                <tr key={entry.id} className="hover:bg-[#FAFBFD] transition-colors">
                  <td className="py-2.5 px-4 w-16">
                    {entry.thumbnail ? (
                      <img
                        src={entry.thumbnail}
                        alt={entry.personName}
                        className="w-10 h-10 rounded-lg object-cover bg-[#0B0F17]"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-[#F3F4F6] flex items-center justify-center">
                        <UserRound className="w-5 h-5 text-[#9CA3AF]" aria-hidden="true" />
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-[#111827]">{entry.personName}</div>
                    {entry.personRole && (
                      <div className="text-[12px] text-[#6B7280]">{entry.personRole}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-4">
                    <span
                      className={`font-medium ${
                        entry.matched ? 'text-[#047857]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {entry.matched ? 'شناسایی‌شده' : 'ناشناس'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 font-mono ltr-num text-[#111827]">
                    {entry.confidence > 0 ? `${entry.confidence}%` : '-'}
                  </td>
                  <td className="py-2.5 px-4 text-[#4B5563]">
                    {entry.source === 'webcam' ? 'وبکم' : 'تصویر'}
                  </td>
                  <td className="py-2.5 px-4 text-[#6B7280] tabular-nums whitespace-nowrap">
                    <span>{formatPersianTime(entry.timestamp)}</span>
                    <span aria-hidden="true" className="mx-1.5">
                      ·
                    </span>
                    <span>{formatPersianDate(entry.timestamp)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
