import type { AndroidState, FailureHint, SshTestResult } from './protocol'

export type SettingsValues = {
  godotExecutable: string; adbPath: string; scrcpyPath: string; defaultProjectRoot: string
  androidPackage: string; androidPreset: string; webPreset: string; webOutputDir: string; customWebBuildCmd: string
  remoteEnabled: boolean; remoteDeviceTarget: string; remoteAvdName: string; remoteEmulatorBinary: string
}

export type CheckStatus = 'ok' | 'action' | 'info'
export interface ChecklistRow { id: string; label: string; status: CheckStatus; detail: string }
export const AVD_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/
export const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/
export const REMOTE_OFF = 'Remote SSH AVD is turned off in Settings.'
export function isValidTarget(target: string): boolean {
  const t = target.trim()
  return t.length > 0 && /^(?!-)[^\s\x00-\x1f]+$/.test(t)
}

const FAILURES: Array<[RegExp, string, string, string]> = [
  [/Permission denied \(publickey/i, 'SSH key rejected', 'The remote host refused this user/key (Permission denied (publickey)).', 'SSH rejected this user/key; set Remote SSH target to user@host and make sure your key is authorised on the host (~/.ssh/authorized_keys).'],
  [/Host key verification failed/i, 'Unknown SSH host key', 'SSH does not trust this host key yet and BatchMode cannot ask.', 'Connect once from a terminal (ssh user@host) and accept the host key, then retry.'],
  [/Connection timed out|Operation timed out|Command timed out/i, 'SSH connection timed out', 'The host did not answer within the timeout.', 'Check the host address, your network or VPN, and that sshd runs on the remote machine.'],
  [/Connection refused/i, 'SSH connection refused', 'The host is up but nothing accepted the SSH connection.', 'Start sshd on the remote machine or check the SSH port.'],
  [/No route to host|Could not resolve hostname|Name or service not known|Network is unreachable/i, 'Host unreachable', 'Your machine cannot reach this host.', 'Check the host name or IP in Remote SSH target and your network or VPN.'],
  [/EMULATOR_MISSING|emulator: (command )?not found|emulator: No such file/i, 'Remote emulator binary missing', 'The emulator executable was not found on the remote host.', 'Set Remote emulator executable in Settings to its path on the remote host, e.g. ~/Android/Sdk/emulator/emulator.'],
  [/adb(\.exe)?['"]?\s*(ENOENT|not found|is not recognized)|spawn \S*adb\S* ENOENT|ENOENT.*adb/i, 'ADB not found', 'The local adb executable could not be started.', 'Press Auto-Detect Tools in Settings or set the ADB path.'],
  [/unauthorized/i, 'Device unauthorized', 'The device has not accepted this computer for USB debugging.', 'Accept the debugging prompt on the device, or run adb kill-server and reconnect.'],
  [/no devices\/emulators found|device not found|device offline|No connected Android device|is no longer connected/i, 'No device online', 'ADB has no online device to talk to.', 'Start the remote AVD and the ADB tunnel (or connect a device), then press Refresh devices.'],
  [/No export template found|export templates? (are )?(not found|missing)|Cannot find (the )?export template|Template file not found/i, 'Godot export templates missing', 'Godot cannot export this platform without the export templates for this Godot version.', 'In Godot open Editor > Manage Export Templates, press Download and Install, then build again.'],
  [/Invalid export preset name|Export preset .* not found|Unknown export preset/i, 'Export preset not found', 'Godot has no export preset with the configured name.', 'In Godot open Project > Export and add the preset (or fix the preset name in Settings), then build again.']
]

export function explainFailure(raw: string): FailureHint | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  for (const [re, title, what, todo] of FAILURES) {
    if (re.test(trimmed)) return { title, what, todo, raw: trimmed.slice(0, 2000) }
  }
  return null
}

function trimSettings(settings: SettingsValues): SettingsValues {
  return {
    godotExecutable: settings.godotExecutable.trim(),
    adbPath: settings.adbPath.trim(),
    scrcpyPath: settings.scrcpyPath.trim(),
    defaultProjectRoot: settings.defaultProjectRoot.trim(),
    androidPackage: settings.androidPackage.trim(),
    androidPreset: settings.androidPreset.trim(),
    webPreset: settings.webPreset.trim(),
    webOutputDir: settings.webOutputDir.trim(),
    customWebBuildCmd: settings.customWebBuildCmd.trim(),
    remoteEnabled: settings.remoteEnabled,
    remoteDeviceTarget: settings.remoteDeviceTarget.trim(),
    remoteAvdName: settings.remoteAvdName.trim(),
    remoteEmulatorBinary: settings.remoteEmulatorBinary.trim()
  }
}

export function setupChecklist(settings: SettingsValues, state: AndroidState | null, ssh: SshTestResult | null): ChecklistRow[] {
  const s = trimSettings(settings)
  const t = s.remoteDeviceTarget
  const bin = s.remoteEmulatorBinary
  const avd = s.remoteAvdName
  const pkg = s.androidPackage
  const preset = s.androidPreset
  const rows: ChecklistRow[] = [
    {
      id: 'godot',
      label: 'Godot executable',
      status: state?.godotFound === true ? 'ok' : state?.godotFound === false ? 'action' : 'info',
      detail: state?.godotFound === true ? 'Found.' : state?.godotFound === false ? 'Not found. Install Godot 4 (godotengine.org/download), then press Auto-Detect Tools in Settings or set the Godot path.' : 'Not checked yet; press Check.'
    },
    {
      id: 'preset',
      label: 'Godot Android export preset',
      status: preset ? 'ok' : 'action',
      detail: preset ? preset : 'No Android export preset found. In Godot: Project > Export > Add > Android; install the export templates and set the Android SDK and JDK paths in Editor Settings.'
    },
    {
      id: 'package',
      label: 'Package name',
      status: PACKAGE_RE.test(pkg) ? 'ok' : 'action',
      detail: PACKAGE_RE.test(pkg) ? pkg : 'No Android package found. Add package/unique_name to the Android export preset or set it in Settings > Project Settings (e.g. com.example.game).'
    },
    {
      id: 'adb',
      label: 'ADB executable',
      status: state?.adbFound === true ? 'ok' : state?.adbFound === false ? 'action' : 'info',
      detail: state?.adbFound === true ? 'Found.' : state?.adbFound === false ? 'Not found. Install Android SDK Platform-Tools (developer.android.com/tools/releases/platform-tools), then press Auto-Detect Tools in Settings or set the ADB path.' : 'Not checked yet; press Check.'
    },
    {
      id: 'device',
      label: 'Android device',
      status: state ? (state.connected ? 'ok' : 'action') : 'info',
      detail: state?.connected ? 'Connected.' : state ? (s.remoteEnabled ? 'No online device. Start the remote AVD and the ADB tunnel, or connect a device by USB, then press Check.' : 'No online device. Connect a device by USB (enable USB debugging) or start an emulator, then press Check.') : 'Not checked yet; press Check.'
    }
  ]

  if (!s.remoteEnabled) return rows

  rows.push(
    {
      id: 'target',
      label: 'SSH target (user@host)',
      status: !t ? 'action' : !isValidTarget(t) ? 'action' : !(t.includes('@') || t.startsWith('gb-')) ? 'action' : 'ok',
      detail: !t ? 'Set Remote SSH target in Settings, e.g. user@192.168.1.10. The remote machine needs an OpenSSH server and your public key in ~/.ssh/authorized_keys.' : !isValidTarget(t) ? 'Invalid target; use user@host.' : !(t.includes('@') || t.startsWith('gb-')) ? '"' + t + '" has no user, so SSH logs in as your local user. Use user@' + t + '.' : t
    },
    {
      id: 'ssh',
      label: 'SSH key login',
      status: !ssh ? 'info' : ssh.reachable ? 'ok' : 'action',
      detail: !ssh ? 'Not tested; press Test SSH connection.' : ssh.reachable ? 'Key login works.' : (ssh.hint?.todo ?? ssh.message) + ' The remote machine needs an OpenSSH server and your public key in ~/.ssh/authorized_keys.'
    },
    {
      id: 'emulator',
      label: 'Remote emulator binary',
      status: !bin ? 'action' : ssh?.binaryFound === false ? 'action' : ssh?.binaryFound === true ? 'ok' : 'info',
      detail: !bin ? 'Set Remote emulator executable in Settings, e.g. ~/Android/Sdk/emulator/emulator.' : ssh?.binaryFound === false ? 'Not executable on the remote host: ' + bin + '. Install it there with: sdkmanager "emulator" "system-images;android-35;google_apis;x86_64", or fix the path in Settings.' : ssh?.binaryFound === true ? bin : bin + ' (Test SSH connection verifies it).'
    },
    {
      id: 'avd',
      label: 'AVD name',
      status: AVD_NAME_RE.test(avd) ? 'ok' : 'action',
      detail: AVD_NAME_RE.test(avd) ? avd : 'Set Remote AVD name in Settings, e.g. pixel_api35. Create one on the remote host with: avdmanager create avd -n pixel_api35 -k "system-images;android-35;google_apis;x86_64".'
    },
    {
      id: 'tunnel',
      label: 'ADB tunnel',
      status: state?.tunnelRunning && state.tunnelOwned ? 'ok' : 'info',
      detail: state?.tunnelRunning && state.tunnelOwned ? 'Godot Builder (127.0.0.1:5555).' : state?.tunnelRunning ? 'External (started outside Godot Builder).' : 'None; press Start tunnel once the AVD runs.'
    }
  )
  return rows
}

export interface ActionGates {
  build: string | null
  device: string | null
  packageAction: string | null
  scrcpy: string | null
  avdStart: string | null
  avdStop: string | null
  tunnelStart: string | null
  tunnelStop: string | null
}

export function actionGates(settings: SettingsValues, state: AndroidState | null, selectedSerial: string, projectReady: boolean): ActionGates {
  const s = trimSettings(settings)
  const serial = selectedSerial.trim()
  const build = !projectReady ? 'Select a Godot project on the Godot tab.' : state?.godotFound === false ? 'Godot executable not found; press Auto-Detect Tools in Settings.' : !s.androidPreset ? 'No Android export preset found; see Settings > Project Settings.' : null
  const device = !serial ? (s.remoteEnabled ? 'No online device: start the remote AVD and tunnel, or connect a device, then Refresh devices.' : 'No online device: connect a device by USB or start an emulator, then Refresh devices.') : null
  const packageAction = device ?? (!PACKAGE_RE.test(s.androidPackage) ? 'No Android package found; see Settings > Project Settings.' : null)
  const scrcpy = device ?? (!state?.scrcpyAvailable ? 'scrcpy is not installed or not on PATH.' : null)
  const base = !isValidTarget(s.remoteDeviceTarget) ? 'Set Remote SSH target in Settings (user@host).' : !AVD_NAME_RE.test(s.remoteAvdName) ? 'Set a valid Remote AVD name in Settings.' : null
  const avdStart = !s.remoteEnabled ? REMOTE_OFF : (base ?? (!s.remoteEmulatorBinary ? 'Set Remote emulator executable in Settings.' : null) ?? (state?.remoteAvd ? 'AVD ' + state.remoteAvd + ' is already running.' : null))
  const avdStop = !s.remoteEnabled ? REMOTE_OFF : (base ?? (!state?.remoteAvd ? 'No remote AVD is running.' : null))
  const tunnelStart = !s.remoteEnabled ? REMOTE_OFF : (!isValidTarget(s.remoteDeviceTarget) ? 'Set Remote SSH target in Settings (user@host).' : state?.tunnelRunning ? (state.tunnelOwned ? 'The Godot Builder tunnel is already running.' : 'An external tunnel already uses port 5555.') : null)
  const tunnelStop = !s.remoteEnabled ? REMOTE_OFF : (state?.tunnelOwned ? null : state?.tunnelRunning ? 'This tunnel was started outside Godot Builder; stop it there.' : 'No Godot Builder tunnel is running.')
  return { build, device, packageAction, scrcpy, avdStart, avdStop, tunnelStart, tunnelStop }
}

export function gateHints(pairs: Array<[string, string | null]>): string[] {
  const groups = new Map<string, string[]>()
  for (const [label, reason] of pairs) {
    if (reason === null) continue
    const labels = groups.get(reason)
    if (labels) labels.push(label)
    else groups.set(reason, [label])
  }
  return Array.from(groups, ([reason, labels]) => labels.join(', ') + ': ' + reason)
}

export const SETTING_HELP: Record<keyof SettingsValues, string> = {
  godotExecutable: 'Godot executable used to run, test and export. Leave empty to use the auto-detected one.',
  adbPath: 'ADB executable. Leave empty to use the auto-detected one (PATH or Android SDK).',
  scrcpyPath: 'scrcpy executable for screen mirroring (optional). Leave empty to use the auto-detected one.',
  defaultProjectRoot: 'Folder with project.godot used when the focused workspace has none (optional).',
  androidPackage: 'Android application id. Leave empty to read it from the Android export preset (package/unique_name), e.g. com.example.game',
  androidPreset: 'Android export preset name. Leave empty to use the first Android preset in export_presets.cfg.',
  webPreset: 'Web export preset name. Leave empty to use the first Web preset in export_presets.cfg.',
  webOutputDir: 'Folder for Web builds, relative to the project. Default build/web.',
  customWebBuildCmd: 'Optional shell command that replaces the built-in Godot Web export, e.g. bash tools/web_build.sh. It runs in the project folder with GODOT, WEB_OUTPUT_DIR and WEB_PRESET set.',
  remoteEnabled: 'Turn on to run the Android emulator on another machine over SSH and tunnel ADB to it.',
  remoteDeviceTarget: 'SSH login for the machine running the AVD, e.g. user@192.168.1.10 (key auth, no password).',
  remoteAvdName: 'AVD name on the remote host (emulator -list-avds), e.g. pixel_api35',
  remoteEmulatorBinary: 'Emulator path on the remote host, e.g. ~/Android/Sdk/emulator/emulator'
}

export function settingsWarnings(values: SettingsValues): string[] {
  const out: string[] = []
  const target = values.remoteDeviceTarget.trim()
  if (values.remoteEnabled && target && !(target.includes('@') || target.startsWith('gb-'))) out.push('Remote SSH target has no user (expected user@host); SSH would log in as your local user.')
  return out
}

export function webPresetHint(preset: string, names: string[] | null): FailureHint {
  return {
    title: 'Web export preset missing',
    what: names === null ? 'The project has no export_presets.cfg yet.' : `export_presets.cfg has no preset named "${preset}"${names.length ? ` (found: ${names.join(', ')})` : ''}.`,
    todo: `In Godot open Project > Export, press Add... > Web and name it "${preset}" (or set Web export preset in Settings > Project Settings to an existing preset), then press Build Web again.`,
    raw: ''
  }
}
export const WEB_TEMPLATES_HINT: FailureHint = {
  title: 'Godot web export templates missing',
  what: 'No Web export templates were found for Godot on this computer.',
  todo: 'In Godot open Editor > Manage Export Templates, press Download and Install, then press Build Web again.',
  raw: ''
}
