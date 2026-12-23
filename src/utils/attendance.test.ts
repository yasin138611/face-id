import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildMonthlyAttendanceWorkbook,
  closeExpiredSessions,
  formatDurationClock,
  formatDurationPersian,
  getAttendanceDurationMinutes,
  getRecordSessions,
  isPersonCurrentlyPresent,
  recordPresenceSighting,
  recordPunchAttendance,
  summarizeMonthlyAttendance,
} from './attendance';
import type { AttendanceRecord } from '../types/face';

test('recordPresenceSighting tracks automatic entry, stay, exit timeout, re-entry, and exact summed duration', () => {
  const twoMinMs = 120_000;
  let records: AttendanceRecord[] = [];

  // 1) First sighting at 09:00 -> check-in session #1
  const r1 = recordPresenceSighting(records, {
    personId: 'p1',
    personName: 'علی رضایی',
    personRole: 'مهندس',
    timestampIso: '2026-12-23T09:00:00.000Z',
    exitTimeoutMs: twoMinMs,
  });
  records = r1.records;
  assert.equal(r1.event, 'check-in');
  assert.equal(isPersonCurrentlyPresent(records[0]), true);
  assert.equal(getRecordSessions(records[0]).length, 1);

  // 2) Seen within 5s burst -> stay, sightings unchanged
  const r2 = recordPresenceSighting(records, {
    personId: 'p1',
    personName: 'علی رضایی',
    personRole: 'مهندس',
    timestampIso: '2026-12-23T09:00:05.000Z',
    exitTimeoutMs: twoMinMs,
  });
  records = r2.records;
  assert.equal(r2.event, 'stay');
  assert.equal(records[0].sightings, 1);

  // 3) Continuously seen every minute up to 11:00 (here simulate intermediate + 11:00 stay)
  for (let m = 1; m <= 120; m += 1) {
    const iso = new Date(Date.parse('2026-12-23T09:00:00.000Z') + m * 60_000).toISOString();
    const step = recordPresenceSighting(records, {
      personId: 'p1',
      personName: 'علی رضایی',
      personRole: 'مهندس',
      timestampIso: iso,
      exitTimeoutMs: twoMinMs,
    });
    records = step.records;
    assert.equal(step.event, 'stay');
  }
  assert.equal(getRecordSessions(records[0]).length, 1);
  assert.equal(getAttendanceDurationMinutes(records[0]), 120);

  // 4) Auto-exit sweep at 11:03 (3 minutes after lastSeen 11:00) -> closes session #1
  const sweep = closeExpiredSessions(records, Date.parse('2026-12-23T11:03:00.000Z'), twoMinMs);
  records = sweep.records;
  assert.equal(sweep.closedEvents.length, 1);
  assert.equal(sweep.closedEvents[0].durationMinutes, 120);
  assert.equal(isPersonCurrentlyPresent(records[0]), false);
  assert.equal(getRecordSessions(records[0])[0].status, 'closed');

  // 5) Re-enters at 13:00 -> opens session #2 (away gap 11:00-13:00 must NOT count!)
  const r3 = recordPresenceSighting(records, {
    personId: 'p1',
    personName: 'علی رضایی',
    personRole: 'مهندس',
    timestampIso: '2026-12-23T13:00:00.000Z',
    exitTimeoutMs: twoMinMs,
  });
  records = r3.records;
  assert.equal(r3.event, 're-entry');
  assert.equal(getRecordSessions(records[0]).length, 2);
  assert.equal(isPersonCurrentlyPresent(records[0]), true);

  // Live duration while active at 13:45 = 120 + 45 = 165 minutes (NOT 285!)
  const liveTotal = getAttendanceDurationMinutes(records[0], Date.parse('2026-12-23T13:45:00.000Z'));
  assert.equal(liveTotal, 165);
  assert.equal(formatDurationClock(165), '02:45');
  assert.equal(formatDurationPersian(165), '2 ساعت و 45 دقیقه');
});

test('closeExpiredSessions automatically closes leftover active sessions from previous days', () => {
  const staleRecord: AttendanceRecord = {
    id: 'a-old',
    dateKey: '2026-12-22',
    personId: 'p1',
    personName: 'سارا احمدی',
    personRole: 'طراح',
    firstCheckIn: '2026-12-22T09:00:00.000Z',
    lastCheckOut: '2026-12-22T10:00:00.000Z',
    sightings: 5,
    isCurrentlyPresent: true,
    sessions: [
      {
        id: 's1',
        checkIn: '2026-12-22T09:00:00.000Z',
        lastSeen: '2026-12-22T10:00:00.000Z',
        checkOut: null,
        status: 'active',
      },
    ],
  };

  const res = closeExpiredSessions([staleRecord], Date.parse('2026-12-23T08:00:00.000Z'), 86_400_000);
  assert.equal(res.closedEvents.length, 1);
  assert.equal(isPersonCurrentlyPresent(res.records[0]), false);
  assert.equal(res.records[0].sessions?.[0].checkOut, '2026-12-22T10:00:00.000Z');
});

test('buildMonthlyAttendanceWorkbook creates 3 RTL sheets including detailed entry/exit intervals', () => {
  const records: AttendanceRecord[] = [
    {
      id: 'a1',
      dateKey: '2026-12-23',
      personId: 'p1',
      personName: 'سارا احمدی',
      personRole: 'طراح',
      firstCheckIn: '2026-12-23T08:00:00.000Z',
      lastCheckOut: '2026-12-23T16:00:00.000Z',
      sightings: 4,
      isCurrentlyPresent: false,
      sessions: [
        {
          id: 's1',
          checkIn: '2026-12-23T08:00:00.000Z',
          lastSeen: '2026-12-23T10:00:00.000Z',
          checkOut: '2026-12-23T10:00:00.000Z',
          status: 'closed',
        },
        {
          id: 's2',
          checkIn: '2026-12-23T14:00:00.000Z',
          lastSeen: '2026-12-23T16:00:00.000Z',
          checkOut: '2026-12-23T16:00:00.000Z',
          status: 'closed',
        },
      ],
    },
  ];

  // Actual presence = 2h + 2h = 4h (240 mins), NOT 8h!
  const decSummary = summarizeMonthlyAttendance(records, '2026-12');
  assert.equal(decSummary.length, 1);
  assert.equal(decSummary[0].totalSessions, 2);
  assert.equal(decSummary[0].totalMinutes, 240);

  const wb = buildMonthlyAttendanceWorkbook(records, '2026-12');
  assert.deepEqual(wb.SheetNames, [
    'حضور و غیاب روزانه',
    'بازه‌های ورود و خروج',
    'خلاصه ماهانه',
  ]);
  assert.equal(wb.Workbook?.Views?.[0]?.RTL, true);
  const intervalRows = XLSX.utils.sheet_to_json(wb.Sheets['بازه‌های ورود و خروج'], {
    header: 1,
  }) as unknown[][];
  assert.equal(intervalRows.length, 3); // header + 2 intervals
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  assert.ok(buf.byteLength > 1000);
});

test('recordPunchAttendance handles morning check-in, cooldown, all-day stay, afternoon check-out, and split shifts', () => {
  const cooldownMs = 60_000;
  let records: AttendanceRecord[] = [];

  // 08:00 morning scan -> check-in
  const p1 = recordPunchAttendance(records, {
    personId: 'emp1',
    personName: 'علی رضایی',
    personRole: 'کارمند',
    timestampIso: '2026-12-23T08:00:00.000Z',
    cooldownMs,
  });
  records = p1.records;
  assert.equal(p1.event, 'check-in');
  assert.equal(isPersonCurrentlyPresent(records[0]), true);

  // 08:00:05 still standing in front of webcam -> ignored by cooldown
  const dup = recordPunchAttendance(records, {
    personId: 'emp1',
    personName: 'علی رضایی',
    personRole: 'کارمند',
    timestampIso: '2026-12-23T08:00:05.000Z',
    cooldownMs,
  });
  assert.equal(dup.event, 'cooldown');
  assert.equal(isPersonCurrentlyPresent(dup.records[0]), true);

  // After 8 hours away, sweep with closeSameDayTimeout=false must NOT check them out!
  const sweep = closeExpiredSessions(records, Date.parse('2026-12-23T16:00:00.000Z'), 120_000, {
    closeSameDayTimeout: false,
  });
  assert.equal(sweep.closedEvents.length, 0);
  assert.equal(isPersonCurrentlyPresent(sweep.records[0]), true);

  // 16:30 afternoon scan -> check-out (8h 30m = 510 min)
  const p2 = recordPunchAttendance(records, {
    personId: 'emp1',
    personName: 'علی رضایی',
    personRole: 'کارمند',
    timestampIso: '2026-12-23T16:30:00.000Z',
    cooldownMs,
  });
  records = p2.records;
  assert.equal(p2.event, 'check-out');
  assert.equal(p2.durationMinutes, 510);
  assert.equal(isPersonCurrentlyPresent(records[0]), false);

  // Immediate duplicate scan at 16:30:10 -> ignored by cooldown
  const dupOut = recordPunchAttendance(records, {
    personId: 'emp1',
    personName: 'علی رضایی',
    personRole: 'کارمند',
    timestampIso: '2026-12-23T16:30:10.000Z',
    cooldownMs,
  });
  assert.equal(dupOut.event, 'cooldown');
  assert.equal(isPersonCurrentlyPresent(dupOut.records[0]), false);

  // Manual bypass punch at 16:30:15 -> immediately starts a new shift
  const manual = recordPunchAttendance(records, {
    personId: 'emp1',
    personName: 'علی رضایی',
    personRole: 'کارمند',
    timestampIso: '2026-12-23T16:30:15.000Z',
    cooldownMs,
    bypassCooldown: true,
  });
  assert.equal(manual.event, 'check-in');
  assert.equal(getRecordSessions(manual.records[0]).length, 2);
});
