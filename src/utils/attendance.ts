import * as XLSX from 'xlsx';
import type { AttendanceRecord, PresenceSession } from '../types/face';
import { cryptoId, formatPersianDate, formatPersianTime } from './faceMath';

export const DEFAULT_EXIT_TIMEOUT_SECONDS = 120;
export const DEFAULT_PUNCH_COOLDOWN_SECONDS = 60;

export const PUNCH_COOLDOWN_OPTIONS = [
  { value: 10, label: '۱۰ ثانیه (آزمایش سریع)' },
  { value: 30, label: '۳۰ ثانیه' },
  { value: 60, label: '۱ دقیقه' },
  { value: 120, label: '۲ دقیقه' },
  { value: 300, label: '۵ دقیقه' },
] as const;

export const EXIT_TIMEOUT_OPTIONS = [
  { value: 15, label: '۱۵ ثانیه (آزمایش سریع)' },
  { value: 60, label: '۱ دقیقه' },
  { value: 120, label: '۲ دقیقه' },
  { value: 300, label: '۵ دقیقه' },
  { value: 600, label: '۱۰ دقیقه' },
] as const;

export interface PresenceSightingInput {
  personId: string;
  personName: string;
  personRole: string;
  timestampIso: string;
  exitTimeoutMs?: number;
}

export type PresenceEventKind = 'check-in' | 're-entry' | 'stay';

export interface ClosedSessionEvent {
  personId: string;
  personName: string;
  dateKey: string;
  checkIn: string;
  checkOut: string;
  durationMinutes: number;
}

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
 * Returns normalized presence sessions for a record, migrating legacy records seamlessly.
 */
export function getRecordSessions(record: AttendanceRecord): PresenceSession[] {
  if (Array.isArray(record.sessions) && record.sessions.length > 0) {
    return record.sessions;
  }
  return [
    {
      id: `${record.id}_s1`,
      checkIn: record.firstCheckIn,
      lastSeen: record.lastCheckOut,
      checkOut: record.lastCheckOut,
      status: 'closed',
    },
  ];
}

export function isPersonCurrentlyPresent(record: AttendanceRecord): boolean {
  if (typeof record.isCurrentlyPresent === 'boolean') {
    return record.isCurrentlyPresent;
  }
  return Boolean(record.sessions?.some((s) => s.status === 'active'));
}

export function getActiveSession(record: AttendanceRecord): PresenceSession | null {
  const sessions = record.sessions;
  if (!sessions || sessions.length === 0) return null;
  for (let i = sessions.length - 1; i >= 0; i -= 1) {
    if (sessions[i].status === 'active') return sessions[i];
  }
  return null;
}

/**
 * Computes duration in rounded minutes for a single presence session.
 * When nowMs is provided and the session is still active, duration ticks live up to nowMs.
 */
export function getSessionDurationMinutes(session: PresenceSession, nowMs?: number): number {
  const start = Date.parse(session.checkIn);
  const lastSeenMs = Date.parse(session.lastSeen);
  const end =
    session.status === 'active'
      ? Number.isFinite(nowMs)
        ? Math.max(lastSeenMs, nowMs!)
        : lastSeenMs
      : Date.parse(session.checkOut || session.lastSeen);

  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 0;
  }
  return Math.round((end - start) / 60_000);
}

/**
 * Computes total actual presence duration across all sessions for a person-day
 * (excludes gaps when the person had left and returned later).
 */
export function getAttendanceDurationMinutes(record: AttendanceRecord, nowMs?: number): number {
  const sessions = getRecordSessions(record);
  let totalMs = 0;
  for (const s of sessions) {
    const start = Date.parse(s.checkIn);
    const lastSeenMs = Date.parse(s.lastSeen);
    const end =
      s.status === 'active'
        ? Number.isFinite(nowMs)
          ? Math.max(lastSeenMs, nowMs!)
          : lastSeenMs
        : Date.parse(s.checkOut || s.lastSeen);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      totalMs += end - start;
    }
  }
  return Math.round(totalMs / 60_000);
}

function summarizeRecordBounds(sessions: readonly PresenceSession[]): {
  firstCheckIn: string;
  lastCheckOut: string;
  isCurrentlyPresent: boolean;
} {
  let firstMs = Number.POSITIVE_INFINITY;
  let firstIso = sessions[0].checkIn;
  let lastMs = Number.NEGATIVE_INFINITY;
  let lastIso = sessions[0].lastSeen;
  let active = false;

  for (const s of sessions) {
    const inMs = Date.parse(s.checkIn);
    if (Number.isFinite(inMs) && inMs < firstMs) {
      firstMs = inMs;
      firstIso = s.checkIn;
    }
    const outIso = s.status === 'active' ? s.lastSeen : s.checkOut || s.lastSeen;
    const outMs = Date.parse(outIso);
    if (Number.isFinite(outMs) && outMs >= lastMs) {
      lastMs = outMs;
      lastIso = outIso;
    }
    if (s.status === 'active') active = true;
  }

  return {
    firstCheckIn: firstIso,
    lastCheckOut: lastIso,
    isCurrentlyPresent: active,
  };
}

/**
 * Records a sighting for a recognized person and automatically manages entry/re-entry sessions:
 * - First sighting of the day -> opens session #1 ('check-in').
 * - Seen again within exitTimeoutMs -> extends the active session ('stay').
 * - Seen again after being absent >= exitTimeoutMs (or after session closed) ->
 *   closes the old stale session at its lastSeen timestamp and opens a new session ('re-entry').
 */
export function recordPresenceSighting(
  records: readonly AttendanceRecord[],
  sighting: PresenceSightingInput,
): { records: AttendanceRecord[]; event: PresenceEventKind; session: PresenceSession } {
  const dateKey = getLocalDateKey(sighting.timestampIso);
  const exitTimeoutMs = sighting.exitTimeoutMs ?? DEFAULT_EXIT_TIMEOUT_SECONDS * 1000;
  const fallbackSession: PresenceSession = {
    id: cryptoId('ses'),
    checkIn: sighting.timestampIso,
    lastSeen: sighting.timestampIso,
    checkOut: null,
    status: 'active',
  };

  if (!dateKey) {
    return { records: [...records], event: 'stay', session: fallbackSession };
  }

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
      isCurrentlyPresent: true,
      sessions: [fallbackSession],
    };
    return { records: [entry, ...records], event: 'check-in', session: fallbackSession };
  }

  const current = records[idx];
  const prevSessions = getRecordSessions(current).map((s) => ({ ...s }));
  const lastIdx = prevSessions.length - 1;
  const lastSession = prevSessions[lastIdx];
  const lastSeenMs = Date.parse(lastSession.lastSeen);
  const gapMs = Number.isFinite(lastSeenMs) ? sightingMs - lastSeenMs : Number.POSITIVE_INFINITY;

  // Same burst (< 15s) keeps sightings count stable while refreshing lastSeen
  const sameBurst = Number.isFinite(lastSeenMs) && Math.abs(gapMs) < 15_000;

  let event: PresenceEventKind = 'stay';
  let activeSession: PresenceSession;

  if (lastSession.status === 'active' && gapMs < exitTimeoutMs) {
    // Extend current session
    const nextLastSeen = sightingMs > lastSeenMs ? sighting.timestampIso : lastSession.lastSeen;
    activeSession = {
      ...lastSession,
      lastSeen: nextLastSeen,
    };
    prevSessions[lastIdx] = activeSession;
    event = 'stay';
  } else {
    // Close stale active session at its lastSeen timestamp, then open a new session
    if (lastSession.status === 'active') {
      prevSessions[lastIdx] = {
        ...lastSession,
        checkOut: lastSession.lastSeen,
        status: 'closed',
      };
    }
    activeSession = fallbackSession;
    prevSessions.push(activeSession);
    event = 're-entry';
  }

  const bounds = summarizeRecordBounds(prevSessions);
  const updated: AttendanceRecord = {
    ...current,
    personName: sighting.personName,
    personRole: sighting.personRole || current.personRole,
    firstCheckIn: bounds.firstCheckIn,
    lastCheckOut: bounds.lastCheckOut,
    isCurrentlyPresent: bounds.isCurrentlyPresent,
    sessions: prevSessions,
    sightings: sameBurst ? current.sightings : current.sightings + 1,
  };

  const next = [...records];
  next[idx] = updated;
  return { records: next, event, session: activeSession };
}

export type PunchEventKind = 'check-in' | 'check-out' | 'cooldown';

/**
 * Kiosk-style check-in / check-out punch toggle:
 * - First scan of the day (or after a closed session) -> opens a new active session ('check-in').
 * - Person stays 'active' (present at work) even when away from the camera for hours!
 * - Next scan after cooldownMs -> closes the active session at timestampIso ('check-out').
 * - Scans within cooldownMs of the last punch are ignored to prevent double-triggering.
 */
export function recordPunchAttendance(
  records: readonly AttendanceRecord[],
  punch: {
    personId: string;
    personName: string;
    personRole: string;
    timestampIso: string;
    cooldownMs?: number;
    bypassCooldown?: boolean;
  },
): {
  records: AttendanceRecord[];
  event: PunchEventKind;
  durationMinutes: number;
  session: PresenceSession | null;
} {
  const dateKey = getLocalDateKey(punch.timestampIso);
  const cooldownMs = punch.cooldownMs ?? DEFAULT_PUNCH_COOLDOWN_SECONDS * 1000;
  if (!dateKey) {
    return { records: [...records], event: 'cooldown', durationMinutes: 0, session: null };
  }

  const punchMs = Date.parse(punch.timestampIso);
  const idx = records.findIndex(
    (r) => r.dateKey === dateKey && r.personId === punch.personId,
  );

  // First scan of the day -> Check-In
  if (idx === -1) {
    const newSession: PresenceSession = {
      id: cryptoId('ses'),
      checkIn: punch.timestampIso,
      lastSeen: punch.timestampIso,
      checkOut: null,
      status: 'active',
    };
    const entry: AttendanceRecord = {
      id: cryptoId('att'),
      dateKey,
      personId: punch.personId,
      personName: punch.personName,
      personRole: punch.personRole,
      firstCheckIn: punch.timestampIso,
      lastCheckOut: punch.timestampIso,
      sightings: 1,
      isCurrentlyPresent: true,
      sessions: [newSession],
    };
    return {
      records: [entry, ...records],
      event: 'check-in',
      durationMinutes: 0,
      session: newSession,
    };
  }

  const current = records[idx];
  const sessions = getRecordSessions(current).map((s) => ({ ...s }));
  const lastIdx = sessions.length - 1;
  const lastSession = sessions[lastIdx];

  // Compare against the last punch timestamp (checkIn if active, checkOut if closed)
  const lastPunchIso =
    lastSession.status === 'active'
      ? lastSession.checkIn
      : lastSession.checkOut || lastSession.lastSeen;
  const lastPunchMs = Date.parse(lastPunchIso);

  if (
    !punch.bypassCooldown &&
    Number.isFinite(lastPunchMs) &&
    punchMs - lastPunchMs < cooldownMs
  ) {
    return {
      records: [...records],
      event: 'cooldown',
      durationMinutes: 0,
      session: lastSession,
    };
  }

  let event: PunchEventKind;
  let targetSession: PresenceSession;
  let durationMinutes = 0;

  if (lastSession.status === 'active') {
    // Second scan -> Check-Out (closes the active shift!)
    targetSession = {
      ...lastSession,
      lastSeen: punch.timestampIso,
      checkOut: punch.timestampIso,
      status: 'closed',
    };
    sessions[lastIdx] = targetSession;
    event = 'check-out';
    durationMinutes = getSessionDurationMinutes(targetSession);
  } else {
    // Re-scan after having checked out earlier -> start a new shift
    targetSession = {
      id: cryptoId('ses'),
      checkIn: punch.timestampIso,
      lastSeen: punch.timestampIso,
      checkOut: null,
      status: 'active',
    };
    sessions.push(targetSession);
    event = 'check-in';
    durationMinutes = 0;
  }

  const bounds = summarizeRecordBounds(sessions);
  const updated: AttendanceRecord = {
    ...current,
    personName: punch.personName,
    personRole: punch.personRole || current.personRole,
    firstCheckIn: bounds.firstCheckIn,
    lastCheckOut: bounds.lastCheckOut,
    isCurrentlyPresent: bounds.isCurrentlyPresent,
    sessions,
    sightings: current.sightings + 1,
  };

  const next = [...records];
  next[idx] = updated;
  return { records: next, event, durationMinutes, session: targetSession };
}

/**
 * Convenience wrapper returning updated AttendanceRecord[] directly.
 */
export function upsertAttendanceSighting(
  records: readonly AttendanceRecord[],
  sighting: PresenceSightingInput,
): AttendanceRecord[] {
  return recordPresenceSighting(records, sighting).records;
}

/**
 * Sweeps active sessions and automatically marks a person as exited when:
 * - They belong to a previous calendar day (always closed safely), OR
 * - options.closeSameDayTimeout is true AND they have been absent >= exitTimeoutMs.
 */
export function closeExpiredSessions(
  records: readonly AttendanceRecord[],
  nowMs: number,
  exitTimeoutMs = DEFAULT_EXIT_TIMEOUT_SECONDS * 1000,
  options?: { closeSameDayTimeout?: boolean },
): { records: AttendanceRecord[]; closedEvents: ClosedSessionEvent[] } {
  const closeSameDayTimeout = options?.closeSameDayTimeout ?? true;
  const todayKey = getLocalDateKey(new Date(nowMs));
  const closedEvents: ClosedSessionEvent[] = [];
  let changed = false;

  const next = records.map((rec) => {
    if (!rec.sessions || rec.sessions.length === 0) {
      if (rec.isCurrentlyPresent) {
        changed = true;
        return { ...rec, isCurrentlyPresent: false };
      }
      return rec;
    }

    let recChanged = false;
    const updatedSessions = rec.sessions.map((s) => {
      if (s.status !== 'active') return s;
      const lastSeenMs = Date.parse(s.lastSeen);
      const isPastDay = Boolean(todayKey) && rec.dateKey < todayKey;
      const timedOut =
        closeSameDayTimeout && Number.isFinite(lastSeenMs) && nowMs - lastSeenMs >= exitTimeoutMs;

      if (isPastDay || timedOut) {
        recChanged = true;
        const closed: PresenceSession = {
          ...s,
          checkOut: s.lastSeen,
          status: 'closed',
        };
        closedEvents.push({
          personId: rec.personId,
          personName: rec.personName,
          dateKey: rec.dateKey,
          checkIn: closed.checkIn,
          checkOut: closed.checkOut || closed.lastSeen,
          durationMinutes: getSessionDurationMinutes(closed),
        });
        return closed;
      }
      return s;
    });

    if (!recChanged) return rec;
    changed = true;
    const bounds = summarizeRecordBounds(updatedSessions);
    return {
      ...rec,
      sessions: updatedSessions,
      firstCheckIn: bounds.firstCheckIn,
      lastCheckOut: bounds.lastCheckOut,
      isCurrentlyPresent: bounds.isCurrentlyPresent,
    };
  });

  return { records: changed ? next : [...records], closedEvents };
}

/**
 * Formats minutes into a concise Persian duration string (e.g. "7 ساعت و 25 دقیقه").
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
  totalSessions: number;
  totalMinutes: number;
  avgMinutesPerDay: number;
  totalSightings: number;
}

export function summarizeMonthlyAttendance(
  records: readonly AttendanceRecord[],
  monthKey?: string,
  nowMs?: number,
): MonthlyPersonSummary[] {
  const filtered = monthKey
    ? records.filter((r) => r.dateKey.startsWith(monthKey))
    : records;

  const map = new Map<string, MonthlyPersonSummary>();
  for (const rec of filtered) {
    const mins = getAttendanceDurationMinutes(rec, nowMs);
    const sessionCount = getRecordSessions(rec).length;
    const existing = map.get(rec.personId);
    if (!existing) {
      map.set(rec.personId, {
        personId: rec.personId,
        personName: rec.personName,
        personRole: rec.personRole,
        daysPresent: 1,
        totalSessions: sessionCount,
        totalMinutes: mins,
        avgMinutesPerDay: mins,
        totalSightings: rec.sightings,
      });
    } else {
      existing.daysPresent += 1;
      existing.totalSessions += sessionCount;
      existing.totalMinutes += mins;
      existing.totalSightings += rec.sightings;
      existing.avgMinutesPerDay = Math.round(existing.totalMinutes / existing.daysPresent);
    }
  }

  return Array.from(map.values()).sort((a, b) => b.totalMinutes - a.totalMinutes);
}

/**
 * Formats a YYYY-MM month key into accurate Jalali month/year heading.
 * Displays both Jalali months when the Gregorian month spans two Persian months.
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
 * Builds a neat 3-sheet RTL Excel workbook for monthly attendance:
 * 1) حضور و غیاب روزانه — daily summary with actual summed presence duration & status
 * 2) بازه‌های ورود و خروج — every exact entry-to-exit session ("از کی تا کی")
 * 3) خلاصه ماهانه — days present, session count, and total hours per person
 */
export function buildMonthlyAttendanceWorkbook(
  records: readonly AttendanceRecord[],
  monthKey: string,
  nowMs?: number,
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const monthRecords = [...records]
    .filter((r) => !monthKey || r.dateKey.startsWith(monthKey))
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  // Sheet 1: Daily summary
  const dailyRows: (string | number)[][] = [
    [
      'ردیف',
      'تاریخ',
      'نام فرد',
      'سمت / نسبت',
      'وضعیت',
      'اولین ورود',
      'آخرین خروج',
      'تعداد بازه حضور',
      'مدت حضور واقعی (ساعت:دقیقه)',
      'مدت حضور (دقیقه)',
      'تعداد مشاهده',
    ],
    ...monthRecords.map((rec, idx) => {
      const mins = getAttendanceDurationMinutes(rec, nowMs);
      const present = isPersonCurrentlyPresent(rec);
      const sessionCount = getRecordSessions(rec).length;
      return [
        idx + 1,
        formatPersianDate(rec.firstCheckIn),
        rec.personName,
        rec.personRole || '-',
        present ? 'حاضر' : 'خارج شده',
        formatPersianTime(rec.firstCheckIn),
        present ? 'اکنون' : formatPersianTime(rec.lastCheckOut),
        sessionCount,
        formatDurationClock(mins),
        mins,
        rec.sightings,
      ];
    }),
  ];
  const dailySheet = XLSX.utils.aoa_to_sheet(dailyRows);
  dailySheet['!cols'] = autoFitCols(dailyRows, [8, 16, 20, 18, 12, 13, 13, 16, 24, 18, 14]);
  dailySheet['!autofilter'] = {
    ref: `A1:${XLSX.utils.encode_col(dailyRows[0].length - 1)}${dailyRows.length}`,
  };
  XLSX.utils.book_append_sheet(wb, dailySheet, 'حضور و غیاب روزانه');

  // Sheet 2: Detailed entry-to-exit intervals ("از کی تا کی")
  const sessionRows: (string | number)[][] = [
    [
      'ردیف',
      'تاریخ',
      'نام فرد',
      'سمت / نسبت',
      'شماره بازه',
      'ساعت ورود',
      'ساعت خروج',
      'وضعیت',
      'مدت (ساعت:دقیقه)',
      'مدت (دقیقه)',
    ],
  ];
  let rowIndex = 1;
  for (const rec of monthRecords) {
    const sessions = getRecordSessions(rec);
    sessions.forEach((s, idx) => {
      const mins = getSessionDurationMinutes(s, nowMs);
      sessionRows.push([
        rowIndex++,
        formatPersianDate(s.checkIn),
        rec.personName,
        rec.personRole || '-',
        idx + 1,
        formatPersianTime(s.checkIn),
        s.status === 'active' ? 'اکنون' : formatPersianTime(s.checkOut || s.lastSeen),
        s.status === 'active' ? 'حاضر' : 'خارج شده',
        formatDurationClock(mins),
        mins,
      ]);
    });
  }
  const sessionsSheet = XLSX.utils.aoa_to_sheet(sessionRows);
  sessionsSheet['!cols'] = autoFitCols(sessionRows, [8, 16, 20, 18, 12, 13, 13, 12, 18, 14]);
  sessionsSheet['!autofilter'] = {
    ref: `A1:${XLSX.utils.encode_col(sessionRows[0].length - 1)}${sessionRows.length}`,
  };
  XLSX.utils.book_append_sheet(wb, sessionsSheet, 'بازه‌های ورود و خروج');

  // Sheet 3: Monthly per-person summary
  const summary = summarizeMonthlyAttendance(monthRecords, undefined, nowMs);
  const summaryRows: (string | number)[][] = [
    [
      'ردیف',
      'نام فرد',
      'سمت / نسبت',
      'تعداد روز حضور',
      'مجموع بازه‌های حضور',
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
      row.totalSessions,
      formatDurationClock(row.totalMinutes),
      row.totalMinutes,
      formatDurationPersian(row.avgMinutesPerDay),
      row.totalSightings,
    ]),
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = autoFitCols(summaryRows, [8, 20, 18, 15, 18, 22, 18, 20, 13]);
  summarySheet['!autofilter'] = {
    ref: `A1:${XLSX.utils.encode_col(summaryRows[0].length - 1)}${summaryRows.length}`,
  };
  XLSX.utils.book_append_sheet(wb, summarySheet, 'خلاصه ماهانه');

  return wb;
}

export function downloadMonthlyAttendanceExcel(
  records: readonly AttendanceRecord[],
  monthKey: string,
  nowMs?: number,
): void {
  const wb = buildMonthlyAttendanceWorkbook(records, monthKey, nowMs);
  XLSX.writeFile(wb, `chehrehnegar-attendance-${monthKey || 'all'}.xlsx`, {
    compression: true,
  });
}
