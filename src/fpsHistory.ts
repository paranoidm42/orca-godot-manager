import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface FpsRun {
  id: string;
  label: string;
  endedAt: number;
  average: number;
  minimum: number;
  samples: number;
}

export const FPS_RUN_LIMIT = 10;

export function summarizeRun(
  id: string,
  label: string,
  samples: ReadonlyArray<{ fps: number; at: number }>,
  endedAt: number,
): FpsRun | null {
  if (samples.length < 3) {
    return null;
  }

  let sum = 0;
  let minimum = Number.POSITIVE_INFINITY;

  for (const sample of samples) {
    sum += sample.fps;
    if (sample.fps < minimum) {
      minimum = sample.fps;
    }
  }

  return {
    id,
    label,
    endedAt,
    average: sum / samples.length,
    minimum,
    samples: samples.length,
  };
}

export function addRun(runs: readonly FpsRun[], run: FpsRun): FpsRun[] {
  const appended = [...runs, run];
  const kept: FpsRun[] = [];
  let sameIdCount = 0;

  for (let index = appended.length - 1; index >= 0; index -= 1) {
    const candidate = appended[index]!;

    if (candidate.id === run.id) {
      if (sameIdCount < FPS_RUN_LIMIT) {
        kept.push(candidate);
        sameIdCount += 1;
      }
    } else {
      kept.push(candidate);
    }
  }

  kept.reverse();
  return kept;
}

export function compareRun(
  previous: readonly FpsRun[],
  run: FpsRun,
): { message: string; regression: boolean } {
  const matchingRuns = previous.filter((entry) => entry.id === run.id);
  const baselineRuns = matchingRuns.slice(-5);
  const averageText = run.average.toFixed(1);
  const minimumText = run.minimum.toFixed(1);

  if (baselineRuns.length === 0) {
    return {
      regression: false,
      message: `FPS run recorded: avg ${averageText}, min ${minimumText} (no earlier runs to compare).`,
    };
  }

  const baselineTotal = baselineRuns.reduce((total, entry) => total + entry.average, 0);
  const baseline = baselineTotal / baselineRuns.length;
  const change = (run.average - baseline) / baseline;
  const regression = change < -0.10;
  const baselineText = baseline.toFixed(1);
  const runCount = baselineRuns.length;

  if (regression) {
    const percent = Math.round(Math.abs(change) * 100);
    return {
      regression,
      message: `FPS regression: average ${averageText} vs ${baselineText} over the last ${runCount} runs (-${percent}%). Minimum ${minimumText}.`,
    };
  }

  return {
    regression,
    message: `FPS run recorded: avg ${averageText}, min ${minimumText} (vs ${baselineText} over the last ${runCount} runs).`,
  };
}

export function loadRuns(file: string): FpsRun[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));

    if (!Array.isArray(parsed)) {
      return [];
    }

    const runs: FpsRun[] = [];

    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }

      const record = entry as Record<string, unknown>;
      const { id, label, endedAt, average, minimum, samples } = record;

      if (
        typeof id === 'string' &&
        typeof label === 'string' &&
        typeof endedAt === 'number' &&
        Number.isFinite(endedAt) &&
        typeof average === 'number' &&
        Number.isFinite(average) &&
        typeof minimum === 'number' &&
        Number.isFinite(minimum) &&
        typeof samples === 'number' &&
        Number.isFinite(samples)
      ) {
        runs.push({ id, label, endedAt, average, minimum, samples });
      }
    }

    return runs;
  } catch {
    return [];
  }
}

export function saveRuns(file: string, runs: readonly FpsRun[]): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(runs));
}
