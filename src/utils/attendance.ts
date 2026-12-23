import * as XLSX from 'xlsx';
import type { AttendanceRecord } from '../types/face';
import { cryptoId, formatPersianDate, formatPersianTime } from './faceMath';

/**
 * Returns local calendar date key YYYY-MM-DD (timezone-safe for daily check-ins).
 */
export function getLocalDateKey(isoOrDate: string | Date): string {
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalMonthKey(isoOrDate: string | Date): string {
  const dateKey = getLocalDateKey(isoOrDate);
  return dateKey ? dateKey.slice(0, 7) : '';
}

/**
 * Records a sighting for a recognized person on a specific local calendar day:
 * - First sighting creates the daily entry (firstCheckIn = lastCheckOut).
 * - Subsequent sightings update lastCheckOut and increment sightings count.
 */
export function upsertAttendanceSighting(
  records: readonly AttendanceRecord[],
  sighting: {
    personId: string;
    personName: string;
    personRole: string;
    timestampIso: string;
  },
): AttendanceRecord[] {
  const dateKey = getLocalDateKey(sighting.timestampIso);
  if (!dateKey) return [...records];

  const sightingMs = Date.parse(sighting.timestampIso);
  const idx = records.findIndex(
    (r) => r.dateKey === dateKey && r.personId === sighting.personId,
  );

  if (idx === -1) {
    const entry: AttendanceRecord = {
      id: cryptoId('att'),
      dateKey,
      personId: sighting.personId,
      personName: sighting.personName,
      personRole: sighting.personRole,
      firstCheckIn: sighting.timestampIso,
      lastCheckOut: sighting.timestampIso,
      sightings: 1,
    };
    return [entry, ...records];
  }

  const current = records[idx];
  const firstMs = Date.parse(current.firstCheckIn);
  const lastMs = Date.parse(current.lastCheckOut);

  // Prevent spammy duplicate count if two frames hit within 15 seconds
  const sameBurst = Number.isFinite(lastMs) && Math.abs(sightingMs - lastMs) < 15_000;
  const updated: AttendanceRecord = {
    ...current,
    personName: sighting.personName,
    personRole: sighting.personRole || current.personRole,
    firstCheckIn: sightingMs < firstMs ? sighting.timestampIso : current.firstCheckIn,
    lastCheckOut: sightingMs > lastMs ? sighting.timestampIso : current.lastCheckOut,
    sightings: sameBurst ? current.sightings : current.sightings + 1,
  };

  const next = [...records];
  next[idx] = updated;
  return next;
}

/**
 * Computes attendance duration in rounded minutes between firstCheckIn and lastCheckOut.
 */
export function getAttendanceDurationMinutes(record: AttendanceRecord): number {
  const start = Date.parse(record.firstCheckIn);
  const end = Date.parse(record.lastCheckOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 0;
  }
  return Math.round((end - start) / 60_000);
}

/**
 * Formats minutes into a concise Persian duration string (e.g. "۷ ساعت و ۲۵ دقیقه").
 */
export function formatDurationPersian(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (hours === 0 && minutes === 0) return 'کمتر از ۱ دقیقه';
  if (hours === 0) return `${minutes} دقیقه`;
  if (minutes === 0) return `${hours} ساعت`;
  return `${hours} ساعت و ${minutes} دقیقه`;
}

export function formatDurationClock(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export interface MonthlyPersonSummary {
  personId: string;
  personName: string;
  personRole: string;
  daysPresent: number;
  totalMinutes: number;
  avgMinutesPerDay: number;
  totalSightings: number;
}

export function summarizeMonthlyAttendance(
  records: readonly AttendanceRecord[],
  monthKey?: string,
): MonthlyPersonSummary[] {
  const filtered = monthKey
    ? records.filter((r) => r.dateKey.startsWith(monthKey))
    : records;

  const map = new Map<string, MonthlyPersonSummary>();
  for (const rec of filtered) {
    const mins = getAttendanceDurationMinutes(rec);
    const existing = map.get(rec.personId);
    if (!existing) {
      map.set(rec.personId, {
        personId: rec.personId,
        personName: rec.personName,
        personRole: rec.personRole,
        daysPresent: 1,
        totalMinutes: mins,
        avgMinutesPerDay: mins,
        totalSightings: rec.sightings,
      });
    } else {
      existing.daysPresent += 1;
      existing.totalMinutes += mins;
      existing.totalSightings += rec.sightings;
      existing.avgMinutesPerDay = Math.round(existing.totalMinutes / existing.daysPresent);
    }
  }

  return Array.from(map.values()).sort((a, b) => b.totalMinutes - a.totalMinutes);
}

/**
 * Formats a YYYY-MM month key into a Persian month/year heading.
 */
export function formatPersianMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const start = new Date(y, m - 1, 1);
  const end = new Date(y, m, 0);
  const startMonth = start.toLocaleDateString('fa-IR', { month: 'long' });
  const endMonth = end.toLocaleDateString('fa-IR', { month: 'long' });
  const endYear = end.toLocaleDateString('fa-IR', { year: 'numeric' });
  if (startMonth !== endMonth) {
    return `${startMonth} و ${endMonth} ${endYear}`;
  }
  return `${startMonth} ${endYear}`;
}

function autoFitCols(rows: (string | number)[][], minWidths: number[] = []): XLSX.ColInfo[] {
  if (rows.length === 0) return [];
  const colCount = rows[0].length;
  return Array.from({ length: colCount }, (_, c) => {
    let maxLen = minWidths[c] ?? 10;
    for (let r = 0; r < rows.length; r += 1) {
      const text = rows[r][c] === undefined || rows[r][c] === null ? '' : String(rows[r][c]);
      const weighted = Math.ceil(text.length * 1.18) + 4;
      if (weighted > maxLen) maxLen = Math.min(44, weighted);
    }
    return { wch: maxLen };
  });
}

/**
 * Builds a neat 2-sheet RTL Excel workbook for monthly attendance:
 * 1) حضور و غیاب روزانه — daily first check-in, latest check-out, duration
 * 2) خلاصه ماهانه — days present and total hours per person
 */
export function buildMonthlyAttendanceWorkbook(
  records: readonly AttendanceRecord[],
  monthKey: string,
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const monthRecords = [...records]
    .filter((r) => !monthKey || r.dateKey.startsWith(monthKey))
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  const dailyRows: (string | number)[][] = [
    [
      'ردیف',
      'تاریخ',
      'نام فرد',
      'سمت / نسبت',
      'اولین ورود',
      'آخرین خروج',
      'مدت حضور (ساعت:دقیقه)',
      'مدت حضور (دقیقه)',
      'تعداد مشاهده',
    ],
    ...monthRecords.map((rec, idx) => {
      const mins = getAttendanceDurationMinutes(rec);
      return [
        idx + 1,
        formatPersianDate(rec.firstCheckIn),
        rec.personName,
        rec.personRole || '-',
        formatPersianTime(rec.firstCheckIn),
        formatPersianTime(rec.lastCheckOut),
        formatDurationClock(mins),
        mins,
        rec.sightings,
      ];
    }),
  ];
  const dailySheet = XLSX.utils.aoa_to_sheet(dailyRows);
  dailySheet['!cols'] = autoFitCols(dailyRows, [8, 16, 20, 18, 13, 13, 22, 18, 14]);
  dailySheet['!autofilter'] = {
    ref: `A1:${XLSX.utils.encode_col(dailyRows[0].length - 1)}${dailyRows.length}`,
  };
  XLSX.utils.book_append_sheet(wb, dailySheet, 'حضور و غیاب روزانه');

  const summary = summarizeMonthlyAttendance(monthRecords);
  const summaryRows: (string | number)[][] = [
    [
      'ردیف',
      'نام فرد',
      'سمت / نسبت',
      'تعداد روز حضور',
      'مجموع حضور (ساعت:دقیقه)',
      'مجموع حضور (دقیقه)',
      'میانگین روزانه',
      'مجموع تردد',
    ],
    ...summary.map((row, idx) => [
      idx + 1,
      row.personName,
      row.personRole || '-',
      row.daysPresent,
      formatDurationClock(row.totalMinutes),
      row.totalMinutes,
      formatDurationPersian(row.avgMinutesPerDay),
      row.totalSightings,
    ]),
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = autoFitCols(summaryRows, [8, 20, 18, 15, 22, 18, 20, 13]);
  summarySheet['!autofilter'] = {
    ref: `A1:${XLSX.utils.encode_col(summaryRows[0].length - 1)}${summaryRows.length}`,
  };
  XLSX.utils.book_append_sheet(wb, summarySheet, 'خلاصه ماهانه');

  return wb;
}

export function downloadMonthlyAttendanceExcel(
  records: readonly AttendanceRecord[],
  monthKey: string,
): void {
  const wb = buildMonthlyAttendanceWorkbook(records, monthKey);
  XLSX.writeFile(wb, `chehrehnegar-attendance-${monthKey || 'all'}.xlsx`, {
    compression: true,
  });
}
