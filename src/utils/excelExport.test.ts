import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type { PersonRecord, RecognitionLogEntry } from '../types/face';
import {
  buildPeopleWorkbook,
  buildReportWorkbook,
  summarizeLogsByPerson,
} from './excelExport';

const SAMPLE_PEOPLE: PersonRecord[] = [
  {
    id: 'p1',
    name: 'سارا احمدی',
    role: 'طراح محصول',
    notes: 'شیفت صبح',
    samples: [
      { id: 's1', descriptor: [], thumbnail: '', createdAt: '2026-12-20T08:00:00.000Z', detectionScore: 0.96, angle: 'front' },
      { id: 's2', descriptor: [], thumbnail: '', createdAt: '2026-12-20T08:01:00.000Z', detectionScore: 0.94, angle: 'left' },
      { id: 's3', descriptor: [], thumbnail: '', createdAt: '2026-12-20T08:02:00.000Z', detectionScore: 0.95, angle: 'right' },
    ],
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:02:00.000Z',
  },
];

const SAMPLE_LOGS: RecognitionLogEntry[] = [
  {
    id: 'l1',
    timestamp: '2026-12-23T08:00:00.000Z',
    source: 'webcam',
    matched: true,
    personId: 'p1',
    personName: 'سارا احمدی',
    personRole: 'طراح محصول',
    confidence: 80,
    distance: 0.25,
    thumbnail: '',
  },
  {
    id: 'l2',
    timestamp: '2026-12-23T08:15:00.000Z',
    source: 'image',
    matched: true,
    personId: 'p1',
    personName: 'سارا احمدی',
    personRole: 'طراح محصول',
    confidence: 90,
    distance: 0.14,
    thumbnail: '',
  },
  {
    id: 'l3',
    timestamp: '2026-12-23T08:20:00.000Z',
    source: 'webcam',
    matched: false,
    personId: null,
    personName: 'ناشناس',
    personRole: '',
    confidence: 0,
    distance: 0.78,
    thumbnail: '',
  },
];

test('summarizeLogsByPerson computes counts, averages, max similarity, and angle coverage', () => {
  const summary = summarizeLogsByPerson(SAMPLE_LOGS, SAMPLE_PEOPLE);
  assert.equal(summary.length, 2);
  assert.equal(summary[0].personName, 'سارا احمدی');
  assert.equal(summary[0].detections, 2);
  assert.equal(summary[0].avgConfidence, 85);
  assert.equal(summary[0].maxConfidence, 90);
  assert.equal(summary[0].sampleCount, 3);
  assert.equal(summary[0].angleCoverageText, '3 از 5');
  assert.equal(summary[0].lastSeenIso, '2026-12-23T08:15:00.000Z');
  assert.equal(summary[1].personName, 'ناشناس');
  assert.equal(summary[1].detections, 1);
});

test('buildReportWorkbook creates 3 RTL sheets with auto-filters and valid xlsx bytes', () => {
  const wb = buildReportWorkbook(SAMPLE_LOGS, SAMPLE_PEOPLE);
  assert.deepEqual(wb.SheetNames, ['تاریخچه شناسایی', 'خلاصه افراد', 'بانک افراد']);
  assert.equal(wb.Workbook?.Views?.[0]?.RTL, true);

  const historySheet = wb.Sheets['تاریخچه شناسایی'];
  assert.ok(historySheet['!autofilter']);
  assert.ok((historySheet['!cols']?.length ?? 0) === 9);

  // Confirm round-trip write & read works cleanly
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  assert.ok(buf.byteLength > 1000);
  const parsed = XLSX.read(buf, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(parsed.Sheets['تاریخچه شناسایی'], { header: 1 }) as unknown[][];
  assert.equal(rows.length, 4); // header + 3 log rows
  assert.equal(rows[1][4], 'سارا احمدی');
  assert.equal(rows[1][6], 80);
});

test('buildPeopleWorkbook exports RTL people bank sheet cleanly', () => {
  const wb = buildPeopleWorkbook(SAMPLE_PEOPLE);
  assert.deepEqual(wb.SheetNames, ['بانک افراد']);
  assert.equal(wb.Workbook?.Views?.[0]?.RTL, true);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['بانک افراد'], { header: 1 }) as unknown[][];
  assert.equal(rows.length, 2);
  assert.equal(rows[1][1], 'سارا احمدی');
  assert.equal(rows[1][4], '3 از 5');
});
