import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FPS_RUN_LIMIT,
  addRun,
  compareRun,
  loadRuns,
  saveRuns,
  summarizeRun,
  type FpsRun,
} from './fpsHistory';

function makeRun(overrides: Partial<FpsRun> = {}): FpsRun {
  return {
    id: 'run',
    label: 'Run',
    endedAt: 1,
    average: 60,
    minimum: 50,
    samples: 3,
    ...overrides,
  };
}

test('summarizeRun returns null for fewer than three samples', () => {
  assert.equal(
    summarizeRun(
      'run',
      'Run',
      [
        { fps: 60, at: 1 },
        { fps: 55, at: 2 },
      ],
      123,
    ),
    null,
  );
});

test('summarizeRun computes the correct average and minimum', () => {
  const result = summarizeRun(
    'run',
    'Run',
    [
      { fps: 60, at: 1 },
      { fps: 45, at: 2 },
      { fps: 75, at: 3 },
      { fps: 30, at: 4 },
    ],
    123,
  );

  assert.deepEqual(result, {
    id: 'run',
    label: 'Run',
    endedAt: 123,
    average: 52.5,
    minimum: 30,
    samples: 4,
  });
});

test('addRun keeps only the last FPS_RUN_LIMIT runs for an id and preserves other ids', () => {
  const sameIdRuns = Array.from({ length: FPS_RUN_LIMIT + 1 }, (_, index) =>
    makeRun({ id: 'same', endedAt: index + 1, average: 60 - index }),
  );
  const otherRuns = [
    makeRun({ id: 'other', endedAt: 100 }),
    makeRun({ id: 'other', endedAt: 101 }),
  ];
  const newRun = makeRun({ id: 'same', endedAt: FPS_RUN_LIMIT + 2, average: 42 });

  const result = addRun([...sameIdRuns, ...otherRuns], newRun);
  const same = result.filter((run) => run.id === 'same');
  const other = result.filter((run) => run.id === 'other');

  assert.equal(same.length, FPS_RUN_LIMIT);
  assert.equal(other.length, 2);
  assert.deepEqual(
    same.map((run) => run.endedAt),
    Array.from({ length: FPS_RUN_LIMIT }, (_, index) => index + 3),
  );
  assert.equal(result[result.length - 1]?.endedAt, FPS_RUN_LIMIT + 2);
  assert.deepEqual(other, otherRuns);
});

test('compareRun reports no baseline when there are no earlier runs for the id', () => {
  const result = compareRun([], makeRun({ id: 'new', average: 60, minimum: 50 }));

  assert.equal(result.regression, false);
  assert.match(result.message, /no earlier runs to compare/i);
});

test('compareRun flags a regression when the average drops by more than ten percent', () => {
  const previous = [makeRun({ id: 'run', average: 100 })];
  const result = compareRun(previous, makeRun({ id: 'run', average: 89, minimum: 80 }));

  assert.equal(result.regression, true);
  assert.match(result.message, /regression/i);
});

test('compareRun does not flag a regression for a drop of ten percent or less', () => {
  const previous = [makeRun({ id: 'run', average: 100 })];
  const result = compareRun(previous, makeRun({ id: 'run', average: 90, minimum: 80 }));

  assert.equal(result.regression, false);
});

test('loadRuns returns an empty array when the file is missing', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fps-history-'));

  try {
    const file = join(directory, 'missing.json');
    assert.deepEqual(loadRuns(file), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('saveRuns and loadRuns round-trip runs in a temporary directory', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fps-history-'));

  try {
    const file = join(directory, 'nested', 'runs.json');
    const runs = [
      makeRun({
        id: 'one',
        label: 'First',
        endedAt: 10,
        average: 59.5,
        minimum: 42,
        samples: 20,
      }),
      makeRun({
        id: 'two',
        label: 'Second',
        endedAt: 20,
        average: 61.25,
        minimum: 55,
        samples: 12,
      }),
    ];

    saveRuns(file, runs);
    assert.deepEqual(loadRuns(file), runs);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
