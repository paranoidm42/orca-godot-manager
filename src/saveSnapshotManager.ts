import type { Platform } from './ports'
import { isExcludedRel, isInside, isSafeId, isSafeRel, pathApi, resolveInside } from './pathSafety'

export { EXCLUDED_TOP_DIRS, isExcludedRel, isInside, isSafeId, isSafeRel, pathApi, resolveInside } from './pathSafety'

export const BACKUP_DIR_NAME = '.game-ops-backups'
export const SNAPSHOT_SUBDIR = 'snapshots'
export type SnapshotKind = 'named' | 'fresh-run' | 'pre-restore'

export interface FileEntry {
  rel: string
  size: number
  mtimeMs: number
  isSymlink: boolean
}

export interface SnapshotManifest {
  version: 1
  id: string
  name: string
  kind: SnapshotKind
  createdAt: number
  files: Array<{ rel: string; size: number; mtimeMs: number }>
}

export interface SnapshotFs {
  walk(root: string): FileEntry[] | null
  copyFile(src: string, dst: string): void
  removeFile(path: string): void
  readText(path: string): string | null
  writeText(path: string, text: string): void
  listDirs(path: string): string[] | null
  removeDir(path: string): void
  realpath(path: string): string | null
}

export interface SnapshotCtx {
  fs: SnapshotFs
  platform: Platform
  userDir: string
  backupRoot: string
}


export function scanUserFiles(ctx: SnapshotCtx): FileEntry[] {
  const raw = ctx.fs.walk(ctx.userDir)
  if (!raw) return []
  const out: FileEntry[] = []
  for (const f of raw) {
    if (f.isSymlink) continue
    if (!isSafeRel(f.rel)) continue
    if (isExcludedRel(f.rel)) continue
    out.push({ rel: f.rel, size: f.size, mtimeMs: f.mtimeMs, isSymlink: false })
  }
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
  return out
}

function snapshotsDir(ctx: SnapshotCtx): string {
  return pathApi(ctx.platform).join(ctx.backupRoot, SNAPSHOT_SUBDIR)
}

function snapshotFolder(ctx: SnapshotCtx, id: string): string {
  return pathApi(ctx.platform).join(snapshotsDir(ctx), id)
}

export function makeSnapshotId(now: number, name: string): string {
  const d = new Date(now)
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp =
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  slug = slug.slice(0, 40).replace(/-+$/g, '')
  if (!slug) slug = 'snapshot'
  return `${stamp}-${slug}`
}

function isRealSafe(ctx: SnapshotCtx, path: string): boolean {
  const p = pathApi(ctx.platform)
  const userReal = ctx.fs.realpath(ctx.userDir) ?? ctx.userDir
  // A missing target is checked through its nearest existing ancestor (a symlinked parent folder could redirect it).
  let probe = path
  for (let i = 0; i < 64; i++) {
    const real = ctx.fs.realpath(probe)
    if (real !== null) return real === userReal || isInside(ctx.platform, userReal, real)
    const up = p.dirname(probe)
    if (up === probe) return true
    probe = up
  }
  return false
}

export function createSnapshot(
  ctx: SnapshotCtx,
  opts: { name: string; kind: SnapshotKind; now: number; files?: readonly string[] }
): { manifest: SnapshotManifest | null; skipped: string[]; error: string } {
  const all = scanUserFiles(ctx)
  const byRel = new Map(all.map((f) => [f.rel, f] as const))
  const requested = opts.files ? [...opts.files] : all.map((f) => f.rel)
  const rels: string[] = []
  const seen = new Set<string>()
  for (const rel of requested) {
    if (seen.has(rel)) continue
    seen.add(rel)
    if (byRel.has(rel)) rels.push(rel)
  }
  if (rels.length === 0) return { manifest: null, skipped: [], error: 'Nothing to snapshot.' }

  const dir = snapshotsDir(ctx)
  const existing = new Set(ctx.fs.listDirs(dir) ?? [])
  const base = makeSnapshotId(opts.now, opts.name)
  let id = base
  let n = 2
  while (existing.has(id)) id = `${base}-${n++}`

  const folder = snapshotFolder(ctx, id)
  const filesRoot = pathApi(ctx.platform).join(folder, 'files')
  const skipped: string[] = []
  const copied: Array<{ rel: string; size: number; mtimeMs: number }> = []

  for (const rel of rels) {
    const entry = byRel.get(rel)!
    const src = resolveInside(ctx.platform, ctx.userDir, rel)
    if (!src || !isRealSafe(ctx, src)) {
      skipped.push(rel)
      continue
    }
    const dst = resolveInside(ctx.platform, filesRoot, rel)
    if (!dst) {
      skipped.push(rel)
      continue
    }
    try {
      ctx.fs.copyFile(src, dst)
      copied.push({ rel, size: entry.size, mtimeMs: entry.mtimeMs })
    } catch {
      skipped.push(rel)
    }
  }

  if (copied.length === 0) return { manifest: null, skipped, error: 'Nothing to snapshot.' }

  const manifest: SnapshotManifest = {
    version: 1,
    id,
    name: opts.name,
    kind: opts.kind,
    createdAt: opts.now,
    files: copied
  }
  const mp = resolveInside(ctx.platform, folder, 'manifest.json')
  if (!mp) return { manifest: null, skipped, error: 'Failed to write manifest.' }
  try {
    ctx.fs.writeText(mp, JSON.stringify(manifest, null, 2))
  } catch {
    return { manifest: null, skipped, error: 'Failed to write manifest.' }
  }
  return { manifest, skipped, error: '' }
}

function isManifest(v: unknown, id: string): v is SnapshotManifest {
  if (!v || typeof v !== 'object') return false
  const m = v as any
  if (m.version !== 1) return false
  if (m.id !== id) return false
  if (typeof m.name !== 'string') return false
  if (m.kind !== 'named' && m.kind !== 'fresh-run' && m.kind !== 'pre-restore') return false
  if (typeof m.createdAt !== 'number') return false
  if (!Array.isArray(m.files)) return false
  for (const f of m.files) {
    if (!f || typeof f !== 'object') return false
    if (typeof f.rel !== 'string' || !isSafeRel(f.rel)) return false
    if (typeof f.size !== 'number' || typeof f.mtimeMs !== 'number') return false
  }
  return true
}

export function listSnapshots(ctx: SnapshotCtx): SnapshotManifest[] {
  const dir = snapshotsDir(ctx)
  const names = ctx.fs.listDirs(dir) ?? []
  const out: SnapshotManifest[] = []
  for (const name of names) {
    if (!isSafeId(name)) continue
    const mp = resolveInside(ctx.platform, dir, `${name}/manifest.json`)
    if (!mp) continue
    const text = ctx.fs.readText(mp)
    if (text === null) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      continue
    }
    if (!isManifest(parsed, name)) continue
    out.push(parsed)
  }
  out.sort((a, b) => b.createdAt - a.createdAt)
  return out
}

export function deleteSnapshot(ctx: SnapshotCtx, id: string): string {
  if (!isSafeId(id)) return 'Invalid snapshot id.'
  const dir = snapshotsDir(ctx)
  const names = ctx.fs.listDirs(dir) ?? []
  if (!names.includes(id)) return 'Snapshot not found.'
  try {
    ctx.fs.removeDir(snapshotFolder(ctx, id))
    return ''
  } catch (e) {
    return e instanceof Error ? e.message : 'Failed to delete snapshot.'
  }
}

export function planRestore(
  manifest: SnapshotManifest,
  current: readonly FileEntry[],
  mode: 'overwrite' | 'full'
): { write: string[]; remove: string[] } {
  const write: string[] = []
  const written = new Set<string>()
  for (const f of manifest.files) {
    if (!isSafeRel(f.rel) || written.has(f.rel)) continue
    written.add(f.rel)
    write.push(f.rel)
  }
  const remove: string[] = []
  if (mode === 'full') {
    for (const f of current) {
      if (f.isSymlink || isExcludedRel(f.rel)) continue
      if (written.has(f.rel)) continue
      remove.push(f.rel)
    }
  }
  return { write, remove }
}

export function restoreSnapshot(
  ctx: SnapshotCtx,
  id: string,
  mode: 'overwrite' | 'full',
  now: number
): { ok: boolean; message: string; safetyId: string; restored: number; removed: number; skipped: string[] } {
  if (!isSafeId(id)) {
    return { ok: false, message: 'Snapshot not found.', safetyId: '', restored: 0, removed: 0, skipped: [] }
  }
  const manifest = listSnapshots(ctx).find((s) => s.id === id)
  if (!manifest) {
    return { ok: false, message: 'Snapshot not found.', safetyId: '', restored: 0, removed: 0, skipped: [] }
  }

  const current = scanUserFiles(ctx)
  const plan = planRestore(manifest, current, mode)
  const writeSet = new Set(plan.write)
  const removeSet = new Set(plan.remove)
  const safetyFiles: string[] = []
  const safetySeen = new Set<string>()
  for (const f of current) {
    if (!writeSet.has(f.rel) && !removeSet.has(f.rel)) continue
    if (safetySeen.has(f.rel)) continue
    safetySeen.add(f.rel)
    safetyFiles.push(f.rel)
  }

  let safetyId = ''
  if (safetyFiles.length > 0) {
    const safety = createSnapshot(ctx, {
      name: `Before restore of ${manifest.name}`,
      kind: 'pre-restore',
      now,
      files: safetyFiles
    })
    if (!safety.manifest || safety.error || safety.skipped.length > 0) {
      return {
        ok: false,
        message: `Safety backup incomplete, nothing changed: ${safety.error || safety.skipped.join(', ') || 'unknown error'}`,
        safetyId: '',
        restored: 0,
        removed: 0,
        skipped: safety.skipped
      }
    }
    safetyId = safety.manifest.id
  }

  const skipped: string[] = []
  let restored = 0
  let removed = 0
  const filesRoot = pathApi(ctx.platform).join(snapshotFolder(ctx, id), 'files')

  for (const rel of plan.write) {
    const src = resolveInside(ctx.platform, filesRoot, rel)
    const dst = resolveInside(ctx.platform, ctx.userDir, rel)
    if (!src || !dst || !isRealSafe(ctx, dst)) {
      skipped.push(rel)
      continue
    }
    try {
      ctx.fs.copyFile(src, dst)
      restored++
    } catch {
      skipped.push(rel)
    }
  }

  for (const rel of plan.remove) {
    const target = resolveInside(ctx.platform, ctx.userDir, rel)
    if (!target || !isRealSafe(ctx, target)) {
      skipped.push(rel)
      continue
    }
    try {
      ctx.fs.removeFile(target)
      removed++
    } catch {
      skipped.push(rel)
    }
  }

  const safetyNote = safetyId ? ` Safety snapshot: ${safetyId}.` : ''
  return {
    ok: true,
    message: `Restored ${restored} file(s), removed ${removed} file(s).${safetyNote}`,
    safetyId,
    restored,
    removed,
    skipped
  }
}

export function freshRun(
  ctx: SnapshotCtx,
  rels: readonly string[],
  now: number
): { ok: boolean; message: string; safetyId: string; removed: number; skipped: string[] } {
  if (rels.length === 0) {
    return { ok: false, message: 'No files selected.', safetyId: '', removed: 0, skipped: [] }
  }

  const current = scanUserFiles(ctx)
  const byRel = new Map(current.map((f) => [f.rel, f] as const))
  const skipped: string[] = []
  const selected: string[] = []
  const seen = new Set<string>()

  for (const rel of rels) {
    if (seen.has(rel)) continue
    seen.add(rel)
    if (!isSafeRel(rel) || isExcludedRel(rel) || !byRel.has(rel)) {
      skipped.push(rel)
      continue
    }
    selected.push(rel)
  }

  if (selected.length === 0) {
    return { ok: true, message: 'No files removed.', safetyId: '', removed: 0, skipped }
  }

  const safety = createSnapshot(ctx, {
    name: 'Before Fresh Run',
    kind: 'fresh-run',
    now,
    files: selected
  })
  if (!safety.manifest || safety.error || safety.skipped.length > 0) {
    return {
      ok: false,
      message: `Safety backup incomplete, nothing changed: ${safety.error || safety.skipped.join(', ') || 'unknown error'}`,
      safetyId: '',
      removed: 0,
      skipped
    }
  }

  const safetyId = safety.manifest.id
  let removed = 0
  for (const rel of selected) {
    const target = resolveInside(ctx.platform, ctx.userDir, rel)
    if (!target || !isRealSafe(ctx, target)) {
      skipped.push(rel)
      continue
    }
    try {
      ctx.fs.removeFile(target)
      removed++
    } catch {
      skipped.push(rel)
    }
  }

  return {
    ok: true,
    message: `Removed ${removed} file(s). Safety snapshot: ${safetyId}.`,
    safetyId,
    removed,
    skipped
  }
}
