import { posix, win32 } from 'node:path'
import type { Platform } from './ports'

export const EXCLUDED_TOP_DIRS: readonly string[] = ['logs', 'shader_cache', 'vulkan', '.godot']

export function pathApi(platform: Platform) {
  return platform === 'win32' ? win32 : posix
}

export function isSafeRel(rel: string): boolean {
  if (!rel) return false
  if (rel.includes('\0')) return false
  if (rel.includes('\\')) return false
  if (rel.startsWith('/')) return false
  if (/^[A-Za-z]:/.test(rel)) return false
  const segs = rel.split('/')
  for (const s of segs) {
    if (s === '' || s === '.' || s === '..') return false
  }
  return true
}

export function isInside(platform: Platform, root: string, target: string): boolean {
  const p = pathApi(platform)
  const r = p.relative(root, target)
  if (r === '') return false
  if (p.isAbsolute(r)) return false
  const first = r.split(p.sep)[0]
  return first !== '..'
}

export function resolveInside(platform: Platform, root: string, rel: string): string | null {
  if (!isSafeRel(rel)) return null
  const p = pathApi(platform)
  const target = p.join(root, ...rel.split('/'))
  return isInside(platform, root, target) ? target : null
}

export function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id) && !id.includes('..')
}

export function isExcludedRel(rel: string): boolean {
  const first = rel.split('/')[0]
  return EXCLUDED_TOP_DIRS.includes(first)
}
