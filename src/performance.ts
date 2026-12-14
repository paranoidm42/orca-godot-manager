import type { FpsSample } from './protocol'

export const FPS_HISTORY_LIMIT = 60
export const FPS_SAMPLE_INTERVAL_MS = 5000
export const FPS_TARGET = 60

export interface FpsSummary {
  current: number
  minimum: number
  average: number
  belowTarget: number
  windowMs: number
}

export function isGodotPerfLine(line: string): boolean {
  return /\bPERF\s+fps\s*=/i.test(line)
}

export function parseGodotPerfFps(line: string): number | null {
  const match = line.match(/\bPERF\s+fps\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/i)
  if (!match) return null
  const fps = Number(match[1])
  return Number.isFinite(fps) && fps >= 0 ? fps : null
}

export function appendFpsSample(samples: readonly FpsSample[], sample: FpsSample): FpsSample[] {
  return [...samples, sample].slice(-FPS_HISTORY_LIMIT)
}

export function shouldSampleFps(at: number, lastSampleAt: number | null): boolean {
  return lastSampleAt === null || at - lastSampleAt >= FPS_SAMPLE_INTERVAL_MS
}

export function summarizeFpsSamples(samples: readonly FpsSample[]): FpsSummary | null {
  const recent = samples.slice(-FPS_HISTORY_LIMIT)
  if (recent.length === 0) return null
  const values = recent.map((sample) => sample.fps)
  return {
    current: values[values.length - 1],
    minimum: Math.min(...values),
    average: values.reduce((total, value) => total + value, 0) / values.length,
    belowTarget: values.filter((value) => value < FPS_TARGET).length,
    windowMs: recent[recent.length - 1].at - recent[0].at
  }
}

function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remaining = seconds % 60
  return remaining === 0 ? `${minutes}m` : `${minutes}m${remaining}s`
}

export const FPS_CHART_HEIGHT = 80

export interface FpsChartBar {
  fps: number | null   // null = empty slot (no sample yet)
  upper: number        // px of the bar drawn above the 60 FPS target line
  lower: number        // px of the bar drawn below the target line
  below: boolean       // fps < FPS_TARGET
}

export interface FpsChart {
  maximum: number      // y-axis top value
  upperHeight: number  // px of the zone above target line
  lowerHeight: number  // px of the zone below target line
  bars: FpsChartBar[]  // always exactly FPS_HISTORY_LIMIT slots, oldest first, samples right-aligned
  ticks: string[]      // time axis labels, oldest to newest, last is 'now'
}

export function buildFpsChart(samples: readonly FpsSample[], height = FPS_CHART_HEIGHT): FpsChart | null {
  const recent = samples.slice(-FPS_HISTORY_LIMIT)
  if (recent.length === 0) return null
  const maximum = Math.max(FPS_TARGET * 2, Math.ceil(Math.max(...recent.map((sample) => sample.fps)) / 30) * 30)
  const upperHeight = Math.round(height * (maximum - FPS_TARGET) / maximum)
  const lowerHeight = height - upperHeight
  const empty = FPS_HISTORY_LIMIT - recent.length
  const bars: FpsChartBar[] = Array.from({ length: empty }, () => ({ fps: null, upper: 0, lower: 0, below: false }))
  for (const sample of recent) {
    const fps = sample.fps
    const lower = fps <= 0 ? 0 : Math.max(2, Math.round(lowerHeight * Math.min(fps, FPS_TARGET) / FPS_TARGET))
    const upper = fps <= FPS_TARGET ? 0 : Math.round(upperHeight * Math.min(fps - FPS_TARGET, maximum - FPS_TARGET) / (maximum - FPS_TARGET))
    bars.push({ fps, upper, lower, below: fps < FPS_TARGET })
  }
  const latestAt = recent[recent.length - 1].at
  const timeOf = (index: number) => index >= empty ? recent[index - empty].at : recent[0].at - (empty - index) * FPS_SAMPLE_INTERVAL_MS
  const tickSlots = Array.from({ length: 5 }, (_unused, k) => Math.round(k * (FPS_HISTORY_LIMIT - 1) / 4))
  const ticks = tickSlots.map((slot) => slot === FPS_HISTORY_LIMIT - 1 ? 'now' : `-${formatElapsed(latestAt - timeOf(slot))}`)
  return { maximum, upperHeight, lowerHeight, bars, ticks }
}
