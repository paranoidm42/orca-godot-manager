import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseAdbDevices, resolveAndroidDevice, AdbDeviceProvider } from './deviceProvider'
import type { AndroidDevice } from './protocol'

type CommandResult = {
  code: number
  stdout: string
  stderr: string
}

class FakeRunner {
  calls: Array<{ command: string; args: string[]; timeout: number }> = []

  constructor(private readonly handler: () => CommandResult | Promise<CommandResult>) {}

  async run(command: string, args: string[], timeout: number): Promise<CommandResult> {
    this.calls.push({ command, args, timeout })
    return await this.handler()
  }
}

test('parseAdbDevices parses header lines, daemon lines, models, states, CRLF, and empty text', () => {
  const text = [
    'List of devices attached',
    '* daemon not running; starting now at tcp:5037',
    '* daemon started successfully',
    'emulator-5554 device product:sdk model:Pixel_5 device:generic',
    'R58M123ABC unauthorized model:Galaxy_Nexus',
    'R58M123ABC offline',
    '',
  ].join('\r\n')

  assert.deepEqual(parseAdbDevices(text), [
    { serial: 'emulator-5554', state: 'device', model: 'Pixel_5' },
    { serial: 'R58M123ABC', state: 'unauthorized', model: 'Galaxy_Nexus' },
    { serial: 'R58M123ABC', state: 'offline', model: '' },
  ])

  assert.deepEqual(parseAdbDevices(''), [])
})

test('resolveAndroidDevice considers only ready devices, honors serial, and returns undefined for missing serials', () => {
  const devices: AndroidDevice[] = [
    { serial: 'emulator-5554', state: 'unauthorized', model: '' },
    { serial: 'R58M123ABC', state: 'offline', model: '' },
    { serial: 'R58M123ABC', state: 'device', model: 'Pixel' },
    { serial: 'emulator-5554', state: 'device', model: 'Emulator' },
  ]

  assert.equal(resolveAndroidDevice(devices), devices[2])
  assert.equal(resolveAndroidDevice(devices, 'emulator-5554'), devices[3])
  assert.equal(resolveAndroidDevice(devices, 'DOES_NOT_EXIST'), undefined)
  assert.equal(resolveAndroidDevice([{ serial: 'R58M123ABC', state: 'offline', model: '' }]), undefined)
})

test('AdbDeviceProvider lists devices on success and records the runner command', async () => {
  const runner = new FakeRunner(() => ({
    code: 0,
    stdout: [
      'List of devices attached',
      'emulator-5554 device model:Pixel_5',
      'R58M123ABC unauthorized model:Galaxy',
      '',
    ].join('\n'),
    stderr: '',
  }))

  const provider = new AdbDeviceProvider(runner as any, '/opt/android/adb')
  const result = await provider.listDevices()

  assert.deepEqual(result, {
    ok: true,
    devices: [
      { serial: 'emulator-5554', state: 'device', model: 'Pixel_5' },
      { serial: 'R58M123ABC', state: 'unauthorized', model: 'Galaxy' },
    ],
    error: '',
  })

  assert.deepEqual(runner.calls, [
    { command: '/opt/android/adb', args: ['devices', '-l'], timeout: 4000 },
  ])
})

test('AdbDeviceProvider returns an error and does not call the runner when adbPath is blank', async () => {
  const runner = new FakeRunner(() => {
    throw new Error('runner should not be called')
  })

  const provider = new AdbDeviceProvider(runner as any, '   ')
  const result = await provider.listDevices()

  assert.deepEqual(result, {
    ok: false,
    devices: [],
    error: 'ADB path is not set. Use Auto-Detect Tools or set it in Settings.',
  })
  assert.equal(runner.calls.length, 0)
})

test('AdbDeviceProvider reports stderr on non-zero exit', async () => {
  const runner = new FakeRunner(() => ({
    code: 1,
    stdout: '',
    stderr: 'adb failure\n',
  }))

  const provider = new AdbDeviceProvider(runner as any, 'adb')
  const result = await provider.listDevices()

  assert.deepEqual(result, {
    ok: false,
    devices: [],
    error: 'adb failure',
  })
  assert.deepEqual(runner.calls, [
    { command: 'adb', args: ['devices', '-l'], timeout: 4000 },
  ])
})

test('AdbDeviceProvider reports the exit code on non-zero exit without stderr', async () => {
  const runner = new FakeRunner(() => ({
    code: 2,
    stdout: '',
    stderr: '   ',
  }))

  const provider = new AdbDeviceProvider(runner as any, 'adb')
  const result = await provider.listDevices()

  assert.deepEqual(result, {
    ok: false,
    devices: [],
    error: 'adb devices exited with code 2.',
  })
  assert.deepEqual(runner.calls, [
    { command: 'adb', args: ['devices', '-l'], timeout: 4000 },
  ])
})

test('AdbDeviceProvider reports runner errors', async () => {
  const runner = new FakeRunner(() => {
    throw new Error('runner failed')
  })

  const provider = new AdbDeviceProvider(runner as any, 'adb')
  const result = await provider.listDevices()

  assert.deepEqual(result, {
    ok: false,
    devices: [],
    error: 'runner failed',
  })
  assert.equal(runner.calls.length, 1)
})
