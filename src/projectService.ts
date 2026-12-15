import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import type { ProjectConfigInfo, SaveInfo, SnapshotInfo, UserFileInfo } from './protocol'
import { parseProjectGodot, resolveUserDir, type ProjectInfo } from './projectParser'
import { parseExportPresets, findPresetByPlatform, type ExportPreset } from './exportPresetParser'
import {
  PROJECT_KEYS,
  resolveProjectConfig,
  parseOverride,
  serializeOverride,
  isSafeRelativeDir,
  OVERRIDE_FILE_NAME,
  type ProjectConfig,
} from './configResolver'
import { detectTests } from './testRunner'
import { scanUserFiles, listSnapshots, BACKUP_DIR_NAME, type SnapshotCtx } from './saveSnapshotManager'
import { nodePathEnv, nodeFileReader, nodeDirLister, nodeSnapshotFs } from './nodeAdapters'

export interface Discovery {
  info: ProjectInfo | null
  presets: ExportPreset[]
  discovered: Partial<ProjectConfig>
  userDir: string
  userDirError: string
}

export function discoverProject(root: string): Discovery {
  const projectText = nodeFileReader.readText(join(root, 'project.godot'))

  if (projectText === null) {
    return {
      info: null,
      presets: [],
      discovered: {},
      userDir: '',
      userDirError: 'Selected folder has no project.godot.',
    }
  }

  const info = parseProjectGodot(projectText)
  const presetsText = nodeFileReader.readText(join(root, 'export_presets.cfg'))
  const presets = presetsText === null ? [] : parseExportPresets(presetsText)
  const discovered: Partial<ProjectConfig> = {}

  if (info.name.trim() !== '') {
    discovered.appName = info.name
  }

  const android = findPresetByPlatform(presets, 'Android')
  if (android) {
    if (android.name.trim() !== '') discovered.androidPreset = android.name
    if (android.packageName.trim() !== '') discovered.androidPackage = android.packageName
  }

  const web = findPresetByPlatform(presets, 'Web')
  if (web) {
    if (web.name.trim() !== '') discovered.webPreset = web.name

    if (web.exportPath !== '') {
      const normalized = web.exportPath.replace(/\\/g, '/')
      const dir = posix.dirname(normalized)

      if (dir !== '.' && dir !== '' && isSafeRelativeDir(dir)) {
        discovered.webOutputDir = dir
      }
    }
  }

  const userDirResult = resolveUserDir(info, nodePathEnv())

  return {
    info,
    presets,
    discovered,
    userDir: userDirResult.dir,
    userDirError: userDirResult.error,
  }
}

export function readOverride(root: string): { override: Partial<ProjectConfig>; error: string } {
  const text = nodeFileReader.readText(join(root, OVERRIDE_FILE_NAME))

  if (text === null) {
    return { override: {}, error: '' }
  }

  return parseOverride(text)
}

export function loadProjectConfig(
  root: string,
  legacy: Partial<ProjectConfig>,
): ProjectConfigInfo {
  const discovery = discoverProject(root)
  const overrideResult = readOverride(root)
  const resolved = resolveProjectConfig({
    legacy,
    discovered: discovery.discovered,
    override: overrideResult.override,
  })
  const tests = detectTests({ ...nodeFileReader, ...nodeDirLister }, root)

  return {
    projectRoot: root,
    hasProject: discovery.info !== null,
    values: resolved.values,
    sources: resolved.sources,
    discovered: discovery.discovered,
    override: overrideResult.override,
    overrideError: overrideResult.error,
    presets: discovery.presets.map((preset) => ({ name: preset.name, platform: preset.platform })),
    tests,
    userDirError: discovery.userDirError,
  }
}

export function saveProjectOverride(
  root: string,
  values: Partial<ProjectConfig>,
): { ok: boolean; message: string } {
  if (!existsSync(join(root, 'project.godot'))) {
    return { ok: false, message: 'Selected folder has no project.godot.' }
  }

  const current = readOverride(root)
  const overridePath = join(root, OVERRIDE_FILE_NAME)

  if (current.error !== '' && existsSync(overridePath)) {
    return { ok: false, message: current.error }
  }

  const next: Partial<ProjectConfig> = { ...current.override }

  for (const key of PROJECT_KEYS) {
    if (!(key in values)) continue

    const raw = values[key]
    if (typeof raw !== 'string') continue

    const trimmed = raw.trim()

    if (trimmed === '') {
      delete next[key]
      continue
    }

    if (key === 'webOutputDir' && !isSafeRelativeDir(trimmed)) {
      return {
        ok: false,
        message: 'Web output folder must be inside the project (no absolute path, no "..").',
      }
    }

    next[key] = trimmed
  }

  writeFileSync(overridePath, serializeOverride(next), 'utf8')

  return { ok: true, message: 'Project settings saved.' }
}

export function snapshotCtxFor(root: string): { ctx: SnapshotCtx | null; error: string } {
  const discovery = discoverProject(root)

  if (discovery.userDir === '') {
    return { ctx: null, error: discovery.userDirError }
  }

  const env = nodePathEnv()

  return {
    ctx: {
      fs: nodeSnapshotFs,
      platform: env.platform,
      userDir: discovery.userDir,
      backupRoot: join(root, BACKUP_DIR_NAME),
    },
    error: '',
  }
}

export function ensureBackupRoot(root: string): void {
  const backupRoot = join(root, BACKUP_DIR_NAME)
  mkdirSync(backupRoot, { recursive: true })

  const gitignorePath = join(backupRoot, '.gitignore')

  if (!existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, '*\n', 'utf8')
  }
}

const MAX_LISTED_FILES = 500

export function inspectSaves(root: string, blocker: string): SaveInfo {
  const result = snapshotCtxFor(root)

  if (result.ctx === null) {
    return {
      projectRoot: root,
      userDir: '',
      error: result.error,
      files: [],
      snapshots: [],
      blocker,
    }
  }

  const allFiles: UserFileInfo[] = scanUserFiles(result.ctx).map((file) => ({
    rel: file.rel,
    size: file.size,
    modified: file.mtimeMs,
  }))
  // Replies are capped at 1 MiB; a user dir full of cache files would overflow it, so list the newest only.
  const files = allFiles.length > MAX_LISTED_FILES ? [...allFiles].sort((a, b) => b.modified - a.modified).slice(0, MAX_LISTED_FILES) : allFiles

  const snapshots: SnapshotInfo[] = listSnapshots(result.ctx).map((snapshot) => {
    const bytes = snapshot.files.reduce((sum, file) => sum + file.size, 0)

    return {
      id: snapshot.id,
      name: snapshot.name,
      kind: snapshot.kind,
      createdAt: snapshot.createdAt,
      fileCount: snapshot.files.length,
      bytes,
    }
  })

  return {
    projectRoot: root,
    userDir: result.ctx.userDir,
    error: '',
    files,
    fileTotal: allFiles.length,
    snapshots,
    blocker,
  }
}
