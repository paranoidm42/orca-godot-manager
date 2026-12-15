import test from 'node:test';
import assert from 'node:assert/strict';
import { pressDeviceKey, DEVICE_KEYS } from './deviceKeys.ts';

type RunResult = { code: number; stdout: string; stderr: string };
type RunFn = (args: string[]) => RunResult | Promise<RunResult>;

function makeRun(handler?: (args: string[]) => RunResult | Promise<RunResult>) {
  const calls: string[][] = [];
  const run: RunFn = async (args: string[]) => {
    calls.push(args);
    if (handler) return handler(args);
    return { code: 0, stdout: '', stderr: '' };
  };
  return { run, calls };
}

test('home sends keyevent 3 and recents uses 187', async () => {
  const { run, calls } = makeRun();
  const home = await pressDeviceKey(run, 'home');
  assert.equal(home.ok, true);
  assert.deepEqual(calls[0], ['shell', 'input', 'keyevent', '3']);

  const { run: run2, calls: calls2 } = makeRun();
  const recents = await pressDeviceKey(run2, 'recents');
  assert.equal(recents.ok, true);
  assert.deepEqual(calls2[0], ['shell', 'input', 'keyevent', '187']);
});

test('rotate reads and writes rotation', async () => {
  const { run, calls } = makeRun(async (args) => {
    if (args[0] === 'shell' && args[1] === 'settings' && args[2] === 'get') {
      return { code: 0, stdout: '1\n', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  });
  const res = await pressDeviceKey(run, 'rotate');
  assert.equal(res.ok, true);
  assert.match(res.message, /180/);
  assert.deepEqual(calls[1], ['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']);
  assert.deepEqual(calls[2], ['shell', 'settings', 'put', 'system', 'user_rotation', '2']);
});

test('rotate with null falls back to user_rotation 1', async () => {
  const { run, calls } = makeRun(async (args) => {
    if (args[0] === 'shell' && args[1] === 'settings' && args[2] === 'get') {
      return { code: 0, stdout: 'null', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  });
  const res = await pressDeviceKey(run, 'rotate');
  assert.equal(res.ok, true);
  assert.deepEqual(calls[2], ['shell', 'settings', 'put', 'system', 'user_rotation', '1']);
});

test('rotate with failing get falls back to user_rotation 1', async () => {
  const { run, calls } = makeRun(async (args) => {
    if (args[0] === 'shell' && args[1] === 'settings' && args[2] === 'get') {
      return { code: 1, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  });
  const res = await pressDeviceKey(run, 'rotate');
  assert.equal(res.ok, true);
  assert.deepEqual(calls[2], ['shell', 'settings', 'put', 'system', 'user_rotation', '1']);
});

test('rotate with 3 wraps to 0', async () => {
  const { run, calls } = makeRun(async (args) => {
    if (args[0] === 'shell' && args[1] === 'settings' && args[2] === 'get') {
      return { code: 0, stdout: '3', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  });
  const res = await pressDeviceKey(run, 'rotate');
  assert.equal(res.ok, true);
  assert.deepEqual(calls[2], ['shell', 'settings', 'put', 'system', 'user_rotation', '0']);
});

test('auto-rotate sets accelerometer_rotation 1', async () => {
  const { run, calls } = makeRun();
  const res = await pressDeviceKey(run, 'auto-rotate');
  assert.equal(res.ok, true);
  assert.deepEqual(calls[0], ['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '1']);
});

test('non-zero exit with stderr boom yields ok false message boom', async () => {
  const { run } = makeRun(() => ({ code: 2, stdout: '', stderr: 'boom' }));
  const res = await pressDeviceKey(run, 'home');
  assert.equal(res.ok, false);
  assert.equal(res.message, 'boom');
});

test('unknown key yields ok false', async () => {
  const { run } = makeRun();
  const res = await pressDeviceKey(run, 'nonsense');
  assert.equal(res.ok, false);
});

test('run that throws yields ok false without throwing', async () => {
  const run: RunFn = () => {
    throw new Error('kaboom');
  };
  const res = await pressDeviceKey(run, 'home');
  assert.equal(res.ok, false);
});

test('DEVICE_KEYS contains 9 entries', () => {
  assert.equal(DEVICE_KEYS.length, 9);
});
