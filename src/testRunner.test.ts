import test from 'node:test'
import assert from 'node:assert/strict'
import { detectTests, testArgs } from './testRunner'

type Entry = {
  name: string
  isDir: boolean
}

function dir(name: string): Entry {
  return { name, isDir: true }
}

function file(name: string): Entry {
  return { name, isDir: false }
}

function norm(path: string): string {
  const replaced = path.replace(/\\/g, '/')
  return replaced.length > 1 ? replaced.replace(/\/+$/, '') : replaced
}

function createFakeFs(dirs: Map<string, Entry[]>, files: Set<string>) {
  const dirMap = new Map<string, Entry[]>()
  for (const [path, entries] of dirs) {
    dirMap.set(norm(path), entries)
  }

  const fileSet = new Set<string>()
  for (const path of files) {
    fileSet.add(norm(path))
  }

  return {
    readText(_path: string): string | null {
      return null
    },
    exists(path: string): boolean {
      return fileSet.has(norm(path))
    },
    listDir(path: string): Entry[] | null {
      const entries = dirMap.get(norm(path))
      return entries === undefined ? null : entries.slice()
    },
  }
}

test('detects gdUnit4', () => {
  const fs = createFakeFs(
    new Map<string, Entry[]>(),
    new Set(['/p/addons/gdUnit4/runtest.gd']),
  )

  const info = detectTests(fs, '/p')

  assert.equal(info.runner, 'gdunit4')
  assert.equal(info.runnerLabel, 'gdUnit4')
  assert.deepEqual(info.suites, [])
})

test('detects GUT', () => {
  const fs = createFakeFs(
    new Map<string, Entry[]>(),
    new Set(['/p/addons/gut/gut_cmdln.gd']),
  )

  const info = detectTests(fs, '/p')

  assert.equal(info.runner, 'gut')
  assert.equal(info.runnerLabel, 'GUT')
  assert.deepEqual(info.suites, [])
})

test('prefers gdUnit4 when both runners are present', () => {
  const fs = createFakeFs(
    new Map<string, Entry[]>(),
    new Set([
      '/p/addons/gdUnit4/runtest.gd',
      '/p/addons/gut/gut_cmdln.gd',
    ]),
  )

  const info = detectTests(fs, '/p')

  assert.equal(info.runner, 'gdunit4')
  assert.equal(info.runnerLabel, 'gdUnit4')
})

test('reports no runner when no known runner is present', () => {
  const fs = createFakeFs(new Map<string, Entry[]>(), new Set<string>())

  const info = detectTests(fs, '/p')

  assert.deepEqual(info, {
    runner: null,
    runnerLabel: 'No test runner detected',
    suites: [],
  })
})

test('builds addon paths for Windows roots with trailing backslashes', () => {
  const base = 'C:\\proj\\game'
  const files = new Set(['C:/proj/game/addons/gdUnit4/runtest.gd'])

  for (const root of [base, base + '\\', base + '\\\\']) {
    const fs = createFakeFs(new Map<string, Entry[]>(), files)
    const info = detectTests(fs, root)

    assert.equal(info.runner, 'gdunit4')
    assert.equal(info.runnerLabel, 'gdUnit4')
    assert.deepEqual(info.suites, [])
  }
})

test('collects suites from tests and test, skips excluded and hidden folders, and sorts them', () => {
  const dirs = new Map<string, Entry[]>([
    [
      '/p/tests',
      [dir('unit'), dir('fixtures'), dir('.hidden'), file('notes.txt')],
    ],
    [
      '/p/tests/unit',
      [dir('sim'), dir('ui'), dir('fixtures'), dir('.hidden')],
    ],
    ['/p/test', [dir('integration')]],
    ['/p/test/integration', []],
  ])

  const fs = createFakeFs(dirs, new Set(['/p/addons/gdUnit4/runtest.gd']))
  const info = detectTests(fs, '/p')

  assert.equal(info.runner, 'gdunit4')

  const ids = info.suites.map((suite) => suite.id)

  assert.ok(ids.includes('tests'))
  assert.ok(ids.includes('tests/unit'))
  assert.ok(ids.includes('tests/unit/sim'))
  assert.ok(ids.includes('tests/unit/ui'))
  assert.ok(ids.includes('test'))
  assert.ok(ids.includes('test/integration'))

  assert.ok(!ids.some((id) => id.includes('fixtures')))
  assert.ok(!ids.some((id) => id.includes('.hidden')))

  assert.deepEqual(ids, [...ids].sort((a, b) => a.localeCompare(b)))
  assert.deepEqual(
    info.suites.find((suite) => suite.id === 'tests'),
    { id: 'tests', label: 'tests (all)' },
  )
  assert.deepEqual(
    info.suites.find((suite) => suite.id === 'test'),
    { id: 'test', label: 'test (all)' },
  )
})

test('returns no suites when tests and test folders are absent', () => {
  const fs = createFakeFs(
    new Map<string, Entry[]>([['/p/source', [dir('unit')]]]),
    new Set(['/p/addons/gut/gut_cmdln.gd']),
  )

  const info = detectTests(fs, '/p')

  assert.equal(info.runner, 'gut')
  assert.deepEqual(info.suites, [])
})

test('caps suites at 40 after sorting', () => {
  const dirs = new Map<string, Entry[]>()
  const topEntries: Entry[] = []
  const allIds = ['tests']

  for (let i = 0; i < 25; i += 1) {
    const two = `suite-${String(i).padStart(2, '0')}`
    const three = `case-${String(i).padStart(2, '0')}`

    topEntries.push(dir(two))
    allIds.push(`tests/${two}`)
    allIds.push(`tests/${two}/${three}`)
    dirs.set(`/p/tests/${two}`, [dir(three)])
  }

  dirs.set('/p/tests', topEntries)

  const fs = createFakeFs(dirs, new Set(['/p/addons/gdUnit4/runtest.gd']))
  const info = detectTests(fs, '/p')

  allIds.sort((a, b) => a.localeCompare(b))

  assert.equal(info.suites.length, 40)
  assert.deepEqual(
    info.suites.map((suite) => suite.id),
    allIds.slice(0, 40),
  )
})

test('builds exact gdUnit4 arguments', () => {
  assert.deepEqual(testArgs('gdunit4', '/p', 'tests/unit/sim'), [
    '--headless',
    '--path',
    '/p',
    '-s',
    'res://addons/gdUnit4/runtest.gd',
    '-a',
    'res://tests/unit/sim',
  ])
})

test('builds exact GUT arguments', () => {
  assert.deepEqual(testArgs('gut', '/p', 'tests/unit/sim'), [
    '--headless',
    '--path',
    '/p',
    '-s',
    'res://addons/gut/gut_cmdln.gd',
    '-gdir=res://tests/unit/sim',
    '-gexit',
  ])
})

test('returns null for unsafe suite ids', () => {
  const unsafeIds = ['../x', '/abs', 'a\\b', '']

  for (const runner of ['gdunit4', 'gut'] as const) {
    for (const id of unsafeIds) {
      assert.equal(testArgs(runner, '/p', id), null)
    }
  }
})
