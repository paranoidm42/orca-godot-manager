import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Per-project folder (git-ignored) for FPS history and user:// snapshots. */
export const BACKUP_DIR_NAME = '.game-ops-backups'

export function backupDir(projectRoot: string): string {
  return join(projectRoot, BACKUP_DIR_NAME)
}

export function ensureIgnoredDir(dir: string): void {
  mkdirSync(dir, { recursive: true })
  const ignore = join(dir, '.gitignore')
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n')
}
