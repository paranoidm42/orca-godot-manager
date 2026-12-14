// Narrow ports (ISP): pure modules receive only the capability they use, never `fs`, `os` or the plugin state.

export type Platform = 'win32' | 'darwin' | 'linux'

/** Where we run: platform, home folder and environment variables. */
export interface PathEnv {
  readonly platform: Platform
  readonly home: string
  readonly env: Readonly<Record<string, string | undefined>>
}

export interface FileReader {
  /** File contents as UTF-8 text, or null when it is missing or unreadable. */
  readText(path: string): string | null
  exists(path: string): boolean
}

export interface DirEntry {
  name: string
  isDir: boolean
}

export interface DirLister {
  /** Entries of a folder (no recursion, symlinks reported as files), or null when it cannot be read. */
  listDir(path: string): DirEntry[] | null
}

export interface CommandResult {
  code: number
  stdout: string
  stderr: string
}

export interface CommandRunner {
  run(command: string, args: string[], timeoutMs?: number): Promise<CommandResult>
}

/** Result shape shared by device and remote-provider operations. */
export interface ProviderResult {
  ok: boolean
  message: string
}
