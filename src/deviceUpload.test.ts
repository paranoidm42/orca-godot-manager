import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDeviceUpload, findLocalFiles, safeFileName } from './deviceUpload';
import type { UploadCmdResult } from './deviceUpload';

type Reply = { code?: number; output?: string };

function fakeAdb(replies: { install?: Reply; push?: Reply } = {}) {
  const calls: Array<{ args: string[]; data?: Buffer }> = [];

  const adb = async (args: string[]): Promise<UploadCmdResult> => {
    const call: { args: string[]; data?: Buffer } = { args: [...args] };
    calls.push(call);

    if (args[2] === 'install') {
      call.data = await readFile(args[4]);
      const r = replies.install ?? { code: 0, output: 'Success' };
      return { code: r.code ?? 0, stdout: r.output ?? '', stderr: '' } as unknown as UploadCmdResult;
    }

    if (args[2] === 'push') {
      call.data = await readFile(args[3]);
      const r = replies.push ?? { code: 0, output: '' };
      return { code: r.code ?? 0, stdout: r.output ?? '', stderr: '' } as unknown as UploadCmdResult;
    }

    return { code: 0, stdout: '', stderr: '' } as unknown as UploadCmdResult;
  };

  return { adb, calls };
}

async function waitStatus(
  upload: { status: (query: { id: string }) => Promise<{ state: string; message: string; received?: number }> },
  id: string,
) {
  for (let i = 0; i < 200; i++) {
    const status = await upload.status({ id });
    if (status.state !== 'working') return status;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for upload status');
}

test('joins apk chunks byte-exact and copies it without installing', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  try {
    const { adb, calls } = fakeAdb();
    const upload = createDeviceUpload({ adb: adb as any, tmpRoot });
    const id = 'abc12345';
    const serial = 'emulator-5554';
    const name = 'app.apk';
    const bytes = Buffer.from([0, 1, 2, 3, 4, 250, 255]);

    const first = bytes.subarray(0, 3);
    const second = bytes.subarray(3);

    let result = await upload.chunk({
      id,
      serial,
      name,
      size: bytes.length,
      offset: 0,
      data: first.toString('base64'),
    });
    assert.equal(result.ok, true);
    assert.equal(result.state, 'receiving');
    assert.equal(result.received, first.length);

    result = await upload.chunk({
      id,
      serial,
      name,
      size: bytes.length,
      offset: first.length,
      data: second.toString('base64'),
    });
    assert.equal(result.ok, true);
    assert.equal(result.state, 'working');
    assert.equal(result.received, bytes.length);

    const status = await waitStatus(upload as any, id);
    assert.equal(status.state, 'done');
    assert.equal(status.message, 'Copied app.apk to /sdcard/Download');

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].args.slice(0, 3), ['-s', serial, 'push']);
    assert.equal(calls[0].args[4], '/sdcard/Download/app.apk');
    assert.deepEqual(calls[0].data, bytes);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('pushes a non-apk file and then scans media', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  try {
    const { adb, calls } = fakeAdb();
    const upload = createDeviceUpload({ adb: adb as any, tmpRoot });
    const id = 'file1234';
    const serial = 'device-1';
    const name = 'note name.txt';
    const bytes = Buffer.from('hello device');

    const result = await upload.chunk({
      id,
      serial,
      name,
      size: bytes.length,
      offset: 0,
      data: bytes.toString('base64'),
    });
    assert.equal(result.ok, true);
    assert.equal(result.state, 'working');

    const status = await waitStatus(upload as any, id);
    assert.equal(status.state, 'done');
    assert.equal(status.message, 'Copied note name.txt to /sdcard/Download');

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].args.slice(0, 3), ['-s', serial, 'push']);
    assert.equal(calls[0].args[4], '/sdcard/Download/note name.txt');
    assert.deepEqual(calls[0].data, bytes);

    assert.deepEqual(calls[1].args.slice(0, 5), ['-s', serial, 'shell', 'am', 'broadcast']);
    assert.ok(calls[1].args.join(' ').includes('note%20name.txt'));
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('fails a rejected push and returns adb message', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  try {
    const { adb } = fakeAdb({
      push: { code: 1, output: 'Failure: no space left' },
    });
    const upload = createDeviceUpload({ adb: adb as any, tmpRoot });
    const id = 'fail1234';
    const serial = 'device-2';
    const bytes = Buffer.from('apk');

    const result = await upload.chunk({
      id,
      serial,
      name: 'bad.apk',
      size: bytes.length,
      offset: 0,
      data: bytes.toString('base64'),
    });
    assert.equal(result.ok, true);
    assert.equal(result.state, 'working');

    const status = await waitStatus(upload as any, id);
    assert.equal(status.state, 'failed');
    assert.match(status.message, /Failure/);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('fails a wrong offset without calling adb', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  try {
    const { adb, calls } = fakeAdb();
    const upload = createDeviceUpload({ adb: adb as any, tmpRoot });

    const result = await upload.chunk({
      id: 'offset12',
      serial: 'device-3',
      name: 'x.apk',
      size: 4,
      offset: 1,
      data: Buffer.from([1, 2, 3]).toString('base64'),
    });

    assert.equal(result.ok, false);
    assert.equal(result.state, 'failed');
    assert.equal(calls.length, 0);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('rejects bad id, bad serial, and size overflow without calling adb', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  try {
    const { adb, calls } = fakeAdb();
    const upload = createDeviceUpload({ adb: adb as any, tmpRoot });
    const data = Buffer.from([1, 2, 3]).toString('base64');

    const badId = await upload.chunk({
      id: 'BAD',
      serial: 'device-4',
      name: 'x.apk',
      size: 3,
      offset: 0,
      data,
    });
    assert.equal(badId.ok, false);
    assert.equal(badId.state, 'failed');

    const badSerial = await upload.chunk({
      id: 'abc12345',
      serial: '-bad',
      name: 'x.apk',
      size: 3,
      offset: 0,
      data,
    });
    assert.equal(badSerial.ok, false);
    assert.equal(badSerial.state, 'failed');

    const overflow = await upload.chunk({
      id: 'abc12345',
      serial: 'device-4',
      name: 'x.apk',
      size: 2,
      offset: 0,
      data,
    });
    assert.equal(overflow.ok, false);
    assert.equal(overflow.state, 'failed');

    assert.equal(calls.length, 0);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('safeFileName sanitizes names', () => {
  assert.equal(safeFileName('../../x.apk'), 'x.apk');
  assert.equal(safeFileName(''), 'file');
  assert.equal(safeFileName('a?b.txt'), 'a_b.txt');
  assert.equal(safeFileName('--..hidden.txt'), 'hidden.txt');
  assert.equal(safeFileName('é space.txt'), 'é space.txt');
  assert.equal(safeFileName('a\nb'), 'a_b');
});

test('uses a matching local file directly without deleting it', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  const localRoot = await mkdtemp(join(tmpdir(), 'local-'));
  try {
    const localPath = join(localRoot, 'direct.apk');
    const bytes = Buffer.from('direct-content-abcdef');
    await writeFile(localPath, bytes);
    const modified = (await stat(localPath)).mtimeMs;
    const { adb, calls } = fakeAdb();
    const upload = createDeviceUpload({
      adb: adb as any,
      tmpRoot,
      findLocal: async (name: string, size: number, mtime: number) => {
        if (name === 'direct.apk' && size === bytes.length && mtime === modified) return [localPath];
        return [];
      },
    } as any);
    const id = 'direct12';
    const first = bytes.subarray(0, 5);

    const result = await upload.chunk({
      id,
      serial: 'device-5',
      name: 'direct.apk',
      size: bytes.length,
      offset: 0,
      data: first.toString('base64'),
      modified,
    } as any);

    assert.equal(result.ok, true);
    assert.equal(result.state, 'working');
    assert.equal((result as any).direct, true);
    assert.equal(result.received, bytes.length);

    const status = await waitStatus(upload as any, id);
    assert.equal(status.state, 'done');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].args[3], localPath);
    assert.deepEqual(await readFile(localPath), bytes);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
    await rm(localRoot, { recursive: true, force: true });
  }
});

test('ignores a local candidate whose first bytes differ', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  const localRoot = await mkdtemp(join(tmpdir(), 'local-'));
  try {
    const localPath = join(localRoot, 'candidate.apk');
    const bytes = Buffer.from('local-file-different-first-bytes');
    await writeFile(localPath, bytes);
    const modified = (await stat(localPath)).mtimeMs;
    const { adb, calls } = fakeAdb();
    const upload = createDeviceUpload({
      adb: adb as any,
      tmpRoot,
      findLocal: async (name: string, size: number, mtime: number) => {
        if (name === 'candidate.apk' && size === bytes.length && mtime === modified) return [localPath];
        return [];
      },
    } as any);

    const result = await upload.chunk({
      id: 'cand1234',
      serial: 'device-6',
      name: 'candidate.apk',
      size: bytes.length,
      offset: 0,
      data: Buffer.from('xxxxx').toString('base64'),
      modified,
    } as any);

    assert.equal(result.ok, true);
    assert.equal(result.state, 'receiving');
    assert.equal(calls.length, 0);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
    await rm(localRoot, { recursive: true, force: true });
  }
});

test('cancel while receiving removes temp dir and fails', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  try {
    const { adb, calls } = fakeAdb();
    const upload = createDeviceUpload({ adb: adb as any, tmpRoot });
    const id = 'cancel12';
    const serial = 'device-7';
    const name = 'cancel.apk';
    const size = 10;

    let result = await upload.chunk({
      id,
      serial,
      name,
      size,
      offset: 0,
      data: Buffer.from([1, 2, 3]).toString('base64'),
    });
    assert.equal(result.ok, true);
    assert.equal(result.state, 'receiving');

    await (upload as any).cancel({ id });

    const status = await upload.status({ id });
    assert.equal(status.state, 'failed');
    assert.equal(status.message, 'Cancelled');
    await assert.rejects(stat(join(tmpRoot, id)));

    result = await upload.chunk({
      id,
      serial,
      name,
      size,
      offset: 3,
      data: Buffer.from([4, 5]).toString('base64'),
    });
    assert.equal(result.ok, false);
    assert.equal(calls.length, 0);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('cancel while working aborts adb and keeps cancelled status', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'upl-'));
  try {
    let started!: () => void;
    const adbStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const adb = async (_args: string[], signal?: AbortSignal): Promise<UploadCmdResult> => {
      started();
      return await new Promise<UploadCmdResult>((_resolve, reject) => {
        const abort = () => reject(new Error('aborted'));
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    };
    const upload = createDeviceUpload({ adb: adb as any, tmpRoot });
    const id = 'work1234';
    const bytes = Buffer.from('apk');

    const result = await upload.chunk({
      id,
      serial: 'device-8',
      name: 'work.apk',
      size: bytes.length,
      offset: 0,
      data: bytes.toString('base64'),
    });
    assert.equal(result.ok, true);
    assert.equal(result.state, 'working');
    await adbStarted;

    await (upload as any).cancel({ id });

    let status = await upload.status({ id });
    assert.equal(status.state, 'failed');
    assert.equal(status.message, 'Cancelled');

    await new Promise((resolve) => setTimeout(resolve, 20));
    status = await upload.status({ id });
    assert.equal(status.state, 'failed');
    assert.equal(status.message, 'Cancelled');
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('findLocalFiles finds nested file and skips node_modules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'find-'));
  try {
    const targetDir = join(root, 'a', 'b');
    const nodeDir = join(root, 'node_modules', 'pkg');
    await mkdir(targetDir, { recursive: true });
    await mkdir(nodeDir, { recursive: true });

    const bytes = Buffer.from('same-file-bytes');
    const target = join(targetDir, 'target.apk');
    const skipped = join(nodeDir, 'target.apk');
    await writeFile(target, bytes);
    await writeFile(skipped, bytes);

    const fixed = new Date('2020-01-02T03:04:05.000Z');
    await utimes(target, fixed, fixed);
    await utimes(skipped, fixed, fixed);
    const modified = (await stat(target)).mtimeMs;

    assert.deepEqual(await findLocalFiles([root], 'target.apk', bytes.length, modified), [target]);
    assert.deepEqual(await findLocalFiles([root], 'target.apk', bytes.length + 1, modified), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
