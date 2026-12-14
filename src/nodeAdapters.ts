import {
  existsSync,
  readFileSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  copyFileSync,
  unlinkSync,
  writeFileSync,
  rmSync,
  realpathSync
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type {
  Platform,
  PathEnv,
  FileReader,
  DirLister,
  DirEntry,
  CommandResult,
  CommandRunner
} from './ports'
import type { SnapshotFs, FileEntry } from './saveSnapshotManager'
import type { DetectorDeps } from './toolDetector'

export function nodePathEnv(): PathEnv {
  const platform: Platform =
    process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux'

  return {
    platform,
    home: homedir(),
    env: process.env
  }
}

export const nodeFileReader: FileReader = {
  readText(path: string): string | null {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  exists(path: string): boolean {
    return existsSync(path)
  }
}

export const nodeDirLister: DirLister = {
  listDir(path: string): DirEntry[] | null {
    try {
      return readdirSync(path, { withFileTypes: true }).map((entry) => ({
        name: entry.name,
        isDir: entry.isDirectory()
      }))
    } catch {
      return null
    }
  }
}

function walkInto(dir: string, prefix: string, out: FileEntry[]): void {
  let entries

  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    const fullPath = join(dir, entry.name)
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`

    let stat

    try {
      stat = lstatSync(fullPath)
    } catch {
      continue
    }

    if (entry.isSymbolicLink()) {
      out.push({
        rel,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        isSymlink: true
      })
      continue
    }

    if (entry.isDirectory()) {
      walkInto(fullPath, rel, out)
      continue
    }

    if (entry.isFile()) {
      out.push({
        rel,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        isSymlink: false
      })
    }
  }
}

export const nodeSnapshotFs: SnapshotFs = {
  walk(root: string): FileEntry[] | null {
    let rootStat

    try {
      rootStat = lstatSync(root)
    } catch {
      return null
    }

    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      return null
    }

    const out: FileEntry[] = []
    walkInto(root, '', out)
    return out
  },

  copyFile(src: string, dst: string): void {
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
  },

  removeFile(path: string): void {
    unlinkSync(path)
  },

  readText(path: string): string | null {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },

  writeText(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text, 'utf8')
  },

  listDirs(path: string): string[] | null {
    try {
      return readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
        .map((entry) => entry.name)
    } catch {
      return null
    }
  },

  removeDir(path: string): void {
    rmSync(path, { recursive: true, force: true })
  },

  realpath(path: string): string | null {
    try {
      return realpathSync.native(path)
    } catch {
      return null
    }
  }
}

export function nodeDirNames(path: string): string[] | null {
  try {
    return readdirSync(path)
  } catch {
    return null
  }
}

export function createCommandRunner(
  run: (command: string, args: string[], cwd?: string, timeoutMs?: number) => Promise<CommandResult>
): CommandRunner {
  return {
    run: (command, args, timeoutMs) => run(command, args, undefined, timeoutMs)
  }
}

export function createDetectorDeps(
  run: (command: string, args: string[], cwd?: string, timeoutMs?: number) => Promise<CommandResult>
): DetectorDeps {
  return {
    env: nodePathEnv(),
    exists: existsSync,
    listDir: nodeDirNames,

    async which(name: string): Promise<string | null> {
      try {
        const result = await run(
          process.platform === 'win32' ? 'where.exe' : 'which',
          [name],
          undefined,
          3000
        )

        if (result.code !== 0) {
          return null
        }

        const line = result.stdout
          .split(/\r?\n/)
          .map((part) => part.trim())
          .find((part) => part.length > 0)

        return line ?? null
      } catch {
        return null
      }
    }
  }
}
