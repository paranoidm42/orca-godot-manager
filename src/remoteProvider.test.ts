import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  NoopRemoteProvider,
  REMOTE_DISABLED_MESSAGE,
  SshRemoteProvider,
  selectRemoteProvider,
  type AvdAction,
  type RemoteOps,
  type RemoteProvider,
  type RemoteStatus,
  type TunnelAction,
} from './remoteProvider'

type SshTestResult = Awaited<ReturnType<RemoteOps['testConnection']>>
type ProviderResult = Awaited<ReturnType<RemoteOps['tunnel']>>

const sshStatusResult: Omit<RemoteStatus, 'enabled'> = {
  configured: true,
  avd: 'pixel_api35',
  tunnelRunning: true,
  tunnelOwned: false,
}

const sshTestResult = {
  ok: true,
  target: 'user@192.168.1.10',
  reachable: true,
  binaryFound: true,
  message: 'connected',
} as SshTestResult

const tunnelResult = {
  ok: true,
  message: 'tunnel action completed',
} as ProviderResult

const avdResult = {
  ok: true,
  message: 'avd action completed',
} as ProviderResult

class FakeRemoteOps implements RemoteOps {
  statusCalls = 0
  testConnectionCalls = 0
  tunnelCalls: TunnelAction[] = []
  avdCalls: AvdAction[] = []

  constructor(
    private readonly statusResult: Omit<RemoteStatus, 'enabled'>,
    private readonly testResult: SshTestResult,
    private readonly tunnelResult: ProviderResult,
    private readonly avdResult: ProviderResult,
  ) {}

  async status(): Promise<Omit<RemoteStatus, 'enabled'>> {
    this.statusCalls += 1
    return this.statusResult
  }

  async testConnection(): Promise<SshTestResult> {
    this.testConnectionCalls += 1
    return this.testResult
  }

  async tunnel(action: TunnelAction): Promise<ProviderResult> {
    this.tunnelCalls.push(action)
    return this.tunnelResult
  }

  async avd(action: AvdAction): Promise<ProviderResult> {
    this.avdCalls.push(action)
    return this.avdResult
  }
}

test('selectRemoteProvider returns Noop when disabled', () => {
  const ops = new FakeRemoteOps(sshStatusResult, sshTestResult, tunnelResult, avdResult)
  const provider = selectRemoteProvider(false, ops)

  assert.equal(provider.enabled, false)
  assert.ok(provider instanceof NoopRemoteProvider)
  assert.ok(!(provider instanceof SshRemoteProvider))
})

test('selectRemoteProvider returns Ssh when enabled', () => {
  const ops = new FakeRemoteOps(sshStatusResult, sshTestResult, tunnelResult, avdResult)
  const provider = selectRemoteProvider(true, ops)

  assert.equal(provider.enabled, true)
  assert.ok(provider instanceof SshRemoteProvider)
  assert.ok(!(provider instanceof NoopRemoteProvider))
})

test('NoopRemoteProvider resolves disabled results without throwing', async () => {
  const provider = new NoopRemoteProvider()

  const status = await provider.status()
  assert.deepEqual(status, {
    enabled: false,
    configured: false,
    avd: null,
    tunnelRunning: false,
    tunnelOwned: false,
  })

  const testConnection = await provider.testConnection()
  assert.deepEqual(testConnection, {
    ok: false,
    target: '',
    reachable: false,
    binaryFound: null,
    message: REMOTE_DISABLED_MESSAGE,
  })

  for (const action of ['start', 'stop', 'restart'] as const) {
    const result = await provider.tunnel(action)
    assert.deepEqual(result, {
      ok: false,
      message: REMOTE_DISABLED_MESSAGE,
    })
  }

  for (const action of ['start', 'stop'] as const) {
    const result = await provider.avd(action)
    assert.deepEqual(result, {
      ok: false,
      message: REMOTE_DISABLED_MESSAGE,
    })
  }
})

test('SshRemoteProvider delegates calls and returns results unchanged', async () => {
  const ops = new FakeRemoteOps(sshStatusResult, sshTestResult, tunnelResult, avdResult)
  const provider = new SshRemoteProvider(ops)

  assert.equal(provider.enabled, true)

  const status = await provider.status()
  assert.deepEqual(status, {
    ...sshStatusResult,
    enabled: true,
  })
  assert.equal(ops.statusCalls, 1)

  const testConnection = await provider.testConnection()
  assert.equal(testConnection, sshTestResult)
  assert.equal(ops.testConnectionCalls, 1)

  const tunnel = await provider.tunnel('restart')
  assert.equal(tunnel, tunnelResult)
  assert.deepEqual(ops.tunnelCalls, ['restart'])

  const avd = await provider.avd('stop')
  assert.equal(avd, avdResult)
  assert.deepEqual(ops.avdCalls, ['stop'])
})

test('both providers are usable through a RemoteProvider-typed variable', async () => {
  const ops = new FakeRemoteOps(sshStatusResult, sshTestResult, tunnelResult, avdResult)

  const providers: RemoteProvider[] = [
    new NoopRemoteProvider(),
    new SshRemoteProvider(ops),
  ]

  for (const provider of providers) {
    const status = await provider.status()
    assert.equal(typeof status.enabled, 'boolean')

    const testConnection = await provider.testConnection()
    assert.equal(typeof testConnection.ok, 'boolean')

    const tunnel = await provider.tunnel('start')
    assert.equal(typeof tunnel.ok, 'boolean')

    const avd = await provider.avd('start')
    assert.equal(typeof avd.ok, 'boolean')
  }
})
