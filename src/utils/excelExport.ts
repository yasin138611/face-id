import * as XLSX from 'xlsx';
import type { PersonRecord, RecognitionLogEntry } from '../types/face';
import { formatPersianDate, formatPersianTime } from './faceMath';
import { ANGLE_LABEL_MAP, computeAngleCoverage } from './facePose';

interface PersonSummaryRow {
  personName: string;
  personRole: string;
  detections: number;
  avgConfidence: number;
  maxConfidence: number;
  lastSeenIso: string;
  sampleCount: number;
  angleCoverageText: string;
}

/**
 * Aggregates recognition logs per person (or unknown) for a clean summary sheet.
 */
export function summarizeLogsByPerson(
  logs: readonly RecognitionLogEntry[],
  people: readonly PersonRecord[],
): PersonSummaryRow[] {
  const peopleById = new Map<string, PersonRecord>();
  for (const p of people) {
    peopleById.set(p.id, p);
  }

  const buckets = new Map<
    string,
    {
      personId: string | null;
      personName: string;
      personRole: string;
      detections: number;
      confidenceSum: number;
      confidenceCount: number;
      maxConfidence: number;
      lastSeenIso: string;
    }
  >();

  for (const entry of logs) {
    const key = entry.matched && entry.personId ? entry.personId : `unknown:${entry.personName}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        personId: entry.personId,
        personName: entry.personName,
        personRole: entry.personRole,
        detections: 1,
        confidenceSum: entry.confidence > 0 ? entry.confidence : 0,
        confidenceCount: entry.confidence > 0 ? 1 : 0,
        maxConfidence: entry.confidence > 0 ? entry.confidence : 0,
        lastSeenIso: entry.timestamp,
      });
    } else {
      existing.detections += 1;
      if (entry.confidence > 0) {
        existing.confidenceSum += entry.confidence;
        existing.confidenceCount += 1;
        if (entry.confidence > existing.maxConfidence) {
          existing.maxConfidence = entry.confidence;
        }
      }
      if (Date.parse(entry.timestamp) > Date.parse(existing.lastSeenIso)) {
        existing.lastSeenIso = entry.timestamp;
      }
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.detections - a.detections)
    .map((bucket) => {
      const profile = bucket.personId ? peopleById.get(bucket.personId) : undefined;
      const coverage = profile ? computeAngleCoverage(profile.samples) : null;
      return {
        personName: bucket.personName,
        personRole: bucket.personRole || profile?.role || '-',
        detections: bucket.detections,
        avgConfidence:
          bucket.confidenceCount > 0
            ? Math.round(bucket.confidenceSum / bucket.confidenceCount)
            : 0,
        maxConfidence: bucket.maxConfidence,
        lastSeenIso: bucket.lastSeenIso,
        sampleCount: profile ? profile.samples.length : 0,
        angleCoverageText: coverage ? `${coverage.coveredCount} از ${coverage.totalTargets}` : '-',
      };
    });
}

function autoFitCols(rows: (string | number)[][], minWidths: number[] = []): XLSX.ColInfo[] {
  if (rows.length === 0) return [];
  const colCount = rows[0].length;
  const cols: XLSX.ColInfo[] = [];

  for (let c = 0; c < colCount; c += 1) {
    let maxLen = minWidths[c] ?? 10;
    for (let r = 0; r < rows.length; r += 1) {
      const cell = rows[r][c];
      const text = cell === undefined || cell === null ? '' : String(cell);
      // Persian glyphs visually occupy slightly more horizontal room than narrow Latin letters
      const weighted = Math.ceil(text.length * 1.18) + 4;
      if (weighted > maxLen) {
        maxLen = Math.min(44, weighted);
      }
    }
    cols.push({ wch: maxLen });
  }
  return cols;
}

function finalizeSheet(
  rows: (string | number)[][],
  minWidths: number[],
  enableFilter = true,
): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = autoFitCols(rows, minWidths);
  if (enableFilter && rows.length > 0) {
    const lastCol = XLSX.utils.encode_col(rows[0].length - 1);
    const lastRow = rows.length;
    ws['!autofilter'] = { ref: `A1:${lastCol}${lastRow}` };
  }
  return ws;
}

function createRtlWorkbook(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  return wb;
}

/**
 * Builds an organized 3-sheet RTL Excel workbook containing:
 * 1) تاریخچه شناسایی — detailed recognition events
 * 2) خلاصه افراد — aggregated counts, average/max similarity, last seen
 * 3) بانک افراد — registered profiles and angle coverage
 */
export function buildReportWorkbook(
  logs: readonly RecognitionLogEntry[],
  people: readonly PersonRecord[],
): XLSX.WorkBook {
  const wb = createRtlWorkbook();

  // Sheet 1: Detailed recognition history
  const historyRows: (string | number)[][] = [
    ['ردیف', 'تاریخ', 'ساعت', 'نتیجه', 'نام فرد', 'سمت / نسبت', 'درصد شباهت (%)', 'فاصله برداری', 'منبع'],
    ...logs.map((entry, idx) => [
      idx + 1,
      formatPersianDate(entry.timestamp),
      formatPersianTime(entry.timestamp),
      entry.matched ? 'شناسایی‌شده' : 'ناشناس',
      entry.personName,
      entry.personRole || '-',
      entry.confidence > 0 ? entry.confidence : 0,
      Number(entry.distance.toFixed(3)),
      entry.source === 'webcam' ? 'وبکم' : 'تصویر',
    ]),
  ];
  const historySheet = finalizeSheet(historyRows, [8, 16, 13, 15, 20, 18, 16, 15, 11]);
  XLSX.utils.book_append_sheet(wb, historySheet, 'تاریخچه شناسایی');

  // Sheet 2: Summary per person
  const summaryData = summarizeLogsByPerson(logs, people);
  const summaryRows: (string | number)[][] = [
    [
      'ردیف',
      'نام فرد',
      'سمت / نسبت',
      'تعداد مشاهده',
      'میانگین شباهت (%)',
      'بیشترین شباهت (%)',
      'آخرین مشاهده',
      'تعداد نمونه چهره',
      'پوشش زوایا',
    ],
    ...summaryData.map((row, idx) => [
      idx + 1,
      row.personName,
      row.personRole,
      row.detections,
      row.avgConfidence,
      row.maxConfidence,
      `${formatPersianDate(row.lastSeenIso)} - ${formatPersianTime(row.lastSeenIso)}`,
      row.sampleCount,
      row.angleCoverageText,
    ]),
  ];
  const summarySheet = finalizeSheet(summaryRows, [8, 20, 18, 14, 18, 18, 26, 16, 14]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'خلاصه افراد');

  // Sheet 3: Registered people bank
  const peopleRows: (string | number)[][] = [
    [
      'ردیف',
      'نام فرد',
      'سمت / نسبت',
      'تعداد نمونه',
      'پوشش زوایا',
      'زوایای ثبت‌شده',
      'تاریخ ثبت',
      'آخرین ویرایش',
      'توضیحات',
    ],
    ...people.map((person, idx) => {
      const coverage = computeAngleCoverage(person.samples);
      const anglesText = coverage.coveredAngles.map((a) => ANGLE_LABEL_MAP[a]).join('، ') || '-';
      return [
        idx + 1,
        person.name,
        person.role || '-',
        person.samples.length,
        `${coverage.coveredCount} از ${coverage.totalTargets}`,
        anglesText,
        formatPersianDate(person.createdAt),
        formatPersianDate(person.updatedAt),
        person.notes || '-',
      ];
    }),
  ];
  const peopleSheet = finalizeSheet(peopleRows, [8, 20, 18, 13, 14, 24, 15, 15, 24]);
  XLSX.utils.book_append_sheet(wb, peopleSheet, 'بانک افراد');

  return wb;
}

/**
 * Triggers a browser download of the neat 3-sheet Excel report (.xlsx).
 */
export function downloadExcelReport(
  logs: readonly RecognitionLogEntry[],
  people: readonly PersonRecord[],
  filenamePrefix = 'chehrehnegar-report',
): void {
  const wb = buildReportWorkbook(logs, people);
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${filenamePrefix}-${dateStamp}.xlsx`, { compression: true });
}

/**
 * Builds a single-sheet Excel workbook strictly for the People Bank export.
 */
export function buildPeopleWorkbook(people: readonly PersonRecord[]): XLSX.WorkBook {
  const wb = createRtlWorkbook();
  const rows: (string | number)[][] = [
    [
      'ردیف',
      'نام فرد',
      'سمت / نسبت',
      'تعداد نمونه',
      'پوشش زوایا',
      'وضعیت کیفیت',
      'زوایای ثبت‌شده',
      'تاریخ ثبت',
      'توضیحات',
    ],
    ...people.map((person, idx) => {
      const coverage = computeAngleCoverage(person.samples);
      const anglesText = coverage.coveredAngles.map((a) => ANGLE_LABEL_MAP[a]).join('، ') || '-';
      return [
        idx + 1,
        person.name,
        person.role || '-',
        person.samples.length,
        `${coverage.coveredCount} از ${coverage.totalTargets}`,
        coverage.qualityLabel,
        anglesText,
        formatPersianDate(person.createdAt),
        person.notes || '-',
      ];
    }),
  ];
  const ws = finalizeSheet(rows, [8, 20, 18, 13, 14, 22, 24, 15, 24]);
  XLSX.utils.book_append_sheet(wb, ws, 'بانک افراد');
  return wb;
}

export function downloadPeopleExcel(people: readonly PersonRecord[]): void {
  const wb = buildPeopleWorkbook(people);
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `chehrehnegar-people-${dateStamp}.xlsx`, { compression: true });
}
