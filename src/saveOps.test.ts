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

import { createSaveOps } from './saveOps'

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
  return `[application]\nconfig/name="${name}"\n`
}

interface TempProject {
  root: string
  appdata: string
  userDir: string
}

function makeProject(t: any, options: { project?: boolean } = {}): TempProject {
  const root = tempDir('save-ops-root-')
  const appdata = tempDir('save-ops-appdata-')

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

  const userDir = join(appdata, 'Godot', 'app_userdata', 'Example Game')
  return { root, appdata, userDir }
}

function makeSaveProject(t: any): TempProject {
  const project = makeProject(t)

  mkdirSync(project.userDir, { recursive: true })
  writeFileSync(join(project.userDir, 'save1.cfg'), 'save one', 'utf8')
  writeFileSync(join(project.userDir, 'settings.cfg'), 'settings one', 'utf8')

  mkdirSync(join(project.userDir, 'logs'), { recursive: true })
  writeFileSync(join(project.userDir, 'logs', 'x.log'), 'log one', 'utf8')

  return project
}

function makeOps(root: string) {
  const state = { blocker: '', now: 1700000000000 }

  const ops = createSaveOps({
    activeRoot: async () => root,
    blocker: async () => state.blocker,
    now: () => state.now++,
  })

  return { ops, state }
}

test('inspect lists save files without logs and surfaces blocker text', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops, state } = makeOps(root)

  const info = await ops.inspect()

  assert.equal(info.error, '')
  assert.equal(info.userDir, userDir)
  assert.deepEqual(
    info.files.map((file) => file.rel).sort(),
    ['save1.cfg', 'settings.cfg']
  )
  assert.deepEqual(info.snapshots, [])
  assert.equal(info.blocker, '')

  state.blocker = 'Godot is running'

  const blocked = await ops.inspect()

  assert.equal(blocked.blocker, 'Godot is running')
  assert.deepEqual(
    blocked.files.map((file) => file.rel).sort(),
    ['save1.cfg', 'settings.cfg']
  )
})

test('inspect with no project reports an error', async (t) => {
  const { root } = makeProject(t, { project: false })
  const { ops } = makeOps(root)

  const info = await ops.inspect()

  assert.ok(info.error.length > 0)
  assert.deepEqual(info.files, [])
  assert.deepEqual(info.snapshots, [])
})

test('snapshot stores a named snapshot and trims the name', async (t) => {
  const { root } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const result = await ops.snapshot('  Snapshot One  ')

  assert.equal(result.ok, true)
  assert.match(result.message, /Snapshot "Snapshot One" saved/)
  assert.equal(result.save!.snapshots.length, 1)
  assert.equal(result.save!.snapshots[0].name, 'Snapshot One')
  assert.equal(result.save!.snapshots[0].fileCount, 2)
})

test('snapshot refuses a blank name', async (t) => {
  const { root } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const result = await ops.snapshot('   ')

  assert.equal(result.ok, false)
  assert.match(result.message, /Enter a snapshot name\./)
  assert.deepEqual(result.save!.snapshots, [])
})

test('restore overwrite puts back file content and returns a listed safety snapshot', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const snapshot = await ops.snapshot('Before Edit')
  assert.equal(snapshot.ok, true)

  const id = snapshot.save!.snapshots[0].id
  writeFileSync(join(userDir, 'save1.cfg'), 'changed save', 'utf8')

  const result = await ops.restore(id, 'overwrite', true)

  assert.equal(result.ok, true)
  assert.equal(readFileSync(join(userDir, 'save1.cfg'), 'utf8'), 'save one')
  assert.equal(readFileSync(join(userDir, 'settings.cfg'), 'utf8'), 'settings one')
  assert.ok(result.safetyId !== undefined && result.safetyId !== '')
  assert.equal(
    result.save!.snapshots.some((item) => item.id === result.safetyId),
    true
  )
})

test('restore full removes an extra file', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const snapshot = await ops.snapshot('Full Base')
  assert.equal(snapshot.ok, true)

  const id = snapshot.save!.snapshots[0].id
  writeFileSync(join(userDir, 'extra.cfg'), 'extra data', 'utf8')

  const result = await ops.restore(id, 'full', true)

  assert.equal(result.ok, true)
  assert.equal(existsSync(join(userDir, 'extra.cfg')), false)
  assert.equal(readFileSync(join(userDir, 'save1.cfg'), 'utf8'), 'save one')
  assert.equal(readFileSync(join(userDir, 'settings.cfg'), 'utf8'), 'settings one')
})

test('restore needs confirmation', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const snapshot = await ops.snapshot('Confirm Base')
  assert.equal(snapshot.ok, true)

  const id = snapshot.save!.snapshots[0].id
  writeFileSync(join(userDir, 'save1.cfg'), 'changed before confirm', 'utf8')

  const result = await ops.restore(id, 'overwrite', false)

  assert.equal(result.ok, false)
  assert.match(result.message, /Confirm restore/)
  assert.equal(
    readFileSync(join(userDir, 'save1.cfg'), 'utf8'),
    'changed before confirm'
  )
})

test('restore refuses while a blocker is running and leaves files unchanged', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops, state } = makeOps(root)

  const snapshot = await ops.snapshot('Blocker Base')
  assert.equal(snapshot.ok, true)

  const id = snapshot.save!.snapshots[0].id
  writeFileSync(join(userDir, 'save1.cfg'), 'changed while blocked', 'utf8')
  state.blocker = 'Godot Editor'

  const result = await ops.restore(id, 'overwrite', true)

  assert.equal(result.ok, false)
  assert.match(result.message, /No files were changed/)
  assert.equal(result.save!.blocker, 'Godot Editor')
  assert.equal(
    readFileSync(join(userDir, 'save1.cfg'), 'utf8'),
    'changed while blocked'
  )
})

test('restore refuses unknown and unsafe snapshot ids without changing files', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops } = makeOps(root)

  writeFileSync(join(userDir, 'save1.cfg'), 'current save', 'utf8')
  const before = readFileSync(join(userDir, 'save1.cfg'), 'utf8')

  for (const id of ['missing-id', '../x']) {
    const result = await ops.restore(id, 'overwrite', true)

    assert.equal(result.ok, false)
    assert.ok(result.message.length > 0)
    assert.equal(readFileSync(join(userDir, 'save1.cfg'), 'utf8'), before)
  }
})

test('remove deletes a snapshot', async (t) => {
  const { root } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const snapshot = await ops.snapshot('Remove Me')
  assert.equal(snapshot.ok, true)

  const id = snapshot.save!.snapshots[0].id
  const result = await ops.remove(id)

  assert.equal(result.ok, true)
  assert.equal(result.save!.snapshots.length, 0)
})

test('freshRunPrepare deletes selected files only and keeps a fresh-run snapshot', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const result = await ops.freshRunPrepare(['save1.cfg'], true)

  assert.equal(result.ok, true)
  assert.equal(existsSync(join(userDir, 'save1.cfg')), false)
  assert.equal(readFileSync(join(userDir, 'settings.cfg'), 'utf8'), 'settings one')
  assert.equal(readFileSync(join(userDir, 'logs', 'x.log'), 'utf8'), 'log one')
  assert.ok(result.safetyId !== undefined && result.safetyId !== '')
  assert.ok(result.save!.snapshots.some((item) => item.id === result.safetyId))
})

test('freshRunPrepare refuses unconfirmed, blocked, and empty selections', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops, state } = makeOps(root)

  let result = await ops.freshRunPrepare(['save1.cfg'], false)

  assert.equal(result.ok, false)
  assert.match(result.message, /Confirm Fresh Run/)
  assert.equal(existsSync(join(userDir, 'save1.cfg')), true)

  state.blocker = 'Godot Editor'
  result = await ops.freshRunPrepare(['save1.cfg'], true)

  assert.equal(result.ok, false)
  assert.match(result.message, /Fresh Run was not started/)
  assert.equal(existsSync(join(userDir, 'save1.cfg')), true)

  state.blocker = ''
  result = await ops.freshRunPrepare([], true)

  assert.equal(result.ok, false)
  assert.match(result.message, /Select at least one file/)
  assert.equal(existsSync(join(userDir, 'save1.cfg')), true)
})

test('undoFreshRun puts the selected files back', async (t) => {
  const { root, userDir } = makeSaveProject(t)
  const { ops } = makeOps(root)

  const prepared = await ops.freshRunPrepare(['save1.cfg'], true)

  assert.equal(prepared.ok, true)
  assert.equal(existsSync(join(userDir, 'save1.cfg')), false)

  const safetyId = prepared.safetyId as string
  assert.ok(safetyId !== undefined && safetyId !== '')

  const result = await ops.undoFreshRun(safetyId)

  assert.equal(result.ok, true)
  assert.equal(readFileSync(join(userDir, 'save1.cfg'), 'utf8'), 'save one')
  assert.equal(readFileSync(join(userDir, 'settings.cfg'), 'utf8'), 'settings one')
})
