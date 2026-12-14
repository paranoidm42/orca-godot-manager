import type { SaveInfo, SaveResult } from './protocol'
import { inspectSaves, snapshotCtxFor, ensureBackupRoot } from './projectService'
import {
  createSnapshot,
  restoreSnapshot,
  deleteSnapshot,
  freshRun as removeFiles,
  isSafeId,
} from './saveSnapshotManager'

export interface SaveOpsDeps {
  activeRoot(): Promise<string>
  blocker(root: string): Promise<string>
  now(): number
}

export interface SaveOps {
  inspect(): Promise<SaveInfo>
  snapshot(name: string): Promise<SaveResult>
  restore(id: string, mode: 'overwrite' | 'full', confirmed: boolean): Promise<SaveResult>
  remove(id: string): Promise<SaveResult>
  /** Backs up and deletes the chosen user:// files (Fresh Run step 1). The caller then launches the game. */
  freshRunPrepare(files: string[], confirmed: boolean): Promise<SaveResult>
  /** Puts the files of a Fresh Run safety snapshot back (used when the launch after Fresh Run failed). */
  undoFreshRun(safetyId: string): Promise<SaveResult>
}

type Ctx = NonNullable<ReturnType<typeof snapshotCtxFor>['ctx']>

function isFailure(value: { root: string; ctx: Ctx } | SaveResult): value is SaveResult {
  return 'ok' in value
}

export function createSaveOps(deps: SaveOpsDeps): SaveOps {
  const emptySave = (): SaveInfo => ({
    projectRoot: '',
    userDir: '',
    error: 'Select a project folder first.',
    files: [],
    snapshots: [],
    blocker: '',
  })

  const saveFor = async (root: string, blocker = ''): Promise<SaveInfo> => {
    if (root === '') return emptySave()
    return inspectSaves(root, blocker)
  }

  const projectCtx = async (): Promise<{ root: string; ctx: Ctx } | SaveResult> => {
    const root = await deps.activeRoot()
    if (root === '') {
      return { ok: false, message: 'Select a project folder first.', save: emptySave() }
    }

    const result = snapshotCtxFor(root)

    if (result.ctx === null) {
      return { ok: false, message: result.error, save: await saveFor(root, '') }
    }

    return { root, ctx: result.ctx }
  }

  return {
    async inspect(): Promise<SaveInfo> {
      const root = await deps.activeRoot()
      if (root === '') return emptySave()
      return inspectSaves(root, await deps.blocker(root))
    },

    async snapshot(name: string): Promise<SaveResult> {
      const pc = await projectCtx()
      if (isFailure(pc)) return pc

      const trimmed = name.trim()
      if (trimmed === '') {
        return { ok: false, message: 'Enter a snapshot name.', save: await saveFor(pc.root, '') }
      }

      const finalName = trimmed.slice(0, 80)
      ensureBackupRoot(pc.root)

      const result = createSnapshot(pc.ctx, {
        name: finalName,
        kind: 'named',
        now: deps.now(),
      })

      const save = await saveFor(pc.root, '')

      if (!result.manifest || result.error !== '') {
        return { ok: false, message: result.error || 'Nothing to snapshot.', save }
      }

      let message = `Snapshot "${finalName}" saved (${result.manifest.files.length} file(s)).`
      if (result.skipped.length > 0) {
        message += ` Skipped: ${result.skipped.join(', ')}.`
      }

      return { ok: true, message, save }
    },

    async restore(id: string, mode: 'overwrite' | 'full', confirmed: boolean): Promise<SaveResult> {
      const pc = await projectCtx()
      if (isFailure(pc)) return pc

      if (!confirmed) {
        return {
          ok: false,
          message: 'Confirm restore before changing the save files.',
          save: await saveFor(pc.root, ''),
        }
      }

      const blocker = await deps.blocker(pc.root)
      if (blocker !== '') {
        return {
          ok: false,
          message: `Restore was not started: ${blocker} is still running; close it first. No files were changed.`,
          save: await saveFor(pc.root, blocker),
        }
      }

      if (!isSafeId(id)) {
        return { ok: false, message: 'Snapshot not found.', save: await saveFor(pc.root, blocker) }
      }

      ensureBackupRoot(pc.root)

      const result = restoreSnapshot(pc.ctx, id, mode, deps.now())
      const message = mode === 'full' ? `Full restore: ${result.message}` : result.message

      return {
        ok: result.ok,
        message,
        safetyId: result.safetyId,
        save: await saveFor(pc.root, blocker),
      }
    },

    async remove(id: string): Promise<SaveResult> {
      const pc = await projectCtx()
      if (isFailure(pc)) return pc

      const error = deleteSnapshot(pc.ctx, id)
      const save = await saveFor(pc.root, '')

      if (error !== '') {
        return { ok: false, message: error, save }
      }

      return { ok: true, message: 'Snapshot deleted.', save }
    },

    async freshRunPrepare(files: string[], confirmed: boolean): Promise<SaveResult> {
      const pc = await projectCtx()
      if (isFailure(pc)) return pc

      if (!confirmed) {
        return {
          ok: false,
          message: 'Confirm Fresh Run before deleting save files.',
          save: await saveFor(pc.root, ''),
        }
      }

      const blocker = await deps.blocker(pc.root)
      if (blocker !== '') {
        return {
          ok: false,
          message: `Fresh Run was not started: ${blocker} is still running; close it first. No files were changed.`,
          save: await saveFor(pc.root, blocker),
        }
      }

      if (files.length === 0) {
        return {
          ok: false,
          message: 'Select at least one file for Fresh Run.',
          save: await saveFor(pc.root, blocker),
        }
      }

      ensureBackupRoot(pc.root)

      const result = removeFiles(pc.ctx, files, deps.now())
      const message = result.ok && result.removed === 0 ? 'No files were removed.' : result.message

      return {
        ok: result.ok,
        message,
        safetyId: result.safetyId,
        save: await saveFor(pc.root, blocker),
      }
    },

    async undoFreshRun(safetyId: string): Promise<SaveResult> {
      const pc = await projectCtx()
      if (isFailure(pc)) return pc

      const result = restoreSnapshot(pc.ctx, safetyId, 'overwrite', deps.now())

      return {
        ok: result.ok,
        message: result.message,
        safetyId: result.safetyId,
        save: await saveFor(pc.root, ''),
      }
    },
  }
}
