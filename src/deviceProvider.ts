import type { CommandRunner } from './ports'
import type { AndroidDevice } from './protocol'

export function parseAdbDevices(text: string): AndroidDevice[] {
  const devices: AndroidDevice[] = []
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 2 || parts[0] === 'List' || parts[0] === '*') continue
    const modelPart = parts.find((part) => part.startsWith('model:'))
    const model = modelPart ? modelPart.slice(6) : ''
    devices.push({ serial: parts[0], state: parts[1], model })
  }
  return devices
}

export function resolveAndroidDevice(devices: AndroidDevice[], serial?: string): AndroidDevice | undefined {
  const ready = devices.filter((device) => device.state === 'device')
  return serial ? ready.find((device) => device.serial === serial) : ready[0]
}

export interface DeviceListing {
  ok: boolean
  devices: AndroidDevice[]
  error: string
}

export interface DeviceProvider {
  readonly id: string
  listDevices(): Promise<DeviceListing>
}

export class AdbDeviceProvider implements DeviceProvider {
  readonly id = 'adb'
  private readonly runner: CommandRunner
  private readonly adbPath: string

  constructor(runner: CommandRunner, adbPath: string) {
    this.runner = runner
    this.adbPath = adbPath
  }

  async listDevices(): Promise<DeviceListing> {
    if (!this.adbPath.trim()) {
      return {
        ok: false,
        devices: [],
        error: 'ADB path is not set. Use Auto-Detect Tools or set it in Settings.',
      }
    }

    try {
      const result = await this.runner.run(this.adbPath, ['devices', '-l'], 4000)
      if (result.code === 0) {
        return { ok: true, devices: parseAdbDevices(result.stdout), error: '' }
      }
      return {
        ok: false,
        devices: [],
        error: result.stderr.trim() || `adb devices exited with code ${result.code}.`,
      }
    } catch (err) {
      return {
        ok: false,
        devices: [],
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }
}
