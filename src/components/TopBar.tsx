import { UserPlus } from 'lucide-react';
import type { AppView } from '../types/face';

interface TopBarProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  onOpenEnroll: () => void;
  peopleCount: number;
  logsCount: number;
  attendanceTodayCount: number;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'live', label: 'پایش زنده' },
  { id: 'attendance', label: 'حضور و غیاب' },
  { id: 'people', label: 'افراد ثبت‌شده' },
  { id: 'history', label: 'تاریخچه' },
];

export function TopBar({
  activeView,
  onChangeView,
  onOpenEnroll,
  peopleCount,
  logsCount,
  attendanceTodayCount,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-[#E2E5EB]">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 md:gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => onChangeView('live')}
          className="text-[20px] font-bold tracking-tight text-[#111827] hover:text-[#0F766E] transition-colors whitespace-nowrap shrink-0"
        >
          چهره‌نگار
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="ناوبری اصلی" className="hidden md:flex items-center gap-7 h-full">
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            const count =
              item.id === 'attendance'
                ? attendanceTodayCount
                : item.id === 'people'
                  ? peopleCount
                  : item.id === 'history'
                    ? logsCount
                    : null;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChangeView(item.id)}
                className={`relative h-full inline-flex items-center gap-1.5 text-[14px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isActive ? 'text-[#0F766E]' : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                <span>{item.label}</span>
                {count !== null && count > 0 && (
                  <span className="text-[12px] text-[#6B7280] tabular-nums ltr-num">
                    ({count})
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 inset-x-0 h-[2px] bg-[#0F766E]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenEnroll}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] active:bg-[#0B544E] text-white text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>ثبت چهره جدید</span>
          </button>
        </div>
      </div>

      {/* Compact mobile nav bar */}
      <nav
        aria-label="ناوبری موبایل"
        className="flex md:hidden items-center border-t border-[#ECEEF2] bg-white"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          const count =
            item.id === 'attendance'
              ? attendanceTodayCount
              : item.id === 'people'
                ? peopleCount
                : item.id === 'history'
                  ? logsCount
                  : null;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onChangeView(item.id)}
              className={`relative flex-1 py-2.5 px-1 text-[12px] font-medium whitespace-nowrap transition-colors min-h-[42px] inline-flex items-center justify-center gap-0.5 ${
                isActive ? 'text-[#0F766E]' : 'text-[#4B5563]'
              }`}
            >
              <span>{item.label}</span>
              {count !== null && count > 0 && (
                <span className="text-[11px] text-[#6B7280] tabular-nums ltr-num">({count})</span>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 inset-x-4 h-[2px] bg-[#0F766E]"
                />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
