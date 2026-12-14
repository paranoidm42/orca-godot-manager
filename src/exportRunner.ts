import { posix, win32 } from 'node:path'
import type { Platform } from './ports'

export interface WebExportContext {
  platform: Platform
  projectRoot: string
  godot: string
  preset: string
  outputDir: string
  customCommand: string
  gitBash?: string
  comSpec?: string
}

export interface ExportStep {
  label: string
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
}

export interface ExportPlan {
  steps: ExportStep[]
  outputDir: string
  indexFile: string
  error: string
}

export interface ExportRunner {
  id: 'godot-web' | 'custom-web'
  plan(ctx: WebExportContext): ExportPlan
}

export function splitFirstToken(command: string): { head: string; rest: string } {
  const trimmed = command.trim()
  if (!trimmed) {
    return { head: '', rest: '' }
  }

  if (trimmed[0] === '"') {
    const close = trimmed.indexOf('"', 1)
    if (close !== -1) {
      return {
        head: trimmed.slice(0, close + 1),
        rest: trimmed.slice(close + 1).replace(/^\s+/, ''),
      }
    }
    return { head: trimmed, rest: '' }
  }

  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed)
  if (!match) {
    return { head: trimmed, rest: '' }
  }

  return { head: match[1], rest: match[2] ?? '' }
}

function resolveOutput(ctx: WebExportContext): ExportPlan {
  const p = ctx.platform === 'win32' ? win32 : posix
  const raw = ctx.outputDir

  if (
    raw.length === 0 ||
    p.isAbsolute(raw) ||
    raw.charAt(0) === '/' ||
    raw.charAt(0) === '\\' ||
    /^[A-Za-z]:/.test(raw)
  ) {
    return {
      steps: [],
      outputDir: '',
      indexFile: '',
      error: 'Web output folder must be inside the project.',
    }
  }

  const joined = p.join(ctx.projectRoot, raw)
  const rel = p.relative(ctx.projectRoot, joined)
  const firstSegment = rel.split(p.sep)[0]

  if (!rel || p.isAbsolute(rel) || firstSegment === '..') {
    return {
      steps: [],
      outputDir: '',
      indexFile: '',
      error: 'Web output folder must be inside the project.',
    }
  }

  const outputDir = p.join(ctx.projectRoot, raw)
  const indexFile = p.join(outputDir, 'index.html')

  return { steps: [], outputDir, indexFile, error: '' }
}

export const godotWebRunner: ExportRunner = {
  id: 'godot-web',
  plan(ctx: WebExportContext): ExportPlan {
    const output = resolveOutput(ctx)
    if (output.error) {
      return output
    }

    if (!ctx.godot.trim()) {
      return {
        steps: [],
        outputDir: '',
        indexFile: '',
        error: 'Godot executable is not set.',
      }
    }

    if (!ctx.preset.trim()) {
      return {
        steps: [],
        outputDir: '',
        indexFile: '',
        error: 'No Web export preset set.',
      }
    }

    return {
      steps: [
        {
          label: 'Import project',
          command: ctx.godot,
          args: ['--headless', '--path', ctx.projectRoot, '--import'],
          cwd: ctx.projectRoot,
          env: {},
        },
        {
          label: 'Export Web',
          command: ctx.godot,
          args: [
            '--headless',
            '--path',
            ctx.projectRoot,
            '--export-release',
            ctx.preset,
            output.indexFile,
          ],
          cwd: ctx.projectRoot,
          env: {},
        },
      ],
      outputDir: output.outputDir,
      indexFile: output.indexFile,
      error: '',
    }
  },
}

/** Split a command tail into words (single/double quotes group). Null when an unquoted shell operator is present. */
export function shellWords(text: string): string[] | null {
  const words: string[] = []
  let cur = ''
  let has = false
  let quote = ''
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = ''
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (has || cur) words.push(cur)
      cur = ''
      has = false
    } else if ('&|;<>$`()'.includes(ch)) {
      return null
    } else cur += ch
  }
  if (quote) return null
  if (has || cur) words.push(cur)
  return words
}

export const customWebRunner: ExportRunner = {
  id: 'custom-web',
  plan(ctx: WebExportContext): ExportPlan {
    const output = resolveOutput(ctx)
    if (output.error) {
      return output
    }

    let command: string
    let args: string[]

    if (ctx.platform !== 'win32') {
      command = '/bin/sh'
      args = ['-c', ctx.customCommand]
    } else {
      const { head, rest } = splitFirstToken(ctx.customCommand)
      if (ctx.gitBash && /^(?:bash|sh)(?:\.exe)?$/i.test(head)) {
        // Run Git Bash directly (no cmd.exe quoting of "C:\\Program Files\\..."); `bash a b` == bash with args [a, b].
        command = ctx.gitBash
        args = shellWords(rest) ?? ['-c', ctx.customCommand]
      } else {
        command = ctx.comSpec || 'cmd.exe'
        args = ['/d', '/s', '/c', `"${ctx.customCommand}"`]
      }
    }

    return {
      steps: [
        {
          label: 'Custom web build',
          command,
          args,
          cwd: ctx.projectRoot,
          env: {
            GODOT: ctx.godot,
            WEB_OUTPUT_DIR: output.outputDir,
            WEB_PRESET: ctx.preset,
          },
        },
      ],
      outputDir: output.outputDir,
      indexFile: output.indexFile,
      error: '',
    }
  },
}

export function selectWebRunner(ctx: WebExportContext): ExportRunner {
  return ctx.customCommand.trim() ? customWebRunner : godotWebRunner
}

export function planWebExport(ctx: WebExportContext): ExportPlan {
  return selectWebRunner(ctx).plan(ctx)
}
