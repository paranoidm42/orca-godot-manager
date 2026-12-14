import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseProjectGodot,
  safeDirName,
  resolveUserDir,
  USER_DATA_OVERRIDE_ENV,
} from './projectParser'
import type { ProjectInfo } from './projectParser'
import type { PathEnv } from './ports'

function project(overrides: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    name: 'Example Game',
    useCustomUserDir: false,
    customUserDirName: '',
    mainScene: '',
    renderer: '',
    ...overrides,
  }
}

const win32Env: PathEnv = {
  platform: 'win32',
  home: 'C:\\Users\\tester',
  env: { APPDATA: 'C:\\Users\\tester\\AppData\\Roaming' },
}

const darwinEnv: PathEnv = {
  platform: 'darwin',
  home: '/Users/tester',
  env: {},
}

const linuxEnv: PathEnv = {
  platform: 'linux',
  home: '/home/tester',
  env: {},
}

const linuxXdgEnv: PathEnv = {
  platform: 'linux',
  home: '/home/tester',
  env: { XDG_DATA_HOME: '/home/tester/data' },
}

test('parseProjectGodot parses name, custom user dir keys, main scene, and renderer', () => {
  const text = [
    '[application]',
    'config/name="Example Game"',
    'config/use_custom_user_dir=true',
    'config/custom_user_dir_name="ExampleGame"',
    'run/main_scene="res://Main.tscn"',
    '',
    '[rendering]',
    'renderer/rendering_method="gl_compatibility"',
  ].join('\n')

  assert.deepEqual(parseProjectGodot(text), {
    name: 'Example Game',
    useCustomUserDir: true,
    customUserDirName: 'ExampleGame',
    mainScene: 'res://Main.tscn',
    renderer: 'gl_compatibility',
  })
})

test('parseProjectGodot handles CRLF, comments, and escaped quotes', () => {
  const text = [
    '[application]',
    '; a comment',
    'config/name="Example \\"Game\\""',
    'run/main_scene="res://Main\\"Scene.tscn"',
    '',
    '[rendering]',
    '; another comment',
    'renderer/rendering_method="gl\\"compatibility"',
  ].join('\r\n')

  const info = parseProjectGodot(text)

  assert.equal(info.name, 'Example "Game"')
  assert.equal(info.mainScene, 'res://Main"Scene.tscn')
  assert.equal(info.renderer, 'gl"compatibility')
  assert.equal(info.useCustomUserDir, false)
  assert.equal(info.customUserDirName, '')
})

test('parseProjectGodot returns defaults for missing sections and ignores wrong-section keys', () => {
  const defaults = {
    name: '',
    useCustomUserDir: false,
    customUserDirName: '',
    mainScene: '',
    renderer: '',
  }

  assert.deepEqual(parseProjectGodot(''), defaults)

  const text = [
    '[display]',
    'config/name="Other"',
    '[application]',
    'renderer/rendering_method="mobile"',
    '[rendering]',
    'config/name="Other"',
    'run/main_scene="res://Wrong.tscn"',
  ].join('\n')

  assert.deepEqual(parseProjectGodot(text), defaults)
})

test('safeDirName replaces forbidden characters and trims trailing dots and spaces', () => {
  assert.equal(safeDirName('Example Game'), 'Example Game')
  assert.equal(safeDirName('Example:Game?'), 'Example_Game_')
  assert.equal(safeDirName('Example/Game\\Name'), 'Example_Game_Name')
  assert.equal(safeDirName('Example Game . . '), 'Example Game')
  assert.equal(safeDirName('..'), '')
})

test('resolveUserDir uses APPDATA on win32', () => {
  const result = resolveUserDir(project(), win32Env)

  assert.equal(result.error, '')
  assert.equal(
    result.dir,
    'C:\\Users\\tester\\AppData\\Roaming\\Godot\\app_userdata\\Example Game',
  )
})

test('resolveUserDir uses Application Support on darwin', () => {
  const result = resolveUserDir(project(), darwinEnv)

  assert.equal(result.error, '')
  assert.equal(
    result.dir,
    '/Users/tester/Library/Application Support/Godot/app_userdata/Example Game',
  )
})

test('resolveUserDir uses .local/share/godot on linux without XDG_DATA_HOME', () => {
  const result = resolveUserDir(project(), linuxEnv)

  assert.equal(result.error, '')
  assert.equal(
    result.dir,
    '/home/tester/.local/share/godot/app_userdata/Example Game',
  )
})

test('resolveUserDir uses XDG_DATA_HOME on linux when set', () => {
  const result = resolveUserDir(project(), linuxXdgEnv)

  assert.equal(result.error, '')
  assert.equal(
    result.dir,
    '/home/tester/data/godot/app_userdata/Example Game',
  )
})

test('resolveUserDir supports custom user dirs on each platform', () => {
  const info = project({
    useCustomUserDir: true,
    customUserDirName: 'ExampleGame',
  })

  assert.equal(
    resolveUserDir(info, win32Env).dir,
    'C:\\Users\\tester\\AppData\\Roaming\\ExampleGame',
  )
  assert.equal(
    resolveUserDir(info, darwinEnv).dir,
    '/Users/tester/Library/Application Support/ExampleGame',
  )
  assert.equal(
    resolveUserDir(info, linuxEnv).dir,
    '/home/tester/.local/share/ExampleGame',
  )
  assert.equal(
    resolveUserDir(info, linuxXdgEnv).dir,
    '/home/tester/data/ExampleGame',
  )
})

test('resolveUserDir honors GAME_OPS_APPDATA_OVERRIDE', () => {
  const env: PathEnv = {
    platform: 'linux',
    home: '/home/tester',
    env: {
      [USER_DATA_OVERRIDE_ENV]: '/tmp/game-ops-data',
      XDG_DATA_HOME: '/ignored',
    },
  }

  const result = resolveUserDir(project(), env)

  assert.equal(result.error, '')
  assert.equal(
    result.dir,
    '/tmp/game-ops-data/Godot/app_userdata/Example Game',
  )
})

test('resolveUserDir reports a missing APPDATA on win32', () => {
  const env: PathEnv = {
    platform: 'win32',
    home: 'C:\\Users\\tester',
    env: {},
  }

  const result = resolveUserDir(project(), env)

  assert.equal(result.dir, '')
  assert.equal(
    result.error,
    'Could not determine the user data folder (APPDATA is not set).',
  )
})

test('resolveUserDir reports a missing project name', () => {
  const result = resolveUserDir(project({ name: '   ' }), linuxEnv)

  assert.equal(result.dir, '')
  assert.equal(
    result.error,
    'project.godot has no application/config/name.',
  )
})

test('resolveUserDir rejects unsafe folder names', () => {
  const result = resolveUserDir(project({ name: '..' }), linuxEnv)

  assert.equal(result.dir, '')
  assert.match(result.error, /Unsafe user data folder name/)
})
