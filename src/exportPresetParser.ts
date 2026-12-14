export interface ExportPreset {
  index: number
  name: string
  platform: string
  exportPath: string
  runnable: boolean
  packageName: string
  aab: boolean
  versionCode: string
  versionName: string
}

interface PresetSection {
  kind: 'preset'
  index: number
}

interface OptionsSection {
  kind: 'options'
  index: number
}

type CurrentSection = PresetSection | OptionsSection | null

function unescapeGodotString(raw: string): string {
  const text = raw.trim()
  if (!text.startsWith('"')) return text

  let out = ''
  let i = 1
  while (i < text.length) {
    const ch = text.charAt(i)
    if (ch === '"') return out

    if (ch === '\\') {
      if (i + 1 >= text.length) {
        out += '\\'
        break
      }

      const next = text.charAt(i + 1)
      switch (next) {
        case 'n':
          out += '\n'
          i += 2
          break
        case 't':
          out += '\t'
          i += 2
          break
        case '"':
          out += '"'
          i += 2
          break
        case '\\':
          out += '\\'
          i += 2
          break
        default:
          out += '\\' + next
          i += 2
          break
      }
    } else {
      out += ch
      i++
    }
  }

  return out
}

export function parseExportPresets(text: string): ExportPreset[] {
  const byIndex = new Map<number, ExportPreset>()

  const ensure = (index: number): ExportPreset => {
    let preset = byIndex.get(index)
    if (!preset) {
      preset = {
        index,
        name: '',
        platform: '',
        exportPath: '',
        runnable: false,
        packageName: '',
        aab: false,
        versionCode: '',
        versionName: ''
      }
      byIndex.set(index, preset)
    }
    return preset
  }

  let current: CurrentSection = null

  for (const rawLine of text.split(/\r\n|\n|\r/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith(';')) continue

    const sectionMatch = /^\[([^\]]+)\]$/.exec(line)
    if (sectionMatch) {
      const sectionName = sectionMatch[1] ?? ''
      const match = /^preset\.(\d+)(\.options)?$/.exec(sectionName)

      if (match) {
        const index = Number(match[1] ?? '')
        if (Number.isFinite(index) && index >= 0) {
          if (match[2]) {
            current = { kind: 'options', index }
          } else {
            current = { kind: 'preset', index }
          }
          ensure(index)
        } else {
          current = null
        }
      } else {
        current = null
      }

      continue
    }

    if (!current) continue

    const equals = line.indexOf('=')
    if (equals < 0) continue

    const key = line.slice(0, equals).trim()
    const rawValue = line.slice(equals + 1).trim()
    const value = unescapeGodotString(rawValue)

    if (current.kind === 'preset') {
      const preset = ensure(current.index)

      if (key === 'name') {
        preset.name = value
      } else if (key === 'platform') {
        preset.platform = value
      } else if (key === 'export_path') {
        preset.exportPath = value
      } else if (key === 'runnable') {
        preset.runnable = value.toLowerCase() === 'true'
      }
    } else {
      if (key === 'package/unique_name') {
        const preset = ensure(current.index)
        preset.packageName = value.includes('$') ? '' : value
      } else if (key === 'gradle_build/export_format') {
        const preset = ensure(current.index)
        preset.aab = value === '1'
      } else if (key === 'version/code') {
        const preset = ensure(current.index)
        preset.versionCode = value
      } else if (key === 'version/name') {
        const preset = ensure(current.index)
        preset.versionName = value
      }
    }
  }

  return Array.from(byIndex.values())
    .filter((preset) => preset.name !== '')
    .sort((a, b) => a.index - b.index)
}

export function setPresetVersion(
  text: string,
  presetName: string,
  code: string,
  name: string
): string {
  if (code !== '') {
    if (!/^[0-9]+$/.test(code) || Number(code) < 1 || Number(code) > 2100000000) {
      throw new Error('Invalid version code')
    }
  }
  if (name.includes('"') || name.includes('\\') || /[\r\n]/.test(name)) {
    throw new Error('Invalid version name')
  }

  const preset = parseExportPresets(text).find((item) => item.name === presetName)
  if (!preset) return text

  const lines: Array<{ content: string; eol: string }> = []
  let pos = 0
  while (pos < text.length) {
    let end = pos
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++
    const content = text.slice(pos, end)
    let eol = ''
    if (end < text.length) {
      if (text[end] === '\r' && text[end + 1] === '\n') {
        eol = '\r\n'
        end += 2
      } else {
        eol = text[end]
        end++
      }
    }
    lines.push({ content, eol })
    pos = end
  }

  const header = `[preset.${preset.index}.options]`
  const headerIndex = lines.findIndex((line) => line.content.trim() === header)
  if (headerIndex < 0) return text

  let endIndex = headerIndex + 1
  while (endIndex < lines.length) {
    const trimmed = lines[endIndex].content.trim()
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) break
    endIndex++
  }

  let codeLine = -1
  let nameLine = -1
  for (let i = headerIndex + 1; i < endIndex; i++) {
    const equals = lines[i].content.indexOf('=')
    if (equals < 0) continue
    const key = lines[i].content.slice(0, equals).trim()
    if (key === 'version/code') codeLine = i
    else if (key === 'version/name') nameLine = i
  }

  const inserts: string[] = []
  if (code !== '') {
    const content = `version/code=${code}`
    if (codeLine >= 0) lines[codeLine].content = content
    else inserts.push(content)
  }
  if (name !== '') {
    const content = `version/name="${name}"`
    if (nameLine >= 0) lines[nameLine].content = content
    else inserts.push(content)
  }

  if (inserts.length > 0) {
    const headerEol = lines[headerIndex].eol
    const newline =
      headerEol || (text.includes('\r\n') ? '\r\n' : text.includes('\n') ? '\n' : text.includes('\r') ? '\r' : '\n')
    if (headerEol === '') lines[headerIndex].eol = newline
    const insertLines = inserts.map((content, index) => ({
      content,
      eol: index === inserts.length - 1 && headerEol === '' ? '' : newline
    }))
    lines.splice(headerIndex + 1, 0, ...insertLines)
  }

  return lines.map((line) => line.content + line.eol).join('')
}

export function presetNames(presets: readonly ExportPreset[]): string[] {
  return presets.map((preset) => preset.name)
}

export function pickAndroidPreset(
  presets: readonly ExportPreset[],
  preferred: string,
  wantAab: boolean
): string | null {
  const android = presets.filter((preset) => preset.platform.toLowerCase() === 'android')
  if (android.length === 0 || !presets.some((preset) => preset.name === preferred)) {
    return preferred
  }

  const preferredAndroid = android.find((preset) => preset.name === preferred)
  if (preferredAndroid && preferredAndroid.aab === wantAab) {
    return preferred
  }

  const matching = android.find((preset) => preset.aab === wantAab)
  return matching ? matching.name : null
}

export function findPresetByPlatform(
  presets: readonly ExportPreset[],
  platform: string
): ExportPreset | undefined {
  const target = platform.toLowerCase()
  return presets.find((preset) => preset.platform.toLowerCase() === target)
}

export function findPresetByName(
  presets: readonly ExportPreset[],
  name: string
): ExportPreset | undefined {
  return presets.find((preset) => preset.name === name)
}
