import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as vm from 'node:vm'
import {
  setupChecklist,
  actionGates,
  gateHints,
  explainFailure,
  settingsWarnings,
  SETTING_HELP,
  isValidTarget
} from './diagnostics'
import type { SettingsValues } from './diagnostics'
import { summarizeFpsSamples, buildFpsChart, isGodotPerfLine, parseGodotPerfFps } from './performance'
import type { AndroidState, SshTestResult } from './protocol'

const sandbox: Record<string, any> = {}
vm.runInNewContext(readFileSync(join(process.cwd(), 'panel', 'gb-logic.js'), 'utf8'), sandbox)
const js = sandbox.GBLogic as Record<string, any>

const same = (jsValue: unknown, tsValue: unknown) =>
  assert.deepEqual(JSON.parse(JSON.stringify(jsValue)), JSON.parse(JSON.stringify(tsValue)))

const emptySettings: SettingsValues = {
  godotExecutable: '',
  adbPath: '',
  scrcpyPath: '',
  defaultProjectRoot: '',
  androidPackage: '',
  androidPreset: '',
  webPreset: '',
  webOutputDir: '',
  customWebBuildCmd: '',
  remoteEnabled: false,
  remoteDeviceTarget: '',
  remoteAvdName: '',
  remoteEmulatorBinary: ''
}

const fullSettings: SettingsValues = {
  godotExecutable: 'C:/g.exe',
  adbPath: 'C:/adb.exe',
  scrcpyPath: '',
  defaultProjectRoot: '',
  androidPackage: 'com.example.game',
  androidPreset: 'Android',
  webPreset: 'Web',
  webOutputDir: 'build/web',
  customWebBuildCmd: '',
  remoteEnabled: true,
  remoteDeviceTarget: 'user@192.168.1.10',
  remoteAvdName: 'pixel_api35',
  remoteEmulatorBinary: '~/emu'
}

const noAtTargetSettings: SettingsValues = {
  ...fullSettings,
  remoteDeviceTarget: '192.168.1.10'
}

const remoteOffSettings: SettingsValues = {
  ...fullSettings,
  remoteEnabled: false
}

const androidState: AndroidState = {
  connected: true,
  devices: [{ serial: 'emulator-5554', state: 'device', model: 'Pixel' }],
  tunnelRunning: true,
  tunnelOwned: true,
  remoteEnabled: true,
  remoteConfigured: true,
  remoteAvd: 'pixel_api35',
  scrcpyAvailable: false,
  keepAwake: false,
  adbFound: true,
  godotFound: true
}

const failingSsh: SshTestResult = {
  ok: false,
  target: 'x',
  reachable: false,
  binaryFound: false,
  message: 'm',
  hint: { title: 't', what: 'w', todo: 'do this', raw: 'r' }
}

test('setupChecklist parity', () => {
  same(js.setupChecklist(emptySettings, null, null), setupChecklist(emptySettings, null, null))
  same(js.setupChecklist(fullSettings, androidState, null), setupChecklist(fullSettings, androidState, null))
  same(
    js.setupChecklist(noAtTargetSettings, androidState, failingSsh),
    setupChecklist(noAtTargetSettings, androidState, failingSsh)
  )
  same(js.setupChecklist(remoteOffSettings, androidState, null), setupChecklist(remoteOffSettings, androidState, null))
  same(js.setupChecklist(remoteOffSettings, null, null), setupChecklist(remoteOffSettings, null, null))
})

test('actionGates parity', () => {
  same(js.actionGates(emptySettings, null, '', false), actionGates(emptySettings, null, '', false))
  same(
    js.actionGates(fullSettings, androidState, 'emulator-5554', true),
    actionGates(fullSettings, androidState, 'emulator-5554', true)
  )
  same(
    js.actionGates(fullSettings, androidState, 'emulator-5554', false),
    actionGates(fullSettings, androidState, 'emulator-5554', false)
  )
  same(
    js.actionGates(remoteOffSettings, androidState, 'emulator-5554', true),
    actionGates(remoteOffSettings, androidState, 'emulator-5554', true)
  )
  same(
    js.actionGates(remoteOffSettings, null, '', false),
    actionGates(remoteOffSettings, null, '', false)
  )
})

test('checklist counts only local rows when remote is off', () => {
  const remoteOffIds = setupChecklist(remoteOffSettings, androidState, null).map((row) => row.id)
  assert.deepEqual(remoteOffIds, ['godot', 'preset', 'package', 'adb', 'device'])

  const fullIds = setupChecklist(fullSettings, androidState, null).map((row) => row.id)
  assert.deepEqual(fullIds, ['godot', 'preset', 'package', 'adb', 'device', 'target', 'ssh', 'emulator', 'avd', 'tunnel'])

  same(js.setupChecklist(remoteOffSettings, androidState, null).map((row: any) => row.id), remoteOffIds)
  same(js.setupChecklist(fullSettings, androidState, null).map((row: any) => row.id), fullIds)

  const gates = actionGates(remoteOffSettings, androidState, 'emulator-5554', true)
  const off = 'Remote SSH AVD is turned off in Settings.'
  assert.equal(gates.avdStart, off)
  assert.equal(gates.avdStop, off)
  assert.equal(gates.tunnelStart, off)
  assert.equal(gates.tunnelStop, off)
})

test('isValidTarget parity', () => {
  for (const target of ['', 'user@10.0.0.5', '10.0.0.5', '-bad', 'bad target', 'a@b']) {
    same(js.isValidTarget(target), isValidTarget(target))
  }
})

test('explainFailure parity', () => {
  for (const raw of ['Permission denied (publickey)', 'unauthorized', 'nothing matches', '']) {
    same(js.explainFailure(raw), explainFailure(raw))
  }
})

test('gateHints parity', () => {
  const pairs: Array<[string, string | null]> = [
    ['A', 'r1'],
    ['B', null],
    ['C', 'r1'],
    ['D', 'r2']
  ]
  same(js.gateHints(pairs), gateHints(pairs))
})

test('settingsWarnings parity', () => {
  same(js.settingsWarnings(fullSettings), settingsWarnings(fullSettings))
  same(js.settingsWarnings(noAtTargetSettings), settingsWarnings(noAtTargetSettings))
  same(js.settingsWarnings(remoteOffSettings), settingsWarnings(remoteOffSettings))
  const offNoAt = { ...remoteOffSettings, remoteDeviceTarget: '192.168.1.10' }
  same(js.settingsWarnings(offNoAt), settingsWarnings(offNoAt))
})

test('SETTING_HELP parity', () => {
  same(js.SETTING_HELP, SETTING_HELP)
})

test('isGodotPerfLine / parseGodotPerfFps parity', () => {
  for (const line of ['PERF fps=60.5', 'Godot: PERF fps=0', 'PERF fps=-1', 'FPS 60']) {
    same(js.isGodotPerfLine(line), isGodotPerfLine(line))
    same(js.parseGodotPerfFps(line), parseGodotPerfFps(line))
  }
})

test('summarizeFpsSamples / buildFpsChart parity', () => {
  const samples = [
    { fps: 60, at: 0 },
    { fps: 45, at: 5000 },
    { fps: 72, at: 10000 }
  ]

  same(js.summarizeFpsSamples([]), summarizeFpsSamples([]))
  same(js.buildFpsChart([]), buildFpsChart([]))
  same(js.summarizeFpsSamples(samples), summarizeFpsSamples(samples))
  same(js.buildFpsChart(samples), buildFpsChart(samples))
})
