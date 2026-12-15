import { EventEmitter } from 'node:events';
import { createH264Splitter } from './h264Splitter.ts';

export interface StreamChild {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill(): void;
  on(event: 'exit' | 'error', cb: (...a: any[]) => void): unknown;
}

export interface ScreenItem {
  key: boolean;
  ts: number;
  data: string;
  codec?: string;
}

export interface ScreenBatch {
  serial: string;
  items?: ScreenItem[];
  error?: string;
}

export interface ScreenStreamDeps {
  spawn: (args: string[]) => StreamChild;
  post: (batch: ScreenBatch) => void;
  batchMs?: number;
  idleMs?: number;
  keepAliveMs?: number;
  restartMs?: number;
}

const SERIAL_RE = /^(?!-)[A-Za-z0-9._:-]+$/;
const MAX_BATCH_B64 = 180000;

export function createScreenStream(deps: ScreenStreamDeps): {
  start(serial: string, size?: string): { ok: boolean; message: string };
  stop(): void;
  running(): string;
} {
  const batchMs = deps.batchMs ?? 100;
  const idleMs = deps.idleMs ?? 40;
  const keepAliveMs = deps.keepAliveMs ?? 15000;
  const restartMs = deps.restartMs ?? 250;

  let serial = '';
  let sizeArg = '';
  let wanted = false;
  let child: StreamChild | null = null;
  let splitter = createH264Splitter();
  let startedAt = 0;
  let queue: ScreenItem[] = [];
  let head = '';
  let headBytes = 0;
  let errTail = '';
  let quickExits = 0;
  let keepAliveDeadline = 0;

  let batchTimer: ReturnType<typeof setInterval> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;

  function clearIdleTimer(): void {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function clearRestartTimer(): void {
    if (restartTimer !== null) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
  }

  function enqueueChunks(chunks: { key: boolean; data: Buffer; codec?: string }[]): void {
    for (const c of chunks) {
      const item: ScreenItem = {
        key: c.key,
        ts: Date.now() - startedAt,
        data: c.data.toString('base64'),
      };
      if (c.codec) item.codec = c.codec;
      queue.push(item);
    }
  }

  function postPending(): void {
    if (queue.length === 0) return;
    const items = queue;
    queue = [];
    let batch: ScreenItem[] = [];
    let size = 0;
    for (const item of items) {
      const len = item.data.length;
      if (batch.length > 0 && size + len > MAX_BATCH_B64) {
        deps.post({ serial, items: batch });
        batch = [];
        size = 0;
      }
      batch.push(item);
      size += len;
    }
    if (batch.length > 0) {
      deps.post({ serial, items: batch });
    }
  }

  function resetSplitter(): void {
    splitter = createH264Splitter();
  }

  function handleStdout(buf: Buffer): void {
    if (headBytes < 200) {
      const remain = 200 - headBytes;
      const slice = buf.length > remain ? buf.subarray(0, remain) : buf;
      let text = slice.toString('latin1');
      let printable = '';
      for (const ch of text) {
        const code = ch.charCodeAt(0);
        if (code >= 32 && code <= 126) printable += ch;
      }
      head += printable;
      headBytes += slice.length;
    }
    let chunks: { key: boolean; data: Buffer; codec?: string }[] = [];
    try {
      chunks = splitter.push(buf);
    } catch {
      chunks = [];
    }
    if (chunks.length > 0) enqueueChunks(chunks);
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      let flushed: { key: boolean; data: Buffer; codec?: string }[] = [];
      try {
        flushed = splitter.flush();
      } catch {
        flushed = [];
      }
      if (flushed.length > 0) enqueueChunks(flushed);
    }, idleMs);
  }

  function handleStderr(buf: Buffer): void {
    const text = buf.toString('latin1');
    errTail = (errTail + text).slice(-300);
  }

  function startChild(): void {
    let ch: StreamChild;
    try {
      ch = deps.spawn(['-s', serial, 'exec-out', 'screenrecord', '--output-format=h264', '--bit-rate', '3000000', ...(sizeArg ? ['--size', sizeArg] : []), '-']);
    } catch (e: any) {
      const msg = e && e.message ? String(e.message) : 'spawn failed';
      stopInternal();
      deps.post({ serial, error: 'spawn failed: ' + msg });
      return;
    }
    child = ch;
    resetSplitter();
    try {
      ch.stdout.on('data', (buf: Buffer) => {
        if (child !== ch) return;
        handleStdout(buf);
      });
      ch.stderr.on('data', (buf: Buffer) => {
        if (child !== ch) return;
        handleStderr(buf);
      });
      ch.on('error', (...a: any[]) => {
        if (child !== ch) return;
        const err = a[0];
        const msg = err && err.message ? String(err.message) : (err ? String(err) : 'error');
        errTail = (errTail + msg).slice(-300);
        onChildGone(ch, true);
      });
      ch.on('exit', () => {
        if (child !== ch) return;
        onChildGone(ch, false);
      });
    } catch {
      // ignore listener attach failures
    }
  }

  function onChildGone(ch: StreamChild, isError: boolean): void {
    if (child !== ch) return;
    child = null;
    clearIdleTimer();

    let flushed: { key: boolean; data: Buffer; codec?: string }[] = [];
    try {
      flushed = splitter.flush();
    } catch {
      flushed = [];
    }
    if (flushed.length > 0) enqueueChunks(flushed);
    postPending();

    if (!wanted) return;

    const ranFor = Date.now() - startedAt;
    if (isError) {
      quickExits = 3;
    } else if (ranFor < 2000) {
      quickExits += 1;
    } else {
      quickExits = 0;
    }

    if (quickExits >= 3) {
      const detail = errTail.trim() || head.trim() || 'no output';
      stopInternal();
      deps.post({ serial, error: 'screenrecord stopped: ' + detail });
      return;
    }

    clearRestartTimer();
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!wanted) return;
      startChild();
    }, restartMs);
  }

  function stopInternal(): void {
    wanted = false;
    if (batchTimer !== null) {
      clearInterval(batchTimer);
      batchTimer = null;
    }
    clearIdleTimer();
    clearRestartTimer();
    if (keepAliveTimer !== null) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
    const ch = child;
    child = null;
    if (ch) {
      try {
        ch.kill();
      } catch {
        // ignore
      }
    }
    queue = [];
    serial = '';
    head = '';
    headBytes = 0;
    errTail = '';
    quickExits = 0;
  }

  function start(newSerial: string, size?: string): { ok: boolean; message: string } {
    if (!SERIAL_RE.test(newSerial)) {
      return { ok: false, message: 'Invalid serial' };
    }
    if (wanted && serial === newSerial && child !== null) {
      keepAliveDeadline = Date.now() + keepAliveMs;
      return { ok: true, message: 'Streaming' };
    }
    if (wanted) {
      stopInternal();
    }

    serial = newSerial;
    sizeArg = /^\d{2,4}x\d{2,4}$/.test(size ?? '') ? (size as string) : '';
    wanted = true;
    queue = [];
    head = '';
    headBytes = 0;
    errTail = '';
    quickExits = 0;
    startedAt = Date.now();
    keepAliveDeadline = Date.now() + keepAliveMs;

    batchTimer = setInterval(() => {
      postPending();
    }, batchMs);

    const kaInterval = Math.min(1000, Math.floor(keepAliveMs / 4)) || 1;
    keepAliveTimer = setInterval(() => {
      if (!wanted) return;
      if (Date.now() > keepAliveDeadline) {
        stopInternal();
      }
    }, kaInterval);

    startChild();
    if (!wanted) {
      return { ok: false, message: 'Failed to start' };
    }
    return { ok: true, message: 'Streaming' };
  }

  function stop(): void {
    if (!wanted && child === null && batchTimer === null && keepAliveTimer === null) {
      // still fully clear state
      stopInternal();
      return;
    }
    stopInternal();
  }

  function running(): string {
    return child !== null && wanted ? serial : '';
  }

  return { start, stop, running };
}
