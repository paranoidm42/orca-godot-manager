import type { ConfigSource, ProjectConfig, ProjectKey } from './configResolver'
import type { ToolName } from './toolDetector'

export interface ProjectEntry {
  path: string
  label: string
  branch: string
  source: 'worktree' | 'recent' | 'configured'
  active: boolean
  hasProjectFile: boolean
}

export interface ProjectResolution {
  projects: ProjectEntry[]
  activePath: string
  branch: string
  remote?: string
  branches?: string[]
  dirty?: number
  serverTarget?: string
  readOnly?: boolean
  serverWorktrees?: { path: string; branch: string; current: boolean }[]
}

export interface GodotProjectState {
  projectRoot: string
  projectFileExists: boolean
  userDataDir: string
  userDataError: string
}

export interface ToolStatus { name: ToolName; path: string; source: 'configured' | 'detected' | 'none'; configured: string; detected: string; exists: boolean }
export type ToolsInfo = Record<ToolName, ToolStatus>
export interface PresetSummary { name: string; platform: string }
export interface TestSuiteInfo { id: string; label: string }
export interface ProjectTestsInfo { runner: 'gdunit4' | 'gut' | null; runnerLabel: string; suites: TestSuiteInfo[] }
export interface ProjectConfigInfo {
  projectRoot: string
  hasProject: boolean
  values: ProjectConfig
  sources: Record<ProjectKey, ConfigSource>
  discovered: Partial<ProjectConfig>
  override: Partial<ProjectConfig>
  overrideError: string
  presets: PresetSummary[]
  tests: ProjectTestsInfo
  userDirError: string
}
export interface UserFileInfo { rel: string; size: number; modified: number }
export interface SnapshotInfo { id: string; name: string; kind: 'named' | 'fresh-run' | 'pre-restore'; createdAt: number; fileCount: number; bytes: number }
export interface SaveInfo { projectRoot: string; userDir: string; error: string; files: UserFileInfo[]; fileTotal?: number; snapshots: SnapshotInfo[]; blocker: string }
export interface SaveResult { ok: boolean; message: string; save?: SaveInfo; safetyId?: string }

export interface GodotSummary {
  passed: number
  errors: number
  failures: number
  orphans: number
}

export interface FpsSample {
  fps: number
  at: number
}

export interface GameProcess {
  id: string
  label: string
  status: 'running' | 'exited'
  exitCode?: number
  summary?: GodotSummary
  fpsSamples: FpsSample[]
}

export interface GameOutput {
  id: string
  stream: 'stdout' | 'stderr' | 'system'
  text: string
  at: number
}

export interface AndroidDevice {
  serial: string
  state: string
  model: string
}

export interface HostDevice {
  serial: string
  state: string
  model: string
  localSerial: string | null
}

export interface HostLink {
  target: string
  serial: string
  localPort: number
  remoteHost: string
  remotePort: number
  forwarded: boolean
  switched: boolean
}

export interface AndroidState {
  connected: boolean
  devices: AndroidDevice[]
  tunnelRunning: boolean
  tunnelOwned: boolean
  remoteEnabled: boolean
  remoteConfigured: boolean
  remoteAvd: string | null
  scrcpyAvailable: boolean
  keepAwake: boolean
  adbFound?: boolean
  godotFound?: boolean
}

export interface AndroidBuildJob {
  artifact: 'apk' | 'aab'
  running: boolean
  startedAt: number
  finishedAt: number /* 0 while running */
  ok: boolean
  message: string
}

export interface AndroidVersion {
  name: string
  code: string
}

export interface FailureHint {
  title: string
  what: string
  todo: string
  raw: string
}

export interface SshTestResult {
  ok: boolean
  target: string
  reachable: boolean
  binaryFound: boolean | null
  message: string
  hint?: FailureHint
}

export interface OperationResult {
  ok: boolean
  message: string
  state?: GodotProjectState
  process?: GameProcess
}

export interface AndroidResult {
  ok: boolean
  message: string
  state?: AndroidState
  image?: string
}

export interface WebFileInfo {
  name: string
  size: number
  modified: number
}

export interface WebBuildJob {
  running: boolean
  startedAt: number
  /** 0 while running. */
  finishedAt: number
  ok: boolean
  message: string
  hint: FailureHint | null
  /** true when the user's Custom Web build command ran instead of the Godot export. */
  script: boolean
}

export interface WebState {
  projectRoot: string
  outputDir: string
  preset: string
  /** null when there is no Godot project to check. */
  presetFound: boolean | null
  presetNames: string[]
  /** null when it cannot be determined. */
  templatesMissing: boolean | null
  built: boolean
  files: WebFileInfo[]
  serving: boolean
  url: string
  runner: 'godot-web' | 'custom-web'
  customCommand: string
  script: boolean
  job: WebBuildJob | null
}

export interface WebResult {
  ok: boolean
  message: string
  state?: WebState
  hint?: FailureHint
}

declare module 'orca' {
  interface PluginRequests {
    'game.projects': { output: ProjectResolution }
    'game.pickFolder': { output: { ok: boolean; path: string; message: string } }
    'game.switchBranch': { input: { branch: string }; output: { ok: boolean; message: string } }
    'game.selectProject': { input: { path: string }; output: { ok: boolean; message: string } }
    'tools.detect': { input: { rescan?: boolean }; output: ToolsInfo }
    'prereq.status': { output: { platform: string; items: Array<{ id: string; label: string; installed: boolean; detail: string; canInstall: boolean; hint: string }> } }
    'skill.status': { output: { available: boolean; targets: Array<{ id: string; label: string; file: string; installed: boolean; upToDate: boolean }> } }
    'skill.install': { input: { id?: string }; output: { ok: boolean; message: string } }
    'skill.installServer': { input: { target: string }; output: { ok: boolean; message: string } }
    'prereq.install': { input: { id: string }; output: { ok: boolean; message: string } }
    'project.config': { output: ProjectConfigInfo }
    'project.saveOverride': { input: { values: Partial<ProjectConfig> }; output: { ok: boolean; message: string; config?: ProjectConfigInfo } }
    'save.inspect': { output: SaveInfo }
    'save.snapshot': { input: { name: string }; output: SaveResult }
    'save.restore': { input: { id: string; mode: 'overwrite' | 'full'; confirmed: boolean }; output: SaveResult }
    'save.delete': { input: { id: string }; output: SaveResult }
    'game.inspect': { output: GodotProjectState }
    'game.run': { input: { mode: 'gles3' | 'vulkan' | 'editor' | 'import' }; output: OperationResult }
    'game.restartGles3': { output: OperationResult }
    'game.freshRun': { input: { confirmed: boolean; files: string[] }; output: SaveResult }
    'game.test': { input: { suite: string }; output: OperationResult }
    'game.stop': { input: { id: string }; output: OperationResult }
    'game.processes': { output: { processes: GameProcess[] } }
    'game.copyOutput': { input: { text: string }; output: { ok: boolean; message: string } }
    'android.inspect': { input: { serial?: string }; output: AndroidState }
    'android.testSsh': { output: SshTestResult }

    'android.tunnel': { input: { action: 'start' | 'stop' | 'restart' }; output: AndroidResult }
    'android.avd': { input: { action: 'start' | 'stop' }; output: AndroidResult }
    'android.build': { input: { versionName?: string; versionCode?: string }; output: AndroidResult }
    'android.buildAab': { input: { versionName?: string; versionCode?: string }; output: AndroidResult }
    'android.job': { output: { job: AndroidBuildJob | null; version: AndroidVersion | null } }
    'android.install': { input: { serial?: string }; output: AndroidResult }
    'android.package': { input: { action: 'launch' | 'stop' | 'uninstall'; serial?: string }; output: AndroidResult }
    'android.scrcpy': { input: { serial?: string }; output: AndroidResult }
    'android.key': { input: { key: string; serial?: string }; output: AndroidResult }
    'android.streamStart': { input: { serial?: string }; output: { ok: boolean; message: string } }
    'android.streamStop': { output: { ok: boolean; message: string } }
    'android.frame': { input: { serial?: string }; output: { ok: boolean; message: string; image?: string; width?: number; height?: number } }
    'android.touch': { input: { serial?: string; kind: string; x: number; y: number; x2?: number; y2?: number; ms?: number }; output: { ok: boolean; message: string } }
    'android.upload': { input: { id: string; serial: string; name: string; size: number; offset: number; data: string; modified?: number }; output: { ok: boolean; message: string; state: 'receiving' | 'working' | 'done' | 'failed'; received: number; direct?: boolean } }
    'android.uploadStatus': { input: { id: string }; output: { ok: boolean; message: string; state: 'receiving' | 'working' | 'done' | 'failed'; received: number; direct?: boolean } }
    'android.uploadCancel': { input: { id: string }; output: { ok: boolean; message: string; state: 'receiving' | 'working' | 'done' | 'failed'; received: number; direct?: boolean } }
    'android.screencap': { input: { serial?: string }; output: AndroidResult }
    'android.keepAwake': { input: { enabled: boolean; serial?: string }; output: AndroidResult }
    'android.logcat': { input: { enabled: boolean; serial?: string }; output: AndroidResult }
    'hosts.list': { output: { hosts: string[]; links: HostLink[] } }
    'hosts.add': { input: { target: string }; output: { ok: boolean; message: string } }
    'hosts.remove': { input: { target: string }; output: { ok: boolean; message: string } }
    'hosts.scan': { input: { target: string }; output: { ok: boolean; message: string; devices: HostDevice[] } }
    'hosts.connect': { input: { target: string; serial: string }; output: { ok: boolean; message: string; localSerial: string | null } }
    'hosts.disconnect': { input: { target: string; serial: string }; output: { ok: boolean; message: string } }
    'hosts.restore': { output: { restored: boolean } }
    'mirror.list': { output: { installed: boolean; installHint: string; defaultRoot: string; mirrors: import('./mirror').MirrorInfo[]; message: string } }
    'mirror.draft': { input: { draft?: { [key: string]: string | boolean } }; output: { draft: unknown } }
    'mirror.add': { input: { target: string; remotePath: string; localPath?: string; mode?: string; exclude?: string }; output: { ok: boolean; message: string; localPath: string | null } }
    'server.connect': { input: { host: string; port?: string; key?: string; jump?: string }; output: { ok: boolean; message: string; target: string; os: 'posix' | 'windows'; home: string } }
    'server.browse': { input: { target: string; os: 'posix' | 'windows'; path?: string }; output: { ok: boolean; message: string; path: string; parent: string; isProject: boolean; entries: { name: string; path: string; isProject: boolean }[] } }
    'mirror.exclude': { input: { name: string; exclude: string }; output: { ok: boolean; message: string } }
    'mirror.pause': { input: { name: string }; output: { ok: boolean; message: string } }
    'mirror.resume': { input: { name: string }; output: { ok: boolean; message: string } }
    'mirror.remove': { input: { name: string }; output: { ok: boolean; message: string } }
    'web.inspect': { output: WebState }
    'web.build': { output: WebResult }
    'web.serve': { input: { action: 'start' | 'stop' }; output: WebResult }
  }
  interface PluginPanelEvents {
    'game.output': GameOutput
    'screen.chunks': { serial: string; items?: { key: boolean; ts: number; data: string; codec?: string }[]; error?: string }
    'game.process': GameProcess
  }
}
