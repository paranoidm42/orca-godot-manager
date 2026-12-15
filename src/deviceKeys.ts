export type DeviceKey = 'home' | 'back' | 'recents' | 'menu' | 'power' | 'volume-up' | 'volume-down' | 'rotate' | 'auto-rotate'
export type AdbRun = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }> | { code: number; stdout: string; stderr: string }

export const DEVICE_KEYS: DeviceKey[] = [
  'home',
  'back',
  'recents',
  'menu',
  'power',
  'volume-up',
  'volume-down',
  'rotate',
  'auto-rotate',
]

const KEYCODES: Record<string, { code: number; label: string }> = {
  home: { code: 3, label: 'Home' },
  back: { code: 4, label: 'Back' },
  recents: { code: 187, label: 'Recents' },
  menu: { code: 82, label: 'Menu' },
  power: { code: 26, label: 'Power' },
  'volume-up': { code: 24, label: 'Volume up' },
  'volume-down': { code: 25, label: 'Volume down' },
}

function failMessage(res: { code: number; stdout: string; stderr: string }): string {
  const msg = (res.stderr || res.stdout || '').trim()
  return msg || 'adb failed'
}

export async function pressDeviceKey(run: AdbRun, key: string): Promise<{ ok: boolean; message: string }> {
  try {
    if (key === 'rotate') {
      const getRes = await run(['shell', 'settings', 'get', 'system', 'user_rotation'])
      let cur = 0
      if (getRes.code === 0) {
        const parsed = parseInt(getRes.stdout.trim(), 10)
        cur = Number.isNaN(parsed) ? 0 : parsed
      }
      const next = (((cur + 1) % 4) + 4) % 4

      const offRes = await run(['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'])
      if (offRes.code !== 0) {
        return { ok: false, message: failMessage(offRes) }
      }

      const setRes = await run(['shell', 'settings', 'put', 'system', 'user_rotation', String(next)])
      if (setRes.code !== 0) {
        return { ok: false, message: failMessage(setRes) }
      }

      return { ok: true, message: `Rotation ${next * 90}°` }
    }

    if (key === 'auto-rotate') {
      const res = await run(['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '1'])
      if (res.code !== 0) {
        return { ok: false, message: failMessage(res) }
      }
      return { ok: true, message: 'Auto-rotate on' }
    }

    const entry = KEYCODES[key]
    if (!entry) {
      return { ok: false, message: 'Unknown key' }
    }

    const res = await run(['shell', 'input', 'keyevent', String(entry.code)])
    if (res.code !== 0) {
      return { ok: false, message: failMessage(res) }
    }

    return { ok: true, message: entry.label }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, message }
  }
}
