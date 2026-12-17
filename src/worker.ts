import { execFile, spawn, type ChildProcess, type ChildProcessByStdio } from 'node:child_process'
import { findOwnTunnelPid, processListArgs } from './tunnelOrphan'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  AndroidBuildJob,
  AndroidResult,
  AndroidState,
  AndroidVersion,
  GameOutput,
  GameProcess,
  GodotProjectState,
  GodotSummary,
  OperationResult,
  ProjectConfigInfo,
  ProjectEntry,
  ProjectResolution,
  SaveResult,
  SshTestResult,
  ToolsInfo,
  WebBuildJob,
  WebResult,
  WebState
} from './protocol'
import { backupDir, ensureIgnoredDir } from './savedata'
import { explainFailure, webPresetHint, WEB_TEMPLATES_HINT } from './diagnostics'
import { addRun, compareRun, loadRuns, saveRuns, summarizeRun } from './fpsHistory'
import { formatOrphans, orphanCommand, parseOrphans } from './leftovers'
import { describeArtifact, parsePresetInfo, signerKind, signingWarning } from './artifact'
import { parseExportPresets, pickAndroidPreset, setPresetVersion } from './exportPresetParser'
import { readExportPresetNames, WEB_FILES, webBuildFiles, webTemplatesMissing, serveWeb, stopWeb, webServerUrl } from './web'
import { planWebExport, type ExportPlan } from './exportRunner'
import {
  appendFpsSample,
  isGodotPerfLine,
  parseGodotPerfFps,
  shouldSampleFps
} from './performance'
import { createCommandRunner, createDetectorDeps, nodeDirLister, nodeFileReader } from './nodeAdapters'
import { selectRemoteProvider, type RemoteOps, type RemoteProvider } from './remoteProvider'
import { AdbDeviceProvider, parseAdbDevices, resolveAndroidDevice } from './deviceProvider'
import { createDeviceHosts, type HostsSaved } from './deviceHosts'
import { createDeviceUpload, findLocalFiles } from './deviceUpload'
import { createMirrors, defaultExec } from './mirror'
import { createGitRepo } from './gitRepo.ts'
import { createServerSsh } from './serverSsh.ts'
import { pickFolder, rememberProject, resolvePicked } from './projectPicker'
import { createSaveOps, type SaveOps } from './saveOps'
import { detectTests, testArgs } from './testRunner'
import { detectTools, type ToolDetection, type ToolName } from './toolDetector'
import { createPrereqs } from './prereqs'
import { createSkillInstaller } from './skillInstaller'
import { installServerSkill } from './skillRemote'
import { pressDeviceKey } from './deviceKeys'
import { isSerial, touchArgs } from './deviceScreen'
import { downscalePng } from './pngDownscale'
import { createScreenStream } from './screenStream'
import { resolveTools, PROJECT_DEFAULTS, type ProjectConfig } from './configResolver'
import { discoverProject, loadProjectConfig, saveProjectOverride } from './projectService'

const SELECTED_PROJECT = 'selectedProject'
const KEEP_AWAKE_KEY = 'keepAwakeOriginal'
type OwnedChildProcess = ChildProcessByStdio<null, Readable, Readable>
const owned = new Map<string, { child: OwnedChildProcess; process: GameProcess }>()
let ownedTunnel: ChildProcess | null = null
let adoptedPid: number | null = null
let lastRemoteAvd: string | null = null
let toolDetection: ToolDetection | null = null
let saveOps: SaveOps | null = null
let deviceHosts: ReturnType<typeof createDeviceHosts> | null = null
const MAX_OWNED_PROCESSES = 20
const OUTPUT_WINDOW_MS = 5000
const MAX_ROUTINE_LINES_PER_WINDOW = 20
const MAX_OUTPUT_LINE_LENGTH = 2000
const MAX_PENDING_LINE_LENGTH = 8192
const MAX_TEST_OUTPUT_CHARS = 128 * 1024
export const MAX_COMMAND_OUTPUT_CHARS = 128 * 1024
export const MAX_SCREENSHOT_BYTES = 16 * 1024 * 1024
export const SCREENSHOT_TIMEOUT_MS = 15000
const MAX_SCREENSHOT_ERROR_CHARS = 8 * 1024
const WEB_BUILD_TIMEOUT_MS = 10 * 60 * 1000
const WEB_SCRIPT_TIMEOUT_MS = 30 * 60 * 1000
function gitBashPath(): string | undefined {
  if (process.platform !== 'win32') return undefined
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs') : undefined]
  for (const base of roots) {
    if (!base) continue
    const candidate = join(base, 'Git', 'bin', 'bash.exe')
    if (existsSync(candidate)) return candidate
  }
  return undefined
}
const SSH = process.platform === 'win32' ? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' : 'ssh'
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/
type Settings = {
  godotExecutable: string
  adbPath: string
  scrcpyPath: string
  defaultProjectRoot: string
  packageName: string
  exportPreset: string
  webExportPreset: string
  remoteEnabled: boolean
  remoteDeviceTarget: string
  remoteAvdName: string
  remoteEmulatorBinary: string
}

const DEFAULTS: Settings = {
  godotExecutable: '',
  adbPath: '',
  scrcpyPath: '',
  defaultProjectRoot: '',
  packageName: '',
  exportPreset: '',
  webExportPreset: '',
  remoteEnabled: false,
  remoteDeviceTarget: '',
  remoteAvdName: '',
  remoteEmulatorBinary: ''
}

type CommandResult = { code: number; stdout: string; stderr: string }
type ScreenshotCapture = { code: number; image?: string; stderr: string; timedOut: boolean; tooLarge: boolean }
type AndroidArtifact = 'apk' | 'aab'
type OutputRateState = { windowStartedAt: number; routineLines: number; suppressedLines: number }

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function validateRemoteTarget(target: string): string | null {
  const trimmed = target.trim()
  if (!trimmed || !/^(?!-)[^\s\x00-\x1f]+$/.test(trimmed)) return null
  return trimmed
}

export function validateRemoteBinary(binary: string): string | null {
  const trimmed = binary.trim()
  if (!trimmed || !/^[~A-Za-z0-9_./-]+$/.test(trimmed) || trimmed.includes('..')) return null
  return trimmed
}

function formatRemoteBinary(bin: string): string {
  return bin.startsWith('~/') ? `$HOME/${shellQuote(bin.slice(2))}` : shellQuote(bin)
}

export function appendBoundedOutput(current: string, chunk: string, limit = MAX_COMMAND_OUTPUT_CHARS): string {
  const marker = '[... earlier output truncated ...]\n'
  const alreadyTruncated = current.startsWith(marker)
  const body = alreadyTruncated ? current.slice(marker.length) : current
  const combined = body + chunk
  if (!alreadyTruncated && combined.length <= limit) return combined
  const bodyLimit = Math.max(0, limit - marker.length)
  return marker.slice(0, limit) + (bodyLimit > 0 ? combined.slice(-bodyLimit) : '')
}

export function androidArtifactPath(root: string, artifact: AndroidArtifact): string {
  return join(root, 'build', `game-ops.${artifact}`)
}

export function godotExportArgs(root: string, preset: string, destination: string, artifact: AndroidArtifact = 'apk'): string[] {
  return ['--headless', '--path', root, artifact === 'aab' ? '--export-release' : '--export-debug', preset, destination]
}

export function apkInstallArgs(serial: string, apk: string): string[] {
  return ['-s', serial, 'install', '-r', apk]
}

export function reserveOutputSlot(state: OutputRateState, at: number): { emit: boolean; suppressed: number } {
  let suppressed = 0
  if (at - state.windowStartedAt >= OUTPUT_WINDOW_MS) {
    suppressed = state.suppressedLines
    state.suppressedLines = 0
    state.windowStartedAt = at
    state.routineLines = 0
  }
  if (state.routineLines >= MAX_ROUTINE_LINES_PER_WINDOW) {
    state.suppressedLines += 1
    return { emit: false, suppressed }
  }
  state.routineLines += 1
  return { emit: true, suppressed }
}

const ANSI_RE = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g
const IMPORTANT_RE = /ERROR|WARNING|[Ee]rror:|[Ff]ailed/
const GODOT_ERROR_RE = /^\s*(?:(?:SCRIPT |USER )?ERROR|[Ee]rror):/
export function stripAnsi(text: string): string { return text.replace(ANSI_RE, '') }
export type OutputLine = { text: string; important: boolean }
export function createOutputFilter(): (line: string) => OutputLine | null {
  const stages = new Map<string, number>()
  return (line: string) => {
    const text = stripAnsi(line).trimEnd()
    if (!text.trim()) return null
    if (IMPORTANT_RE.test(text)) return { text, important: true }
    const progress = /^\s*\[\s*(\d{1,3})%\s*\]\s*(.*)$/.exec(text)
    if (progress) {
      const pct = Math.min(100, Number(progress[1]))
      const stage = progress[2].split('|')[0].trim()
      const decile = Math.floor(pct / 10)
      if (stages.get(stage) === decile) return null
      stages.set(stage, decile)
      return { text: `[ ${pct}% ] ${stage}`.trimEnd(), important: false }
    }
    if (/Storing File/i.test(text)) return null
    return { text, important: false }
  }
}

export function jsonSafe<T>(value: T): T { return JSON.parse(JSON.stringify(value ?? null)) as T }

function emit(orca: OrcaWorkerApi, event: 'game.output' | 'game.process', payload: GameOutput | GameProcess) {
  orca.panels.post(event, payload)
}

function output(orca: OrcaWorkerApi, id: string, stream: GameOutput['stream'], text: string): void {
  if (text) emit(orca, 'game.output', { id, stream, text: text.slice(0, MAX_OUTPUT_LINE_LENGTH), at: Date.now() })
}

function createCommandOutputForwarder(orca: OrcaWorkerApi, id: string): {
  write: (stream: 'stdout' | 'stderr', chunk: string) => void
  flush: () => void
  errors: string[]
} {
  const filter = createOutputFilter()
  const seen = new Set<string>()
  const errors: string[] = []
  const pending: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' }
  const states: Record<'stdout' | 'stderr', OutputRateState> = {
    stdout: { windowStartedAt: Date.now(), routineLines: 0, suppressedLines: 0 },
    stderr: { windowStartedAt: Date.now(), routineLines: 0, suppressedLines: 0 }
  }
  const writeLine = (stream: 'stdout' | 'stderr', line: string) => {
    const item = filter(line)
    if (!item) return
    if (item.important) {
      if (seen.has(item.text)) return
      if (seen.size < 1000) seen.add(item.text)
      if (GODOT_ERROR_RE.test(item.text) && errors.length < 5) errors.push(item.text.slice(0, 300))
      output(orca, id, stream, item.text)
      return
    }
    const slot = reserveOutputSlot(states[stream], Date.now())
    if (slot.suppressed > 0) output(orca, id, stream, `${slot.suppressed} command output lines suppressed`)
    if (slot.emit) output(orca, id, stream, item.text)
  }
  const write = (stream: 'stdout' | 'stderr', chunk: string) => {
    const lines = (pending[stream] + chunk).split(/\r\n|\n|\r/)
    pending[stream] = lines.pop() ?? ''
    for (const line of lines) if (line) writeLine(stream, line)
    if (pending[stream].length > MAX_PENDING_LINE_LENGTH) {
      writeLine(stream, pending[stream])
      pending[stream] = ''
    }
  }
  const flush = () => {
    for (const stream of ['stdout', 'stderr'] as const) {
      if (pending[stream]) writeLine(stream, pending[stream])
      pending[stream] = ''
      if (states[stream].suppressedLines > 0) {
        output(orca, id, stream, `${states[stream].suppressedLines} command output lines suppressed`)
        states[stream].suppressedLines = 0
      }
    }
  }
  return { write, flush, errors }
}

// The Orca worker process may start without USERPROFILE/HOME; ssh then cannot find keys and exits 255 silently.
export function childEnv(base: NodeJS.ProcessEnv = process.env, home: string = homedir()): NodeJS.ProcessEnv {
  const env = { ...base }
  if (!env.USERPROFILE) env.USERPROFILE = home
  if (!env.HOME) env.HOME = home
  if (process.platform === 'win32') {
    if (!env.APPDATA) env.APPDATA = join(home, 'AppData', 'Roaming')
    if (!env.LOCALAPPDATA) env.LOCALAPPDATA = join(home, 'AppData', 'Local')
    // OpenSSH exits 255 without output when ProgramData (its system config dir) is missing.
    if (!env.SystemRoot) env.SystemRoot = env.windir || 'C:\\Windows'
    if (!env.ProgramData) env.ProgramData = 'C:\\ProgramData'
    if (!env.ALLUSERSPROFILE) env.ALLUSERSPROFILE = env.ProgramData
  }
  return env
}

export function run(
  cmd: string,
  args: string[],
  cwd?: string,
  timeoutMs = 15000,
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void,
  env?: NodeJS.ProcessEnv
): Promise<CommandResult> {
  return new Promise((resolveResult) => {
    let child: OwnedChildProcess
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: env ?? childEnv() })
    } catch (error) {
      resolveResult({ code: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) })
      return
    }
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => {
      clearTimeout(timer)
      if (forceKillTimer) clearTimeout(forceKillTimer)
      child.stdout.removeListener('data', onStdout)
      child.stderr.removeListener('data', onStderr)
      child.removeListener('error', onError)
      child.removeListener('close', onClose)
    }
    const finish = (result: CommandResult) => {
      if (settled) return
      settled = true
      cleanup()
      resolveResult(result)
    }
    const onStdout = (data: Buffer) => {
      const text = data.toString()
      stdout = appendBoundedOutput(stdout, text)
      onOutput?.('stdout', text)
    }
    const onStderr = (data: Buffer) => {
      const text = data.toString()
      stderr = appendBoundedOutput(stderr, text)
      onOutput?.('stderr', text)
    }
    const onError = (error: Error) => {
      finish({ code: -1, stdout, stderr: timedOut ? appendBoundedOutput(stderr, 'Command timed out.') : stderr || error.message })
    }
    const onClose = (code: number | null) => {
      finish({
        code: timedOut ? -1 : code ?? -1,
        stdout,
        stderr: timedOut ? appendBoundedOutput(stderr, 'Command timed out.') : stderr
      })
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
      forceKillTimer = setTimeout(() => child.kill('SIGKILL'), 1000)
    }, timeoutMs)
    child.stdout.on('data', onStdout)
    child.stderr.on('data', onStderr)
    child.on('error', onError)
    child.on('close', onClose)
  })
}

let godotRunner: typeof run = run
// Tests replace the Godot runner so no real export ever starts.
export function setGodotRunner(runner: typeof run | null): void { godotRunner = runner ?? run }
const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
async function defaultGodotProcessList(): Promise<string> {
  if (process.platform !== 'win32') return ''
  const result = await run(PS, ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process -Filter \"Name LIKE 'godot%'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }"], undefined, 8000)
  return result.code === 0 ? result.stdout : ''
}
let godotProcessList: () => Promise<string> = defaultGodotProcessList
export function setGodotProcessLister(lister: (() => Promise<string>) | null): void { godotProcessList = lister ?? defaultGodotProcessList }

const godotJobs = new Map<string, string>()
let androidJob: AndroidBuildJob | null = null
export function godotBlocker(): string | null {
  for (const { process } of owned.values()) {
    if ((process.id.startsWith('godot-') || process.id.startsWith('gdunit-')) && process.status === 'running') return process.label
  }
  for (const label of godotJobs.values()) return label
  return null
}

export function matchExternalGodot(listing: string, root: string): string | null {
  if (!root) return null
  const normalize = (s: string) => s.replace(/\\/g, '/').toLowerCase()
  const normalizedRoot = normalize(root).replace(/\/$/, '')
  if (!normalizedRoot) return null
  for (const line of listing.split(/\r?\n/)) {
    const tab = line.indexOf('\t')
    if (tab < 0) continue
    const pid = line.slice(0, tab).trim()
    const command = normalize(line.slice(tab + 1))
    let from = 0
    while (true) {
      const index = command.indexOf(normalizedRoot, from)
      if (index < 0) break
      const after = command.charAt(index + normalizedRoot.length)
      if (after === '' || after === '"' || after === "'" || after === ' ' || after === '/') return pid
      from = index + 1
    }
  }
  return null
}

async function saveBlocker(root: string): Promise<string> {
  const owned = godotBlocker()
  if (owned) return owned
  let listing = ''
  try { listing = await godotProcessList() } catch {}
  const pid = matchExternalGodot(listing, root)
  return pid ? `a Godot process for this project (PID ${pid})` : ''
}

function getSaveOps(orca: OrcaWorkerApi): SaveOps {
  saveOps ??= createSaveOps({ activeRoot: () => activeRoot(orca), blocker: saveBlocker, now: () => Date.now() })
  return saveOps
}

function getDeviceHosts(orca: OrcaWorkerApi): ReturnType<typeof createDeviceHosts> {
  deviceHosts ??= createDeviceHosts({
    async ssh(target, command) {
      return run(SSH, ['-T', '-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '--', target, command], undefined, 30000)
    },
    async adb(args) {
      const config = await settings(orca)
      return run(config.adbPath, args, undefined, 20000)
    },
    startTunnel(args) {
      const child = spawn(SSH, args, { detached: true, stdio: 'ignore', windowsHide: true, env: childEnv() })
      child.on('error', (error) => orca.log(`Device host tunnel failed: ${error.message}`))
      child.unref()
    },
    async processListing() {
      const result = await run(process.platform === 'win32' ? PS : 'ps', processListArgs(process.platform), undefined, 8000)
      return result.stdout
    },
    kill(pid) {
      try {
        process.kill(pid)
      } catch {}
    },
    portOpen: isPortOpen,
    delay(ms) {
      return new Promise<void>((resolveDelay) => setTimeout(resolveDelay, ms))
    },
    async load() {
      const stored = await orca.storage.get('deviceHosts')
      const value = (
        stored &&
        typeof stored === 'object' &&
        Array.isArray((stored as { hosts?: unknown }).hosts) &&
        Array.isArray((stored as { links?: unknown }).links)
      ) ? stored as unknown as HostsSaved : { hosts: [], links: [] }
      const config = await settings(orca)
      const target = config.remoteEnabled ? validateRemoteTarget(config.remoteDeviceTarget) : null
      if (target && !value.hosts.includes(target)) {
        return { ...value, hosts: [target, ...value.hosts] }
      }
      return value
    },
    async save(value) {
      await orca.storage.set('deviceHosts', value as unknown as Parameters<typeof orca.storage.set>[1])
    }
  })
  return deviceHosts
}

export function trackOwnedTunnel(child: ChildProcess, onError?: (error: Error) => void): void {
  adoptedPid = null
  ownedTunnel = child
  child.once('close', () => {
    if (ownedTunnel === child) ownedTunnel = null
  })
  child.once('error', (error) => {
    if (ownedTunnel === child) ownedTunnel = null
    onError?.(error)
  })
}

export function stopOwnedTunnel(): boolean {
  const child = ownedTunnel
  const pid = adoptedPid
  ownedTunnel = null
  adoptedPid = null
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill()
    return true
  }
  if (pid === null) return false
  try {
    process.kill(pid)
    return true
  } catch {
    return false
  }
}

export function isOwnedTunnelRunning(): boolean {
  if (ownedTunnel && ownedTunnel.exitCode === null && ownedTunnel.signalCode === null) return true
  if (adoptedPid !== null) {
    try {
      process.kill(adoptedPid, 0)
      return true
    } catch {}
  }
  return false
}

function killWithFallback(child: ChildProcess, graceMs = 1500): void {
  try { child.kill() } catch {}
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL') } catch {}
    }
  }, graceMs)
  timer.unref()
  child.once('close', () => clearTimeout(timer))
}

export function collectScreenshot(
  child: OwnedChildProcess,
  maxBytes = MAX_SCREENSHOT_BYTES,
  timeoutMs = SCREENSHOT_TIMEOUT_MS
): Promise<ScreenshotCapture> {
  return new Promise((resolveCapture) => {
    const chunks: Buffer[] = []
    let size = 0
    let stderr = ''
    let timedOut = false
    let tooLarge = false
    let settled = false
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => {
      clearTimeout(timer)
      if (forceKillTimer) clearTimeout(forceKillTimer)
      child.stdout.removeListener('data', onStdout)
      child.stderr.removeListener('data', onStderr)
      child.removeListener('error', onError)
      child.removeListener('close', onClose)
    }
    const finish = (result: ScreenshotCapture) => {
      if (settled) return
      settled = true
      cleanup()
      resolveCapture(result)
    }
    const terminate = () => {
      child.kill()
      forceKillTimer = setTimeout(() => child.kill('SIGKILL'), 1000)
    }
    const onStdout = (data: Buffer) => {
      if (tooLarge || timedOut) return
      if (size + data.length > maxBytes) {
        tooLarge = true
        terminate()
        return
      }
      chunks.push(data)
      size += data.length
    }
    const onStderr = (data: Buffer) => {
      stderr = appendBoundedOutput(stderr, data.toString(), MAX_SCREENSHOT_ERROR_CHARS)
    }
    const onError = (error: Error) => finish({
      code: -1,
      stderr: stderr || error.message,
      timedOut,
      tooLarge
    })
    const onClose = (code: number | null) => {
      const succeeded = code === 0 && !timedOut && !tooLarge
      finish({
        code: succeeded ? 0 : -1,
        image: succeeded ? Buffer.concat(chunks, size).toString('base64') : undefined,
        stderr: timedOut ? appendBoundedOutput(stderr, `Screenshot timed out after ${timeoutMs} ms.`, MAX_SCREENSHOT_ERROR_CHARS) : stderr,
        timedOut,
        tooLarge
      })
    }
    const timer = setTimeout(() => {
      timedOut = true
      terminate()
    }, timeoutMs)
    child.stdout.on('data', onStdout)
    child.stderr.on('data', onStderr)
    child.on('error', onError)
    child.on('close', onClose)
  })
}

async function detectedTools(rescan = false): Promise<ToolDetection> {
  if (rescan || toolDetection === null) {
    toolDetection = await detectTools(createDetectorDeps(run))
  }
  return toolDetection
}

async function rawSettings(orca: OrcaWorkerApi): Promise<Settings> {
  const stored = await orca.settings.get()
  const result = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS) as Array<keyof Settings>) {
    const value = stored[key]
    if (key === 'remoteEnabled') {
      if (typeof value === 'boolean') result.remoteEnabled = value
      continue
    }
    if (typeof value === 'string') {
      (result as unknown as Record<string, string>)[key] = value
    }
  }
  return result
}

async function toolsInfo(orca: OrcaWorkerApi, rescan = false): Promise<ToolsInfo> {
  const raw = await rawSettings(orca)
  const detected = await detectedTools(rescan)
  const r = resolveTools({ godot: raw.godotExecutable, adb: raw.adbPath, scrcpy: raw.scrcpyPath }, detected, existsSync)
  const result = {} as ToolsInfo
  for (const name of ['godot', 'adb', 'scrcpy'] as ToolName[]) {
    result[name] = {
      name,
      path: r[name].path,
      source: r[name].source,
      configured: r[name].configured,
      detected: r[name].detected,
      exists: r[name].path !== '' && existsSync(r[name].path)
    }
  }
  return result
}

async function settings(orca: OrcaWorkerApi): Promise<Settings> {
  const raw = await rawSettings(orca)
  const detected = await detectedTools()
  const r = resolveTools({ godot: raw.godotExecutable, adb: raw.adbPath, scrcpy: raw.scrcpyPath }, detected, existsSync)
  return {
    ...raw,
    godotExecutable: r.godot.path,
    adbPath: r.adb.path,
    scrcpyPath: r.scrcpy.path
  }
}

function resolveGodotExecutable(configured?: string): string {
  const trimmed = configured?.trim() ?? ''
  return trimmed && existsSync(trimmed) ? trimmed : ''
}

function godotLaunchError(configured?: string): string {
  const trimmed = configured?.trim() ?? ''
  if (trimmed) {
    return `Godot executable not found at ${trimmed}. Fix the path in Settings > Global Tools or press Auto-Detect Tools.`
  }
  return 'Godot executable not found. Press Auto-Detect Tools in Settings > Global Tools or set the path.'
}

function hasGodotProject(path: string): boolean {
  return Boolean(path) && existsSync(join(path, 'project.godot'))
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function parseGitWorktrees(stdout: string): Array<{ path: string; branch: string }> {
  return stdout.split(/\r?\n(?=worktree )/).flatMap((chunk) => {
    const path = chunk.match(/^worktree (.+)$/m)?.[1]
    const branch = chunk.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? ''
    return path ? [{ path, branch }] : []
  })
}

async function resolveProjects(orca: OrcaWorkerApi): Promise<ProjectResolution> {
  return resolvePicked(orca.storage, (cmd, args) => run(cmd, args), (await settings(orca)).defaultProjectRoot.trim())
}

function getSummary(text: string): GodotSummary {
  const summary: GodotSummary = { passed: 0, errors: 0, failures: 0, orphans: 0 }
  const patterns: Array<[keyof GodotSummary, RegExp]> = [
    ['passed', /(?:passed|passes?)\s*[:=]?\s*(\d+)|(\d+)[ \t]+passed/ig],
    ['errors', /errors?\s*[:=]?\s*(\d+)|(\d+)[ \t]+errors?/ig],
    ['failures', /failures?\s*[:=]?\s*(\d+)|(\d+)[ \t]+failures?/ig],
    ['orphans', /orphans?\s*[:=]?\s*(\d+)|(\d+)[ \t]+orphans?/ig]
  ]
  for (const [key, pattern] of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text))) summary[key] = Number(match[1] ?? match[2])
  }
  return summary
}

async function projectState(root: string): Promise<GodotProjectState> {
  const projectFileExists = existsSync(join(root, 'project.godot'))
  if (!projectFileExists) {
    return {
      projectRoot: root,
      projectFileExists: false,
      userDataDir: '',
      userDataError: 'Selected folder has no project.godot.'
    }
  }
  const discovery = discoverProject(root)
  return {
    projectRoot: root,
    projectFileExists,
    userDataDir: discovery.userDir,
    userDataError: discovery.userDirError
  }
}

async function activeRoot(orca: OrcaWorkerApi): Promise<string> {
  return (await resolveProjects(orca)).activePath
}

async function projectConfigInfo(orca: OrcaWorkerApi): Promise<ProjectConfigInfo> {
  const root = await activeRoot(orca)
  const stored = await rawSettings(orca)
  const legacy = {
    androidPackage: stored.packageName,
    androidPreset: stored.exportPreset,
    webPreset: stored.webExportPreset
  }
  if (root) {
    return loadProjectConfig(root, legacy)
  }
  const sources = Object.fromEntries(
    Object.keys(PROJECT_DEFAULTS).map((key) => [key, 'default'])
  ) as ProjectConfigInfo['sources']
  return {
    projectRoot: '',
    hasProject: false,
    values: { ...PROJECT_DEFAULTS },
    sources,
    discovered: {},
    override: {},
    overrideError: '',
    presets: [],
    tests: { runner: null, runnerLabel: 'No test runner detected', suites: [] },
    userDirError: 'Select a project folder first.'
  }
}

async function projectValues(orca: OrcaWorkerApi): Promise<ProjectConfig> {
  return (await projectConfigInfo(orca)).values
}

async function migrateRemoteEnabled(orca: OrcaWorkerApi): Promise<void> {
  if (typeof await orca.storage.get('remoteMigrated') === 'string') return
  const raw = await rawSettings(orca)
  if (!raw.remoteEnabled && raw.remoteDeviceTarget.trim() !== '') {
    await orca.settings.set('remoteEnabled', true)
  }
  await orca.storage.set('remoteMigrated', '1')
}

async function inspect(orca: OrcaWorkerApi): Promise<GodotProjectState> {
  const root = await activeRoot(orca)
  return root ? projectState(root) : {
    projectRoot: '',
    projectFileExists: false,
    userDataDir: '',
    userDataError: 'Select a project folder first.'
  }
}

// Records the FPS run (desktop Godot only) and reports processes the closed child left behind.
async function afterExit(orca: OrcaWorkerApi, game: GameProcess, pid: number | undefined, root?: string): Promise<void> {
  try {
    const fpsRun = root && game.id.startsWith('godot-') ? summarizeRun(game.id, game.label, game.fpsSamples, Date.now()) : null
    if (root && fpsRun) {
      const file = join(backupDir(root), 'fps-history.json')
      const previous = loadRuns(file)
      ensureIgnoredDir(backupDir(root))
      saveRuns(file, addRun(previous, fpsRun))
      output(orca, game.id, 'system', compareRun(previous.filter((item) => item.id === fpsRun.id), fpsRun).message)
    }
    if (pid && process.platform === 'win32') {
      await new Promise((resolveWait) => setTimeout(resolveWait, 3000))
      const listing = await run(PS, ['-NoProfile', '-NonInteractive', '-Command', orphanCommand(pid)], undefined, 8000)
      const text = formatOrphans(game.label, parseOrphans(listing.stdout))
      if (text) output(orca, game.id, 'system', text)
    }
  } catch (error) {
    orca.log(`afterExit failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function startOwned(
  orca: OrcaWorkerApi,
  id: string,
  label: string,
  cmd: string,
  args: string[],
  cwd?: string,
  summaryOnExit = false,
  showWindow = false // a GUI window started with windowsHide can stay invisible on Windows
): Promise<GameProcess> {
  if (owned.has(id)) throw new Error(`${label} is already running`)
  if (owned.size >= MAX_OWNED_PROCESSES) throw new Error('The maximum number of active Godot Builder processes is already running.')
  let child: OwnedChildProcess
  try {
    child = spawn(cmd, args, { cwd, windowsHide: !showWindow, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() })
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error))
  }
  const process: GameProcess = { id, label, status: 'running', fpsSamples: [] }
  owned.set(id, { child, process })
  let testOutput = ''
  let lastFpsSampleAt: number | null = null
  const filter = createOutputFilter()
  const streams: Record<'stdout' | 'stderr', OutputRateState & { pending: string }> = {
    stdout: { pending: '', windowStartedAt: Date.now(), routineLines: 0, suppressedLines: 0 },
    stderr: { pending: '', windowStartedAt: Date.now(), routineLines: 0, suppressedLines: 0 }
  }
  const isFpsSource = id.startsWith('godot-') || id.startsWith('android-godot-gles3-logcat-')

  const flushSuppressed = (stream: 'stdout' | 'stderr') => {
    const state = streams[stream]
    if (state.suppressedLines > 0) {
      output(orca, id, stream, `${state.suppressedLines} process log lines suppressed`)
      state.suppressedLines = 0
    }
  }

  const handleLine = (stream: 'stdout' | 'stderr', line: string) => {
    line = stripAnsi(line)
    if (isGodotPerfLine(line)) {
      const fps = parseGodotPerfFps(line)
      const at = Date.now()
      if (fps !== null && isFpsSource && shouldSampleFps(at, lastFpsSampleAt)) {
        process.fpsSamples = appendFpsSample(process.fpsSamples, { fps, at })
        lastFpsSampleAt = at
        emit(orca, 'game.process', process)
      }
      return
    }

    if (!line) return
    const item = filter(line)
    if (!item) return
    const visibleLine = item.text.length > MAX_OUTPUT_LINE_LENGTH
      ? `${item.text.slice(0, MAX_OUTPUT_LINE_LENGTH - 1)}…`
      : item.text
    const state = streams[stream]
    const slot = reserveOutputSlot(state, Date.now())
    if (slot.suppressed > 0) output(orca, id, stream, `${slot.suppressed} process log lines suppressed`)
    if (slot.emit) output(orca, id, stream, visibleLine)
  }

  const handleChunk = (stream: 'stdout' | 'stderr', data: Buffer) => {
    const text = data.toString()
    if (summaryOnExit) testOutput = (testOutput + text).slice(-MAX_TEST_OUTPUT_CHARS)
    const state = streams[stream]
    const lines = (state.pending + text).split(/\r\n|\n|\r/)
    state.pending = lines.pop() ?? ''
    for (const line of lines) handleLine(stream, line)
    if (state.pending.length > MAX_PENDING_LINE_LENGTH) {
      handleLine(stream, state.pending)
      state.pending = ''
    }
  }

  child.stdout.on('data', (data: Buffer) => handleChunk('stdout', data))
  child.stderr.on('data', (data: Buffer) => handleChunk('stderr', data))
  child.on('error', (error) => output(orca, id, 'system', error.message))
  let finished = false
  const finish = (code: number | null) => {
    if (finished) return
    finished = true
    for (const stream of ['stdout', 'stderr'] as const) {
      if (streams[stream].pending) handleLine(stream, streams[stream].pending)
      flushSuppressed(stream)
    }
    process.status = 'exited'
    process.exitCode = code ?? -1
    output(orca, id, 'system', `${label} exited with code ${process.exitCode}`)
    if (summaryOnExit) process.summary = getSummary(testOutput)
    owned.delete(id)
    emit(orca, 'game.process', process)
    void afterExit(orca, process, child.pid, cwd)
  }
  child.on('close', finish)
  // scrcpy leaves an adb daemon holding our pipes, so 'close' may never come: finish shortly after 'exit'.
  child.on('exit', (code) => { setTimeout(() => finish(code), 400) })
  try {
    await new Promise<void>((resolveStarted, rejectStarted) => {
      child.once('spawn', () => resolveStarted())
      child.once('error', rejectStarted)
    })
  } catch (error) {
    owned.delete(id)
    process.status = 'exited'
    process.exitCode = -1
    emit(orca, 'game.process', process)
    throw error
  }
  output(orca, id, 'system', `Started: ${cmd} ${args.join(' ')}`)
  emit(orca, 'game.process', process)
  return process
}

async function startGodot(
  orca: OrcaWorkerApi,
  mode: 'gles3' | 'vulkan' | 'editor' | 'import',
  root: string,
  executable: string,
  imported = false
): Promise<OperationResult> {
  // Always import first: synced/pulled assets keep a stale .godot cache (old meshes, "invalid UID"); a no-change import takes ~8 s.
  if (!imported && (mode === 'gles3' || mode === 'vulkan')) {
    const first = await startGodot(orca, 'import', root, executable)
    if (!first.ok) return first
    owned.get('godot-import')?.child.once('close', (code) => {
      if (code === 0) void startGodot(orca, mode, root, executable, true)
    })
    return { ...first, message: `Importing the project first; Play starts when it finishes.` }
  }
  const id = `godot-${mode}`
  const args = ['--path', root]
  const labels = { gles3: 'GLES3 Play', vulkan: 'Vulkan Play', editor: 'Godot Editor', import: 'Import Project' }
  if (mode === 'gles3') args.push('--rendering-method', 'gl_compatibility')
  // Without this, Vulkan Play inherits a gl_compatibility project default and runs OpenGL.
  if (mode === 'vulkan') args.push('--rendering-method', 'forward_plus')
  if (mode === 'editor') args.push('--editor')
  if (mode === 'import') args.push('--headless', '--editor', '--import', '--quit')
  try {
    return { ok: true, message: `${labels[mode]} started`, process: await startOwned(orca, id, labels[mode], executable, args, root, false, mode !== 'import') }
  } catch (error) {
    return { ok: false, message: `Could not start Godot: ${error instanceof Error ? error.message : String(error)}` }
  }
}

async function runGodot(orca: OrcaWorkerApi, mode: 'gles3' | 'vulkan' | 'editor' | 'import'): Promise<OperationResult> {
  const config = await settings(orca)
  const root = await activeRoot(orca)
  if (!root || !existsSync(join(root, 'project.godot'))) return { ok: false, message: 'Select a project folder containing project.godot.' }
  const executable = resolveGodotExecutable(config.godotExecutable)
  if (!executable) return { ok: false, message: godotLaunchError(config.godotExecutable) }
  return startGodot(orca, mode, root, executable)
}

async function restartGles3(orca: OrcaWorkerApi): Promise<OperationResult> {
  const current = owned.get('godot-gles3')
  if (!current) return { ok: false, message: 'GLES3 Play is not running.' }
  const stopped = await new Promise<boolean>((resolveStopped) => {
    const timer = setTimeout(() => resolveStopped(false), 10000)
    current.child.once('close', () => {
      clearTimeout(timer)
      resolveStopped(true)
    })
    killWithFallback(current.child)
  })
  if (!stopped) return { ok: false, message: 'GLES3 Play did not stop; restart cancelled.' }
  return runGodot(orca, 'gles3')
}

async function runTests(orca: OrcaWorkerApi, suite: string): Promise<OperationResult> {
  const config = await settings(orca)
  const root = await activeRoot(orca)
  if (!root || !existsSync(join(root, 'project.godot'))) return { ok: false, message: 'Select a project folder containing project.godot.' }
  const executable = resolveGodotExecutable(config.godotExecutable)
  if (!executable) return { ok: false, message: godotLaunchError(config.godotExecutable) }
  const found = detectTests({ ...nodeFileReader, ...nodeDirLister }, root)
  if (!found.runner) return { ok: false, message: 'No test runner detected. Install gdUnit4 or GUT in addons/.' }
  if (!found.suites.some((s) => s.id === suite)) return { ok: false, message: 'Unknown test suite.' }
  const args = testArgs(found.runner, root, suite)
  if (!args) return { ok: false, message: 'Unknown test suite.' }
  const id = `${found.runner}-${Date.now()}`
  try {
    return {
      ok: true,
      message: `Running ${suite} (${found.runnerLabel}).`,
      process: await startOwned(orca, id, `${found.runnerLabel} · ${suite}`, executable, args, root, true)
    }
  } catch (error) {
    return { ok: false, message: `Could not start ${found.runnerLabel}: ${error instanceof Error ? error.message : String(error)}` }
  }
}

function gdUnitArgs(root: string, suite: string): string[] {
  return testArgs('gdunit4', root, suite) ?? []
}

async function freshRun(orca: OrcaWorkerApi, confirmed: boolean, files: string[]): Promise<SaveResult> {
  const ops = getSaveOps(orca)
  const root = await activeRoot(orca)
  if (!root || !existsSync(join(root, 'project.godot'))) return { ok: false, message: 'Select a Godot project first.' }
  const config = await settings(orca)
  const executable = resolveGodotExecutable(config.godotExecutable)
  if (!executable) return { ok: false, message: `Fresh Run could not start: ${godotLaunchError(config.godotExecutable)} No files were changed.` }
  const prepared = await ops.freshRunPrepare(files, confirmed)
  if (!prepared.ok) return prepared
  const started = await startGodot(orca, 'gles3', root, executable)
  if (!started.ok) {
    const undone = prepared.safetyId ? await ops.undoFreshRun(prepared.safetyId) : null
    return { ok: false, message: `Fresh Run launch failed: ${started.message}${undone ? ` ${undone.message}` : ''}`, save: undone?.save ?? prepared.save, safetyId: prepared.safetyId }
  }
  return { ok: true, message: `Fresh Run started. ${prepared.message}`, save: await ops.inspect(), safetyId: prepared.safetyId }
}



async function stopOwned(orca: OrcaWorkerApi, id: string): Promise<OperationResult> {
  const item = owned.get(id)
  if (!item) return { ok: false, message: 'No owned child process with that id is running.' }
  killWithFallback(item.child)
  output(orca, id, 'system', 'Stop requested for the process started by Godot Builder.')
  return { ok: true, message: `Stop requested: ${item.process.label}` }
}

async function isPortOpen(port: number): Promise<boolean> {
  const { createConnection } = await import('node:net')
  return new Promise((resolveResult) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    const done = (connected: boolean) => { socket.destroy(); resolveResult(connected) }
    socket.setTimeout(800)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

async function adoptOrphanTunnel(target: string | null): Promise<void> {
  if (ownedTunnel && ownedTunnel.exitCode === null && ownedTunnel.signalCode === null) return
  // Assign only once the answer is known: status queries run concurrently and must not see a temporary null.
  let found: number | null = null
  if (target && await isPortOpen(5555)) {
    try {
      const result = process.platform === 'win32'
        ? await run(PS, processListArgs('win32'), undefined, 8000)
        : await run('ps', processListArgs(process.platform), undefined, 8000)
      found = findOwnTunnelPid(result.stdout, target)
    } catch {}
  }
  adoptedPid = found
}

async function androidState(
  orca: OrcaWorkerApi,
  serial?: string,
  options?: { includeRemote?: boolean }
): Promise<AndroidState> {
  const includeRemote = options?.includeRemote ?? true
  const config = await settings(orca)
  const remote = await getRemote(orca)
  const adb = new AdbDeviceProvider(createCommandRunner(run), config.adbPath)
  // A restarted adb server forgets connected device-server phones.
  await getDeviceHosts(orca).restore().catch(() => false)
  let [listing, status] = await Promise.all([
    adb.listDevices(),
    includeRemote
      ? remote.status()
      : remote.enabled
        ? Promise.resolve({ enabled: true, configured: validateRemoteTarget(config.remoteDeviceTarget) !== null, avd: lastRemoteAvd, tunnelRunning: false, tunnelOwned: isOwnedTunnelRunning() })
        : remote.status()
  ])
  const tunnelRunning = remote.enabled ? (includeRemote ? status.tunnelRunning : await isPortOpen(5555)) : false
  // adb only scans for emulators when its server starts, so one reached through a later tunnel stays invisible.
  if (tunnelRunning && listing.ok && !listing.devices.some((device) => device.serial === 'emulator-5554' || device.serial === '127.0.0.1:5555')) {
    await run(config.adbPath, ['connect', '127.0.0.1:5555'], undefined, 5000).catch(() => undefined)
    listing = await adb.listDevices()
  }
  // Once adb finds the emulator by itself, our connect entry is the same phone a second time.
  if (tunnelRunning && listing.devices.some((device) => device.serial === 'emulator-5554' && device.state === 'device') && listing.devices.some((device) => device.serial === '127.0.0.1:5555')) {
    await run(config.adbPath, ['disconnect', '127.0.0.1:5555'], undefined, 5000).catch(() => undefined)
    listing = await adb.listDevices()
  }
  if (tunnelRunning && listing.devices.some((d) => d.state === 'offline')) {
    await run(config.adbPath, ['reconnect', 'offline'], undefined, 5000).catch(() => undefined)
    listing = await adb.listDevices()
  }
  const devices = listing.devices
  const activeDevice = resolveAndroidDevice(devices, serial) ?? resolveAndroidDevice(devices)
  const awakeValue = activeDevice ? await orca.storage.get(`${KEEP_AWAKE_KEY}:${activeDevice.serial}`) : null
  return {
    connected: listing.ok && devices.some((device) => device.state === 'device'),
    devices,
    tunnelRunning,
    tunnelOwned: status.tunnelOwned,
    remoteEnabled: remote.enabled,
    remoteConfigured: status.configured,
    remoteAvd: status.avd,
    scrcpyAvailable: config.scrcpyPath !== '',
    keepAwake: typeof awakeValue === 'string',
    adbFound: config.adbPath !== '' && existsSync(config.adbPath),
    godotFound: resolveGodotExecutable(config.godotExecutable) !== ''
  }
}

export async function testSshConnection(
  config: Pick<Settings, 'remoteDeviceTarget' | 'remoteEmulatorBinary'>,
  runner: typeof run = run
): Promise<SshTestResult> {
  const target = validateRemoteTarget(config.remoteDeviceTarget)
  if (!target) {
    return {
      ok: false,
      target: '',
      reachable: false,
      binaryFound: null,
      message: 'Set Remote SSH target in Settings (e.g. user@10.0.0.5).'
    }
  }
  const bin = validateRemoteBinary(config.remoteEmulatorBinary)
  const command = bin
    ? `echo ok; if test -x ${formatRemoteBinary(bin)}; then echo EMULATOR_OK; else echo EMULATOR_MISSING; fi`
    : 'echo ok'
  const result = await runner(SSH, ['-T', '-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '--', target, command], undefined, 10000)
  const reachable = result.code === 0 && /^ok\r?$/m.test(result.stdout)
  const binaryFound = reachable && bin ? /EMULATOR_OK/.test(result.stdout) : null
  const raw = (result.stderr.trim() || result.stdout.trim())
  if (!reachable) {
    const hint = explainFailure(raw) ?? {
      title: 'SSH test failed',
      what: `ssh exited with code ${result.code}.`,
      todo: `Run ssh ${target} echo ok in a terminal to see the full error.`,
      raw: raw.slice(0, 2000)
    }
    return { ok: false, target, reachable: false, binaryFound: null, message: `SSH test failed: ${hint.title}.`, hint }
  }
  if (binaryFound === false) {
    const hint = { ...explainFailure('EMULATOR_MISSING')!, raw: `test -x ${bin} failed on ${target}` }
    return { ok: false, target, reachable: true, binaryFound: false, message: `SSH works, but the emulator binary ${bin} is not executable on ${target}.`, hint }
  }
  return {
    ok: true,
    target,
    reachable: true,
    binaryFound,
    message: binaryFound ? `SSH works and the emulator binary exists on ${target}.` : `SSH works on ${target}.`
  }
}

async function androidTunnel(orca: OrcaWorkerApi, action: 'start' | 'stop' | 'restart'): Promise<AndroidResult> {
  const config = await settings(orca)
  await adoptOrphanTunnel(validateRemoteTarget(config.remoteDeviceTarget))
  if (action === 'stop') {
    const stopped = stopOwnedTunnel()
    return {
      ok: true,
      message: stopped ? 'Godot Builder ADB tunnel stopped.' : 'No Godot Builder-owned ADB tunnel is running; existing tunnels were left untouched.',
      state: await androidState(orca)
    }
  }
  const target = validateRemoteTarget(config.remoteDeviceTarget)
  if (!target) return { ok: false, message: 'Set a remote device target in Settings.', state: await androidState(orca) }
  let stoppedOwned = false
  if (action === 'restart') stoppedOwned = stopOwnedTunnel()
  for (let attempt = 0; stoppedOwned && attempt < 10 && await isPortOpen(5555); attempt += 1) {
    await new Promise((resolveResult) => setTimeout(resolveResult, 300))
  }
  if (await isPortOpen(5555)) {
    const message = action === 'restart'
      ? 'Cannot restart the ADB tunnel because port 5555 is still occupied; the existing tunnel was left untouched.'
      : 'An ADB tunnel is already listening; Godot Builder did not start or claim it.'
    return { ok: action === 'start', message, state: await androidState(orca) }
  }
  const child = spawn(SSH, [
    '-N', '-L', '127.0.0.1:5554:127.0.0.1:5554', '-L', '127.0.0.1:5555:127.0.0.1:5555',
    '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '-o', 'ExitOnForwardFailure=yes',
    '-o', 'BatchMode=yes', '--', target
  ], { detached: true, stdio: 'ignore', windowsHide: true, env: childEnv() })
  trackOwnedTunnel(child, (error) => orca.log(`ADB tunnel process failed: ${error.message}`))
  child.unref()
  for (let attempt = 0; attempt < 10 && !(await isPortOpen(5555)); attempt++) {
    await new Promise((resolveResult) => setTimeout(resolveResult, 300))
  }
  if (!isOwnedTunnelRunning() || !(await isPortOpen(5555))) {
    stopOwnedTunnel()
    const probe = await testSshConnection(config)
    const message = probe.reachable
      ? 'ADB tunnel failed to open port 5555 although SSH works; check that adb listens on 5555 on the remote host.'
      : `ADB tunnel failed to open port 5555. ${probe.hint?.raw || probe.message}`
    return { ok: false, message, state: await androidState(orca) }
  }
  return { ok: true, message: 'ADB tunnel active on 127.0.0.1:5555.', state: await androidState(orca) }
}

async function androidAvd(orca: OrcaWorkerApi, action: 'start' | 'stop'): Promise<AndroidResult> {
  const config = await settings(orca)
  const target = validateRemoteTarget(config.remoteDeviceTarget)
  const avd = config.remoteAvdName.trim()
  if (!target || !NAME_RE.test(avd)) return { ok: false, message: 'Configure a valid remote target and AVD name.', state: await androidState(orca) }
  const quotedAvd = shellQuote(avd)
  const pattern = shellQuote('[q]emu-system.*' + avd)
  let cmd: string
  if (action === 'start') {
    const binary = validateRemoteBinary(config.remoteEmulatorBinary)
    if (!binary) return { ok: false, message: 'Configure a valid remote emulator binary.', state: await androidState(orca) }
    const bin = formatRemoteBinary(binary)
    cmd = `if [ ! -x ${bin} ]; then echo "EMULATOR_MISSING: ${binary}" >&2; exit 3; fi; if ! pgrep -f ${pattern} >/dev/null; then rm -f ~/.android/avd/${quotedAvd}.avd/*.lock; nohup ${bin} -avd ${quotedAvd} -no-window -no-audio -no-boot-anim -no-snapshot-load -gpu swiftshader_indirect >/tmp/${avd}.log 2>&1 </dev/null & echo STARTED; else echo ALREADY_RUNNING; fi`
  } else {
    cmd = `pkill -f ${pattern} 2>/dev/null || true; for i in 1 2 3; do pgrep -f ${pattern} >/dev/null || break; sleep 1; done; if pgrep -f ${pattern} >/dev/null; then pkill -9 -f ${pattern} 2>/dev/null || true; sleep 1; fi; if pgrep -f ${pattern} >/dev/null; then echo FAILED_TO_STOP; exit 1; fi; rm -f ~/.android/avd/${quotedAvd}.avd/*.lock; echo STOPPED`
  }
  const result = await run(SSH, ['-T', '-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '--', target, cmd], undefined, 20000)
  return { ok: result.code === 0, message: (result.stdout + result.stderr).trim() || `Remote AVD action failed (ssh exit code ${result.code}).`, state: await androidState(orca) }
}

function sshOps(orca: OrcaWorkerApi): RemoteOps {
  return {
    async status() {
      const config = await settings(orca)
      const target = validateRemoteTarget(config.remoteDeviceTarget)
      const avd = config.remoteAvdName.trim()
      const check = target && NAME_RE.test(avd)
        ? await run(SSH, ['-T', '-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=3', '--', target, `pgrep -af ${shellQuote('[q]emu-system.*' + avd)}`], undefined, 3000)
        : { code: -1, stdout: '', stderr: '' }
      lastRemoteAvd = check.code === 0 ? check.stdout.match(/-avd\s+(\S+)/)?.[1] ?? avd : null
      await adoptOrphanTunnel(target)
      return { configured: target !== null, avd: lastRemoteAvd, tunnelRunning: await isPortOpen(5555), tunnelOwned: isOwnedTunnelRunning() }
    },
    async testConnection() { return testSshConnection(await settings(orca)) },
    async tunnel(action) { const r = await androidTunnel(orca, action); return { ok: r.ok, message: r.message } },
    async avd(action) { const r = await androidAvd(orca, action); return { ok: r.ok, message: r.message } }
  }
}

async function getRemote(orca: OrcaWorkerApi): Promise<RemoteProvider> {
  return selectRemoteProvider((await settings(orca)).remoteEnabled, sshOps(orca))
}

async function withDevice(
  orca: OrcaWorkerApi,
  serial: string | undefined,
  action: (config: Settings, serial: string) => Promise<AndroidResult>
): Promise<AndroidResult> {
  const config = await settings(orca)
  const listing = await new AdbDeviceProvider(createCommandRunner(run), config.adbPath).listDevices()
  const device = resolveAndroidDevice(listing.devices, serial)
  if (!device) {
    const message = serial
      ? `Selected Android device "${serial}" is no longer connected. Refresh devices.`
      : 'No connected Android device.'
    return { ok: false, message, state: await androidState(orca, serial, { includeRemote: false }) }
  }
  return action(config, device.serial)
}

async function buildAndroidArtifact(
  orca: OrcaWorkerApi,
  artifact: AndroidArtifact,
  input: { versionName?: string; versionCode?: string } = {}
): Promise<AndroidResult> {
  if (godotJobs.has('android-build')) return { ok: false, message: 'An Android build is already running.', state: await androidState(orca) }
  const config = await settings(orca)
  const root = await activeRoot(orca)
  if (!root || !existsSync(join(root, 'project.godot'))) return { ok: false, message: 'Select a Godot project before building.', state: await androidState(orca) }
  const executable = resolveGodotExecutable(config.godotExecutable)
  if (!executable) return { ok: false, message: godotLaunchError(config.godotExecutable), state: await androidState(orca) }
  const values = await projectValues(orca)
  if (!values.androidPreset) return { ok: false, message: 'No Android export preset found. Create one in Godot (Project > Export) or set it in Settings > Project Settings.', state: await androidState(orca) }
  let cfg = (() => { try { return readFileSync(join(root, 'export_presets.cfg'), 'utf8') } catch { return '' } })()
  const preset = pickAndroidPreset(parseExportPresets(cfg), values.androidPreset, artifact === 'aab')
  if (preset === null) {
    const message = artifact === 'aab'
      ? 'No Android preset exports AAB. In Godot: Project > Export, duplicate the Android preset, enable "Use Gradle Build" and set "Export Format" to "Export AAB".'
      : 'No Android preset exports APK. In Godot: Project > Export, add an Android preset with "Export Format" set to "Export APK".'
    return { ok: false, message, state: await androidState(orca) }
  }
  const versionCode = (input.versionCode ?? '').trim()
  const versionName = (input.versionName ?? '').trim()
  if (versionCode || versionName) {
    try {
      cfg = setPresetVersion(cfg, preset, versionCode, versionName)
      writeFileSync(join(root, 'export_presets.cfg'), cfg)
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error), state: await androidState(orca) }
    }
  }
  const destination = androidArtifactPath(root, artifact)
  mkdirSync(join(root, 'build'), { recursive: true })
  const startedAt = Date.now()
  androidJob = { artifact, running: true, startedAt, finishedAt: 0, ok: false, message: `Android ${artifact.toUpperCase()} export started` }
  godotJobs.set('android-build', 'Android export')
  void (async () => {
    const liveOutput = createCommandOutputForwarder(orca, 'android-build')
    output(orca, 'android-build', 'system', `Exporting Android ${artifact.toUpperCase()} with Godot preset "${preset}"…`)
    let result: CommandResult = { code: -1, stdout: '', stderr: '' }
    let exported = false
    let message = ''
    let details = ''
    try {
      result = await godotRunner(
        executable,
        godotExportArgs(root, preset, destination, artifact),
        root,
        20 * 60 * 1000,
        liveOutput.write,
        // A leftover Gradle daemon keeps Godot's output pipe open, so headless Godot never exits.
        childEnv({ ...process.env, GRADLE_OPTS: [process.env.GRADLE_OPTS, '-Dorg.gradle.daemon=false'].filter(Boolean).join(' ') })
      )
      exported = result.code === 0 && (() => {
        try { return statSync(destination).mtimeMs >= startedAt - 2000 } catch { return false }
      })()
      message = exported
        ? `Android ${artifact.toUpperCase()} exported to ${destination}`
        : result.code !== 0
          ? result.stderr.trim() || `Android ${artifact.toUpperCase()} export failed.`
          : `Godot finished without creating the Android ${artifact.toUpperCase()}.`
      if (exported) {
        // shortcut: package/version come from export_presets.cfg, not the artifact (no aapt2/bundletool here); read the artifact manifest if presets drift
        const signer = signerKind(await run('jarsigner', ['-verify', '-certs', destination], undefined, 30000).then((r) => `${r.stdout}\n${r.stderr}`, () => ''))
        details = ` (${describeArtifact(statSync(destination).size, parsePresetInfo(cfg, preset), signer)}).${signingWarning(artifact, signer)}`
      }
    } catch (error) {
      exported = false
      message = `Android ${artifact.toUpperCase()} export failed: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      liveOutput.flush()
      godotJobs.delete('android-build')
    }
    const finalMessage = message + details
    androidJob = { artifact, running: false, startedAt, finishedAt: Date.now(), ok: exported, message: finalMessage }
    output(orca, 'android-build', 'system', finalMessage)
  })()
  return { ok: true, message: `Android ${artifact.toUpperCase()} export started…`, state: await androidState(orca) }
}

let webJob: WebBuildJob | null = null

async function webState(orca: OrcaWorkerApi): Promise<WebState> {
  const cfg = await projectConfigInfo(orca)
  const root = cfg.projectRoot
  const hasProject = cfg.hasProject
  const preset = cfg.values.webPreset
  const custom = cfg.values.customWebBuildCmd.trim()
  const outputDir = hasProject ? join(root, cfg.values.webOutputDir) : ''
  const names = hasProject ? readExportPresetNames(root) : null
  const files = hasProject ? webBuildFiles(outputDir) : []
  return {
    projectRoot: hasProject ? root : '',
    outputDir,
    preset,
    presetFound: hasProject ? Boolean(names?.includes(preset)) : null,
    presetNames: names ?? [],
    script: custom !== '',
    runner: custom ? 'custom-web' : 'godot-web',
    customCommand: custom,
    job: webJob,
    templatesMissing: webTemplatesMissing(),
    built: files.some((file) => file.name === 'index.html'),
    files,
    serving: Boolean(webServerUrl()),
    url: webServerUrl()
  }
}

// A command from the project's own .godot-builder.json is untrusted (git/server mirrors): ask once per command.
let pendingWebCmd = ''

async function buildWeb(orca: OrcaWorkerApi): Promise<WebResult> {
  const cfg = await projectConfigInfo(orca)
  const values = cfg.values
  const cmd = values.customWebBuildCmd.trim()
  if (cmd !== '' && cfg.sources.customWebBuildCmd === 'override') {
    const key = `webCmdApproved:${cfg.projectRoot}`
    if (await orca.storage.get(key) !== cmd) {
      const marker = `${cfg.projectRoot}\n${cmd}`
      if (pendingWebCmd !== marker) {
        pendingWebCmd = marker
        return { ok: false, message: `This project's .godot-builder.json wants to run a shell command: ${cmd}\nOnly continue if you trust the project. Press Build Web again to approve it.`, state: await webState(orca) }
      }
      await orca.storage.set(key, cmd)
      pendingWebCmd = ''
    }
  }
  const config = await settings(orca)
  const root = await activeRoot(orca)
  if (!root || !existsSync(join(root, 'project.godot'))) {
    return { ok: false, message: 'Select a Godot project before building.', state: await webState(orca) }
  }
  const executable = resolveGodotExecutable(config.godotExecutable)
  if (!executable) {
    return { ok: false, message: godotLaunchError(config.godotExecutable), state: await webState(orca) }
  }
  const preset = values.webPreset
  if (values.customWebBuildCmd.trim() === '') {
    if (!preset) {
      return { ok: false, message: 'No Web export preset found. Create one in Godot (Project > Export > Add > Web) or set it in Settings > Project Settings.', state: await webState(orca) }
    }
    const names = readExportPresetNames(root)
    if (!names?.includes(preset)) {
      const hint = webPresetHint(preset, names)
      return { ok: false, message: hint.what, hint, state: await webState(orca) }
    }
  }
  if (godotJobs.has('web-build')) return { ok: false, message: 'A Web build is already running.', state: await webState(orca) }
  const plan = planWebExport({
    platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
    projectRoot: root, godot: executable, preset: values.webPreset, outputDir: values.webOutputDir,
    customCommand: values.customWebBuildCmd, gitBash: gitBashPath(), comSpec: process.env.ComSpec
  })
  if (plan.error) return { ok: false, message: plan.error, state: await webState(orca) }
  mkdirSync(plan.outputDir, { recursive: true })
  const script = values.customWebBuildCmd.trim() !== ''
  const startedAt = Date.now()
  godotJobs.set('web-build', 'Web build')
  webJob = { running: true, startedAt, finishedAt: 0, ok: false, message: 'Web build started', hint: null, script }
  void runWebBuild(orca, { plan, script, startedAt })
  const message = script
    ? 'Web build started with your Custom Web build command.'
    : `Web build started with Godot preset "${preset}" (import, then export).`
  return { ok: true, message, state: await webState(orca) }
}

async function runWebBuild(orca: OrcaWorkerApi, job: { plan: ExportPlan; script: boolean; startedAt: number }): Promise<void> {
  const { plan, script, startedAt } = job
  const liveOutput = createCommandOutputForwarder(orca, 'web-build')
  let result: CommandResult = { code: 0, stdout: '', stderr: '' }
  try {
    for (const step of plan.steps) {
      output(orca, 'web-build', 'system', `${step.label}…`)
      result = await godotRunner(step.command, step.args, step.cwd, script ? WEB_SCRIPT_TIMEOUT_MS : WEB_BUILD_TIMEOUT_MS, liveOutput.write, childEnv({ ...process.env, ...step.env }))
      if (result.code !== 0) break
    }
  } catch (error) {
    const message = `Web build crashed: ${error instanceof Error ? error.message : String(error)}`
    webJob = { running: false, startedAt, finishedAt: Date.now(), ok: false, message, hint: null, script }
    output(orca, 'web-build', 'system', message)
    return
  } finally {
    godotJobs.delete('web-build')
  }
  liveOutput.flush()
  const missing = WEB_FILES.filter((name) => {
    try {
      return statSync(join(plan.outputDir, name)).mtimeMs < startedAt - 2000
    } catch {
      return true
    }
  })
  const timedOut = result.code === -1 && result.stderr.trimEnd().endsWith('Command timed out.')
  const exported = result.code === 0 && missing.length === 0
  const errors = liveOutput.errors
  const logs = ''
  const errorLines = errors.length
    ? errors
    : [...new Set(logs.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && GODOT_ERROR_RE.test(line)))].slice(0, 5).map((line) => line.slice(0, 300))
  let message: string
  if (exported) {
    message = `Web build exported to ${plan.outputDir} (exit 0; ${WEB_FILES.join(', ')} present).`
  } else {
    message = `Web export failed (${timedOut ? 'timed out' : `exit ${result.code}`}).` +
      (missing.length ? ` Missing after build: ${missing.join(', ')}.` : '') +
      (errorLines.length ? ` Godot errors: ${errorLines.slice(0, 3).join(' | ')}` : '')
    if (script) message += ' Check the console output above and your Custom Web build command.'
    message = message.slice(0, 2000)
  }
  let hint: WebResult['hint']
  if (!exported) {
    hint = explainFailure(`${result.stderr}\n${result.stdout}\n${logs}`.slice(-20000)) ??
      (webTemplatesMissing() === true
        ? { ...WEB_TEMPLATES_HINT, raw: message }
        : errorLines.length
          ? { title: 'Godot reported errors during the Web export', what: message, todo: 'Fix the first ERROR lines (for example a missing res:// resource used by an export plugin), then press Build Web again.', raw: errorLines.join('\n') }
          : undefined)
  }
  webJob = { running: false, startedAt, finishedAt: Date.now(), ok: exported, message, hint: hint ?? null, script }
  output(orca, 'web-build', 'system', message)
}

async function serveWebBuild(orca: OrcaWorkerApi, action: 'start' | 'stop'): Promise<WebResult> {
  if (action === 'stop') {
    const stopped = await stopWeb()
    return { ok: true, message: stopped ? 'Local web server stopped.' : 'Local web server was not running.', state: await webState(orca) }
  }
  const state = await webState(orca)
  if (!state.projectRoot) return { ok: false, message: 'Select a Godot project first.', state }
  if (!state.built) return { ok: false, message: `Build Web first: no index.html in ${state.outputDir} yet.`, state }
  try {
    const { url } = await serveWeb(state.outputDir)
    output(orca, 'web-server', 'system', `Serving ${state.outputDir} at ${url}`)
    return { ok: true, message: `Serving ${url}`, state: await webState(orca) }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error), state }
  }
}

async function installApk(orca: OrcaWorkerApi, serial?: string): Promise<AndroidResult> {
  const config = await settings(orca)
  const root = await activeRoot(orca)
  if (!root) return { ok: false, message: 'Select a project first.', state: await androidState(orca, serial, { includeRemote: false }) }
  return withDevice(orca, serial, async (_cfg, selectedSerial) => {
    const apk = androidArtifactPath(root, 'apk')
    if (!existsSync(apk)) return { ok: false, message: 'Build the APK before installing.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    const liveOutput = createCommandOutputForwarder(orca, 'android-install')
    output(orca, 'android-install', 'system', `Installing APK on ${selectedSerial}…`)
    const result = await run(config.adbPath, apkInstallArgs(selectedSerial, apk), undefined, 120000, liveOutput.write)
    liveOutput.flush()
    const message = (result.stdout + result.stderr).trim() || (result.code === 0 ? `APK installed on ${selectedSerial}.` : 'APK install failed.')
    output(orca, 'android-install', 'system', message)
    return { ok: result.code === 0, message, state: await androidState(orca, selectedSerial, { includeRemote: false }) }
  })
}

async function androidPackage(orca: OrcaWorkerApi, action: 'launch' | 'stop' | 'uninstall', serial?: string): Promise<AndroidResult> {
  const config = await settings(orca)
  const values = await projectValues(orca)
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(values.androidPackage)) {
    return { ok: false, message: 'No Android package found. Add package/unique_name to your Android export preset or set it in Settings > Project Settings.', state: await androidState(orca, serial, { includeRemote: false }) }
  }
  return withDevice(orca, serial, async (_cfg, selectedSerial) => {
    const args = action === 'launch'
      ? ['-s', selectedSerial, 'shell', 'monkey', '-p', values.androidPackage, '1']
      : action === 'stop'
        ? ['-s', selectedSerial, 'shell', 'am', 'force-stop', values.androidPackage]
        : ['-s', selectedSerial, 'uninstall', values.androidPackage]
    const result = await run(config.adbPath, args, undefined, 20000)
    const combined = (result.stdout + result.stderr).trim()
    let ok = false
    let fallback = ''
    if (action === 'launch') {
      ok = result.code === 0 && !/monkey aborted|No activities found/i.test(combined)
      fallback = ok ? 'Package launched.' : 'Package launch failed.'
    } else if (action === 'stop') {
      ok = result.code === 0 && !/\b(error|exception|failure)\b/i.test(combined)
      fallback = ok ? 'Package force-stopped.' : 'Package stop failed.'
    } else {
      ok = result.code === 0 && !/Failure\s*\[/i.test(combined)
      fallback = ok ? 'Package uninstalled.' : 'Package uninstall failed.'
    }
    return { ok, message: combined || fallback, state: await androidState(orca, selectedSerial, { includeRemote: false }) }
  })
}

async function startAndroidProcess(orca: OrcaWorkerApi, label: string, serial?: string): Promise<AndroidResult> {
  return withDevice(orca, serial, async (config, selectedSerial) => {
    try {
      const id = `android-scrcpy-${selectedSerial}`
      await startOwned(orca, id, label, config.scrcpyPath || 'scrcpy', ['-s', selectedSerial], undefined, false, true)
      return { ok: true, message: `${label} started.`, state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error), state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    }
  })
}

async function screencap(orca: OrcaWorkerApi, serial?: string): Promise<AndroidResult> {
  return withDevice(orca, serial, async (config, selectedSerial) => {
    const state = await androidState(orca, selectedSerial, { includeRemote: false })
    const child = spawn(config.adbPath, ['-s', selectedSerial, 'exec-out', 'screencap', '-p'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const capture = await collectScreenshot(child)
    if (capture.tooLarge) return { ok: false, message: `Screenshot exceeds the ${MAX_SCREENSHOT_BYTES}-byte limit.`, state }
    if (capture.timedOut) return { ok: false, message: capture.stderr, state }
    if (capture.code !== 0 || !capture.image) return { ok: false, message: capture.stderr || 'Screenshot failed.', state }
    // Saved here: the panel's save dialog needs a fresh click, which is gone once adb has answered.
    const folder = join(homedir(), 'Downloads')
    const file = join(folder, `android-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
    mkdirSync(folder, { recursive: true })
    writeFileSync(file, Buffer.from(capture.image, 'base64'))
    return { ok: true, message: `Screenshot saved to ${file}`, state }
  })
}

async function keepAwake(orca: OrcaWorkerApi, enabled: boolean, serial?: string): Promise<AndroidResult> {
  return withDevice(orca, serial, async (config, selectedSerial) => {
    const key = `${KEEP_AWAKE_KEY}:${selectedSerial}`
    const stored = await orca.storage.get(key)
    if (enabled) {
      if (typeof stored === 'string') return { ok: true, message: 'Keep-Awake is already enabled.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
      const current = await run(config.adbPath, ['-s', selectedSerial, 'shell', 'settings', 'get', 'system', 'screen_off_timeout'])
      const currentValue = current.stdout.trim()
      if (current.code !== 0 || !/^\d+$/.test(currentValue)) {
        return { ok: false, message: current.stderr.trim() || 'Could not read the original screen timeout.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
      }
      const changed = await run(config.adbPath, ['-s', selectedSerial, 'shell', 'settings', 'put', 'system', 'screen_off_timeout', '2147483647'])
      if (changed.code === 0) await orca.storage.set(key, currentValue)
      return { ok: changed.code === 0, message: changed.code === 0 ? 'Keep-Awake enabled; original timeout saved for restore.' : changed.stderr.trim() || 'Could not enable Keep-Awake.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    }
    if (typeof stored !== 'string') return { ok: false, message: 'No original screen timeout is saved for this device.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    if (!/^\d+$/.test(stored)) return { ok: false, message: 'Saved screen timeout is invalid; clear and re-enable Keep-Awake.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    const changed = await run(config.adbPath, ['-s', selectedSerial, 'shell', 'settings', 'put', 'system', 'screen_off_timeout', stored])
    if (changed.code === 0) await orca.storage.delete(key)
    return { ok: changed.code === 0, message: changed.code === 0 ? `Original screen timeout restored (${stored} ms).` : changed.stderr.trim() || 'Could not restore the screen timeout.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
  })
}

async function logcat(orca: OrcaWorkerApi, enabled: boolean, serial?: string): Promise<AndroidResult> {
  if (!enabled) {
    const processId = serial ? `android-godot-gles3-logcat-${serial}` : undefined
    const item = processId
      ? (owned.has(processId) ? [processId, owned.get(processId)!] as const : undefined)
      : [...owned.entries()].find(([id]) => id.startsWith('android-godot-gles3-logcat'))
    return item
      ? stopOwned(orca, item[0]).then(async (result) => ({ ...result, state: await androidState(orca, serial, { includeRemote: false }) }))
      : { ok: true, message: 'Logcat is not running.', state: await androidState(orca, serial, { includeRemote: false }) }
  }
  return withDevice(orca, serial, async (config, selectedSerial) => {
    try {
      await startOwned(orca, `android-godot-gles3-logcat-${selectedSerial}`, 'Godot / GLES3 logcat', config.adbPath, ['-s', selectedSerial, 'logcat', '-v', 'time', '-s', 'Godot:V', 'GLES3:V'])
      return { ok: true, message: 'Godot / GLES3 logcat started.', state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error), state: await androidState(orca, selectedSerial, { includeRemote: false }) }
    }
  })
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  await migrateRemoteEnabled(orca).catch(() => undefined)
  // Orca validates panel answers as strict JSON; undefined fields would make it reject the whole answer.
  const handle = ((name: string, fn: (input: never, context: never) => unknown) =>
    orca.panels.handle(name, async (input, context) => jsonSafe(await fn(input as never, context as never)))) as OrcaWorkerApi['panels']['handle']
  // A server mirror has no .git: ask the server for its branch.
  handle('game.projects', async () => {
    const resolution = await resolveProjects(orca)
    const git = resolution.activePath ? await gitRepo.info(resolution.activePath) : null
    return git ? { ...resolution, ...git } : resolution
  })
  handle('game.switchBranch', async ({ branch }) => {
    const blocker = godotBlocker()
    if (blocker) return { ok: false, message: `Stop ${blocker} before switching branches.` }
    const { activePath } = await resolveProjects(orca)
    return activePath ? gitRepo.switchTo(activePath, branch) : { ok: false, message: 'No project folder selected.' }
  })
  handle('game.selectProject', async ({ path }) => {
    if (!path.trim()) {
      await orca.storage.delete(SELECTED_PROJECT)
      return { ok: true, message: 'Project folder cleared.' }
    }
    const selected = resolve(path)
    if (!existsSync(selected)) return { ok: false, message: 'Project folder does not exist.' }
    await rememberProject(orca.storage, selected)
    return { ok: true, message: selected }
  })
  // The dialog stays open while the user browses, hence the long timeout.
  handle('game.pickFolder', async () => pickFolder((cmd, args) => run(cmd, args, undefined, 115000)))
  handle('game.inspect', async () => inspect(orca))
  handle('game.run', async ({ mode }) => runGodot(orca, mode))
  handle('game.restartGles3', async () => restartGles3(orca))
  handle('game.freshRun', async ({ confirmed, files }) => freshRun(orca, confirmed, files))
  handle('game.test', async ({ suite }) => runTests(orca, suite))
  handle('save.inspect', async () => getSaveOps(orca).inspect())
  handle('save.snapshot', async ({ name }) => getSaveOps(orca).snapshot(name))
  handle('save.restore', async ({ id, mode, confirmed }) => getSaveOps(orca).restore(id, mode, confirmed))
  handle('save.delete', async ({ id }) => getSaveOps(orca).remove(id))
  handle('game.stop', async ({ id }) => stopOwned(orca, id))
  handle('game.processes', async () => ({ processes: [...owned.values()].map((item) => item.process) }))
  handle('game.copyOutput', async ({ text }) => {
    if (!text.trim()) return { ok: false, message: 'No visible console output to copy.' }
    const [command, args]: [string, string[]] = process.platform === 'win32'
      ? [PS, ['-NoProfile', '-Command', '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())']]
      : process.platform === 'darwin' ? ['pbcopy', []]
      : process.env.WAYLAND_DISPLAY ? ['wl-copy', []] : ['xclip', ['-selection', 'clipboard']]
    const result = await new Promise<boolean>((resolveResult) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const settle = (value: boolean) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        resolveResult(value)
      }
      const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
      child.stdin.on('error', () => {})
      child.on('error', () => settle(false))
      child.on('close', (code) => settle(code === 0))
      timer = setTimeout(() => {
        try { child.kill() } catch {}
        settle(false)
      }, 5000)
      child.stdin.write(text)
      child.stdin.end()
    })
    return { ok: result, message: result ? 'Console output copied.' : 'Clipboard is unavailable.' }
  })
  handle('android.inspect', async (data?: { serial?: string }) =>
    androidState(orca, data?.serial)
  )
  handle('android.testSsh', async () => (await getRemote(orca)).testConnection())
  handle('tools.detect', async ({ rescan }) => toolsInfo(orca, rescan === true))
  const prereqs = createPrereqs({
    env: childEnv(),
    detect: async () => {
      const t = await toolsInfo(orca, true)
      const out: Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>> = {}
      for (const n of ['godot', 'adb', 'scrcpy'] as const) if (t[n].exists) out[n] = { path: t[n].path }
      return out
    }
  })
  handle('prereq.status', async () => prereqs.status())
  const skillInstaller = createSkillInstaller()
  try { skillInstaller.sync() } catch { /* never block startup */ }
  handle('skill.status', async () => skillInstaller.status())
  handle('skill.install', async (input?: { id?: string }) => skillInstaller.install(input?.id))
  handle('skill.installServer', async (input: { target?: string }) => installServerSkill({ target: input?.target ?? '', exec: defaultExec, env: childEnv() }))
  handle('prereq.install', async (input: { id: string }) => {
    const r = await prereqs.install(input?.id ?? '')
    toolDetection = null
    return r
  })
  handle('project.config', async () => projectConfigInfo(orca))
  handle('project.saveOverride', async ({ values }) => {
    const root = await activeRoot(orca)
    if (!root) return { ok: false, message: 'Select a project folder first.' }
    const saved = saveProjectOverride(root, values)
    return { ...saved, config: await projectConfigInfo(orca) }
  })
  handle('android.tunnel', async ({ action }) => { const r = await (await getRemote(orca)).tunnel(action); return { ...r, state: await androidState(orca) } })
  handle('android.avd', async ({ action }) => { const r = await (await getRemote(orca)).avd(action); return { ...r, state: await androidState(orca) } })
  handle('android.build', async (input?: { versionName?: string; versionCode?: string }) => buildAndroidArtifact(orca, 'apk', input))
  handle('android.buildAab', async (input?: { versionName?: string; versionCode?: string }) => buildAndroidArtifact(orca, 'aab', input))
  handle('android.job', async () => {
    let version: AndroidVersion | null = null
    try {
      const root = await activeRoot(orca)
      if (root) {
        const values = await projectValues(orca)
        const cfg = readFileSync(join(root, 'export_presets.cfg'), 'utf8')
        const parsed = parseExportPresets(cfg)
        const preset = pickAndroidPreset(parsed, values.androidPreset, true) ?? pickAndroidPreset(parsed, values.androidPreset, false)
        const found = preset ? parsed.find((item) => item.name === preset) : undefined
        if (found) version = { name: found.versionName, code: found.versionCode }
      }
    } catch {}
    return { job: androidJob, version }
  })
  handle('android.install', async ({ serial }) => installApk(orca, serial))
  handle('android.package', async ({ action, serial }) => androidPackage(orca, action, serial))
  handle('android.scrcpy', async ({ serial }) => startAndroidProcess(orca, 'scrcpy', serial))
  handle('android.frame', async ({ serial }: { serial?: string }) => {
    if (!isSerial(serial)) return { ok: false, message: 'No device selected.' }
    const config = await settings(orca)
    const child = spawn(config.adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const c = await collectScreenshot(child, MAX_SCREENSHOT_BYTES, 10000)
    if (c.tooLarge || c.timedOut || c.code !== 0 || !c.image) return { ok: false, message: c.stderr || 'Frame failed.' }
    // Replies are capped at 1 MiB, so shrink the frame until its base64 fits.
    const src = Buffer.from(c.image, 'base64')
    for (const w of [540, 400, 300, 220]) {
      const d = downscalePng(src, w)
      if (d && (d.png.length * 4) / 3 < 900_000) return { ok: true, message: '', image: d.png.toString('base64'), width: d.srcWidth, height: d.srcHeight }
    }
    return { ok: false, message: 'Frame is too large to show.' }
  })
  let streamAdb = 'adb'
  const screenStream = createScreenStream({
    spawn: (args) => spawn(streamAdb, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }),
    post: (batch) => orca.panels.post('screen.chunks', batch)
  })
  handle('android.streamStart', async (input: { serial?: string }) => {
    streamAdb = (await settings(orca)).adbPath
    const serial = input?.serial ?? ''
    if (screenStream.running() === serial) return screenStream.start(serial)
    // Smaller frames keep each key frame under the 256 KiB event limit; screenrecord needs multiples of 16.
    return screenStream.start(serial, await streamSize(streamAdb, serial))
  })
  handle('android.streamStop', async () => { screenStream.stop(); return { ok: true, message: 'Stopped' } })
  handle('android.touch', async (input: { serial?: string; kind: string; x: number; y: number; x2?: number; y2?: number; ms?: number }) => {
    const args = touchArgs(input)
    if (!isSerial(input.serial) || !args) return { ok: false, message: 'Invalid touch.' }
    const r = await run((await settings(orca)).adbPath, ['-s', input.serial, ...args])
    return { ok: r.code === 0, message: r.stderr || r.stdout }
  })
  handle('android.key', async ({ key, serial }) => withDevice(orca, serial, async (config, s) => {
    const r = await pressDeviceKey((a) => run(config.adbPath, ['-s', s, ...a]), key)
    return { ok: r.ok, message: r.message, state: await androidState(orca, s, { includeRemote: false }) }
  }))
  handle('android.screencap', async ({ serial }) => screencap(orca, serial))
  handle('android.keepAwake', async ({ enabled, serial }) => keepAwake(orca, enabled, serial))
  handle('android.logcat', async ({ enabled, serial }) => logcat(orca, enabled, serial))
  const upload = createDeviceUpload({
    // execFile rather than run(): a cancelled upload has to kill its adb.
    adb: async (args, signal) => {
      const { adbPath } = await settings(orca)
      return new Promise((done) => {
        execFile(adbPath, args, { signal, windowsHide: true, timeout: 15 * 60_000, env: childEnv() }, (error, stdout, stderr) => {
          done({ code: error ? 1 : 0, stdout: String(stdout), stderr: String(stderr) || error?.message || '' })
        })
      })
    },
    // A dropped file has no path in the sandbox; finding it on disk skips the slow panel transfer.
    findLocal: async (name, size, modified) => findLocalFiles([await activeRoot(orca), join(homedir(), 'Downloads'), homedir()], name, size, modified),
    tmpRoot: join(tmpdir(), 'godot-builder-upload')
  })
  handle('android.upload', async (input: Parameters<typeof upload.chunk>[0]) => upload.chunk(input))
  handle('android.uploadStatus', async (input: { id: string }) => upload.status(input))
  handle('android.uploadCancel', async (input: { id: string }) => upload.cancel(input))
  handle('server.connect', async (input: { host: string; port?: string; key?: string; jump?: string }) => serverSsh.connect(input))
  handle('server.browse', async (input: { target: string; os: 'posix' | 'windows'; path?: string }) => serverSsh.browse(input))
  handle('hosts.list', async () => getDeviceHosts(orca).list())
  handle('hosts.add', async (input?: { target?: string }) => getDeviceHosts(orca).add(input?.target ?? ''))
  handle('hosts.remove', async (input?: { target?: string }) => getDeviceHosts(orca).remove(input?.target ?? ''))
  handle('hosts.scan', async (input?: { target?: string }) => getDeviceHosts(orca).scan(input?.target ?? ''))
  handle('hosts.connect', async (input?: { target?: string; serial?: string }) => getDeviceHosts(orca).connect(input?.target ?? '', input?.serial ?? ''))
  handle('hosts.disconnect', async (input?: { target?: string; serial?: string }) => getDeviceHosts(orca).disconnect(input?.target ?? '', input?.serial ?? ''))
  handle('hosts.restore', async () => ({ restored: await getDeviceHosts(orca).restore() }))
  const mirrors = createMirrors({ env: childEnv() })
  const serverSsh = createServerSsh({ env: childEnv() })
  const gitRepo = createGitRepo({ list: () => mirrors.list(), exec: defaultExec, env: childEnv() })
  handle('mirror.draft', async (input?: { draft?: { [key: string]: string | boolean } }) => {
    if (input?.draft) await orca.storage.set('mirrorDraft', input.draft)
    return { draft: (await orca.storage.get('mirrorDraft')) ?? null }
  })
  handle('mirror.list', async () => mirrors.list())
  handle('mirror.add', async (input: Parameters<typeof mirrors.add>[0]) => mirrors.add(input))
  handle('mirror.exclude', async (input: { name: string; exclude: string }) => mirrors.exclude(input))
  handle('mirror.pause', async (input: { name: string }) => mirrors.pause(input.name))
  handle('mirror.resume', async (input: { name: string }) => mirrors.resume(input.name))
  handle('mirror.remove', async (input: { name: string }) => mirrors.remove(input.name))
  handle('web.inspect', async () => webState(orca))
  handle('web.build', async () => buildWeb(orca))
  handle('web.serve', async ({ action }) => serveWebBuild(orca, action === 'stop' ? 'stop' : 'start'))
  orca.commands.register('remoteOps.startEmulator', async () => (await (await getRemote(orca)).avd('start')).message)
  orca.commands.register('remoteOps.stopEmulator', async () => (await (await getRemote(orca)).avd('stop')).message)
  orca.commands.register('remoteOps.restartTunnel', async () => (await (await getRemote(orca)).tunnel('restart')).message)
}

export async function deactivate(): Promise<void> {
  for (const { child } of owned.values()) killWithFallback(child)
  owned.clear()
  // The host reaps idle workers: the detached tunnel and remote AVD must outlive us; adoptOrphanTunnel re-claims the tunnel.
  await stopWeb()
}

export { gdUnitArgs, getSummary, parseAdbDevices, parseGitWorktrees, resolveGodotExecutable, resolveProjects }
export { resolveAndroidDevice }

async function streamSize(adb: string, serial: string): Promise<string> {
  if (!/^(?!-)[A-Za-z0-9._:-]+$/.test(serial)) return ''
  const size = await run(adb, ['-s', serial, 'shell', 'wm size'], undefined, 8000)
  const m = size.stdout.match(/(\d+)x(\d+)/)
  if (!m) return ''
  let w = Number(m[1])
  let h = Number(m[2])
  const rot = await run(adb, ['-s', serial, 'shell', 'dumpsys input | grep -m1 SurfaceOrientation'], undefined, 8000)
  const o = rot.stdout.match(/SurfaceOrientation:\s*(\d)/)
  if (o && Number(o[1]) % 2 === 1) [w, h] = [h, w]
  const scale = Math.min(1, 1280 / Math.max(w, h))
  const even = (v: number) => Math.max(16, Math.round((v * scale) / 16) * 16)
  return `${even(w)}x${even(h)}`
}
