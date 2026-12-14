import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createSnapshot,
  deleteSnapshot,
  freshRun,
  isInside,
  isSafeId,
  isSafeRel,
  listSnapshots,
  makeSnapshotId,
  planRestore,
  resolveInside,
  restoreSnapshot,
  scanUserFiles,
  pathApi,
  type FileEntry,
  type SnapshotCtx,
  type SnapshotFs,
  type SnapshotManifest,
} from './saveSnapshotManager'

type Platform = 'linux' | 'win32'

type Entry = {
  text: string
  size: number
  mtimeMs: number
  isSymlink: boolean
}

type Op =
  | { type: 'copy'; src: string; dst: string }
  | { type: 'write'; path: string }
  | { type: 'removeFile'; path: string }
  | { type: 'removeDir'; path: string }

function norm(p: string): string {
  return p.replace(/\\/g, '/')
}

class FakeFs implements SnapshotFs {
  files = new Map<string, Entry>()
  realpaths = new Map<string, string | null>()
  ops: Op[] = []
  copyThrows: (src: string, dst: string) => boolean = () => false

  addFile(path: string, text: string, opts: Partial<Omit<Entry, 'text'>> = {}): string {
    const key = norm(path)
    this.files.set(key, {
      text,
      size: opts.size ?? text.length,
      mtimeMs: opts.mtimeMs ?? 0,
      isSymlink: opts.isSymlink ?? false,
    })
    return key
  }

  addSymlink(path: string, target: string, opts: Partial<Omit<Entry, 'text' | 'isSymlink'>> = {}): string {
    return this.addFile(path, target, { ...opts, isSymlink: true })
  }

  walk(root: string): FileEntry[] | null {
    const r = norm(root)
    const prefix = r.endsWith('/') ? r : `${r}/`
    const out: FileEntry[] = []
    for (const [key, entry] of this.files) {
      if (!key.startsWith(prefix)) continue
      const rel = key.slice(prefix.length)
      if (!rel) continue
      out.push({
        rel,
        size: entry.size,
        mtimeMs: entry.mtimeMs,
        isSymlink: entry.isSymlink,
      })
    }
    return out
  }

  copyFile(src: string, dst: string): void {
    const s = norm(src)
    const d = norm(dst)
    if (this.copyThrows(s, d)) throw new Error('copy failed')
    const entry = this.files.get(s)
    if (!entry) throw new Error('missing source')
    this.files.set(d, { ...entry })
    this.ops.push({ type: 'copy', src: s, dst: d })
  }

  removeFile(path: string): void {
    const key = norm(path)
    if (!this.files.delete(key)) throw new Error('missing file')
    this.ops.push({ type: 'removeFile', path: key })
  }

  readText(path: string): string | null {
    return this.files.get(norm(path))?.text ?? null
  }

  writeText(path: string, text: string): void {
    const key = norm(path)
    this.files.set(key, {
      text,
      size: text.length,
      mtimeMs: 0,
      isSymlink: false,
    })
    this.ops.push({ type: 'write', path: key })
  }

  listDirs(path: string): string[] | null {
    const r = norm(path)
    const prefix = r.endsWith('/') ? r : `${r}/`
    const dirs = new Set<string>()
    for (const key of this.files.keys()) {
      if (!key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash > 0) dirs.add(rest.slice(0, slash))
    }
    return [...dirs]
  }

  removeDir(path: string): void {
    const r = norm(path)
    const prefix = r.endsWith('/') ? r : `${r}/`
    for (const key of [...this.files.keys()]) {
      if (key === r || key.startsWith(prefix)) this.files.delete(key)
    }
    this.ops.push({ type: 'removeDir', path: r })
  }

  realpath(path: string): string | null {
    const k = norm(path)
    return this.realpaths.has(k) ? (this.realpaths.get(k) as string | null) : path
  }
}

interface Config {
  label: string
  platform: Platform
  userDir: string
  backupRoot: string
}

interface Env extends Config {
  fs: FakeFs
  ctx: SnapshotCtx
  p: ReturnType<typeof pathApi>
}

const CONFIGS: Config[] = [
  {
    label: 'posix-like',
    platform: 'linux',
    userDir: '/home/tester/ud',
    backupRoot: '/home/tester/proj/.game-ops-backups',
  },
  {
    label: 'win32',
    platform: 'win32',
    userDir: 'C:\\Users\\tester\\ud',
    backupRoot: 'C:\\Users\\tester\\proj\\.game-ops-backups',
  },
]

function makeEnv(config: Config): Env {
  const fs = new FakeFs()
  return {
    ...config,
    fs,
    ctx: {
      fs,
      platform: config.platform,
      userDir: config.userDir,
      backupRoot: config.backupRoot,
    },
    p: pathApi(config.platform),
  }
}

function addUserFile(env: Env, rel: string, text: string, opts: Partial<Omit<Entry, 'text'>> = {}): string {
  const path = env.p.join(env.userDir, ...rel.split('/'))
  return env.fs.addFile(path, text, opts)
}

function snapshotDir(env: Env, id: string): string {
  return env.p.join(env.backupRoot, 'snapshots', id)
}

function snapshotFilesDir(env: Env, id: string): string {
  return env.p.join(snapshotDir(env, id), 'files')
}

function manifestPath(env: Env, id: string): string {
  return env.p.join(snapshotDir(env, id), 'manifest.json')
}

function writeManifest(env: Env, id: string, manifest: unknown): void {
  env.fs.addFile(manifestPath(env, id), JSON.stringify(manifest))
}

function manifest(
  id: string,
  createdAt: number,
  files: SnapshotManifest['files'],
  name = 'Test'
): SnapshotManifest {
  return {
    version: 1,
    id,
    name,
    kind: 'named',
    createdAt,
    files,
  }
}

for (const config of CONFIGS) {
  test(`${config.label}: isSafeRel`, () => {
    const rejected = [
      '',
      '..',
      'a/../b',
      '/abs',
      'C:/x',
      'C:x',
      'a\\b',
      'a//b',
      'a/./b',
      'nul\0here',
    ]
    for (const rel of rejected) {
      assert.equal(isSafeRel(rel), false, rel)
    }
    assert.equal(isSafeRel('save/slot1.cfg'), true)
  })

  test(`${config.label}: isInside`, () => {
    if (config.platform === 'win32') {
      assert.equal(isInside('win32', 'C:\\a', 'D:\\a'), false)
      assert.equal(isInside('win32', 'C:\\ud', 'C:\\ud-evil\\x'), false)
      assert.equal(isInside('win32', 'C:\\ud', 'C:\\ud\\..\\x'), false)
      assert.equal(isInside('win32', 'C:\\ud', 'C:\\ud'), false)
      assert.equal(isInside('win32', 'C:\\ud', 'C:\\ud\\save1.cfg'), true)
    } else {
      const root = config.userDir
      assert.equal(isInside(config.platform, root, config.platform === 'linux' ? `${root}/save1.cfg` : root), true)
      assert.equal(isInside(config.platform, root, `${root}-evil/x`), false)
      assert.equal(isInside(config.platform, root, `${root}/../x`), false)
      assert.equal(isInside(config.platform, root, root), false)
    }
  })

  test(`${config.label}: resolveInside`, () => {
    const env = makeEnv(config)
    const expected = env.p.join(env.userDir, 'save', 'slot1.cfg')
    assert.equal(resolveInside(env.platform, env.userDir, 'save/slot1.cfg'), expected)
    assert.equal(resolveInside(env.platform, env.userDir, '../x'), null)
    assert.equal(resolveInside(env.platform, env.userDir, 'a//b'), null)
    assert.equal(resolveInside(env.platform, env.userDir, 'a/./b'), null)
  })

  test(`${config.label}: isSafeId`, () => {
    for (const id of ['abc', 'a.b-c_d', 'a1']) {
      assert.equal(isSafeId(id), true, id)
    }
    for (const id of ['', '../x', '.hidden', '-abc', 'a/b', 'a..b']) {
      assert.equal(isSafeId(id), false, id)
    }
  })

  test(`${config.label}: scanUserFiles excludes logs/shader_cache/vulkan/.godot and symlinks, sorted`, () => {
    const env = makeEnv(config)
    addUserFile(env, 'save1.cfg', 'save1', { size: 10, mtimeMs: 100 })
    addUserFile(env, 'save/slot1.cfg', 'slot1', { size: 20, mtimeMs: 200 })
    addUserFile(env, 'settings.cfg', 'settings', { size: 30, mtimeMs: 300 })
    addUserFile(env, 'logs/run.log', 'log')
    addUserFile(env, 'shader_cache/a.bin', 'shader')
    addUserFile(env, 'vulkan/a.bin', 'vulkan')
    addUserFile(env, '.godot/a.bin', 'godot')
    addUserFile(env, 'link.cfg', 'target', { isSymlink: true })

    const got = scanUserFiles(env.ctx)
    assert.deepEqual(got.map((f) => f.rel), ['save/slot1.cfg', 'save1.cfg', 'settings.cfg'])
    assert.equal(got.every((f) => !f.isSymlink), true)

    const save1 = got.find((f) => f.rel === 'save1.cfg')
    assert.ok(save1)
    assert.equal(save1.size, 10)
    assert.equal(save1.mtimeMs, 100)
  })

  test(`${config.label}: makeSnapshotId format`, () => {
    const now = Date.UTC(2024, 0, 2, 3, 4, 5)
    assert.equal(makeSnapshotId(now, 'Before Boss'), '20240102-030405-before-boss')
    assert.equal(makeSnapshotId(now, '!!!'), '20240102-030405-snapshot')
  })

  test(`${config.label}: createSnapshot named`, () => {
    const env = makeEnv(config)
    addUserFile(env, 'save1.cfg', 'one', { size: 3, mtimeMs: 1 })
    addUserFile(env, 'settings.cfg', 'two', { size: 3, mtimeMs: 2 })

    const now = Date.UTC(2024, 0, 2, 3, 4, 5)
    const result = createSnapshot(env.ctx, {
      name: 'Before Boss',
      kind: 'named',
      now,
      files: ['save1.cfg', 'missing.cfg'],
    })

    assert.ok(result.manifest)
    assert.equal(result.error, '')
    assert.equal(result.manifest.id, '20240102-030405-before-boss')
    assert.equal(result.manifest.name, 'Before Boss')
    assert.equal(result.manifest.kind, 'named')
    assert.deepEqual(result.manifest.files.map((f) => f.rel), ['save1.cfg'])
    assert.deepEqual(result.skipped, [])

    assert.equal(
      env.fs.readText(env.p.join(snapshotFilesDir(env, result.manifest.id), 'save1.cfg')),
      'one'
    )

    const lastOp = env.fs.ops[env.fs.ops.length - 1]
    assert.equal(lastOp.type, 'write')
    assert.equal(norm(lastOp.path!), norm(manifestPath(env, result.manifest.id)))

    const subset = createSnapshot(env.ctx, {
      name: 'Subset',
      kind: 'named',
      now: now + 1000,
      files: ['settings.cfg'],
    })
    assert.ok(subset.manifest)
    assert.deepEqual(subset.manifest.files.map((f) => f.rel), ['settings.cfg'])

    const nothing = createSnapshot(env.ctx, {
      name: 'Empty',
      kind: 'named',
      now: now + 2000,
      files: ['missing.cfg'],
    })
    assert.equal(nothing.manifest, null)
    assert.equal(nothing.error, 'Nothing to snapshot.')

    const collision = createSnapshot(env.ctx, {
      name: 'Before Boss',
      kind: 'named',
      now,
      files: ['save1.cfg'],
    })
    assert.ok(collision.manifest)
    assert.equal(collision.manifest.id, '20240102-030405-before-boss-2')
  })

  test(`${config.label}: listSnapshots newest first and filters`, () => {
    const env = makeEnv(config)
    writeManifest(env, 's1', manifest('s1', 100, [{ rel: 'save1.cfg', size: 1, mtimeMs: 1 }], 'One'))
    writeManifest(env, 's2', manifest('s2', 200, [{ rel: 'settings.cfg', size: 1, mtimeMs: 1 }], 'Two'))

    env.fs.addFile(env.p.join(snapshotDir(env, 'nomanifest'), 'file.txt'), 'x')

    writeManifest(env, 'badrel', {
      ...manifest('badrel', 300, [{ rel: 'save1.cfg', size: 1, mtimeMs: 1 }], 'Bad'),
      files: [{ rel: '../x', size: 1, mtimeMs: 1 }],
    })

    writeManifest(env, 'badid', {
      ...manifest('other', 400, [{ rel: 'save1.cfg', size: 1, mtimeMs: 1 }], 'Mismatch'),
    })

    const got = listSnapshots(env.ctx)
    assert.deepEqual(got.map((s) => s.id), ['s2', 's1'])
  })

  test(`${config.label}: deleteSnapshot refuses unsafe id`, () => {
    const env = makeEnv(config)
    writeManifest(env, 's1', manifest('s1', 100, [{ rel: 'save1.cfg', size: 1, mtimeMs: 1 }]))
    const before = listSnapshots(env.ctx).length

    assert.equal(deleteSnapshot(env.ctx, '../x'), 'Invalid snapshot id.')
    assert.equal(listSnapshots(env.ctx).length, before)

    assert.equal(deleteSnapshot(env.ctx, 's1'), '')
    assert.equal(listSnapshots(env.ctx).length, 0)
  })

  test(`${config.label}: planRestore overwrite vs full`, () => {
    const m = manifest('m', 1, [
      { rel: 'save1.cfg', size: 1, mtimeMs: 1 },
      { rel: 'save/slot1.cfg', size: 1, mtimeMs: 1 },
    ])

    const current: FileEntry[] = [
      { rel: 'save1.cfg', size: 1, mtimeMs: 1, isSymlink: false },
      { rel: 'settings.cfg', size: 1, mtimeMs: 1, isSymlink: false },
      { rel: 'logs/run.log', size: 1, mtimeMs: 1, isSymlink: false },
      { rel: 'link.cfg', size: 1, mtimeMs: 1, isSymlink: true },
    ]

    const overwrite = planRestore(m, current, 'overwrite')
    assert.deepEqual(overwrite.write, ['save1.cfg', 'save/slot1.cfg'])
    assert.deepEqual(overwrite.remove, [])

    const full = planRestore(m, current, 'full')
    assert.deepEqual(full.write, ['save1.cfg', 'save/slot1.cfg'])
    assert.deepEqual(full.remove, ['settings.cfg'])
  })

  test(`${config.label}: restoreSnapshot overwrite keeps extras and creates safety snapshot first`, () => {
    const env = makeEnv(config)
    addUserFile(env, 'save1.cfg', 'old-save')
    addUserFile(env, 'settings.cfg', 'settings')

    const snap = createSnapshot(env.ctx, {
      name: 'Before Boss',
      kind: 'named',
      now: 1000,
      files: ['save1.cfg'],
    })
    assert.ok(snap.manifest)

    addUserFile(env, 'save1.cfg', 'current-save')

    const result = restoreSnapshot(env.ctx, snap.manifest.id, 'overwrite', 2000)
    assert.equal(result.ok, true)
    assert.equal(result.restored, 1)
    assert.equal(result.removed, 0)

    assert.equal(env.fs.readText(env.p.join(env.userDir, 'save1.cfg')), 'old-save')
    assert.equal(env.fs.readText(env.p.join(env.userDir, 'settings.cfg')), 'settings')

    assert.ok(result.safetyId)
    assert.equal(
      env.fs.readText(env.p.join(snapshotFilesDir(env, result.safetyId), 'save1.cfg')),
      'current-save'
    )
  })

  test(`${config.label}: restoreSnapshot full removes extras but never excluded dirs`, () => {
    const env = makeEnv(config)
    addUserFile(env, 'save1.cfg', 'old-save')
    addUserFile(env, 'settings.cfg', 'extra')
    addUserFile(env, 'logs/run.log', 'log')

    const snap = createSnapshot(env.ctx, {
      name: 'Before Boss',
      kind: 'named',
      now: 1000,
      files: ['save1.cfg'],
    })
    assert.ok(snap.manifest)

    addUserFile(env, 'save1.cfg', 'current-save')

    const result = restoreSnapshot(env.ctx, snap.manifest.id, 'full', 2000)
    assert.equal(result.ok, true)
    assert.equal(result.restored, 1)
    assert.equal(result.removed, 1)

    assert.equal(env.fs.readText(env.p.join(env.userDir, 'save1.cfg')), 'old-save')
    assert.equal(env.fs.readText(env.p.join(env.userDir, 'settings.cfg')), null)
    assert.equal(env.fs.readText(env.p.join(env.userDir, 'logs', 'run.log')), 'log')

    assert.ok(result.safetyId)
    assert.equal(
      env.fs.readText(env.p.join(snapshotFilesDir(env, result.safetyId), 'save1.cfg')),
      'current-save'
    )
    assert.equal(
      env.fs.readText(env.p.join(snapshotFilesDir(env, result.safetyId), 'settings.cfg')),
      'extra'
    )
  })

  test(`${config.label}: tampered manifest rel ../outside is never written`, () => {
    const env = makeEnv(config)
    addUserFile(env, 'save1.cfg', 'safe')

    writeManifest(env, 'tampered', {
      version: 1,
      id: 'tampered',
      name: 'Tampered',
      kind: 'named',
      createdAt: 1,
      files: [{ rel: '../outside', size: 1, mtimeMs: 1 }],
    })

    const result = restoreSnapshot(env.ctx, 'tampered', 'overwrite', 2)
    assert.equal(result.ok, false)
    assert.equal(result.message, 'Snapshot not found.')

    const outside = env.p.join(env.userDir, '..', 'outside')
    assert.equal(env.fs.readText(outside), null)
    assert.equal(env.fs.readText(env.p.join(env.userDir, 'save1.cfg')), 'safe')
  })

  test(`${config.label}: symlink realpath escaping userDir is skipped`, () => {
    const env = makeEnv(config)
    const linkPath = addUserFile(env, 'link.cfg', 'target', { isSymlink: true })

    const snapId = 'sym'
    writeManifest(
      env,
      snapId,
      manifest(snapId, 1, [{ rel: 'link.cfg', size: 6, mtimeMs: 1 }], 'Sym')
    )
    env.fs.addFile(env.p.join(snapshotFilesDir(env, snapId), 'link.cfg'), 'from-snapshot')

    const escape = config.platform === 'win32' ? 'C:\\Windows\\secret.txt' : '/etc/passwd'
    env.fs.realpaths.set(norm(linkPath), escape)

    const result = restoreSnapshot(env.ctx, snapId, 'overwrite', 2)
    assert.equal(result.ok, true)
    assert.equal(result.restored, 0)
    assert.deepEqual(result.skipped, ['link.cfg'])
    assert.equal(env.fs.readText(linkPath), 'target')
  })

  test(`${config.label}: restore refuses to write through a symlinked parent folder`, () => {
    const env = makeEnv(config)
    const snapId = 'sym-parent'
    writeManifest(env, snapId, manifest(snapId, 1, [{ rel: 'sub/new.cfg', size: 1, mtimeMs: 1 }], 'P'))
    env.fs.addFile(env.p.join(snapshotFilesDir(env, snapId), 'sub', 'new.cfg'), 'x')
    const escape = config.platform === 'win32' ? 'C:\\Windows\\evil' : '/etc/evil'
    env.fs.realpaths.set(norm(env.p.join(env.userDir, 'sub')), escape)
    env.fs.realpaths.set(norm(env.p.join(env.userDir, 'sub', 'new.cfg')), null)

    const result = restoreSnapshot(env.ctx, snapId, 'overwrite', 2)
    assert.equal(result.restored, 0)
    assert.deepEqual(result.skipped, ['sub/new.cfg'])
  })

  test(`${config.label}: restoreSnapshot aborts unchanged when safety backup fails`, () => {
    const env = makeEnv(config)
    addUserFile(env, 'save1.cfg', 'old-save')
    addUserFile(env, 'settings.cfg', 'extra')

    const snap = createSnapshot(env.ctx, {
      name: 'Before Boss',
      kind: 'named',
      now: 1000,
      files: ['save1.cfg'],
    })
    assert.ok(snap.manifest)

    addUserFile(env, 'save1.cfg', 'current-save')

    env.fs.copyThrows = (_src, dst) => norm(dst).includes('/.game-ops-backups/snapshots/')

    const result = restoreSnapshot(env.ctx, snap.manifest.id, 'full', 2000)
    assert.equal(result.ok, false)
    assert.equal(result.restored, 0)
    assert.equal(result.removed, 0)
    assert.match(result.message, /Safety backup incomplete/)

    assert.equal(env.fs.readText(env.p.join(env.userDir, 'save1.cfg')), 'current-save')
    assert.equal(env.fs.readText(env.p.join(env.userDir, 'settings.cfg')), 'extra')
  })

  test(`${config.label}: freshRun removes only selected files after backup`, () => {
    const env = makeEnv(config)
    addUserFile(env, 'save1.cfg', 'a')
    addUserFile(env, 'settings.cfg', 'b')
    addUserFile(env, 'logs/run.log', 'log')

    const empty = freshRun(env.ctx, [], 1000)
    assert.equal(empty.ok, false)
    assert.equal(empty.message, 'No files selected.')

    const result = freshRun(env.ctx, ['save1.cfg', 'missing.cfg', 'logs/run.log'], 2000)
    assert.equal(result.ok, true)
    assert.equal(result.removed, 1)
    assert.ok(result.safetyId)
    assert.deepEqual(result.skipped.slice().sort(), ['logs/run.log', 'missing.cfg'].sort())

    assert.equal(env.fs.readText(env.p.join(env.userDir, 'save1.cfg')), null)
    assert.equal(env.fs.readText(env.p.join(env.userDir, 'settings.cfg')), 'b')
    assert.equal(env.fs.readText(env.p.join(env.userDir, 'logs', 'run.log')), 'log')

    assert.equal(
      env.fs.readText(env.p.join(snapshotFilesDir(env, result.safetyId), 'save1.cfg')),
      'a'
    )
  })
}
