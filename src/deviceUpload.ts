import { appendFile, mkdir, open, readdir, rm, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

export interface UploadCmdResult { code: number; stdout: string; stderr: string }
export interface UploadDeps { adb(args: string[], signal?: AbortSignal): Promise<UploadCmdResult>; tmpRoot: string; findLocal?(name: string, size: number, modified: number): Promise<string[]> }
export interface UploadChunk { id: string; serial: string; name: string; size: number; offset: number; data: string; modified?: number }
export interface UploadStatus { ok: boolean; message: string; state: 'receiving' | 'working' | 'done' | 'failed'; received: number; direct?: boolean }

interface UploadRecord {
  id: string;
  serial: string;
  name: string;
  fileName: string;
  size: number;
  received: number;
  localPath: string;
  dir: string;
  status: UploadStatus;
  finished: boolean;
  direct: boolean;
  cancelled: boolean;
  controller: AbortController;
}

function failure(message: string, received = 0): UploadStatus {
  return { ok: false, state: 'failed', message, received };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function adbFailureMessage(result: UploadCmdResult): string {
  const message = result.stderr.trim() || result.stdout.trim() || 'adb failed';
  return message.slice(0, 300);
}

function encodeForUri(value: string): string {
  return encodeURIComponent(value).replace(/['()*!~]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() || '';
  let cleaned = base.replace(/[\x00-\x1F\x7F<>:"|?*'`$;&]/g, '_');
  cleaned = cleaned.replace(/^[.-]+/, '').trim();
  if (!cleaned) return 'file';
  if (cleaned.length <= 120) return cleaned;
  const extension = path.extname(cleaned);
  if (extension.length > 0 && extension.length < 120) {
    const stem = cleaned.slice(0, cleaned.length - extension.length);
    return stem.slice(0, 120 - extension.length) + extension;
  }
  return cleaned.slice(0, 120);
}

export async function findLocalFiles(roots: string[], name: string, size: number, modified: number): Promise<string[]> {
  try {
    const started = Date.now();
    const targetBase = name.split(/[\\/]/).pop() || '';
    if (!targetBase) return [];
    const ignoreCase = process.platform === 'win32';
    const target = ignoreCase ? targetBase.toLowerCase() : targetBase;
    const visited = new Set<string>();
    let totalDirs = 0;

    for (const root of roots) {
      if (!root) continue;
      const rootPath = path.resolve(root);
      if (visited.has(rootPath)) continue;
      visited.add(rootPath);

      const queue: Array<{ dir: string; depth: number }> = [{ dir: rootPath, depth: 0 }];
      const matches: string[] = [];
      let stopped = false;

      while (queue.length > 0) {
        if (Date.now() - started > 8000 || totalDirs >= 6000) {
          stopped = true;
          break;
        }

        const current = queue.shift();
        if (!current) continue;
        totalDirs++;

        let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
        try {
          entries = await readdir(current.dir, { withFileTypes: true });
        } catch {
          continue;
        }

        for (const entry of entries) {
          if (Date.now() - started > 8000) {
            stopped = true;
            break;
          }

          const fullPath = path.join(current.dir, entry.name);

          if (entry.isDirectory()) {
            if (current.depth >= 7) continue;
            if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'AppData') continue;
            const child = path.resolve(fullPath);
            if (visited.has(child)) continue;
            visited.add(child);
            queue.push({ dir: child, depth: current.depth + 1 });
          } else if (entry.isFile()) {
            const base = ignoreCase ? entry.name.toLowerCase() : entry.name;
            if (base !== target) continue;

            let stats: { isFile(): boolean; size: number; mtimeMs: number };
            try {
              stats = await stat(fullPath);
            } catch {
              continue;
            }
            if (!stats.isFile()) continue;
            if (stats.size !== size) continue;
            if (Math.abs(stats.mtimeMs - modified) > 2000) continue;

            matches.push(fullPath);
            if (matches.length >= 3) return matches;
          }
        }

        if (stopped) break;
      }

      if (matches.length > 0) return matches;
      if (stopped) return [];
    }

    return [];
  } catch {
    return [];
  }
}

export function createDeviceUpload(deps: UploadDeps): {
  chunk(input: UploadChunk): Promise<UploadStatus>;
  status(input: { id: string }): Promise<UploadStatus>;
  cancel(input: { id: string }): Promise<UploadStatus>;
} {
  const uploads = new Map<string, UploadRecord>();

  function cleanupFinished(): void {
    const finished: UploadRecord[] = [];
    for (const record of uploads.values()) {
      if (record.finished) finished.push(record);
    }
    while (finished.length > 20) {
      const record = finished.shift();
      if (record) uploads.delete(record.id);
    }
  }

  async function failExisting(record: UploadRecord, message: string): Promise<void> {
    try {
      await rm(record.dir, { recursive: true, force: true });
    } catch {}
    record.finished = true;
    record.status = { ok: false, state: 'failed', message, received: record.received, ...(record.direct ? { direct: true } : {}) };
    cleanupFinished();
  }

  async function runAdb(record: UploadRecord): Promise<void> {
    let ok = false;
    let message = '';
    const signal = record.controller.signal;

    try {
      const result = await deps.adb([
        '-s',
        record.serial,
        'push',
        record.localPath,
        '/sdcard/Download/' + record.fileName
      ], signal);
      ok = result.code === 0;
      if (ok) {
        message = `Copied ${record.name} to /sdcard/Download`;
        try {
          const uri = 'file:///sdcard/Download/' + encodeForUri(record.fileName);
          await deps.adb([
            '-s',
            record.serial,
            'shell',
            'am',
            'broadcast',
            '-a',
            'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
            '-d',
            uri
          ], signal);
        } catch {}
      } else {
        message = adbFailureMessage(result);
      }
    } catch (error) {
      ok = false;
      message = errorMessage(error);
    }

    try {
      await rm(record.dir, { recursive: true, force: true });
    } catch {}

    record.finished = true;
    if (!record.cancelled) {
      record.status = {
        ok,
        state: ok ? 'done' : 'failed',
        message,
        received: record.received,
        ...(record.direct ? { direct: true } : {})
      };
    }
    cleanupFinished();
  }

  async function chunk(input: UploadChunk): Promise<UploadStatus> {
    const { id, serial, name, size, offset, data } = input;

    if (typeof id !== 'string' || !/^[a-z0-9]{8,40}$/.test(id)) {
      return failure('Invalid id');
    }
    if (typeof serial !== 'string' || !/^(?!-)[A-Za-z0-9._:-]+$/.test(serial)) {
      return failure('Invalid serial');
    }
    if (!Number.isInteger(size) || size < 0 || size > 2147483648) {
      return failure('Invalid size');
    }
    if (!Number.isInteger(offset) || offset < 0) {
      return failure('Invalid offset');
    }
    if (typeof data !== 'string' || data.length > 64000) {
      return failure('Invalid data');
    }

    const buffer = Buffer.from(data, 'base64');
    const bytes = buffer.length;

    if (offset === 0) {
      const fileName = safeFileName(name);
      const dir = path.join(deps.tmpRoot, id);
      const localPath = path.join(dir, fileName);

      try {
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
      } catch (error) {
        try {
          await rm(dir, { recursive: true, force: true });
        } catch {}
        return failure(errorMessage(error));
      }

      if (bytes > size) {
        try {
          await rm(dir, { recursive: true, force: true });
        } catch {}
        return failure('Chunk exceeds size');
      }

      const modified = input.modified;
      if (deps.findLocal && typeof modified === 'number' && Number.isFinite(modified) && bytes > 0) {
        let candidates: string[] = [];
        try {
          candidates = await deps.findLocal(name, size, modified);
        } catch {}
        for (const candidate of Array.isArray(candidates) ? candidates : []) {
          if (typeof candidate !== 'string' || !candidate) continue;
          let matched = false;
          try {
            const handle = await open(candidate, 'r');
            try {
              const first = Buffer.alloc(bytes);
              const result = await handle.read(first, 0, bytes, 0);
              matched = result.bytesRead === bytes && first.equals(buffer);
            } finally {
              await handle.close();
            }
          } catch {
            matched = false;
          }
          if (matched) {
            const record: UploadRecord = {
              id,
              serial,
              name,
              fileName,
              size,
              received: size,
              localPath: candidate,
              dir,
              status: { ok: true, state: 'working', message: 'Working', received: size, direct: true },
              finished: false,
              direct: true,
              cancelled: false,
              controller: new AbortController()
            };
            uploads.set(id, record);
            void runAdb(record);
            return { ...record.status };
          }
        }
      }

      try {
        await writeFile(localPath, buffer);
      } catch (error) {
        try {
          await rm(dir, { recursive: true, force: true });
        } catch {}
        return failure(errorMessage(error));
      }

      const record: UploadRecord = {
        id,
        serial,
        name,
        fileName,
        size,
        received: bytes,
        localPath,
        dir,
        status: { ok: true, state: 'receiving', message: 'Receiving', received: bytes },
        finished: false,
        direct: false,
        cancelled: false,
        controller: new AbortController()
      };
      uploads.set(id, record);

      if (bytes === size) {
        record.status = { ok: true, state: 'working', message: 'Working', received: bytes };
        void runAdb(record);
      }

      return { ...record.status };
    }

    const record = uploads.get(id);
    if (!record) {
      return failure('Unknown upload');
    }

    if (record.status.state !== 'receiving') {
      return { ...failure('Upload not receiving', record.received), ...(record.direct ? { direct: true } : {}) };
    }

    if (record.serial !== serial || record.name !== name || record.size !== size) {
      await failExisting(record, 'Upload metadata mismatch');
      return { ...record.status };
    }

    if (offset !== record.received) {
      await failExisting(record, 'Invalid offset');
      return { ...record.status };
    }

    if (record.received + bytes > record.size) {
      await failExisting(record, 'Chunk exceeds size');
      return { ...record.status };
    }

    try {
      await appendFile(record.localPath, buffer);
    } catch (error) {
      await failExisting(record, errorMessage(error));
      return { ...record.status };
    }

    record.received += bytes;

    if (record.received === record.size) {
      record.status = { ok: true, state: 'working', message: 'Working', received: record.received };
      void runAdb(record);
    } else {
      record.status = {
        ok: true,
        state: 'receiving',
        message: 'Receiving',
        received: record.received
      };
    }

    return { ...record.status };
  }

  async function status(input: { id: string }): Promise<UploadStatus> {
    const record = uploads.get(input.id);
    if (!record) {
      return { ok: false, state: 'failed', message: 'Unknown upload', received: 0 };
    }
    return { ...record.status };
  }

  async function cancel(input: { id: string }): Promise<UploadStatus> {
    const record = uploads.get(input.id);
    if (!record) {
      return { ok: false, state: 'failed', message: 'Unknown upload', received: 0 };
    }

    if (record.finished) {
      return { ...record.status };
    }

    if (record.status.state === 'receiving') {
      try {
        await rm(record.dir, { recursive: true, force: true });
      } catch {}
      record.cancelled = true;
      record.finished = true;
      record.status = {
        ok: false,
        state: 'failed',
        message: 'Cancelled',
        received: record.received,
        ...(record.direct ? { direct: true } : {})
      };
      cleanupFinished();
      return { ...record.status };
    }

    if (record.status.state === 'working') {
      record.cancelled = true;
      record.controller.abort();
      record.status = {
        ok: false,
        state: 'failed',
        message: 'Cancelled',
        received: record.received,
        ...(record.direct ? { direct: true } : {})
      };
      return { ...record.status };
    }

    return { ...record.status };
  }

  return { chunk, status, cancel };
}
