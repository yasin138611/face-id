import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildMonthlyAttendanceWorkbook,
  formatDurationClock,
  formatDurationPersian,
  getAttendanceDurationMinutes,
  summarizeMonthlyAttendance,
  upsertAttendanceSighting,
} from './attendance';
import type { AttendanceRecord } from '../types/face';

test('upsertAttendanceSighting records first check-in, latest check-out, and debounces bursts', () => {
  let records: AttendanceRecord[] = [];
  records = upsertAttendanceSighting(records, {
    personId: 'p1',
    personName: 'سارا احمدی',
    personRole: 'طراح',
    timestampIso: '2026-12-23T08:00:00.000Z',
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].sightings, 1);

  // Within 15s burst -> sightings stays 1
  records = upsertAttendanceSighting(records, {
    personId: 'p1',
    personName: 'سارا احمدی',
    personRole: 'طراح',
    timestampIso: '2026-12-23T08:00:05.000Z',
  });
  assert.equal(records[0].sightings, 1);

  // Later in the same day -> updates lastCheckOut and increments sightings
  records = upsertAttendanceSighting(records, {
    personId: 'p1',
    personName: 'سارا احمدی',
    personRole: 'طراح',
    timestampIso: '2026-12-23T16:30:00.000Z',
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].sightings, 2);
  assert.equal(getAttendanceDurationMinutes(records[0]), 510);
  assert.equal(formatDurationClock(510), '08:30');
  assert.equal(formatDurationPersian(510), '8 ساعت و 30 دقیقه');

  // Next day creates a separate daily row
  records = upsertAttendanceSighting(records, {
    personId: 'p1',
    personName: 'سارا احمدی',
    personRole: 'طراح',
    timestampIso: '2026-12-24T09:00:00.000Z',
  });
  assert.equal(records.length, 2);
});

test('summarizeMonthlyAttendance and monthly Excel export build valid RTL 2-sheet workbook', () => {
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
    },
    {
      id: 'a2',
      dateKey: '2026-12-24',
      personId: 'p1',
      personName: 'سارا احمدی',
      personRole: 'طراح',
      firstCheckIn: '2026-12-24T09:00:00.000Z',
      lastCheckOut: '2026-12-24T13:00:00.000Z',
      sightings: 2,
    },
    {
      id: 'a3',
      dateKey: '2026-11-10',
      personId: 'p1',
      personName: 'سارا احمدی',
      personRole: 'طراح',
      firstCheckIn: '2026-11-10T08:00:00.000Z',
      lastCheckOut: '2026-11-10T10:00:00.000Z',
      sightings: 1,
    },
  ];

  const decSummary = summarizeMonthlyAttendance(records, '2026-12');
  assert.equal(decSummary.length, 1);
  assert.equal(decSummary[0].daysPresent, 2);
  assert.equal(decSummary[0].totalMinutes, 720);
  assert.equal(decSummary[0].avgMinutesPerDay, 360);

  const wb = buildMonthlyAttendanceWorkbook(records, '2026-12');
  assert.deepEqual(wb.SheetNames, ['حضور و غیاب روزانه', 'خلاصه ماهانه']);
  assert.equal(wb.Workbook?.Views?.[0]?.RTL, true);
  const dailyRows = XLSX.utils.sheet_to_json(wb.Sheets['حضور و غیاب روزانه'], { header: 1 }) as unknown[][];
  assert.equal(dailyRows.length, 3); // header + 2 Dec rows
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  assert.ok(buf.byteLength > 1000);
});
