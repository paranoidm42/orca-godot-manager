import { existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import type { ProjectEntry, ProjectResolution } from './protocol'

export type Run = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

export interface PickerStorage {
  get(key: string): Promise<unknown>
  set(key: string, value: any): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const SELECTED_KEY = 'selectedProject'
const RECENT_KEY = 'recentProjects'
const LEGACY_KEY = 'lastGodotProject'
const MAX_RECENT = 8

function normalizePath(p: string, platform: NodeJS.Platform): string {
  const r = resolve(p)
  return platform === 'win32' ? r.toLowerCase() : r
}

function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return normalizePath(a, platform) === normalizePath(b, platform)
}

function folderName(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

function hasProjectFile(folder: string): boolean {
  return existsSync(join(folder, 'project.godot'))
}

interface WorktreeInfo {
  path: string
  branch: string
}

function parseWorktreePorcelain(stdout: string): WorktreeInfo[] {
  const result: WorktreeInfo[] = []
  let currentPath: string | null = null
  let currentBranch = ''
  const flush = () => {
    if (currentPath !== null) {
      result.push({ path: currentPath, branch: currentBranch })
    }
    currentPath = null
    currentBranch = ''
  }
  for (const raw of stdout.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.startsWith('worktree ')) {
      flush()
      currentPath = line.slice('worktree '.length)
    } else if (line.startsWith('branch ')) {
      const ref = line.slice('branch '.length)
      if (ref.startsWith('refs/heads/')) {
        currentBranch = ref.slice('refs/heads/'.length)
      } else {
        currentBranch = ref
      }
    } else if (line === '') {
      flush()
    }
  }
  flush()
  return result
}

export async function resolvePicked(
  storage: PickerStorage,
  run: Run,
  configuredRoot: string
): Promise<ProjectResolution> {
  const platform = process.platform

  let active = ''

  const storedSelected = await storage.get(SELECTED_KEY)
  if (typeof storedSelected === 'string' && storedSelected.length > 0) {
    if (existsSync(storedSelected)) {
      active = storedSelected
    } else {
      await storage.delete(SELECTED_KEY)
    }
  }

  if (active === '') {
    const legacy = await storage.get(LEGACY_KEY)
    if (typeof legacy === 'string' && legacy.length > 0 && hasProjectFile(legacy)) {
      active = legacy
    }
  }

  if (active === '' && configuredRoot !== '' && existsSync(configuredRoot)) {
    active = configuredRoot
  }

  const entries: ProjectEntry[] = []

  if (active !== '') {
    let subfolder = ''
    const topResult = await run('git', ['-C', active, 'rev-parse', '--show-toplevel'])
    if (topResult.code === 0) {
      const toplevel = topResult.stdout.trim()
      if (toplevel !== '') {
        const rel = relative(toplevel, active)
        if (rel !== '' && rel !== '.') {
          subfolder = rel
        }
      }
    }

    const wtResult = await run('git', ['-C', active, 'worktree', 'list', '--porcelain'])
    if (wtResult.code === 0) {
      const worktrees = parseWorktreePorcelain(wtResult.stdout)
      for (const wt of worktrees) {
        const target = subfolder === '' ? wt.path : join(wt.path, subfolder)
        if (!existsSync(target)) {
          continue
        }
        const label = wt.branch !== '' ? wt.branch : folderName(wt.path)
        entries.push({
          path: resolve(target),
          label,
          branch: wt.branch,
          source: 'worktree',
          active: false,
          hasProjectFile: hasProjectFile(target),
        })
      }
    }
  }

  const storedRecent = await storage.get(RECENT_KEY)
  if (Array.isArray(storedRecent)) {
    for (const item of storedRecent) {
      if (typeof item !== 'string' || item.length === 0) {
        continue
      }
      if (!existsSync(item)) {
        continue
      }
      const already = entries.some((e) => samePath(e.path, item, platform))
      if (already) {
        continue
      }
      entries.push({
        path: item,
        label: folderName(item),
        branch: '',
        source: 'recent',
        active: false,
        hasProjectFile: hasProjectFile(item),
      })
    }
  }

  if (active !== '') {
    const already = entries.some((e) => samePath(e.path, active, platform))
    if (!already) {
      entries.push({
        path: active,
        label: folderName(active),
        branch: '',
        source: 'configured',
        active: false,
        hasProjectFile: hasProjectFile(active),
      })
    }
  }

  const deduped: ProjectEntry[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const key = normalizePath(entry.path, platform)
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    deduped.push(entry)
  }

  let branch = ''
  for (const entry of deduped) {
    if (active !== '' && samePath(entry.path, active, platform)) {
      entry.active = true
      branch = entry.branch
    } else {
      entry.active = false
    }
  }

  return {
    projects: deduped,
    activePath: active,
    branch,
  }
}

export async function rememberProject(storage: PickerStorage, path: string): Promise<void> {
  const resolved = resolve(path)
  await storage.set(SELECTED_KEY, resolved)

  const storedRecent = await storage.get(RECENT_KEY)
  const next: string[] = [resolved]
  if (Array.isArray(storedRecent)) {
    for (const item of storedRecent) {
      if (typeof item !== 'string' || item.length === 0) {
        continue
      }
      if (samePath(item, resolved, process.platform)) {
        continue
      }
      next.push(item)
      if (next.length >= MAX_RECENT) {
        break
      }
    }
  }
  await storage.set(RECENT_KEY, next)
}

export async function pickFolder(
  run: Run,
  platform: NodeJS.Platform = process.platform
): Promise<{ ok: boolean; path: string; message: string }> {
  if (platform === 'win32') {
    const script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$dialog.Description = "Choose a Godot project folder"',
      '$result = $dialog.ShowDialog($owner)',
      'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
    ].join('; ')
    const exe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    const result = await run(exe, ['-NoProfile', '-STA', '-Command', script])
    return interpret(result)
  }

  if (platform === 'darwin') {
    const result = await run('osascript', [
      '-e',
      'POSIX path of (choose folder with prompt "Choose a Godot project folder")',
    ])
    return interpret(result)
  }

  const zenity = await run('zenity', [
    '--file-selection',
    '--directory',
    '--title=Choose a Godot project folder',
  ])
  const zenityMissing = zenity.code !== 0 && zenity.code !== 1
  if (zenityMissing) {
    const kdialog = await run('kdialog', ['--getexistingdirectory', '.'])
    return interpret(kdialog)
  }
  return interpret(zenity)
}

function interpret(result: { code: number; stdout: string; stderr: string }): {
  ok: boolean
  path: string
  message: string
} {
  const trimmed = result.stdout.trim()
  if (trimmed !== '') {
    return { ok: true, path: trimmed, message: trimmed }
  }
  if (result.code === 0 || result.code === 1) {
    return { ok: false, path: '', message: 'No folder chosen.' }
  }
  return { ok: false, path: '', message: 'No folder dialog available; type the path instead.' }
}
