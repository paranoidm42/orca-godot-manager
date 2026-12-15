import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveTools,
  resolveProjectConfig,
  parseOverride,
  isSafeRelativeDir,
  serializeOverride,
  type ProjectConfig,
} from './configResolver'
import type { ToolDetection } from './toolDetector'

type ToolMap = Partial<Record<'godot' | 'adb' | 'scrcpy', string>>

const detected = (paths: ToolMap): ToolDetection =>
  Object.fromEntries(
    Object.entries(paths).map(([name, path]) => [name, { path, source: 'path' as const }])
  )

test('resolveTools: configured beats detected and trims configured path', () => {
  const result = resolveTools(
    {
      godot: '  /custom/godot  ',
      adb: '/custom/adb',
      scrcpy: ' /custom/scrcpy ',
    },
    detected({
      godot: '/detected/godot',
      adb: '/detected/adb',
      scrcpy: '/detected/scrcpy',
    })
  )

  assert.deepEqual(result, {
    godot: {
      path: '/custom/godot',
      source: 'configured',
      configured: '  /custom/godot  ',
      detected: '/detected/godot',
    },
    adb: {
      path: '/custom/adb',
      source: 'configured',
      configured: '/custom/adb',
      detected: '/detected/adb',
    },
    scrcpy: {
      path: '/custom/scrcpy',
      source: 'configured',
      configured: ' /custom/scrcpy ',
      detected: '/detected/scrcpy',
    },
  })
})

test('resolveTools: blank or whitespace configured falls back to detected', () => {
  const result = resolveTools(
    {
      godot: '   ',
      adb: '',
      scrcpy: '\t\n',
    },
    detected({
      godot: '/detected/godot',
      adb: '/detected/adb',
      scrcpy: '/detected/scrcpy',
    })
  )

  assert.deepEqual(result, {
    godot: {
      path: '/detected/godot',
      source: 'detected',
      configured: '   ',
      detected: '/detected/godot',
    },
    adb: {
      path: '/detected/adb',
      source: 'detected',
      configured: '',
      detected: '/detected/adb',
    },
    scrcpy: {
      path: '/detected/scrcpy',
      source: 'detected',
      configured: '\t\n',
      detected: '/detected/scrcpy',
    },
  })
})

test('resolveTools: no configured or detected values produces none for all tools', () => {
  const result = resolveTools({}, detected({}))

  assert.deepEqual(Object.keys(result).sort(), ['adb', 'godot', 'scrcpy'])

  for (const tool of ['godot', 'adb', 'scrcpy'] as const) {
    assert.deepEqual(result[tool], {
      path: '',
      source: 'none',
      configured: '',
      detected: '',
    })
  }
})

test('resolveProjectConfig: precedence default < legacy < discovered < override for every key', () => {
  const defaults = resolveProjectConfig({})

  assert.equal(defaults.values.webOutputDir, 'build/web')
  assert.deepEqual(defaults.sources, {
    appName: 'default',
    androidPackage: 'default',
    androidPreset: 'default',
    webPreset: 'default',
    webOutputDir: 'default',
    customWebBuildCmd: 'default',
  })

  const legacy: Partial<ProjectConfig> = {
    appName: 'Legacy Example Game',
    androidPackage: 'com.example.legacy',
    androidPreset: 'LegacyPreset',
    webPreset: 'LegacyWeb',
    webOutputDir: 'legacy/web',
    customWebBuildCmd: 'legacy cmd',
  }

  const legacyResult = resolveProjectConfig({ legacy })

  assert.deepEqual(legacyResult.values, {
    appName: 'Legacy Example Game',
    androidPackage: 'com.example.legacy',
    androidPreset: 'LegacyPreset',
    webPreset: 'LegacyWeb',
    webOutputDir: 'legacy/web',
    customWebBuildCmd: 'legacy cmd',
  })
  assert.deepEqual(legacyResult.sources, {
    appName: 'legacy',
    androidPackage: 'legacy',
    androidPreset: 'legacy',
    webPreset: 'legacy',
    webOutputDir: 'legacy',
    customWebBuildCmd: 'legacy',
  })

  const discovered: Partial<ProjectConfig> = {
    appName: 'Auto Example Game',
    androidPackage: 'com.example.auto',
    androidPreset: 'AutoPreset',
    webPreset: 'AutoWeb',
    webOutputDir: 'auto/web',
    customWebBuildCmd: 'auto cmd',
  }

  const discoveredResult = resolveProjectConfig({ legacy, discovered })

  assert.deepEqual(discoveredResult.values, {
    appName: 'Auto Example Game',
    androidPackage: 'com.example.auto',
    androidPreset: 'AutoPreset',
    webPreset: 'AutoWeb',
    webOutputDir: 'auto/web',
    customWebBuildCmd: 'auto cmd',
  })
  assert.deepEqual(discoveredResult.sources, {
    appName: 'auto',
    androidPackage: 'auto',
    androidPreset: 'auto',
    webPreset: 'auto',
    webOutputDir: 'auto',
    customWebBuildCmd: 'auto',
  })

  const override: Partial<ProjectConfig> = {
    appName: 'Example Game',
    androidPackage: 'com.example.game',
    androidPreset: 'AndroidPreset',
    webPreset: 'WebPreset',
    webOutputDir: 'build/web',
    customWebBuildCmd: 'custom cmd',
  }

  const overrideResult = resolveProjectConfig({ legacy, discovered, override })

  assert.deepEqual(overrideResult.values, {
    appName: 'Example Game',
    androidPackage: 'com.example.game',
    androidPreset: 'AndroidPreset',
    webPreset: 'WebPreset',
    webOutputDir: 'build/web',
    customWebBuildCmd: 'custom cmd',
  })
  assert.deepEqual(overrideResult.sources, {
    appName: 'override',
    androidPackage: 'override',
    androidPreset: 'override',
    webPreset: 'override',
    webOutputDir: 'override',
    customWebBuildCmd: 'override',
  })
})

test('resolveProjectConfig: blank layer values are skipped and legacy is used only when discovered is empty', () => {
  const legacy: Partial<ProjectConfig> = {
    appName: 'Legacy Example Game',
    androidPackage: 'com.example.legacy',
    androidPreset: 'LegacyPreset',
    webPreset: 'LegacyWeb',
    webOutputDir: 'legacy/web',
    customWebBuildCmd: 'legacy cmd',
  }

  const discovered: Partial<ProjectConfig> = {
    appName: '   ',
    androidPackage: 'com.example.auto',
    androidPreset: '',
    webPreset: 'AutoWeb',
    webOutputDir: '\t',
    customWebBuildCmd: 'auto cmd',
  }

  const override: Partial<ProjectConfig> = {
    appName: '   ',
    androidPackage: '',
  }

  const result = resolveProjectConfig({ legacy, discovered, override })

  assert.deepEqual(result.values, {
    appName: 'Legacy Example Game',
    androidPackage: 'com.example.auto',
    androidPreset: 'LegacyPreset',
    webPreset: 'AutoWeb',
    webOutputDir: 'legacy/web',
    customWebBuildCmd: 'auto cmd',
  })

  assert.deepEqual(result.sources, {
    appName: 'legacy',
    androidPackage: 'auto',
    androidPreset: 'legacy',
    webPreset: 'auto',
    webOutputDir: 'legacy',
    customWebBuildCmd: 'auto',
  })
})

test('parseOverride: valid file returns trimmed supported values', () => {
  const text = JSON.stringify({
    version: 1,
    project: {
      appName: '  Example Game  ',
      androidPackage: ' com.example.game ',
      androidPreset: ' Android ',
      webPreset: ' Web ',
      webOutputDir: ' build/web ',
      customWebBuildCmd: ' npm run build ',
    },
  })

  const { override, error } = parseOverride(text)

  assert.equal(error, '')
  assert.deepEqual(override, {
    appName: 'Example Game',
    androidPackage: 'com.example.game',
    androidPreset: 'Android',
    webPreset: 'Web',
    webOutputDir: 'build/web',
    customWebBuildCmd: 'npm run build',
  })
})

test('parseOverride: invalid JSON reports error', () => {
  const { override, error } = parseOverride('{ not json')

  assert.deepEqual(override, {})
  assert.match(error, /^Invalid JSON in \.godot-builder\.json:/)
})

test('parseOverride: unsupported version reports error', () => {
  const { override, error } = parseOverride(
    JSON.stringify({
      version: 2,
      project: {
        appName: 'Example Game',
      },
    })
  )

  assert.deepEqual(override, {})
  assert.match(error, /Unsupported \.godot-builder\.json version 2\./)
})

test('parseOverride: unknown keys are ignored', () => {
  const { override, error } = parseOverride(
    JSON.stringify({
      version: 1,
      project: {
        appName: 'Example Game',
        unknown: 'ignored',
      },
      other: 'ignored',
    })
  )

  assert.equal(error, '')
  assert.deepEqual(override, {
    appName: 'Example Game',
  })
})

test('parseOverride: non-string values are ignored', () => {
  const { override, error } = parseOverride(
    JSON.stringify({
      version: 1,
      project: {
        appName: 123,
        androidPackage: null,
        androidPreset: ['x'],
        webPreset: {},
        webOutputDir: true,
        customWebBuildCmd: 42,
      },
    })
  )

  assert.equal(error, '')
  assert.deepEqual(override, {})
})

test('parseOverride: blank values are dropped', () => {
  const { override, error } = parseOverride(
    JSON.stringify({
      version: 1,
      project: {
        appName: '   ',
        androidPackage: '',
        androidPreset: '\t\n',
        webPreset: ' ',
        webOutputDir: '  ',
        customWebBuildCmd: '\n',
      },
    })
  )

  assert.equal(error, '')
  assert.deepEqual(override, {})
})

test('parseOverride: unsafe webOutputDir is rejected', () => {
  const unsafeDirs = ['/abs', '../x', 'C:\\x', 'a/../b']

  for (const dir of unsafeDirs) {
    const { override, error } = parseOverride(
      JSON.stringify({
        version: 1,
        project: {
          webOutputDir: dir,
        },
      })
    )

    assert.deepEqual(override, {})
    assert.match(error, /webOutputDir must be a folder inside the project/)
  }
})

test('isSafeRelativeDir: allows safe relative dirs and rejects unsafe', () => {
  assert.equal(isSafeRelativeDir('build/web'), true)
  assert.equal(isSafeRelativeDir('build\\web'), true)
  assert.equal(isSafeRelativeDir('web'), true)
  assert.equal(isSafeRelativeDir('foo..bar'), true)

  assert.equal(isSafeRelativeDir(''), false)
  assert.equal(isSafeRelativeDir('   '), false)
  assert.equal(isSafeRelativeDir('/abs'), false)
  assert.equal(isSafeRelativeDir('\\abs'), false)
  assert.equal(isSafeRelativeDir('../x'), false)
  assert.equal(isSafeRelativeDir('a/../b'), false)
  assert.equal(isSafeRelativeDir('a\\..\\b'), false)
  assert.equal(isSafeRelativeDir('C:\\x'), false)
  assert.equal(isSafeRelativeDir('C:/x'), false)
  assert.equal(isSafeRelativeDir('a\0b'), false)
})

test('serializeOverride: key order, trimming, dropping blanks, and round trip', () => {
  const override: Partial<ProjectConfig> = {
    customWebBuildCmd: '  npm run build  ',
    webOutputDir: ' build/web ',
    appName: ' Example Game ',
    androidPackage: ' com.example.game ',
    androidPreset: '   ',
    webPreset: ' Web ',
  }

  const serialized = serializeOverride(override)

  const expected = `{
  "version": 1,
  "project": {
    "appName": "Example Game",
    "androidPackage": "com.example.game",
    "webPreset": "Web",
    "webOutputDir": "build/web",
    "customWebBuildCmd": "npm run build"
  }
}
`

  assert.equal(serialized, expected)

  const parsed = parseOverride(serialized)

  assert.equal(parsed.error, '')
  assert.deepEqual(parsed.override, {
    appName: 'Example Game',
    androidPackage: 'com.example.game',
    webPreset: 'Web',
    webOutputDir: 'build/web',
    customWebBuildCmd: 'npm run build',
  })
})

test('resolveTools: a configured path that no longer exists falls back to the detected tool', () => {
  const detected: ToolDetection = { godot: { path: '/new/godot', source: 'path' } as ToolDetection['godot'] }
  const gone = resolveTools({ godot: '/old/godot' }, detected, () => false)
  assert.equal(gone.godot.path, '/new/godot')
  assert.equal(gone.godot.source, 'detected')
  const kept = resolveTools({ godot: '/old/godot' }, detected, () => true)
  assert.equal(kept.godot.path, '/old/godot')
  const noDetected = resolveTools({ godot: '/old/godot' }, {}, () => false)
  assert.equal(noDetected.godot.path, '/old/godot')
})
