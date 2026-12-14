import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  discoverProject,
  ensureBackupRoot,
  inspectSaves,
  loadProjectConfig,
  readOverride,
  saveProjectOverride,
  snapshotCtxFor,
} from './projectService'
import { BACKUP_DIR_NAME, createSnapshot } from './saveSnapshotManager'
import { OVERRIDE_FILE_NAME } from './configResolver'

const originalAppdata = process.env.GAME_OPS_APPDATA_OVERRIDE
const tempDirs: string[] = []

after(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore cleanup failures
    }
  }

  if (originalAppdata === undefined) {
    delete process.env.GAME_OPS_APPDATA_OVERRIDE
  } else {
    process.env.GAME_OPS_APPDATA_OVERRIDE = originalAppdata
  }
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function projectGodot(name: string): string {
  return `[application]\n\nconfig/name="${name}"\n`
}

const EXPORT_PRESETS_OK = `[preset.0]

name="Android Release"
platform="Android"
package/unique_name="com.example.game"
export_path=""

[preset.0.options]

package/unique_name="com.example.game"

[preset.1]

name="Web Release"
platform="Web"
export_path="build/web/index.html"

[preset.1.options]

html/export_icon=true
`

const ANDROID_ONLY_PRESET = `[preset.0]

name="Android Release"
platform="Android"
package/unique_name="com.example.game"
export_path=""

[preset.0.options]

package/unique_name="com.example.game"
`

function webPreset(exportPath: string): string {
  return `[preset.0]

name="Web Release"
platform="Web"
export_path="${exportPath}"

[preset.0.options]

html/export_icon=true
`
}

function makeProject(
  t: any,
  options: { project?: boolean; presets?: string | null } = {}
): { root: string; appdata: string } {
  const root = tempDir('gb-test-')
  const appdata = tempDir('gb-appdata-')

  process.env.GAME_OPS_APPDATA_OVERRIDE = appdata
  t.after(() => {
    if (originalAppdata === undefined) {
      delete process.env.GAME_OPS_APPDATA_OVERRIDE
    } else {
      process.env.GAME_OPS_APPDATA_OVERRIDE = originalAppdata
    }
  })

  if (options.project !== false) {
    writeFileSync(join(root, 'project.godot'), projectGodot('Example Game'), 'utf8')
  }

  if (options.presets !== undefined && options.presets !== null) {
    writeFileSync(join(root, 'export_presets.cfg'), options.presets, 'utf8')
  }

  return { root, appdata }
}

test('discoverProject reads project name and Android and Web presets', (t) => {
  const { root } = makeProject(t, { presets: EXPORT_PRESETS_OK })

  const discovery = discoverProject(root)

  assert.equal(discovery.info?.name, 'Example Game')
  assert.equal(discovery.discovered.appName, 'Example Game')
  assert.equal(discovery.discovered.androidPreset, 'Android Release')
  assert.equal(discovery.discovered.androidPackage, 'com.example.game')
  assert.equal(discovery.discovered.webPreset, 'Web Release')
  assert.equal(discovery.discovered.webOutputDir, 'build/web')
  assert.equal(discovery.presets.length, 2)
})

test('discoverProject without export_presets.cfg discovers only appName', (t) => {
  const { root } = makeProject(t)

  const discovery = discoverProject(root)

  assert.equal(discovery.info?.name, 'Example Game')
  assert.equal(discovery.discovered.appName, 'Example Game')
  assert.equal('androidPreset' in discovery.discovered, false)
  assert.equal('androidPackage' in discovery.discovered, false)
  assert.equal('webPreset' in discovery.discovered, false)
  assert.equal('webOutputDir' in discovery.discovered, false)
  assert.deepEqual(discovery.presets, [])
})

test('discoverProject without project.godot returns null info', (t) => {
  const { root } = makeProject(t, { project: false })

  const discovery = discoverProject(root)

  assert.equal(discovery.info, null)
  assert.deepEqual(discovery.discovered, {})
  assert.deepEqual(discovery.presets, [])
})

test('discoverProject rejects Web export paths outside the project', (t) => {
  for (const exportPath of ['../x/index.html', '/x/index.html']) {
    const { root } = makeProject(t, { presets: webPreset(exportPath) })

    const discovery = discoverProject(root)

    assert.equal(discovery.discovered.webPreset, 'Web Release')
    assert.equal('webOutputDir' in discovery.discovered, false)
  }
})

test('loadProjectConfig applies legacy, discovered, and override precedence with sources', (t) => {
  const { root } = makeProject(t, { presets: ANDROID_ONLY_PRESET })

  const saved = saveProjectOverride(root, {
    appName: 'Override Game',
    webPreset: 'Override Web',
  })
  assert.equal(saved.ok, true)

  const config = loadProjectConfig(root, {
    appName: 'Legacy Game',
    androidPreset: 'Legacy Android',
    androidPackage: 'legacy.pkg',
    webPreset: 'Legacy Web',
    webOutputDir: 'legacy/out',
  })

  assert.equal(config.values.appName, 'Override Game')
  assert.equal(config.sources.appName, 'override')

  assert.equal(config.values.androidPreset, 'Android Release')
  assert.equal(config.sources.androidPreset, 'auto')

  assert.equal(config.values.androidPackage, 'com.example.game')
  assert.equal(config.sources.androidPackage, 'auto')

  assert.equal(config.values.webPreset, 'Override Web')
  assert.equal(config.sources.webPreset, 'override')

  assert.equal(config.values.webOutputDir, 'legacy/out')
  assert.equal(config.sources.webOutputDir, 'legacy')
})

test('readOverride returns empty values when the override file is missing', (t) => {
  const { root } = makeProject(t)

  const result = readOverride(root)

  assert.deepEqual(result.override, {})
  assert.equal(result.error, '')
})

test('saveProjectOverride writes the override file', (t) => {
  const { root } = makeProject(t)

  const result = saveProjectOverride(root, {
    appName: 'Saved Name',
    webOutputDir: 'custom/out',
  })

  assert.equal(result.ok, true)
  assert.equal(existsSync(join(root, OVERRIDE_FILE_NAME)), true)

  const read = readOverride(root)
  assert.equal(read.error, '')
  assert.equal(read.override.appName, 'Saved Name')
  assert.equal(read.override.webOutputDir, 'custom/out')
})

test('saveProjectOverride removes a key when the value is blank', (t) => {
  const { root } = makeProject(t)

  assert.equal(
    saveProjectOverride(root, {
      appName: 'Initial Name',
      androidPreset: 'Initial Android',
    }).ok,
    true
  )

  assert.equal(
    saveProjectOverride(root, {
      appName: '   ',
    }).ok,
    true
  )

  const read = readOverride(root)
  assert.equal('appName' in read.override, false)
  assert.equal(read.override.androidPreset, 'Initial Android')
})

test('saveProjectOverride refuses unsafe Web output directories', (t) => {
  const { root } = makeProject(t)
  const overridePath = join(root, OVERRIDE_FILE_NAME)

  assert.equal(saveProjectOverride(root, { appName: 'Stable Name' }).ok, true)
  const before = readFileSync(overridePath, 'utf8')

  const parentResult = saveProjectOverride(root, { webOutputDir: '../x' })
  assert.equal(parentResult.ok, false)
  assert.equal(readFileSync(overridePath, 'utf8'), before)

  const absoluteResult = saveProjectOverride(root, { webOutputDir: '/x' })
  assert.equal(absoluteResult.ok, false)
  assert.equal(readFileSync(overridePath, 'utf8'), before)
})

test('saveProjectOverride refuses a corrupted existing override file and leaves it untouched', (t) => {
  const { root } = makeProject(t)
  const overridePath = join(root, OVERRIDE_FILE_NAME)
  const corrupted = 'not valid override data {{{'

  writeFileSync(overridePath, corrupted, 'utf8')

  const result = saveProjectOverride(root, { appName: 'New Name' })

  assert.equal(result.ok, false)
  assert.equal(readFileSync(overridePath, 'utf8'), corrupted)
})

test('saveProjectOverride leaves absent keys unchanged', (t) => {
  const { root } = makeProject(t)

  assert.equal(
    saveProjectOverride(root, {
      appName: 'First Name',
      androidPreset: 'First Android',
    }).ok,
    true
  )

  assert.equal(
    saveProjectOverride(root, {
      androidPackage: 'first.package',
    }).ok,
    true
  )

  const read = readOverride(root)
  assert.equal(read.override.appName, 'First Name')
  assert.equal(read.override.androidPreset, 'First Android')
  assert.equal(read.override.androidPackage, 'first.package')
})

test('inspectSaves lists user files and snapshots while excluding logs', (t) => {
  const { root, appdata } = makeProject(t)

  const userDir = join(appdata, 'Godot', 'app_userdata', 'Example Game')
  mkdirSync(userDir, { recursive: true })
  writeFileSync(join(userDir, 'save1.cfg'), 'save data', 'utf8')

  const logsDir = join(userDir, 'logs')
  mkdirSync(logsDir, { recursive: true })
  writeFileSync(join(logsDir, 'x.log'), 'log data', 'utf8')

  ensureBackupRoot(root)

  const ctxResult = snapshotCtxFor(root)
  assert.notEqual(ctxResult.ctx, null)

  const snapshot = createSnapshot(ctxResult.ctx!, {
    name: 'Snapshot One',
    kind: 'named',
    now: 1700000000000,
  })
  assert.equal(snapshot.error, '')
  assert.notEqual(snapshot.manifest, null)

  const saves = inspectSaves(root, 'idle')

  assert.equal(saves.error, '')
  assert.equal(saves.userDir, userDir)
  assert.deepEqual(saves.files.map((file) => file.rel), ['save1.cfg'])
  assert.equal(saves.snapshots.length, 1)
  assert.equal(saves.snapshots[0].name, 'Snapshot One')
  assert.equal(saves.snapshots[0].fileCount, 1)
})

test('ensureBackupRoot creates the backup folder and gitignore', (t) => {
  const { root } = makeProject(t)

  ensureBackupRoot(root)

  const backupRoot = join(root, BACKUP_DIR_NAME)
  const gitignorePath = join(backupRoot, '.gitignore')

  assert.equal(existsSync(backupRoot), true)
  assert.equal(existsSync(gitignorePath), true)
  assert.equal(readFileSync(gitignorePath, 'utf8').trim(), '*')
})
