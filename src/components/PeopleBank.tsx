import { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Pencil,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import type { PersonRecord } from '../types/face';
import { formatPersianDate } from '../utils/faceMath';
import { ANGLE_LABEL_MAP, computeAngleCoverage } from '../utils/facePose';

interface PeopleBankProps {
  people: PersonRecord[];
  highlightedPersonId: string | null;
  onAddNew: () => void;
  onEdit: (person: PersonRecord) => void;
  onDelete: (personId: string) => void;
  onExportExcel: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onLoadDemoProfiles: () => void;
  demoLoading: boolean;
  importFeedback: { kind: 'success' | 'error'; text: string } | null;
}

export function PeopleBank({
  people,
  highlightedPersonId,
  onAddNew,
  onEdit,
  onDelete,
  onExportExcel,
  onExportJson,
  onImportJson,
  onLoadDemoProfiles,
  demoLoading,
  importFeedback,
}: PeopleBankProps) {
  const [query, setQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.role.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q),
    );
  }, [people, query]);

  return (
    <section aria-label="بانک افراد ثبت‌شده" className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white rounded-xl border border-[#E2E5EB] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px]">
          <div className="relative flex-1 max-w-sm min-w-[200px]">
            <Search
              className="w-4 h-4 text-[#9CA3AF] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="people-search" className="sr-only">
              جستجو در بین افراد
            </label>
            <input
              id="people-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجوی نام، سمت یا توضیح..."
              className="w-full pr-9 pl-3 py-2 rounded-lg border border-[#D5D9E2] text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
            />
          </div>
          <span className="text-[12px] text-[#6B7280] tabular-nums whitespace-nowrap">
            {people.length} فرد ثبت‌شده
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportJson(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F9FAFB] text-[12px] font-medium text-[#374151] transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>بازیابی فایل پشتیبان</span>
          </button>
          <button
            type="button"
            onClick={onExportExcel}
            disabled={people.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-50 text-[12px] font-semibold text-white transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>خروجی اکسل</span>
          </button>
          <button
            type="button"
            onClick={onExportJson}
            disabled={people.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F9FAFB] disabled:opacity-50 text-[12px] font-medium text-[#374151] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>پشتیبان JSON</span>
          </button>
        </div>
      </div>

      {importFeedback && (
        <div
          role={importFeedback.kind === 'error' ? 'alert' : 'status'}
          className={`px-4 py-2.5 rounded-lg text-[13px] flex items-center gap-2 ${
            importFeedback.kind === 'error'
              ? 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]'
              : 'bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]'
          }`}
        >
          {importFeedback.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{importFeedback.text}</span>
        </div>
      )}

      {/* Content */}
      {people.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E2E5EB] py-16 px-6 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#F3F4F6] flex items-center justify-center mx-auto mb-4">
            <Users className="w-7 h-7 text-[#6B7280]" aria-hidden="true" />
          </div>
          <h2 className="text-[17px] font-semibold text-[#111827] mb-2">
            بانک چهره‌ها هنوز خالی است
          </h2>
          <p className="text-[13px] text-[#6B7280] max-w-md mx-auto leading-relaxed mb-6">
            برای اینکه سیستم بتواند چهره‌ها را با نام تشخیص دهد، اولین فرد را از طریق وبکم یا تصویر
            ثبت کنید. داده‌ها تنها درون مرورگر شما ذخیره می‌شوند.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onAddNew}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[13px] font-semibold transition-colors"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>ثبت اولین چهره</span>
            </button>
            <button
              type="button"
              onClick={onLoadDemoProfiles}
              disabled={demoLoading}
              className="px-4 py-2.5 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F9FAFB] disabled:opacity-60 text-[13px] font-medium text-[#111827] transition-colors"
            >
              {demoLoading ? 'در حال بارگذاری نمونه‌ها...' : 'افزودن پروفایل‌های نمونه'}
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#E2E5EB] py-12 px-6 text-center">
          <p className="text-[14px] font-medium text-[#374151] mb-1">
            فردی با عبارت «{query}» پیدا نشد
          </p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="text-[13px] text-[#0F766E] hover:underline mt-1"
          >
            پاک کردن جستجو
          </button>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-[#E2E5EB] overflow-hidden divide-y divide-[#ECEEF2]">
          {filtered.map((person) => {
            const avatar = person.samples.find((s) => s.thumbnail)?.thumbnail;
            const isHighlighted = person.id === highlightedPersonId;
            const confirming = confirmDeleteId === person.id;
            const coverage = computeAngleCoverage(person.samples);

            return (
              <div
                key={person.id}
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                  isHighlighted ? 'bg-[#0F766E]/6' : 'hover:bg-[#FAFBFD]'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  {avatar ? (
                    <img
                      src={avatar}
                      alt={person.name}
                      className="w-14 h-14 rounded-xl object-cover bg-[#0B0F17] shrink-0 border border-[#E2E5EB]"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-[#F3F4F6] flex items-center justify-center shrink-0">
                      <Users className="w-6 h-6 text-[#9CA3AF]" aria-hidden="true" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <h3 className="text-[15px] font-semibold text-[#111827] truncate">
                      {person.name}
                    </h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#6B7280]">
                      {person.role && (
                        <>
                          <span>{person.role}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      {person.isVip && (
                        <>
                          <span className="text-[#0F766E] font-medium">ویژه</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="tabular-nums">{person.samples.length} نمونه چهره</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`tabular-nums ${
                          coverage.coveredCount >= 3 ? 'text-[#047857] font-medium' : ''
                        }`}
                      >
                        {coverage.coveredCount} از {coverage.totalTargets} زاویه
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>ثبت در {formatPersianDate(person.createdAt)}</span>
                    </div>
                    {person.notes && (
                      <p className="mt-1 text-[12px] text-[#4B5563] truncate">{person.notes}</p>
                    )}
                  </div>
                </div>

                {/* Extra sample mini thumbnails + Actions */}
                <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                  {person.samples.length > 1 && (
                    <div className="hidden lg:flex items-center gap-1.5">
                      {person.samples.slice(0, 5).map((sample, i) => (
                        <img
                          key={sample.id}
                          src={sample.thumbnail}
                          title={sample.angle ? ANGLE_LABEL_MAP[sample.angle] : `نمونه ${i + 1}`}
                          alt={`نمونه ${i + 1} از ${person.name}`}
                          className="w-8 h-8 rounded-md object-cover bg-[#0B0F17] border border-[#E2E5EB]"
                        />
                      ))}
                      {person.samples.length > 4 && (
                        <span className="text-[11px] text-[#6B7280] tabular-nums pr-1">
                          +{person.samples.length - 4}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onEdit(person)}
                      aria-label={`ویرایش ${person.name}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D5D9E2] bg-white hover:bg-[#F3F4F6] text-[12px] font-medium text-[#111827] transition-colors whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>ویرایش / افزودن نمونه</span>
                    </button>

                    {confirming ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onDelete(person.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[12px] font-semibold transition-colors whitespace-nowrap"
                        >
                          تایید حذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 rounded-lg text-[12px] text-[#4B5563] hover:text-[#111827]"
                        >
                          لغو
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(person.id)}
                        aria-label={`حذف ${person.name}`}
                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
