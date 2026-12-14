import { posix, win32 } from 'node:path'
import type { PathEnv } from './ports'

export interface ProjectInfo {
  name: string
  useCustomUserDir: boolean
  customUserDirName: string
  mainScene: string
  renderer: string
}

function unescapeGodotString(value: string): string {
  let text = value
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    text = text.slice(1, -1)
  }

  let out = ''
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1]
      if (next === 'n') out += '\n'
      else if (next === 't') out += '\t'
      else if (next === '"') out += '"'
      else if (next === '\\') out += '\\'
      else out += next
      i += 1
    } else {
      out += ch
    }
  }
  return out
}

export function parseProjectGodot(text: string): ProjectInfo {
  let name = ''
  let useCustomUserDir = false
  let customUserDirName = ''
  let mainScene = ''
  let renderer = ''
  let section = ''

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()

    if (line.startsWith(';')) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line
      continue
    }
    if (section !== '[application]' && section !== '[rendering]') continue

    const equalsIndex = line.indexOf('=')
    if (equalsIndex === -1) continue

    const key = line.slice(0, equalsIndex).trim()
    const value = line.slice(equalsIndex + 1).trim()

    if (section === '[application]') {
      if (key === 'config/name') {
        name = unescapeGodotString(value)
      } else if (key === 'config/use_custom_user_dir') {
        useCustomUserDir = value === 'true'
      } else if (key === 'config/custom_user_dir_name') {
        customUserDirName = unescapeGodotString(value)
      } else if (key === 'run/main_scene') {
        mainScene = unescapeGodotString(value)
      }
    } else if (key === 'renderer/rendering_method') {
      renderer = unescapeGodotString(value)
    }
  }

  return { name, useCustomUserDir, customUserDirName, mainScene, renderer }
}

export function safeDirName(name: string): string {
  const replaced = name.replace(/[:*?"<>|\/\\\x00-\x1F]/g, '_')
  const trimmed = replaced.trim()
  return trimmed.replace(/[ .]+$/g, '')
}

export interface UserDirResult {
  dir: string
  error: string
}

export const USER_DATA_OVERRIDE_ENV = 'GAME_OPS_APPDATA_OVERRIDE'

export function resolveUserDir(info: ProjectInfo, pathEnv: PathEnv): UserDirResult {
  const path = pathEnv.platform === 'win32' ? win32 : posix

  if (
    info.name.trim().length === 0 &&
    !(info.useCustomUserDir && info.customUserDirName.length > 0)
  ) {
    return { dir: '', error: 'project.godot has no application/config/name.' }
  }

  let base: string
  let godotFolder: string
  const override = pathEnv.env[USER_DATA_OVERRIDE_ENV]

  if (override !== undefined && override.length > 0) {
    base = override
    godotFolder = 'Godot'
  } else if (pathEnv.platform === 'win32') {
    const appData = pathEnv.env.APPDATA
    if (!appData) {
      return {
        dir: '',
        error: 'Could not determine the user data folder (APPDATA is not set).',
      }
    }
    base = appData
    godotFolder = 'Godot'
  } else if (pathEnv.platform === 'darwin') {
    base = path.join(pathEnv.home, 'Library', 'Application Support')
    godotFolder = 'Godot'
  } else {
    const xdgDataHome = pathEnv.env.XDG_DATA_HOME
    base =
      xdgDataHome && xdgDataHome.length > 0
        ? xdgDataHome
        : path.join(pathEnv.home, '.local', 'share')
    godotFolder = 'godot'
  }

  let folder: string
  let parent: string

  if (info.useCustomUserDir) {
    folder = safeDirName(info.customUserDirName || info.name)
    parent = base
  } else {
    folder = safeDirName(info.name)
    parent = path.join(base, godotFolder, 'app_userdata')
  }

  if (
    folder === '' ||
    folder === '.' ||
    folder === '..' ||
    folder.includes('..')
  ) {
    return { dir: '', error: `Unsafe user data folder name "${folder}".` }
  }

  const dir = path.join(parent, folder)
  const normalizedParent = path.join(parent)
  const prefix = normalizedParent.endsWith(path.sep)
    ? normalizedParent
    : normalizedParent + path.sep
  const caseInsensitive = pathEnv.platform === 'win32'
  const childCompare = caseInsensitive ? dir.toLowerCase() : dir
  const prefixCompare = caseInsensitive ? prefix.toLowerCase() : prefix
  const parentCompare = caseInsensitive
    ? normalizedParent.toLowerCase()
    : normalizedParent

  if (!childCompare.startsWith(prefixCompare) || childCompare === parentCompare) {
    return {
      dir: '',
      error: 'Resolved user data folder escapes its parent; refusing.',
    }
  }

  return { dir, error: '' }
}
