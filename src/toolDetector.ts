import { posix, win32 } from 'node:path'
import type { PathEnv } from './ports'

export type ToolName = 'godot' | 'adb' | 'scrcpy'

export interface DetectedTool {
  path: string
  source: 'path' | 'sdk' | 'known-location'
}

export type ToolDetection = Partial<Record<ToolName, DetectedTool>>

export interface DetectorDeps {
  env: PathEnv
  exists(path: string): boolean
  listDir(path: string): string[] | null
  which(name: string): Promise<string | null>
}

function pathFor(pathEnv: PathEnv) {
  return pathEnv.platform === 'win32' ? win32 : posix
}

function envValue(pathEnv: PathEnv, name: string): string | undefined {
  const value = pathEnv.env[name]
  return value === undefined || value === '' ? undefined : value
}

function greatest(names: readonly string[]): string | null {
  let best: string | null = null

  for (const name of names) {
    if (best === null || name > best) {
      best = name
    }
  }

  return best
}

export function candidatePaths(
  tool: ToolName,
  pathEnv: PathEnv
): Array<{ path: string; source: 'sdk' | 'known-location' }> {
  const p = pathFor(pathEnv)
  const candidates: Array<{ path: string; source: 'sdk' | 'known-location' }> = []

  if (tool === 'adb') {
    const executable = pathEnv.platform === 'win32' ? 'adb.exe' : 'adb'
    const roots: string[] = []

    const androidHome = envValue(pathEnv, 'ANDROID_HOME')
    if (androidHome !== undefined) {
      roots.push(androidHome)
    }

    const androidSdkRoot = envValue(pathEnv, 'ANDROID_SDK_ROOT')
    if (androidSdkRoot !== undefined) {
      roots.push(androidSdkRoot)
    }

    if (pathEnv.platform === 'win32') {
      const localAppData = envValue(pathEnv, 'LOCALAPPDATA')
      if (localAppData !== undefined) {
        roots.push(p.join(localAppData, 'Android', 'Sdk'))
      }
    } else if (pathEnv.platform === 'darwin') {
      roots.push(p.join(pathEnv.home, 'Library', 'Android', 'sdk'))
    } else {
      roots.push(p.join(pathEnv.home, 'Android', 'Sdk'))
    }

    for (const root of roots) {
      candidates.push({
        path: p.join(root, 'platform-tools', executable),
        source: 'sdk'
      })
    }
    if (pathEnv.platform === 'win32') {
      const la = envValue(pathEnv, 'LOCALAPPDATA')
      if (la !== undefined) candidates.push({ path: p.join(la, 'Microsoft', 'WinGet', 'Links', executable), source: 'known-location' })
    }
    return candidates
  }

  if (tool === 'godot') {
    if (pathEnv.platform === 'win32') {
      const programFiles = envValue(pathEnv, 'ProgramFiles')
      if (programFiles !== undefined) {
        candidates.push({
          path: p.join(programFiles, 'Godot', 'Godot_console.exe'),
          source: 'known-location'
        })
        candidates.push({
          path: p.join(programFiles, 'Godot', 'Godot.exe'),
          source: 'known-location'
        })
      }

      const localAppData = envValue(pathEnv, 'LOCALAPPDATA')
      if (localAppData !== undefined) {
        candidates.push({
          path: p.join(localAppData, 'Programs', 'Godot', 'Godot.exe'),
          source: 'known-location'
        })
      }
    } else if (pathEnv.platform === 'darwin') {
      candidates.push({
        path: p.join('/Applications', 'Godot.app', 'Contents', 'MacOS', 'Godot'),
        source: 'known-location'
      })
      candidates.push({
        path: p.join('/Applications', 'Godot_mono.app', 'Contents', 'MacOS', 'Godot'),
        source: 'known-location'
      })
    } else {
      candidates.push({
        path: p.join('/usr', 'bin', 'godot'),
        source: 'known-location'
      })
      candidates.push({
        path: p.join('/usr', 'local', 'bin', 'godot'),
        source: 'known-location'
      })
      candidates.push({
        path: p.join(pathEnv.home, '.local', 'bin', 'godot'),
        source: 'known-location'
      })
      candidates.push({
        path: p.join('/snap', 'bin', 'godot'),
        source: 'known-location'
      })
      candidates.push({
        path: p.join('/var', 'lib', 'flatpak', 'exports', 'bin', 'org.godotengine.Godot'),
        source: 'known-location'
      })
    }

    return candidates
  }

  if (pathEnv.platform === 'win32') {
    const localAppData = envValue(pathEnv, 'LOCALAPPDATA')
    if (localAppData !== undefined) {
      candidates.push({
        path: p.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'scrcpy.exe'),
        source: 'known-location'
      })
    }

    const programFiles = envValue(pathEnv, 'ProgramFiles')
    if (programFiles !== undefined) {
      candidates.push({
        path: p.join(programFiles, 'scrcpy', 'scrcpy.exe'),
        source: 'known-location'
      })
    }
  } else if (pathEnv.platform === 'darwin') {
    candidates.push({
      path: p.join('/opt', 'homebrew', 'bin', 'scrcpy'),
      source: 'known-location'
    })
    candidates.push({
      path: p.join('/usr', 'local', 'bin', 'scrcpy'),
      source: 'known-location'
    })
  } else {
    candidates.push({
      path: p.join('/usr', 'bin', 'scrcpy'),
      source: 'known-location'
    })
    candidates.push({
      path: p.join('/usr', 'local', 'bin', 'scrcpy'),
      source: 'known-location'
    })
    candidates.push({
      path: p.join('/snap', 'bin', 'scrcpy'),
      source: 'known-location'
    })
  }

  return candidates
}

export function godotScanDirs(pathEnv: PathEnv): string[] {
  const p = pathFor(pathEnv)
  const dirs: string[] = []

  if (pathEnv.platform === 'win32') {
    dirs.push(p.join(pathEnv.home, 'Godot'))
    dirs.push(p.join(pathEnv.home, 'Downloads'))

    const localAppData = envValue(pathEnv, 'LOCALAPPDATA')
    if (localAppData !== undefined) {
      dirs.push(p.join(localAppData, 'Programs'))
    }

    const programFiles = envValue(pathEnv, 'ProgramFiles')
    if (programFiles !== undefined) {
      dirs.push(programFiles)
    }
  } else if (pathEnv.platform === 'darwin') {
    dirs.push(p.join('/Applications'))
  } else {
    dirs.push(p.join(pathEnv.home, 'Applications'))
    dirs.push(p.join(pathEnv.home, '.local', 'share', 'godot'))
  }

  return dirs
}

export function pickGodotExecutable(names: readonly string[], pathEnv: PathEnv): string | null {
  if (pathEnv.platform === 'win32') {
    const consoleMatches = names.filter((name) => /^Godot.*_console\.exe$/i.test(name))
    const consoleExecutable = greatest(consoleMatches)
    if (consoleExecutable !== null) {
      return consoleExecutable
    }

    const exeMatches = names.filter(
      (name) => /^Godot.*\.exe$/i.test(name) && !/mono/i.test(name)
    )
    return greatest(exeMatches)
  }

  const matches = names.filter(
    (name) =>
      /^Godot[_-]?v?\d.*(\.x86_64|\.arm64|\.universal)?$/i.test(name) &&
      !/\.(zip|txt|pck)$/i.test(name)
  )

  return greatest(matches)
}

async function detectOne(tool: ToolName, deps: DetectorDeps): Promise<DetectedTool | null> {
  let binaryNames: readonly string[]

  if (tool === 'godot') {
    binaryNames = ['godot', 'godot4']
  } else if (tool === 'adb') {
    binaryNames = ['adb']
  } else {
    binaryNames = ['scrcpy']
  }

  for (const binaryName of binaryNames) {
    const discoveredPath = await deps.which(binaryName)
    if (discoveredPath !== null && deps.exists(discoveredPath)) {
      return {
        path: discoveredPath,
        source: 'path'
      }
    }
  }

  for (const candidate of candidatePaths(tool, deps.env)) {
    if (deps.exists(candidate.path)) {
      return {
        path: candidate.path,
        source: candidate.source
      }
    }
  }

  if (tool === 'godot') {
    const p = pathFor(deps.env)

    for (const scanDir of godotScanDirs(deps.env)) {
      const entries = deps.listDir(scanDir)
      if (entries === null) {
        continue
      }

      for (const entry of entries) {
        if (!entry.toLowerCase().startsWith('godot')) {
          continue
        }

        const directExecutable = pickGodotExecutable([entry], deps.env)
        if (directExecutable !== null) {
          return {
            path: p.join(scanDir, directExecutable),
            source: 'known-location'
          }
        }

        const folderPath = p.join(scanDir, entry)
        const files = deps.listDir(folderPath)
        if (files === null) {
          continue
        }

        const executable = pickGodotExecutable(files, deps.env)
        if (executable !== null) {
          return {
            path: p.join(folderPath, executable),
            source: 'known-location'
          }
        }
      }
    }
  }

  return null
}

export async function detectTools(
  deps: DetectorDeps,
  names: readonly ToolName[] = ['godot', 'adb', 'scrcpy']
): Promise<ToolDetection> {
  const result: ToolDetection = {}

  for (const name of names) {
    try {
      const detected = await detectOne(name, deps)
      if (detected !== null) {
        result[name] = detected
      }
    } catch {
      // Detection is best-effort and must never throw.
    }
  }

  return result
}
