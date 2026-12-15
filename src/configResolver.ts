import type { ToolDetection, ToolName } from './toolDetector'

export type ToolSource = 'configured' | 'detected' | 'none'

export interface ResolvedTool {
  path: string
  source: ToolSource
  configured: string
  detected: string
}

const TOOL_NAMES: readonly ToolName[] = ['godot', 'adb', 'scrcpy']

export function resolveTools(
  configured: Partial<Record<ToolName, string>>,
  detected: ToolDetection,
  exists?: (path: string) => boolean
): Record<ToolName, ResolvedTool> {
  const result = {} as Record<ToolName, ResolvedTool>

  for (const tool of TOOL_NAMES) {
    const rawConfigured = configured[tool]
    const configuredValue = typeof rawConfigured === 'string' ? rawConfigured : ''

    const detectedValue = detected[tool]?.path ?? ''

    const trimmedConfigured = configuredValue.trim()

    let path = ''
    let source: ToolSource = 'none'

    // A moved or deleted Godot exe must not hide a working detected one. adb and scrcpy keep the configured
    // path even when missing, so their errors point at the setting.
    const configuredGone = tool === 'godot' && trimmedConfigured !== '' && detectedValue !== '' && exists !== undefined && !exists(trimmedConfigured)
    if (trimmedConfigured !== '' && !configuredGone) {
      path = trimmedConfigured
      source = 'configured'
    } else if (detectedValue !== '') {
      path = detectedValue
      source = 'detected'
    }

    result[tool] = {
      path,
      source,
      configured: configuredValue,
      detected: detectedValue,
    }
  }

  return result
}

export interface ProjectConfig {
  appName: string
  androidPackage: string
  androidPreset: string
  webPreset: string
  webOutputDir: string
  customWebBuildCmd: string
}

export type ProjectKey = keyof ProjectConfig

export const PROJECT_KEYS: readonly ProjectKey[] = [
  'appName',
  'androidPackage',
  'androidPreset',
  'webPreset',
  'webOutputDir',
  'customWebBuildCmd',
]

export const PROJECT_DEFAULTS: ProjectConfig = {
  appName: '',
  androidPackage: '',
  androidPreset: '',
  webPreset: '',
  webOutputDir: 'build/web',
  customWebBuildCmd: '',
}

export type ConfigSource = 'default' | 'legacy' | 'auto' | 'override'

export interface ResolvedProject {
  values: ProjectConfig
  sources: Record<ProjectKey, ConfigSource>
}

function readProjectLayer(
  layer: Partial<ProjectConfig> | undefined,
  key: ProjectKey
): string | undefined {
  if (layer === undefined) return undefined

  const value: unknown = layer[key]
  if (typeof value !== 'string') return undefined

  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

export function resolveProjectConfig(layers: {
  legacy?: Partial<ProjectConfig>
  discovered?: Partial<ProjectConfig>
  override?: Partial<ProjectConfig>
}): ResolvedProject {
  const values: ProjectConfig = { ...PROJECT_DEFAULTS }
  const sources = {} as Record<ProjectKey, ConfigSource>

  for (const key of PROJECT_KEYS) {
    sources[key] = 'default'

    const legacyValue = readProjectLayer(layers.legacy, key)
    if (legacyValue !== undefined) {
      values[key] = legacyValue
      sources[key] = 'legacy'
    }

    const discoveredValue = readProjectLayer(layers.discovered, key)
    if (discoveredValue !== undefined) {
      values[key] = discoveredValue
      sources[key] = 'auto'
    }

    const overrideValue = readProjectLayer(layers.override, key)
    if (overrideValue !== undefined) {
      values[key] = overrideValue
      sources[key] = 'override'
    }
  }

  return { values, sources }
}

export const OVERRIDE_FILE_NAME = '.godot-builder.json'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseOverride(text: string): {
  override: Partial<ProjectConfig>
  error: string
} {
  let parsed: unknown

  try {
    parsed = JSON.parse(text) as unknown
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      override: {},
      error: `Invalid JSON in .godot-builder.json: ${message}`,
    }
  }

  if (!isRecord(parsed)) {
    return { override: {}, error: '' }
  }

  const version = parsed.version
  if (typeof version === 'number' && version > 1) {
    return {
      override: {},
      error: `Unsupported .godot-builder.json version ${version}.`,
    }
  }

  const project = parsed.project
  if (!isRecord(project)) {
    return { override: {}, error: '' }
  }

  const override: Partial<ProjectConfig> = {}
  let error = ''

  for (const key of PROJECT_KEYS) {
    const rawValue = project[key]
    if (typeof rawValue !== 'string') continue

    const trimmed = rawValue.trim()
    if (trimmed === '') continue

    if (key === 'webOutputDir' && !isSafeRelativeDir(trimmed)) {
      error =
        'webOutputDir must be a folder inside the project (no absolute path, no "..").'
      continue
    }

    override[key] = trimmed
  }

  return { override, error }
}

export function serializeOverride(override: Partial<ProjectConfig>): string {
  const project: Partial<ProjectConfig> = {}

  for (const key of PROJECT_KEYS) {
    const rawValue: unknown = override[key]
    if (typeof rawValue !== 'string') continue

    const trimmed = rawValue.trim()
    if (trimmed === '') continue

    project[key] = trimmed
  }

  const json = JSON.stringify({ version: 1, project }, null, 2) ?? ''
  return `${json}\n`
}

export function isSafeRelativeDir(dir: string): boolean {
  if (typeof dir !== 'string') return false
  if (dir.trim() === '') return false
  if (dir.includes('\0')) return false

  const first = dir.charAt(0)
  if (first === '/' || first === '\\') return false
  if (/^[A-Za-z]:/.test(dir)) return false

  const segments = dir.split(/[\\/]+/)
  if (segments.some((segment) => segment === '..')) return false

  return true
}
