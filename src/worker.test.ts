import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { FpsSample } from './protocol'
import * as workerModule from './worker'
import {
  appendBoundedOutput,
  collectScreenshot,
  createOutputFilter,
  jsonSafe,
  matchExternalGodot,
  setGodotProcessLister,
  setGodotRunner,
  stripAnsi,
  gdUnitArgs,
  getSummary,
  MAX_COMMAND_OUTPUT_CHARS,
  MAX_SCREENSHOT_BYTES,
  androidArtifactPath,
  apkInstallArgs,
  godotExportArgs,
  matchFocusedWorkspace,
  parseAdbDevices,
  parseGitWorktrees,
  resolveAndroidDevice,
  resolveGodotExecutable,
  reserveOutputSlot,
  run,
  SCREENSHOT_TIMEOUT_MS,
  shellQuote,
  stopOwnedTunnel,
  testSshConnection,
  trackOwnedTunnel,
  validateRemoteBinary,
  validateRemoteTarget
} from './worker'
import { appendFpsSample, parseGodotPerfFps, shouldSampleFps } from './performance'
import { parseExportPresetNames, readExportPresetNames, resolveStaticPath, serveWeb, startStaticServer, stopWeb, webServerUrl } from './web'
const WEB_DIR = join('build', 'web') // default Web output folder (project setting webOutputDir)

const TEST_APPDATA = mkdtempSync(join(tmpdir(), 'game-ops-appdata-'))
process.env.GAME_OPS_APPDATA_OVERRIDE = TEST_APPDATA
setGodotProcessLister(async () => '')

test('parses Godot PERF FPS values and rejects malformed or negative samples', () => {
  assert.equal(parseGodotPerfFps('PERF fps=60.5'), 60.5)
  assert.equal(parseGodotPerfFps('Godot: PERF fps=0'), 0)
  assert.equal(parseGodotPerfFps('PERF fps=NaN'), null)
  assert.equal(parseGodotPerfFps('PERF fps=-1'), null)
  assert.equal(parseGodotPerfFps('FPS 60'), null)
})

test('bounds FPS history, test output, and sample cadence', () => {
  let samples: FpsSample[] = []
  for (let index = 0; index < 80; index += 1) {
    samples = appendFpsSample(samples, { fps: index, at: index * 5000 })
  }
  assert.equal(samples.length, 60)
  assert.deepEqual(samples[0], { fps: 20, at: 100000 })
  assert.deepEqual(samples[59], { fps: 79, at: 395000 })

  assert.equal(shouldSampleFps(1000, null), true)
  assert.equal(shouldSampleFps(5999, 1000), false)
  assert.equal(shouldSampleFps(6000, 1000), true)
})

test('bounds command stdout and stderr with truncation markers', async () => {
  const command = await run(process.execPath, [
    '-e',
    'process.stdout.write("o".repeat(140000)); process.stderr.write("e".repeat(140000))'
  ])
  assert.equal(command.code, 0)
  assert.equal(MAX_COMMAND_OUTPUT_CHARS, 128 * 1024)
  assert.ok(command.stdout.length <= MAX_COMMAND_OUTPUT_CHARS)
  assert.ok(command.stderr.length <= MAX_COMMAND_OUTPUT_CHARS)
  assert.ok(command.stdout.startsWith('[... earlier output truncated ...]'))
  assert.ok(command.stderr.startsWith('[... earlier output truncated ...]'))
  assert.ok(command.stdout.endsWith('o'.repeat(100)))
  assert.ok(command.stderr.endsWith('e'.repeat(100)))
  assert.ok(appendBoundedOutput('', 'x'.repeat(100), 32).startsWith('[... earlier output trunca'))
})

test('exports APK and AAB through the configured Godot preset and installs only the APK artifact', () => {
  const root = 'C:\\games\\demo'
  const apk = androidArtifactPath(root, 'apk')
  const aab = androidArtifactPath(root, 'aab')

  assert.equal(apk, join(root, 'build', 'game-ops.apk'))
  assert.equal(aab, join(root, 'build', 'game-ops.aab'))
  assert.deepEqual(godotExportArgs(root, 'Android', apk, 'apk'), [
    '--headless',
    '--path',
    root,
    '--export-debug',
    'Android',
    apk
  ])
  assert.deepEqual(godotExportArgs(root, 'Android', aab, 'aab'), [
    '--headless',
    '--path',
    root,
    '--export-release',
    'Android',
    aab
  ])
  assert.deepEqual(apkInstallArgs('emulator-5554', apk), [
    '-s',
    'emulator-5554',
    'install',
    '-r',
    apk
  ])
  assert.ok(!apkInstallArgs('emulator-5554', apk).some((argument) => argument.endsWith('.aab')))
})

test('caps emitted process log updates during diagnostic bursts and reports suppressed lines', () => {
  const state = { windowStartedAt: 1000, routineLines: 0, suppressedLines: 0 }
  let emitted = 0
  for (let index = 0; index < 1000; index += 1) {
    if (reserveOutputSlot(state, 1000).emit) emitted += 1
  }
  assert.equal(emitted, 20)
  assert.equal(state.suppressedLines, 980)

  const nextWindow = reserveOutputSlot(state, 6000)
  assert.deepEqual(nextWindow, { emit: true, suppressed: 980 })
  assert.equal(state.routineLines, 1)
  assert.equal(state.suppressedLines, 0)
})

test('streams command output while retaining its completed result', async () => {
  const chunks: Array<{ stream: 'stdout' | 'stderr'; text: string }> = []
  const result = await run(
    process.execPath,
    ['-e', 'process.stdout.write("export started\\n"); process.stderr.write("warning\\n")'],
    undefined,
    15000,
    (stream, text) => chunks.push({ stream, text })
  )

  assert.equal(result.code, 0)
  assert.equal(result.stdout, 'export started\n')
  assert.equal(result.stderr, 'warning\n')
  assert.ok(chunks.some((chunk) => chunk.stream === 'stdout' && chunk.text.includes('export started')))
  assert.ok(chunks.some((chunk) => chunk.stream === 'stderr' && chunk.text.includes('warning')))
})

test('terminates timed-out commands and releases their child events', async () => {
  const command = await run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], undefined, 250)
  assert.equal(command.code, -1)
  assert.ok(command.stderr.includes('Command timed out.'))
})

test('caps screenshot bytes and elapsed time before encoding image data', async () => {
  assert.equal(MAX_SCREENSHOT_BYTES, 16 * 1024 * 1024)
  assert.equal(SCREENSHOT_TIMEOUT_MS, 15000)

  const atLimitChild = spawn(process.execPath, ['-e', 'process.stdout.write(Buffer.alloc(8, 65))'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const atLimit = await collectScreenshot(atLimitChild, 8, 5000)
  assert.equal(atLimit.code, 0)
  assert.equal(atLimit.image, Buffer.alloc(8, 65).toString('base64'))
  assert.equal(atLimitChild.stdout.listenerCount('data'), 0)
  assert.equal(atLimitChild.listenerCount('close'), 0)

  const tooLargeChild = spawn(process.execPath, ['-e', 'process.stdout.write(Buffer.alloc(9, 65))'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const tooLarge = await collectScreenshot(tooLargeChild, 8, 5000)
  assert.equal(tooLarge.tooLarge, true)
  assert.equal(tooLarge.image, undefined)
  assert.equal(tooLargeChild.stdout.listenerCount('data'), 0)

  const slowChild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const timedOut = await collectScreenshot(slowChild, 8, 250)
  assert.equal(timedOut.timedOut, true)
  assert.ok(timedOut.stderr.includes('Screenshot timed out after 250 ms.'))
})

test('deactivation leaves the tunnel running and stop ends only the registered one', async () => {
  const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const waitForSpawn = (child: ReturnType<typeof spawn>) => new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  try {
    await waitForSpawn(unrelated)
    assert.equal(stopOwnedTunnel(), false)
    assert.equal(unrelated.exitCode, null)

    const ownedTunnel = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    await waitForSpawn(ownedTunnel)
    trackOwnedTunnel(ownedTunnel)
    const tunnelClosed = new Promise<void>((resolve) => ownedTunnel.once('close', () => resolve()))
    await workerModule.deactivate()
    assert.equal(ownedTunnel.exitCode ?? ownedTunnel.signalCode, null)
    assert.equal(stopOwnedTunnel(), true)
    await tunnelClosed
    assert.equal(unrelated.exitCode, null)
  } finally {
    stopOwnedTunnel()
    if (unrelated.exitCode === null && unrelated.signalCode === null) unrelated.kill()
  }
})

test('gdUnit suite args target the selected suite without the forbidden -d option', () => {
  const args = gdUnitArgs('C:\\games\\demo', 'tests/unit/sim')
  assert.deepEqual(args, [
    '--headless',
    '--path',
    'C:\\games\\demo',
    '-s',
    'res://addons/gdUnit4/runtest.gd',
    '-a',
    'res://tests/unit/sim'
  ])
  assert.equal(args.includes('-d'), false)
})

test('resolveGodotExecutable accepts only an existing configured path and never falls back to a personal default', () => {
  assert.equal(resolveGodotExecutable(''), '')
  assert.equal(resolveGodotExecutable('godot'), '')
  assert.equal(resolveGodotExecutable('C:\\missing\\godot.exe'), '')
  assert.equal(resolveGodotExecutable(process.execPath), process.execPath)
})

test('summarizes gdUnit passed, error, failure, and orphan counts', () => {
  assert.deepEqual(
    getSummary('Tests passed: 21\nErrors: 2\nFailures: 3\nOrphans: 1'),
    { passed: 21, errors: 2, failures: 3, orphans: 1 }
  )
  assert.deepEqual(
    getSummary('5 passed, 1 failure, 1 error, 0 orphans'),
    { passed: 5, errors: 1, failures: 1, orphans: 0 }
  )
})

test('parses worktree and adb device records, including an empty device list', () => {
  assert.deepEqual(
    parseGitWorktrees('worktree C:\\games\\main\nHEAD abc\nbranch refs/heads/main\n\nworktree C:\\games\\feature\nHEAD def\nbranch refs/heads/feature\n'),
    [
      { path: 'C:\\games\\main', branch: 'main' },
      { path: 'C:\\games\\feature', branch: 'feature' }
    ]
  )
  assert.deepEqual(parseAdbDevices('List of devices attached\nemulator-5554 device product:foo model:Pixel_8\nunauthorized unauthorized'), [
    { serial: 'emulator-5554', state: 'device', model: 'Pixel_8' },
    { serial: 'unauthorized', state: 'unauthorized', model: '' }
  ])
  assert.deepEqual(parseAdbDevices('List of devices attached\n'), [])
  const devices = [
    { serial: 'emulator-5554', state: 'device', model: 'Pixel_8' },
    { serial: 'usb-1', state: 'unauthorized', model: 'usb-1' },
    { serial: 'device-2', state: 'device', model: 'Pixel_9' }
  ]
  assert.equal(resolveAndroidDevice(devices, 'device-2')?.serial, 'device-2')
  assert.equal(resolveAndroidDevice(devices, 'usb-1'), undefined)
  assert.equal(resolveAndroidDevice(devices)?.serial, 'emulator-5554')
})

test('Android inspect tolerates an omitted request payload', async () => {
  const host = mockHost({
    settings: {
      adbPath: join(tmpdir(), 'missing-adb.exe'),
      remoteDeviceTarget: '',
      remoteAvdName: 'pixel_api35',
      remoteEmulatorBinary: '',
      godotExecutable: '',
      defaultProjectRoot: '',
      packageName: '',
      exportPreset: 'Android'
    }
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const state = await worker.request('android.inspect', undefined)
    assert.equal(state.connected, false)
    assert.deepEqual(state.devices, [])
    assert.equal(state.tunnelOwned, false)
    assert.equal(state.remoteConfigured, false)
  } finally {
    await worker.deactivate()
  }
})

test('validates SSH targets and binaries and quotes shell values safely', () => {
  assert.equal(shellQuote("O'Brien"), "'O'\\''Brien'")
  assert.equal(validateRemoteTarget('user@host'), 'user@host')
  assert.equal(validateRemoteTarget('-oProxyCommand=id'), null)
  assert.equal(validateRemoteTarget('host; rm -rf /'), null)
  assert.equal(validateRemoteBinary('~/Android/Sdk/emulator/emulator'), '~/Android/Sdk/emulator/emulator')
  assert.equal(validateRemoteBinary('emu; id'), null)
  assert.equal(validateRemoteBinary('../emu'), null)
})

test('startOwned cleans up a failed Godot launch and allows a retry', async () => {
  const root = mkdtempSync(join(tmpdir(), 'game-ops-spawn-'))
  const invalidGodot = join(root, 'invalid-godot.exe')
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  writeFileSync(invalidGodot, 'not a Windows executable')
  const host = mockHost({
    settings: {
      defaultProjectRoot: root,
      godotExecutable: invalidGodot
    }
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const first = await worker.request('game.run', { mode: 'gles3' })
    assert.equal(first.ok, false)
    const { processes } = await worker.request('game.processes', undefined)
    assert.equal(processes.some((process) => process.id === 'godot-gles3' && process.status === 'running'), false)

    const second = await worker.request('game.run', { mode: 'gles3' })
    assert.equal(second.ok, false)
    assert.ok(!second.message.includes('already running'))
  } finally {
    await worker.deactivate()
    rmSync(root, { recursive: true, force: true })
  }
})

test('game.copyOutput rejects empty or whitespace-only text', async () => {
  const host = mockHost()
  const worker = await mountWorker(workerModule, { host })
  try {
    assert.equal((await worker.request('game.copyOutput', { text: '' })).ok, false)
    assert.equal((await worker.request('game.copyOutput', { text: '   ' })).ok, false)
  } finally {
    await worker.deactivate()
  }
})

test('android.avd rejects invalid remote binary and flag-like target before spawning SSH', async () => {
  const binaryHost = mockHost({
    settings: {
      remoteDeviceTarget: 'user@host',
      remoteAvdName: 'pixel_api35',
      remoteEmulatorBinary: 'emu; id'
    }
  })
  const binaryWorker = await mountWorker(workerModule, { host: binaryHost })
  try {
    const binaryResult = await binaryWorker.request('android.avd', { action: 'start' })
    assert.equal(binaryResult.ok, false)
    assert.ok(binaryResult.message.includes('valid remote emulator binary'))
  } finally {
    await binaryWorker.deactivate()
  }

  const targetHost = mockHost({
    settings: {
      remoteDeviceTarget: '-oProxyCommand=id',
      remoteAvdName: 'pixel_api35',
      remoteEmulatorBinary: '~/Android/Sdk/emulator/emulator'
    }
  })
  const targetWorker = await mountWorker(workerModule, { host: targetHost })
  try {
    const targetResult = await targetWorker.request('android.avd', { action: 'start' })
    assert.equal(targetResult.ok, false)
    assert.ok(targetResult.message.includes('valid remote target'))
  } finally {
    await targetWorker.deactivate()
  }
})

test('matches the focused workspace by id and refuses ambiguous branch names', () => {
  const rows = [
    { id: 'ws-a', kind: 'worktree' as const, name: 'game', path: 'C:/repo-a', branch: 'main', hostId: 'local' },
    { id: 'ws-b', kind: 'worktree' as const, name: 'tools', path: 'C:/repo-b', branch: 'main', hostId: null },
    { id: 'ws-c', kind: 'worktree' as const, name: 'remote', path: '/srv/x', branch: 'feature', hostId: 'ssh:box' }
  ]
  assert.equal(matchFocusedWorkspace({ workspaceId: 'ws-b', branch: 'main', displayName: 'whatever' }, rows)?.id, 'ws-b')
  assert.equal(matchFocusedWorkspace({ branch: 'main', displayName: '' }, rows), undefined)
  assert.equal(matchFocusedWorkspace({ branch: 'main', displayName: 'game' }, rows)?.id, 'ws-a')
  assert.equal(matchFocusedWorkspace({ workspaceId: 'ws-c', branch: 'feature', displayName: 'remote' }, rows), undefined)
  assert.equal(matchFocusedWorkspace(null, rows), undefined)
})

test('follows the focused workspace and lists its Godot project', async () => {
  const game = mkdtempSync(join(tmpdir(), 'game-ops-focus-'))
  const other = mkdtempSync(join(tmpdir(), 'game-ops-focus-'))
  writeFileSync(join(game, 'project.godot'), 'config_version=5\n')
  writeFileSync(join(other, 'project.godot'), 'config_version=5\n')
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ws-game', branch: 'main', displayName: 'game', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-game', kind: 'worktree', name: 'game', path: game, branch: 'main', hostId: 'local' },
          { id: 'ws-other', kind: 'worktree', name: 'other', path: other, branch: 'main', hostId: 'local' }
        ],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const result = await worker.request('game.projects', undefined)
    assert.equal(result.mode, 'auto')
    assert.equal(result.fallback, false)
    assert.equal(result.activePath.toLowerCase(), join(game).toLowerCase())
    assert.equal(result.focusedName, 'game')
    assert.equal(result.projects.filter((project: { active: boolean }) => project.active).length, 1)
    assert.equal(String(host.data().storage.lastGodotProject).toLowerCase(), result.activePath.toLowerCase())
  } finally {
    await worker.deactivate()
    rmSync(game, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
  }
})

test('falls back to the last Godot project when the focused workspace has none', async () => {
  const game = mkdtempSync(join(tmpdir(), 'game-ops-focus-'))
  const plain = mkdtempSync(join(tmpdir(), 'game-ops-focus-'))
  writeFileSync(join(game, 'project.godot'), 'config_version=5\n')
  const host = mockHost({
    storage: { lastGodotProject: game },
    results: {
      'workspace.readContext': { workspaceId: 'ws-plain', branch: 'feature', displayName: 'plain', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-plain', kind: 'worktree', name: 'plain', path: plain, branch: 'feature', hostId: 'local' }
        ],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const result = await worker.request('game.projects', undefined)
    assert.equal(result.mode, 'auto')
    assert.equal(result.fallback, true)
    assert.equal(result.activePath.toLowerCase(), join(game).toLowerCase())
    assert.equal(result.focusedName, 'plain')
    const plainEntry = result.projects.find((project: { path: string }) => project.path.toLowerCase() === join(plain).toLowerCase())
    assert.ok(plainEntry)
    assert.equal(plainEntry.hasProjectFile, false)
  } finally {
    await worker.deactivate()
    rmSync(game, { recursive: true, force: true })
    rmSync(plain, { recursive: true, force: true })
  }
})

test('drops a pinned project that no longer exists', async () => {
  const game = mkdtempSync(join(tmpdir(), 'game-ops-focus-'))
  writeFileSync(join(game, 'project.godot'), 'config_version=5\n')
  const pinned = join(game, 'deleted-worktree')
  const host = mockHost({
    storage: { selectedProject: pinned },
    results: {
      'workspace.readContext': { workspaceId: 'ws-game', branch: 'main', displayName: 'game', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-game', kind: 'worktree', name: 'game', path: game, branch: 'main', hostId: 'local' }
        ],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const first = await worker.request('game.projects', undefined)
    assert.equal(first.mode, 'auto')
    assert.equal(first.activePath.toLowerCase(), join(game).toLowerCase())
    assert.equal(host.data().storage.selectedProject, undefined)

    await worker.request('game.selectProject', { path: game })
    const second = await worker.request('game.projects', undefined)
    assert.equal(second.mode, 'pinned')

    await worker.request('game.selectProject', { path: '' })
    const third = await worker.request('game.projects', undefined)
    assert.equal(third.mode, 'auto')
  } finally {
    await worker.deactivate()
    rmSync(game, { recursive: true, force: true })
  }
})

function fakeSsh(result: { code: number; stdout: string; stderr: string }) {
  const calls: string[][] = []
  const runner = async (_cmd: string, args: string[]) => { calls.push(args); return result }
  return { calls, runner }
}

test('SSH test runs a read-only BatchMode probe and reports key and binary status', async () => {
  const success = fakeSsh({ code: 0, stdout: 'ok\nEMULATOR_OK\n', stderr: '' })
  const successResult = await testSshConnection(
    { remoteDeviceTarget: 'dev@10.0.0.5', remoteEmulatorBinary: '~/Android/Sdk/emulator/emulator' },
    success.runner
  )
  assert.equal(successResult.ok, true)
  assert.equal(successResult.reachable, true)
  assert.equal(successResult.binaryFound, true)
  assert.equal(success.calls.length, 1)
  assert.ok(success.calls[0].includes('BatchMode=yes'))
  assert.ok(success.calls[0].includes('ConnectTimeout=5'))
  assert.equal(success.calls[0].indexOf('--') + 1, success.calls[0].indexOf('dev@10.0.0.5'))
  const command = success.calls[0][success.calls[0].length - 1]
  assert.ok(/^echo ok; if test -x /.test(command))
  assert.ok(command.includes('EMULATOR_MISSING'))

  const missing = fakeSsh({ code: 0, stdout: 'ok\nEMULATOR_MISSING\n', stderr: '' })
  const missingResult = await testSshConnection(
    { remoteDeviceTarget: 'dev@10.0.0.5', remoteEmulatorBinary: '~/Android/Sdk/emulator/emulator' },
    missing.runner
  )
  assert.equal(missingResult.ok, false)
  assert.equal(missingResult.reachable, true)
  assert.equal(missingResult.binaryFound, false)
  assert.equal(missingResult.hint?.title, 'Remote emulator binary missing')

  const publickey = fakeSsh({ code: 255, stdout: '', stderr: '192.168.1.10: Permission denied (publickey).\r\n' })
  const publickeyResult = await testSshConnection(
    { remoteDeviceTarget: '192.168.1.10', remoteEmulatorBinary: '~/Android/Sdk/emulator/emulator' },
    publickey.runner
  )
  assert.equal(publickeyResult.ok, false)
  assert.equal(publickeyResult.reachable, false)
  assert.equal(publickeyResult.hint?.title, 'SSH key rejected')
  assert.ok(publickeyResult.hint?.raw.includes('Permission denied (publickey)'))
  assert.ok(publickeyResult.message.includes('SSH key rejected'))

  const unknown = fakeSsh({ code: 1, stdout: '', stderr: 'weird failure' })
  const unknownResult = await testSshConnection(
    { remoteDeviceTarget: 'dev@host', remoteEmulatorBinary: '~/Android/Sdk/emulator/emulator' },
    unknown.runner
  )
  assert.equal(unknownResult.ok, false)
  assert.equal(unknownResult.hint?.title, 'SSH test failed')
  assert.equal(unknownResult.hint?.raw, 'weird failure')
})

test('SSH test refuses an empty or flag-like target without running ssh', async () => {
  for (const target of ['', '-oProxyCommand=id']) {
    const fake = fakeSsh({ code: 0, stdout: 'ok\nEMULATOR_OK\n', stderr: '' })
    const result = await testSshConnection(
      { remoteDeviceTarget: target, remoteEmulatorBinary: '~/Android/Sdk/emulator/emulator' },
      fake.runner
    )
    assert.equal(fake.calls.length, 0)
    assert.equal(result.ok, false)
    assert.ok(/Remote SSH target/.test(result.message))
  }
})

test('childEnv fills in home variables missing from the worker environment', () => {
  const env = workerModule.childEnv({ PATH: 'x' }, 'C:\\Users\\tester')
  assert.equal(env.USERPROFILE, 'C:\\Users\\tester')
  assert.equal(env.HOME, 'C:\\Users\\tester')
  if (process.platform === 'win32') assert.equal(env.ProgramData, 'C:\\ProgramData')
  assert.equal(workerModule.childEnv({ USERPROFILE: 'keep', HOME: 'keep2' }, 'other').USERPROFILE, 'keep')
})

test('parses Web preset names from export_presets.cfg and ignores option sections', () => {
  const text = '[preset.0]\r\nname="Android"\r\nplatform="Android"\r\n[preset.0.options]\r\nname="not a preset"\r\n[preset.1]\r\n  name = "Web"\r\nplatform="Web"\r\n'
  assert.deepEqual(parseExportPresetNames(text), ['Android', 'Web'])
  const dir = mkdtempSync(join(tmpdir(), 'game-ops-web-'))
  try {
    assert.equal(readExportPresetNames(dir), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('static path resolution refuses traversal and encoded escapes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'game-ops-web-'))
  try {
    assert.equal(resolveStaticPath(dir, '/'), join(resolve(dir), 'index.html'))
    for (const path of [
      '/../secret.txt',
      '/..%2F..%2Fsecret.txt',
      '/%2e%2e/secret.txt',
      '/a%00b',
      '/%E0%A4%A',
      '/..\\secret.txt',
      '/sub/..%5C..%5Csecret.txt'
    ]) {
      assert.equal(resolveStaticPath(dir, path), null)
    }
    assert.equal(resolveStaticPath(dir, '/index.wasm?v=1'), join(resolve(dir), 'index.wasm'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('local web server serves Godot files with COOP/COEP, no-store and no directory listing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'game-ops-web-'))
  const webDir = join(root, 'web')
  mkdirSync(join(webDir, 'sub'), { recursive: true })
  writeFileSync(join(webDir, 'index.html'), '<html>v1</html>')
  writeFileSync(join(webDir, 'index.wasm'), Buffer.from([0, 97, 115, 109]))
  writeFileSync(join(webDir, 'index.pck'), 'pck')
  writeFileSync(join(webDir, 'sub', 'a.txt'), 'a')
  writeFileSync(join(root, 'secret.txt'), 'secret')
  const { server, port } = await startStaticServer(webDir, 0)
  try {
    const index = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(index.status, 200)
    assert.ok(index.headers.get('content-type')?.startsWith('text/html'))
    assert.equal(index.headers.get('cross-origin-opener-policy'), 'same-origin')
    assert.equal(index.headers.get('cross-origin-embedder-policy'), 'require-corp')
    assert.equal(index.headers.get('cache-control'), 'no-store')
    assert.equal(await index.text(), '<html>v1</html>')

    const wasm = await fetch(`http://127.0.0.1:${port}/index.wasm`)
    assert.equal(wasm.headers.get('content-type'), 'application/wasm')
    const pck = await fetch(`http://127.0.0.1:${port}/index.pck`)
    assert.equal(pck.headers.get('content-type'), 'application/octet-stream')

    assert.equal((await fetch(`http://127.0.0.1:${port}/sub/`)).status, 404)
    assert.equal((await fetch(`http://127.0.0.1:${port}/sub`)).status, 404)
    assert.equal((await fetch(`http://127.0.0.1:${port}/..%2Fsecret.txt`)).status, 403)
    assert.equal((await fetch(`http://127.0.0.1:${port}/`, { method: 'POST' })).status, 405)

    writeFileSync(join(webDir, 'index.html'), '<html>v2</html>')
    const rebuilt = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(await rebuilt.text(), '<html>v2</html>')

    const head = await fetch(`http://127.0.0.1:${port}/index.pck`, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('content-length'), '3')
    assert.equal((server.address() as { address: string }).address, '127.0.0.1')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    rmSync(root, { recursive: true, force: true })
  }
})

test('local web server falls back to the next free port', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'game-ops-web-'))
  const blocker = createServer()
  let started: { server: import('node:http').Server; port: number } | undefined
  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      blocker.once('error', rejectListen)
      blocker.listen(0, '127.0.0.1', () => resolveListen())
    })
    const busyPort = (blocker.address() as { port: number }).port
    started = await startStaticServer(dir, busyPort, 5)
    if (busyPort !== 65535) assert.ok(started.port !== busyPort)
  } finally {
    if (started) {
      started.server.closeAllConnections()
      await new Promise<void>((resolveClose) => started!.server.close(() => resolveClose()))
    }
    blocker.closeAllConnections()
    await new Promise<void>((resolveClose) => blocker.close(() => resolveClose()))
    rmSync(dir, { recursive: true, force: true })
  }
})

test('serveWeb reuses one server and worker deactivation stops it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'game-ops-web-'))
  writeFileSync(join(dir, 'index.html'), '<html></html>')
  try {
    const first = await serveWeb(dir, 0)
    const again = await serveWeb(dir, 0)
    assert.equal(again.port, first.port)
    assert.equal(webServerUrl(), `http://127.0.0.1:${first.port}/`)

    await workerModule.deactivate()
    assert.equal(webServerUrl(), '')
    let threw = false
    try {
      await fetch(`http://127.0.0.1:${first.port}/`)
    } catch {
      threw = true
    }
    assert.equal(threw, true)
  } finally {
    await stopWeb()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('web.build explains a missing Web preset without starting Godot', async () => {
  const root = mkdtempSync(join(tmpdir(), 'game-ops-web-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  writeFileSync(join(root, 'export_presets.cfg'), '[preset.0]\nname="Android"\n')
  const host = mockHost({
    settings: {
      defaultProjectRoot: root,
      godotExecutable: process.execPath,
      webExportPreset: 'Web'
    }
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const result = await worker.request('web.build', undefined)
    assert.equal(result.ok, false)
    assert.equal(result.hint?.title, 'Web export preset missing')
    assert.match(result.hint!.what, /no preset named "Web" \(found: Android\)/)
    assert.equal(existsSync(join(root, WEB_DIR)), false)

    const state = await worker.request('web.inspect', undefined) as {
      presetFound: boolean
      built: boolean
      serving: boolean
      presetNames: string[]
    }
    assert.equal(state.presetFound, false)
    assert.equal(state.built, false)
    assert.equal(state.serving, false)
    assert.deepEqual(state.presetNames, ['Android'])

    const serve = await worker.request('web.serve', { action: 'start' })
    assert.equal(serve.ok, false)
    assert.match(serve.message, /Build Web first/)
  } finally {
    await worker.deactivate()
    rmSync(root, { recursive: true, force: true })
  }
})

test('web.build with a fake Godot fails cleanly and reports the build files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'game-ops-web-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  writeFileSync(join(root, 'export_presets.cfg'), '[preset.0]\nname="Web"\n')
  writeFileSync(join(root, 'fake-godot.exe'), 'not a Windows executable')
  const host = mockHost({
    settings: {
      defaultProjectRoot: root,
      godotExecutable: join(root, 'fake-godot.exe'),
      webExportPreset: 'Web'
    }
  })
  const worker = await mountWorker(workerModule, { host })
  try {
    const result = await worker.request('web.build', undefined)
    assert.equal(result.ok, true)
    const done = await waitWebJob(worker)
    assert.equal(done.job?.ok, false)

    mkdirSync(join(root, WEB_DIR), { recursive: true })
    writeFileSync(join(root, WEB_DIR, 'index.html'), 'x')
    writeFileSync(join(root, WEB_DIR, 'index.wasm'), 'yy')
    const inspect = await worker.request('web.inspect', undefined) as {
      built: boolean
      files: Array<{ name: string; size: number }> | Record<string, { size: number }>
    }
    assert.equal(inspect.built, true)
    const files = inspect.files
    const names = Array.isArray(files) ? files.map((file) => file.name) : Object.keys(files)
    assert.ok(names.includes('index.html'))
    assert.ok(names.includes('index.wasm'))
    const wasm = Array.isArray(files) ? files.find((file) => file.name === 'index.wasm') : files['index.wasm']
    assert.equal(wasm?.size, 2)
  } finally {
    await worker.deactivate()
    rmSync(root, { recursive: true, force: true })
  }
})

test('output filter strips ANSI and collapses Godot export progress', () => {
  const filter = createOutputFilter()
  const results = []
  for (let percent = 0; percent <= 100; percent += 1) {
    const result = filter(`\x1b[90m[ ${percent}% ] savepack | Storing File: res://f${percent}.png\x1b[0m`)
    if (result) results.push(result)
  }
  assert.equal(results.length, 11)
  for (const result of results) {
    assert.match(result.text, /^\[ \d+% \] savepack$/)
    assert.equal(result.text.includes('\x1b'), false)
  }
  assert.equal(filter('Storing File: res://x.png'), null)
  assert.deepEqual(
    filter('\x1b[1mERROR: Resource file not found: res://assets/data/a.tres\x1b[0m'),
    { text: 'ERROR: Resource file not found: res://assets/data/a.tres', important: true }
  )
  assert.equal(stripAnsi('\x1b[90mhi\x1b[0m'), 'hi')
})

test('jsonSafe drops undefined fields', () => {
  assert.deepEqual(jsonSafe({ ok: true, hint: undefined, n: 1 }), { ok: true, n: 1 })
  assert.equal('hint' in jsonSafe({ hint: undefined }), false)
})

type MountedWorker = Awaited<ReturnType<typeof mountWorker>>
type GodotRunner = NonNullable<Parameters<typeof setGodotRunner>[0]>

function assertPlainJson(value: unknown) {
  const seen = new Set<unknown>()
  const walk = (current: unknown) => {
    assert.notEqual(current, undefined)
    if (typeof current === 'number') assert.equal(Number.isFinite(current), true)
    if (Array.isArray(current)) {
      for (const child of current) walk(child)
      return
    }
    if (current && typeof current === 'object') {
      if (seen.has(current)) throw new Error('cycle in JSON value')
      seen.add(current)
      for (const child of Object.values(current as Record<string, unknown>)) walk(child)
    }
  }
  walk(value)
  const json = JSON.stringify(value)
  if (json === undefined) throw new Error('value is not JSON serializable')
  assert.ok(json.length < 1048576)
}

function writeWebFiles(dest: string, names = ['index.html', 'index.js', 'index.wasm', 'index.pck']) {
  if (dest.startsWith('--')) return // the --import step has no output path
  const dir = dirname(dest)
  mkdirSync(dir, { recursive: true })
  for (const name of names) writeFileSync(join(dir, name), name)
}

async function withWebProject(runner: GodotRunner, body: (worker: MountedWorker, root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'game-ops-webbuild-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  writeFileSync(join(root, 'export_presets.cfg'), '[preset.0]\nname="Web"\n')
  writeFileSync(join(root, 'fake-godot.exe'), '')
  const host = mockHost({
    settings: {
      defaultProjectRoot: root,
      godotExecutable: join(root, 'fake-godot.exe'),
      webExportPreset: 'Web'
    }
  })
  const worker = await mountWorker(workerModule, { host })
  setGodotRunner(runner)
  try {
    await body(worker, root)
  } finally {
    setGodotRunner(null)
    await worker.deactivate()
    rmSync(root, { recursive: true, force: true })
  }
}

type WebInspect = { built: boolean; files: Array<{ name: string }>; outputDir: string; script: boolean; job: { running: boolean; ok: boolean; message: string; hint: { title: string } | null; startedAt: number; finishedAt: number; script: boolean } | null }
async function waitWebJob(worker: MountedWorker): Promise<WebInspect> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const state = await worker.request('web.inspect', undefined) as unknown as WebInspect
    if (state.job && !state.job.running) return state
    await new Promise((resolveWait) => setTimeout(resolveWait, 10))
  }
  throw new Error('web build did not finish')
}

test('web.build success returns plain JSON and refreshes build info', async () => {
  const calls: string[][] = []
  await withWebProject(async (_cmd, args, _cwd, _timeoutMs, onOutput) => {
    calls.push(args)
    onOutput?.('stdout', '\x1b[90m[ 24% ] savepack | Storing File: res://a.png\x1b[0m\n')
    writeWebFiles(args[args.length - 1])
    return { code: 0, stdout: '', stderr: '' }
  }, async (worker, root) => {
    const result = await worker.request('web.build', undefined)
    assert.equal(result.ok, true)
    assert.match(result.message, /^Web build started/)
    assertPlainJson(result)
    const state = await waitWebJob(worker)
    assert.equal(state.job?.ok, true)
    assert.match(state.job?.message ?? '', /exit 0; index\.html, index\.js, index\.wasm, index\.pck present/)
    assert.equal(state.job?.hint, null)
    assert.equal(state.built, true)
    assert.equal(state.files.length, 4)
    assertPlainJson(state)
    // calls[0] is the --import step
    assert.ok(calls[1].includes('--export-release'))
    assert.ok(calls[1].includes('Web'))
  })
})

test('web.build non-zero exit surfaces deduped Godot errors', async () => {
  await withWebProject(async (_cmd, _args, _cwd, _timeoutMs, onOutput) => {
    const error = '\x1b[1mERROR: Resource file not found: res://assets/data/x.tres (expected type: Resource)\x1b[0m\n   at: _export_customize (res://addons/a.gd:10)\n'
    onOutput?.('stderr', error)
    onOutput?.('stderr', error)
    return { code: 1, stdout: '', stderr: '...' }
  }, async (worker) => {
    const result = await worker.request('web.build', undefined)
    assert.equal(result.ok, true)
    assert.match(result.message, /^Web build started/)
    assertPlainJson(result)
    const state = await waitWebJob(worker)
    const job = state.job
    assert.ok(job)
    assert.equal(job.ok, false)
    assertPlainJson(state)
    assert.match(job.message, /^Web export failed \(exit 1\)\./)
    assert.match(job.message, /Missing after build: index\.html, index\.js, index\.wasm, index\.pck\./)
    assert.equal(job.message.split('Resource file not found').length - 1, 1)
    assert.ok(job.hint)
    assert.equal(state.built, false)
  })
})

test('web.build with exit 0 but a missing file fails', async () => {
  await withWebProject(async (_cmd, args) => {
    writeWebFiles(args[args.length - 1], ['index.html', 'index.js', 'index.wasm'])
    return { code: 0, stdout: '', stderr: '' }
  }, async (worker) => {
    const result = await worker.request('web.build', undefined)
    assert.equal(result.ok, true)
    assert.match(result.message, /^Web build started/)
    assertPlainJson(result)
    const state = await waitWebJob(worker)
    const job = state.job
    assert.ok(job)
    assert.equal(job.ok, false)
    assert.match(job.message, /exit 0\)\. Missing after build: index\.pck\./)
    assertPlainJson(state)
  })
})

test('web.build timeout is reported', async () => {
  await withWebProject(async () => {
    return { code: -1, stdout: '', stderr: 'Command timed out.' }
  }, async (worker) => {
    const result = await worker.request('web.build', undefined)
    assert.equal(result.ok, true)
    assert.match(result.message, /^Web build started/)
    assertPlainJson(result)
    const state = await waitWebJob(worker)
    const job = state.job
    assert.ok(job)
    assert.equal(job.ok, false)
    assert.match(job.message, /timed out/)
    assertPlainJson(state)
  })
})

test('web.build huge output stays bounded', async () => {
  await withWebProject(async (_cmd, args, _cwd, _timeoutMs, onOutput) => {
    for (let index = 0; index < 2000; index += 1) {
      let chunk = ''
      for (let line = 0; line < 50; line += 1) {
        chunk += `[ ${index % 100}% ] savepack | Storing File: res://big/${index}.png\n`
      }
      if (index % 100 === 0) chunk += 'N'.repeat(10000) + '\n'
      onOutput?.('stdout', chunk)
    }
    writeWebFiles(args[args.length - 1])
    return { code: 0, stdout: 'x'.repeat(200000), stderr: '' }
  }, async (worker) => {
    const result = await worker.request('web.build', undefined)
    assert.equal(result.ok, true)
    assert.match(result.message, /^Web build started/)
    assertPlainJson(result)
    const state = await waitWebJob(worker)
    assert.equal(state.job?.ok, true)
    assertPlainJson(state)
  })
})

test('web.build refuses a second start and reports the running job', async () => {
  let release: (() => void) | undefined
  let started = false
  let released = false
  const runner: GodotRunner = async () => {
    started = true
    // The export has two steps (import, export): hold only until the first release.
    if (!released) await new Promise<void>((resolveWait) => {
      release = () => { released = true; resolveWait() }
    })
    return { code: 0, stdout: '', stderr: '' }
  }
  await withWebProject(runner, async (worker, root) => {
    let pending: Promise<unknown> | undefined
    try {
      pending = worker.request('web.build', undefined)
      for (let attempt = 0; attempt < 200 && !started; attempt += 1) {
        await new Promise((resolveWait) => setTimeout(resolveWait, 10))
      }
      assert.equal(started, true)
      const second = await worker.request('web.build', undefined)
      assert.equal(second.ok, false)
      assert.match(second.message, /already running/)
      const running = await worker.request('web.inspect', undefined) as unknown as WebInspect
      assert.equal(running.job?.running, true)
      assert.equal(running.job?.finishedAt, 0)
      assert.equal(running.job?.hint, null)
      assertPlainJson(running)
    } finally {
      release?.()
      await pending
      await waitWebJob(worker)
    }
  })
})

test('matchExternalGodot needs the project path on a boundary', () => {
  const listing = '123\tC:\\Godot\\godot.exe --path "C:\\Games\\MyGame"\r\n456\tgodot.exe --path C:\\Games\\MyGame2'
  assert.equal(matchExternalGodot(listing, 'C:\\Games\\MyGame'), '123')
  assert.equal(matchExternalGodot(listing, 'c:/games/mygame2'), '456')
  assert.equal(matchExternalGodot(listing, 'C:\\Games\\Other'), null)
  assert.equal(matchExternalGodot('456\tgodot.exe --path C:\\Games\\MyGame2', 'C:\\Games\\MyGame'), null)
})

