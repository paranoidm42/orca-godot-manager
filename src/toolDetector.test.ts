import { test } from 'node:test'
import { deepEqual, equal } from 'node:assert/strict'
import { candidatePaths, detectTools, pickGodotExecutable } from './toolDetector'
import type { DetectorDeps } from './toolDetector'
import type { PathEnv } from './ports'

const winHome = 'C:\\Users\\tester'
const macHome = '/Users/tester'
const linuxHome = '/home/tester'

function makeEnv(
  platform: PathEnv['platform'],
  home: string,
  env: Record<string, string | undefined> = {}
): PathEnv {
  return { platform, home, env }
}

function makeDeps(options: {
  platform: PathEnv['platform']
  home: string
  env?: Record<string, string | undefined>
  existing?: Iterable<string>
  dirs?: Record<string, string[] | null>
  which?: (name: string) => Promise<string | null> | string | null
}): DetectorDeps {
  const existing = new Set(options.existing ?? [])
  const dirs = new Map<string, string[] | null>()

  if (options.dirs !== undefined) {
    for (const [dir, entries] of Object.entries(options.dirs)) {
      dirs.set(dir, entries)
    }
  }

  const whichImpl = options.which ?? ((_name: string) => null)

  return {
    env: makeEnv(options.platform, options.home, options.env),
    exists: (path: string) => existing.has(path),
    listDir: (path: string) => dirs.get(path) ?? null,
    which: async (name: string) => await whichImpl(name)
  }
}

test('candidatePaths lists adb locations on win32 with ANDROID_HOME first and empty env vars skipped', () => {
  const win = makeEnv('win32', winHome, {
    ANDROID_HOME: 'C:\\AndroidHome',
    ANDROID_SDK_ROOT: '',
    LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local'
  })

  deepEqual(
    candidatePaths('adb', win).map((candidate) => candidate.path),
    [
      'C:\\AndroidHome\\platform-tools\\adb.exe',
      'C:\\Users\\tester\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe',
      'C:\\Users\\tester\\AppData\\Local\\Microsoft\\WinGet\\Links\\adb.exe'
    ]
  )

  deepEqual(candidatePaths('adb', makeEnv('win32', winHome, {})), [])
})

test('candidatePaths lists adb locations on darwin and linux with ANDROID_HOME first', () => {
  const mac = makeEnv('darwin', macHome, {
    ANDROID_HOME: '/Users/tester/android-sdk'
  })

  deepEqual(
    candidatePaths('adb', mac).map((candidate) => candidate.path),
    [
      '/Users/tester/android-sdk/platform-tools/adb',
      '/Users/tester/Library/Android/sdk/platform-tools/adb'
    ]
  )

  const linux = makeEnv('linux', linuxHome, {
    ANDROID_HOME: '/opt/android'
  })

  deepEqual(
    candidatePaths('adb', linux).map((candidate) => candidate.path),
    [
      '/opt/android/platform-tools/adb',
      '/home/tester/Android/Sdk/platform-tools/adb'
    ]
  )
})

test('candidatePaths lists godot locations on each OS', () => {
  const win = makeEnv('win32', winHome, {
    ProgramFiles: 'C:\\Program Files',
    LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local'
  })

  deepEqual(
    candidatePaths('godot', win).map((candidate) => candidate.path),
    [
      'C:\\Program Files\\Godot\\Godot_console.exe',
      'C:\\Program Files\\Godot\\Godot.exe',
      'C:\\Users\\tester\\AppData\\Local\\Programs\\Godot\\Godot.exe'
    ]
  )

  deepEqual(
    candidatePaths('godot', makeEnv('darwin', macHome)).map((candidate) => candidate.path),
    [
      '/Applications/Godot.app/Contents/MacOS/Godot',
      '/Applications/Godot_mono.app/Contents/MacOS/Godot'
    ]
  )

  deepEqual(
    candidatePaths('godot', makeEnv('linux', linuxHome)).map((candidate) => candidate.path),
    [
      '/usr/bin/godot',
      '/usr/local/bin/godot',
      '/home/tester/.local/bin/godot',
      '/snap/bin/godot',
      '/var/lib/flatpak/exports/bin/org.godotengine.Godot'
    ]
  )
})

test('candidatePaths lists scrcpy locations on each OS and skips missing env vars', () => {
  const win = makeEnv('win32', winHome, {
    LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local',
    ProgramFiles: 'C:\\Program Files'
  })

  deepEqual(
    candidatePaths('scrcpy', win).map((candidate) => candidate.path),
    [
      'C:\\Users\\tester\\AppData\\Local\\Microsoft\\WinGet\\Links\\scrcpy.exe',
      'C:\\Program Files\\scrcpy\\scrcpy.exe'
    ]
  )

  deepEqual(
    candidatePaths(
      'scrcpy',
      makeEnv('win32', winHome, { ProgramFiles: 'C:\\Program Files' })
    ).map((candidate) => candidate.path),
    ['C:\\Program Files\\scrcpy\\scrcpy.exe']
  )

  deepEqual(
    candidatePaths('scrcpy', makeEnv('darwin', macHome)).map((candidate) => candidate.path),
    ['/opt/homebrew/bin/scrcpy', '/usr/local/bin/scrcpy']
  )

  deepEqual(
    candidatePaths('scrcpy', makeEnv('linux', linuxHome)).map((candidate) => candidate.path),
    ['/usr/bin/scrcpy', '/usr/local/bin/scrcpy', '/snap/bin/scrcpy']
  )
})

test('pickGodotExecutable prefers win32 console executables and newest wins', () => {
  const win = makeEnv('win32', winHome)

  equal(
    pickGodotExecutable(
      [
        'Godot_v4.9-stable_win64.exe',
        'Godot_v4.1-stable_win64_console.exe',
        'Godot_v4.8-stable_win64_console.exe'
      ],
      win
    ),
    'Godot_v4.8-stable_win64_console.exe'
  )

  equal(
    pickGodotExecutable(
      [
        'Godot_v4.1-stable_win64.exe',
        'Godot_v4.3-stable_win64.exe',
        'Godot_v4.2-stable_win64.exe'
      ],
      win
    ),
    'Godot_v4.3-stable_win64.exe'
  )
})

test('pickGodotExecutable excludes win32 mono executables', () => {
  const win = makeEnv('win32', winHome)

  equal(
    pickGodotExecutable(
      ['Godot_v4.9-stable_mono_win64.exe', 'Godot_v4.1-stable_win64.exe'],
      win
    ),
    'Godot_v4.1-stable_win64.exe'
  )

  equal(pickGodotExecutable(['Godot_v4.9-stable_mono_win64.exe'], win), null)
})

test('pickGodotExecutable ignores archives and picks linux executable names', () => {
  const linux = makeEnv('linux', linuxHome)

  equal(
    pickGodotExecutable(
      [
        'Godot_v4.9-stable_linux.x86_64.zip',
        'Godot_v4.4-stable_linux.x86_64.txt',
        'Godot_v4.5-stable_linux.x86_64.pck',
        'Godot_v4.1-stable_linux.x86_64',
        'Godot_v4.3-stable_linux.arm64',
        'godot'
      ],
      linux
    ),
    'Godot_v4.3-stable_linux.arm64'
  )

  equal(pickGodotExecutable(['godot', 'README.md'], linux), null)
})

test('detectTools prefers a PATH hit over an SDK path', async () => {
  const deps = makeDeps({
    platform: 'linux',
    home: linuxHome,
    env: { ANDROID_HOME: '/opt/android' },
    existing: ['/opt/android/platform-tools/adb', '/usr/local/bin/adb'],
    which: async (name) => (name === 'adb' ? '/usr/local/bin/adb' : null)
  })

  deepEqual(await detectTools(deps, ['adb']), {
    adb: {
      path: '/usr/local/bin/adb',
      source: 'path'
    }
  })
})

test('detectTools falls back to the SDK adb path', async () => {
  const deps = makeDeps({
    platform: 'linux',
    home: linuxHome,
    env: { ANDROID_HOME: '/opt/android' },
    existing: ['/opt/android/platform-tools/adb'],
    which: async () => null
  })

  deepEqual(await detectTools(deps, ['adb']), {
    adb: {
      path: '/opt/android/platform-tools/adb',
      source: 'sdk'
    }
  })
})

test('detectTools finds godot by scanning Downloads Godot folders', async () => {
  const downloads = 'C:\\Users\\tester\\Downloads'
  const folder = 'C:\\Users\\tester\\Downloads\\Godot_v4.2-stable_win64'

  const deps = makeDeps({
    platform: 'win32',
    home: winHome,
    dirs: {
      [downloads]: ['Godot_v4.2-stable_win64'],
      [folder]: [
        'Godot_v4.2-stable_win64.exe',
        'Godot_v4.2-stable_win64_console.exe'
      ]
    },
    which: async () => null
  })

  deepEqual(await detectTools(deps, ['godot']), {
    godot: {
      path: 'C:\\Users\\tester\\Downloads\\Godot_v4.2-stable_win64\\Godot_v4.2-stable_win64_console.exe',
      source: 'known-location'
    }
  })
})

test('detectTools ignores a PATH result that does not exist', async () => {
  const deps = makeDeps({
    platform: 'linux',
    home: linuxHome,
    env: { ANDROID_HOME: '/opt/android' },
    existing: ['/opt/android/platform-tools/adb'],
    which: async (name) => (name === 'adb' ? '/does/not/exist/adb' : null)
  })

  deepEqual(await detectTools(deps, ['adb']), {
    adb: {
      path: '/opt/android/platform-tools/adb',
      source: 'sdk'
    }
  })
})

test('detectTools returns an empty object when nothing is found', async () => {
  const deps = makeDeps({
    platform: 'linux',
    home: linuxHome,
    which: async () => null
  })

  deepEqual(await detectTools(deps), {})
})

test('a throwing which does not break detection for other tools', async () => {
  const deps = makeDeps({
    platform: 'linux',
    home: linuxHome,
    existing: ['/usr/bin/adb'],
    which: async (name) => {
      if (name === 'scrcpy') {
        throw new Error('boom')
      }
      if (name === 'adb') {
        return '/usr/bin/adb'
      }
      return null
    }
  })

  deepEqual(await detectTools(deps, ['scrcpy', 'adb']), {
    adb: {
      path: '/usr/bin/adb',
      source: 'path'
    }
  })
})
