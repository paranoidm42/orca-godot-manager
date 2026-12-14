import type { FileReader, DirLister } from './ports'
import { isSafeRel } from './pathSafety'

export type TestRunnerId = 'gdunit4' | 'gut'

export interface TestSuite {
  id: string
  label: string
}

export interface TestInfo {
  runner: TestRunnerId | null
  runnerLabel: string
  suites: TestSuite[]
}

const EXCLUDED_SUITE_NAMES = new Set([
  'fixtures',
  'helpers',
  'support',
  'mocks',
  'assets',
])

function absolutePath(root: string, rel: string): string {
  return root.replace(/[\\/]+$/, '') + '/' + rel
}

function isSuiteFolderName(name: string): boolean {
  return !name.startsWith('.') && !EXCLUDED_SUITE_NAMES.has(name)
}

function directSubdirs(fs: DirLister, absoluteDir: string): string[] {
  const entries = fs.listDir(absoluteDir)
  if (entries === null) return []

  return entries
    .filter((entry) => entry.isDir && isSuiteFolderName(entry.name))
    .map((entry) => entry.name)
}

export function detectTests(fs: FileReader & DirLister, root: string): TestInfo {
  let runner: TestRunnerId | null = null
  let runnerLabel = 'No test runner detected'

  if (fs.exists(absolutePath(root, 'addons/gdUnit4/runtest.gd'))) {
    runner = 'gdunit4'
    runnerLabel = 'gdUnit4'
  } else if (fs.exists(absolutePath(root, 'addons/gut/gut_cmdln.gd'))) {
    runner = 'gut'
    runnerLabel = 'GUT'
  }

  if (runner === null) {
    return { runner: null, runnerLabel, suites: [] }
  }

  const suites: TestSuite[] = []

  for (const top of ['tests', 'test']) {
    const topEntries = fs.listDir(absolutePath(root, top))
    if (topEntries === null) continue

    suites.push({ id: top, label: `${top} (all)` })

    const depthTwoNames = topEntries
      .filter((entry) => entry.isDir && isSuiteFolderName(entry.name))
      .map((entry) => entry.name)

    for (const d of depthTwoNames) {
      const depthTwoId = `${top}/${d}`
      suites.push({ id: depthTwoId, label: depthTwoId })

      const depthThreeNames = directSubdirs(fs, absolutePath(root, depthTwoId))

      for (const e of depthThreeNames) {
        const depthThreeId = `${depthTwoId}/${e}`
        suites.push({ id: depthThreeId, label: depthThreeId })
      }
    }
  }

  suites.sort((a, b) => a.id.localeCompare(b.id))

  return {
    runner,
    runnerLabel,
    suites: suites.slice(0, 40),
  }
}

export function testArgs(
  runner: TestRunnerId,
  root: string,
  suiteId: string,
): string[] | null {
  if (!isSafeRel(suiteId)) return null

  if (runner === 'gdunit4') {
    return [
      '--headless',
      '--path',
      root,
      '-s',
      'res://addons/gdUnit4/runtest.gd',
      '-a',
      'res://' + suiteId,
    ]
  }

  return [
    '--headless',
    '--path',
    root,
    '-s',
    'res://addons/gut/gut_cmdln.gd',
    '-gdir=res://' + suiteId,
    '-gexit',
  ]
}
