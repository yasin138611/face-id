import test from 'node:test';
import assert from 'node:assert/strict';
import {
  averageDescriptors,
  computeContainedRect,
  createDatabaseExport,
  distanceToConfidence,
  euclideanDistance,
  logsToCsv,
  matchFaceDescriptor,
  parseImportedDatabase,
  projectFaceBox,
  shouldLogRecognition,
  UNKNOWN_PERSON_LABEL,
  validatePersonForm,
  DESCRIPTOR_LENGTH,
} from './faceMath';
import type { PersonRecord, RecognitionLogEntry } from '../types/face';

function makeDescriptor(seed: number, length = DESCRIPTOR_LENGTH): number[] {
  return Array.from({ length }, (_, idx) => (idx === 0 ? seed : 0));
}

function makePerson(id: string, name: string, seeds: number[], role = ''): PersonRecord {
  const now = '2026-12-23T08:00:00.000Z';
  return {
    id,
    name,
    role,
    notes: '',
    samples: seeds.map((seed, i) => ({
      id: `${id}_s${i}`,
      descriptor: makeDescriptor(seed),
      thumbnail: '',
      createdAt: now,
      detectionScore: 0.95,
    })),
    createdAt: now,
    updatedAt: now,
  };
}

test('euclideanDistance computes exact distance and guards mismatched lengths', () => {
  assert.equal(euclideanDistance([0, 0], [3, 4]), 5);
  assert.equal(euclideanDistance([1, 2, 3], [1, 2, 3]), 0);
  assert.equal(euclideanDistance([1, 2], [1]), Number.POSITIVE_INFINITY);
  assert.equal(euclideanDistance([], []), Number.POSITIVE_INFINITY);
});

test('averageDescriptors computes element-wise mean', () => {
  const mean = averageDescriptors([
    [1, 2, 3],
    [3, 4, 5],
  ]);
  assert.deepEqual(mean, [2, 3, 4]);
  assert.deepEqual(averageDescriptors([]), []);
});

test('distanceToConfidence maps identical to 100 and distant to 0', () => {
  assert.equal(distanceToConfidence(0, 0.5), 100);
  assert.equal(distanceToConfidence(2.5, 0.5), 0);
  const mid = distanceToConfidence(0.4, 0.52);
  assert.ok(mid > 50 && mid < 85, `Expected confidence in 50..85, got ${mid}`);
});

test('matchFaceDescriptor identifies matching person and rejects unknown faces', () => {
  const people = [
    makePerson('p1', 'سارا احمدی', [0.1, 0.14], 'طراح'),
    makePerson('p2', 'علی رضایی', [0.9, 0.95], 'مهندس'),
  ];

  const matchSara = matchFaceDescriptor(makeDescriptor(0.18), people, 0.52);
  assert.equal(matchSara.matched, true);
  assert.equal(matchSara.personId, 'p1');
  assert.equal(matchSara.personName, 'سارا احمدی');
  assert.equal(matchSara.personRole, 'طراح');
  assert.ok(matchSara.distance <= 0.52);

  const strictReject = matchFaceDescriptor(makeDescriptor(0.5), people, 0.25);
  assert.equal(strictReject.matched, false);
  assert.equal(strictReject.personId, null);
  assert.equal(strictReject.personName, UNKNOWN_PERSON_LABEL);

  const emptyDb = matchFaceDescriptor(makeDescriptor(0.1), [], 0.52);
  assert.equal(emptyDb.matched, false);
  assert.equal(emptyDb.confidence, 0);
});

test('computeContainedRect and projectFaceBox handle aspect ratios and mirroring', () => {
  // Wide 16:9 image inside square 400x400 container
  const rect = computeContainedRect(1600, 900, 400, 400);
  assert.equal(rect.drawWidth, 400);
  assert.equal(rect.drawHeight, 225);
  assert.equal(rect.offsetX, 0);
  assert.equal(rect.offsetY, 87.5);

  const box = { x: 100, y: 100, width: 200, height: 200 };
  const normal = projectFaceBox(box, rect, false);
  assert.equal(normal.x, 25);
  assert.equal(normal.width, 50);

  const mirrored = projectFaceBox(box, rect, true);
  assert.equal(mirrored.x, 400 - 25 - 50);
  assert.equal(mirrored.y, normal.y);
});

test('shouldLogRecognition enforces cooldown per identity', () => {
  const baseMs = Date.parse('2026-12-23T08:00:00.000Z');
  const logs: RecognitionLogEntry[] = [
    {
      id: 'l1',
      timestamp: new Date(baseMs).toISOString(),
      source: 'webcam',
      matched: true,
      personId: 'p1',
      personName: 'سارا احمدی',
      personRole: '',
      confidence: 88,
      distance: 0.21,
      thumbnail: '',
    },
  ];

  assert.equal(shouldLogRecognition(logs, 'p1', 'سارا احمدی', baseMs + 3000, 10000), false);
  assert.equal(shouldLogRecognition(logs, 'p1', 'سارا احمدی', baseMs + 15000, 10000), true);
  assert.equal(shouldLogRecognition(logs, 'p2', 'علی رضایی', baseMs + 1000, 10000), true);
});

test('validatePersonForm enforces required name and at least one sample', () => {
  assert.equal(validatePersonForm('', 0).valid, false);
  assert.ok(validatePersonForm('', 1).nameError);
  assert.ok(validatePersonForm('ا', 1).nameError);
  assert.ok(validatePersonForm('علی', 0).sampleError);
  assert.equal(validatePersonForm('علی رضایی', 2).valid, true);
});

test('database export and import round-trips valid people and rejects malformed payloads', () => {
  const people = [makePerson('p1', 'سارا احمدی', [0.25], 'همکار')];
  const exported = JSON.stringify(createDatabaseExport(people));
  const imported = parseImportedDatabase(exported);
  assert.equal(imported.ok, true);
  assert.equal(imported.people.length, 1);
  assert.equal(imported.people[0].name, 'سارا احمدی');
  assert.equal(imported.people[0].samples[0].descriptor.length, DESCRIPTOR_LENGTH);

  assert.equal(parseImportedDatabase('not-json').ok, false);
  assert.equal(parseImportedDatabase('{"people":[]}').ok, false);
  assert.equal(
    parseImportedDatabase('{"people":[{"id":"x","name":"bad","samples":[{"id":"s","descriptor":[1,2]}]}]}').ok,
    false,
  );
});

test('logsToCsv outputs UTF-8 BOM and properly escaped rows', () => {
  const csv = logsToCsv([
    {
      id: 'l1',
      timestamp: '2026-12-23T08:00:00.000Z',
      source: 'image',
      matched: true,
      personId: 'p1',
      personName: 'سارا "تست"',
      personRole: 'طراح',
      confidence: 91,
      distance: 0.192,
      thumbnail: '',
    },
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('""تست""'));
  assert.ok(csv.includes('تصویر'));
  assert.ok(csv.includes('0.192'));
});
