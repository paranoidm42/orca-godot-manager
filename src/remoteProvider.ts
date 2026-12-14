import type { SshTestResult } from './protocol'
import type { ProviderResult } from './ports'

export interface RemoteStatus {
  enabled: boolean
  configured: boolean
  avd: string | null
  tunnelRunning: boolean
  tunnelOwned: boolean
}

export type TunnelAction = 'start' | 'stop' | 'restart'
export type AvdAction = 'start' | 'stop'

export interface RemoteProvider {
  readonly enabled: boolean
  status(): Promise<RemoteStatus>
  testConnection(): Promise<SshTestResult>
  tunnel(action: TunnelAction): Promise<ProviderResult>
  avd(action: AvdAction): Promise<ProviderResult>
}

export interface RemoteOps {
  status(): Promise<Omit<RemoteStatus, 'enabled'>>
  testConnection(): Promise<SshTestResult>
  tunnel(action: TunnelAction): Promise<ProviderResult>
  avd(action: AvdAction): Promise<ProviderResult>
}

export const REMOTE_DISABLED_MESSAGE =
  'Remote SSH AVD is turned off. Enable it in Settings > Remote SSH AVD.'

export class NoopRemoteProvider implements RemoteProvider {
  readonly enabled = false

  async status(): Promise<RemoteStatus> {
    return {
      enabled: false,
      configured: false,
      avd: null,
      tunnelRunning: false,
      tunnelOwned: false,
    }
  }

  async testConnection(): Promise<SshTestResult> {
    return {
      ok: false,
      target: '',
      reachable: false,
      binaryFound: null,
      message: REMOTE_DISABLED_MESSAGE,
    }
  }

  async tunnel(_action: TunnelAction): Promise<ProviderResult> {
    return { ok: false, message: REMOTE_DISABLED_MESSAGE }
  }

  async avd(_action: AvdAction): Promise<ProviderResult> {
    return { ok: false, message: REMOTE_DISABLED_MESSAGE }
  }
}

export class SshRemoteProvider implements RemoteProvider {
  readonly enabled = true

  constructor(private readonly ops: RemoteOps) {}

  async status(): Promise<RemoteStatus> {
    const status = await this.ops.status()
    return { ...status, enabled: true }
  }

  testConnection(): Promise<SshTestResult> {
    return this.ops.testConnection()
  }

  tunnel(action: TunnelAction): Promise<ProviderResult> {
    return this.ops.tunnel(action)
  }

  avd(action: AvdAction): Promise<ProviderResult> {
    return this.ops.avd(action)
  }
}

export function selectRemoteProvider(enabled: boolean, ops: RemoteOps): RemoteProvider {
  return enabled ? new SshRemoteProvider(ops) : new NoopRemoteProvider()
}
