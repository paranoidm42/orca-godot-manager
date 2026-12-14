import { test } from 'node:test'
import * as assert from 'node:assert/strict'

import {
  findPresetByName,
  findPresetByPlatform,
  parseExportPresets,
  pickAndroidPreset,
  presetNames,
  setPresetVersion
} from './exportPresetParser'

const androidAndWebCfg = [
  '; Example export presets',
  '[preset.0]',
  'name="Example"',
  'platform="Android"',
  'export_path="build/android/example.apk"',
  'runnable=true',
  '',
  '[preset.0.options]',
  'package/unique_name="com.example.game"',
  '',
  '[preset.1]',
  'name="Example Web"',
  'platform="Web"',
  'export_path="build/web/index.html"',
  'runnable=false',
  '',
  '[preset.1.options]',
  'package/unique_name="com.example.web"'
].join('\r\n')

test('parses Android and Web presets from CRLF text with comments', () => {
  assert.deepEqual(parseExportPresets(androidAndWebCfg), [
    {
      index: 0,
      name: 'Example',
      platform: 'Android',
      exportPath: 'build/android/example.apk',
      runnable: true,
      packageName: 'com.example.game',
      versionCode: '',
      versionName: '',
      aab: false
    },
    {
      index: 1,
      name: 'Example Web',
      platform: 'Web',
      exportPath: 'build/web/index.html',
      runnable: false,
      packageName: 'com.example.web',
      versionCode: '',
      versionName: '',
      aab: false
    }
  ])
})

test('parses Android export format and picks an Android preset by AAB/APK', () => {
  const text = [
    '[preset.0]',
    'name="Example APK"',
    'platform="Android"',
    '[preset.0.options]',
    'gradle_build/export_format=0',
    '[preset.1]',
    'name="Example AAB"',
    'platform="Android"',
    '[preset.1.options]',
    'gradle_build/export_format=1',
    '[preset.2]',
    'name="Example Web"',
    'platform="Web"',
    '[preset.2.options]',
    'gradle_build/export_format=1'
  ].join('\n')

  const presets = parseExportPresets(text)

  assert.equal(findPresetByName(presets, 'Example APK')?.aab, false)
  assert.equal(findPresetByName(presets, 'Example AAB')?.aab, true)
  assert.equal(findPresetByName(presets, 'Example Web')?.aab, true)

  assert.equal(pickAndroidPreset(presets, 'Example AAB', true), 'Example AAB')
  assert.equal(pickAndroidPreset(presets, 'Example APK', true), 'Example AAB')
  assert.equal(pickAndroidPreset(presets, 'Example AAB', false), 'Example APK')
  assert.equal(pickAndroidPreset(presets, 'Example Missing', true), 'Example Missing')

  const apkOnly = presets.filter((preset) => preset.name === 'Example APK')
  assert.equal(pickAndroidPreset(apkOnly, 'Example APK', true), null)
})

test('sets packageName to an empty string when package contains $genname', () => {
  const text = [
    '[preset.0]',
    'name="Example"',
    'platform="Android"',
    '[preset.0.options]',
    'package/unique_name="$genname"'
  ].join('\n')

  const [preset] = parseExportPresets(text)

  assert.ok(preset)
  assert.equal(preset.packageName, '')
})

test('leaves packageName empty when the options section has no package', () => {
  const text = [
    '[preset.0]',
    'name="Example"',
    'platform="Web"',
    '[preset.0.options]',
    'custom_features=""'
  ].join('\n')

  const [preset] = parseExportPresets(text)

  assert.ok(preset)
  assert.equal(preset.packageName, '')
})

test('skips presets without a name', () => {
  const text = [
    '[preset.0]',
    'platform="Android"',
    'export_path="build/android/example.apk"',
    '[preset.0.options]',
    'package/unique_name="com.example.game"',
    '[preset.1]',
    'name="Example"',
    'platform="Web"'
  ].join('\n')

  const presets = parseExportPresets(text)

  assert.deepEqual(presets.map((preset) => preset.name), ['Example'])
})

test('sorts presets by index when declared out of order', () => {
  const text = [
    '[preset.2]',
    'name="Example C"',
    'platform="Web"',
    '[preset.0]',
    'name="Example A"',
    'platform="Android"',
    '[preset.1]',
    'name="Example B"',
    'platform="Web"'
  ].join('\n')

  const presets = parseExportPresets(text)

  assert.deepEqual(presets.map((preset) => preset.index), [0, 1, 2])
  assert.deepEqual(presets.map((preset) => preset.name), [
    'Example A',
    'Example B',
    'Example C'
  ])
})

test('unescapes escaped quotes in preset names', () => {
  const text = [
    '[preset.0]',
    'name="Example \\"Quoted\\""',
    'platform="Web"'
  ].join('\n')

  const [preset] = parseExportPresets(text)

  assert.ok(preset)
  assert.equal(preset.name, 'Example "Quoted"')
})

test('returns an empty array for empty text', () => {
  assert.deepEqual(parseExportPresets(''), [])
})

test('finds a preset by platform case-insensitively and returns undefined when missing', () => {
  const presets = parseExportPresets(androidAndWebCfg)

  assert.equal(findPresetByPlatform(presets, 'android')?.name, 'Example')
  assert.equal(findPresetByPlatform(presets, 'WEB')?.name, 'Example Web')
  assert.equal(findPresetByPlatform(presets, 'iOS'), undefined)
})

test('finds a preset by name and returns undefined when missing', () => {
  const presets = parseExportPresets(androidAndWebCfg)

  assert.equal(findPresetByName(presets, 'Example Web')?.platform, 'Web')
  assert.equal(findPresetByName(presets, 'Example Missing'), undefined)
})

test('returns preset names in parsed order', () => {
  const presets = parseExportPresets(androidAndWebCfg)

  assert.deepEqual(presetNames(presets), ['Example', 'Example Web'])
})

test('parses versionCode and versionName from preset options', () => {
  const text = [
    '[preset.0]',
    'name="Example"',
    'platform="Android"',
    '[preset.0.options]',
    'version/code=12',
    'version/name="1.2.3"',
    'package/unique_name="com.example.game"'
  ].join('\n')

  const [preset] = parseExportPresets(text)

  assert.ok(preset)
  assert.equal(preset.versionCode, '12')
  assert.equal(preset.versionName, '1.2.3')
})

test('setPresetVersion replaces version lines and preserves line endings', () => {
  const text = [
    '[preset.0]',
    'name="Example"',
    'platform="Android"',
    '[preset.0.options]',
    'version/code=12',
    'version/name="1.2"',
    'package/unique_name="com.example.game"'
  ].join('\r\n')

  const updated = setPresetVersion(text, 'Example', '34', '3.4')

  assert.equal(
    updated,
    [
      '[preset.0]',
      'name="Example"',
      'platform="Android"',
      '[preset.0.options]',
      'version/code=34',
      'version/name="3.4"',
      'package/unique_name="com.example.game"'
    ].join('\r\n')
  )
})

test('setPresetVersion inserts a missing key after the options header', () => {
  const text = [
    '[preset.0]',
    'name="Example"',
    'platform="Android"',
    '[preset.0.options]',
    'version/name="1.2"',
    'package/unique_name="com.example.game"'
  ].join('\r\n')

  const updated = setPresetVersion(text, 'Example', '34', '')

  assert.equal(
    updated,
    [
      '[preset.0]',
      'name="Example"',
      'platform="Android"',
      '[preset.0.options]',
      'version/code=34',
      'version/name="1.2"',
      'package/unique_name="com.example.game"'
    ].join('\r\n')
  )
})

test('setPresetVersion only changes the named preset and ignores unknown names', () => {
  const text = [
    '[preset.0]',
    'name="First"',
    'platform="Android"',
    '[preset.0.options]',
    'version/code=1',
    'version/name="1.0"',
    '[preset.1]',
    'name="Second"',
    'platform="Android"',
    '[preset.1.options]',
    'version/code=2',
    'version/name="2.0"'
  ].join('\n')

  const updated = setPresetVersion(text, 'Second', '3', '3.0')

  assert.equal(
    updated,
    [
      '[preset.0]',
      'name="First"',
      'platform="Android"',
      '[preset.0.options]',
      'version/code=1',
      'version/name="1.0"',
      '[preset.1]',
      'name="Second"',
      'platform="Android"',
      '[preset.1.options]',
      'version/code=3',
      'version/name="3.0"'
    ].join('\n')
  )
  assert.equal(setPresetVersion(text, 'Missing', '3', '3.0'), text)
})

test('setPresetVersion leaves a key untouched when its value is empty', () => {
  const text = [
    '[preset.0]',
    'name="Example"',
    'platform="Android"',
    '[preset.0.options]',
    'version/code=12',
    'version/name="1.2"'
  ].join('\n')

  const updatedCode = setPresetVersion(text, 'Example', '', '2.0')
  assert.match(updatedCode, /version\/code=12\n/)
  assert.match(updatedCode, /version\/name="2.0"/)

  const updatedName = setPresetVersion(text, 'Example', '13', '')
  assert.match(updatedName, /version\/code=13/)
  assert.match(updatedName, /version\/name="1.2"/)
})

test('setPresetVersion rejects invalid version codes and names', () => {
  const text = [
    '[preset.0]',
    'name="Example"',
    'platform="Android"',
    '[preset.0.options]'
  ].join('\n')

  assert.throws(() => setPresetVersion(text, 'Example', '0', ''), Error)
  assert.throws(() => setPresetVersion(text, 'Example', '2100000001', ''), Error)
  assert.throws(() => setPresetVersion(text, 'Example', '1.5', ''), Error)
  assert.throws(() => setPresetVersion(text, 'Example', '1', 'bad"name'), Error)
  assert.throws(() => setPresetVersion(text, 'Example', '1', 'bad\\name'), Error)
  assert.throws(() => setPresetVersion(text, 'Example', '1', 'bad\nname'), Error)
})
