import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createScreenStream } from './screenStream.ts';
import type { ScreenBatch } from './screenStream.ts';

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;
  kill() {
    this.killed = true;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const sc = Buffer.from([0, 0, 0, 1]);
const sps = Buffer.from([0x67, 0x42, 0xe0, 0x1f, 0x99]);
const pps = Buffer.from([0x68, 0xce, 0x3c, 0x80]);
const idr = Buffer.from([0x65, 0x88, 0x84, 0x00, 0x21]);
const p1 = Buffer.from([0x41, 0x9a, 0x00, 0x11]);

function setup() {
  const children: FakeChild[] = [];
  const spawnArgs: string[][] = [];
  const batches: ScreenBatch[] = [];

  const deps = {
    spawn: (args: string[]) => {
      const c = new FakeChild();
      children.push(c);
      spawnArgs.push(args);
      return c;
    },
    post: (batch: ScreenBatch) => {
      batches.push(batch);
    },
    batchMs: 10,
    idleMs: 5,
    keepAliveMs: 1000,
    restartMs: 10,
  };

  return { children, spawnArgs, batches, deps };
}

test('start spawns correct args; batches in order; idle flush; stop kills', async () => {
  const { children, spawnArgs, batches, deps } = setup();
  const stream = createScreenStream(deps);

  const res = stream.start('127.0.0.1:16000');
  assert.equal(res.ok, true);
  assert.equal(spawnArgs.length, 1);
  assert.deepEqual(spawnArgs[0], [
    '-s',
    '127.0.0.1:16000',
    'exec-out',
    'screenrecord',
    '--output-format=h264',
    '--bit-rate',
    '3000000',
    '-',
  ]);
  assert.equal(stream.running(), '127.0.0.1:16000');

  const child = children[0];
  child.stdout.emit('data', Buffer.concat([sc, sps, sc, pps, sc, idr, sc, p1]));

  await sleep(60);

  const allItems = batches.flatMap((b) => b.items ?? []);
  assert.ok(allItems.length >= 2);
  const first = allItems[0];
  assert.equal(first.key, true);
  assert.equal(first.codec, 'avc1.42e01f');
  const firstBytes = Buffer.from(first.data, 'base64');
  assert.ok(firstBytes.subarray(0, sc.length).equals(sc));

  // second item is the P frame, delivered by the idle flush
  const second = allItems[1];
  assert.equal(second.key, false);

  // trailing p1 via idle flush
  const last = allItems[allItems.length - 1];
  const lastBytes = Buffer.from(last.data, 'base64');
  assert.ok(lastBytes.includes(p1));

  stream.stop();
  assert.equal(child.killed, true);
  assert.equal(stream.running(), '');
});

test('start with invalid serial -x returns ok false and spawns nothing', () => {
  const { spawnArgs, deps } = setup();
  const stream = createScreenStream(deps);

  const res = stream.start('-x');
  assert.equal(res.ok, false);
  assert.equal(spawnArgs.length, 0);
  stream.stop();
});

test('starting same serial twice spawns once; another serial kills first and spawns second', () => {
  const { children, spawnArgs, deps } = setup();
  const stream = createScreenStream(deps);

  stream.start('serial-a');
  stream.start('serial-a');
  assert.equal(spawnArgs.length, 1);
  assert.equal(children[0].killed, false);

  stream.start('serial-b');
  assert.equal(spawnArgs.length, 2);
  assert.equal(children[0].killed, true);
  assert.equal(children[1].killed, false);
  assert.equal(stream.running(), 'serial-b');

  stream.stop();
  assert.equal(children[1].killed, true);
});

test('child restart after exit; three quick exits stop stream and post error containing boom', async () => {
  const { children, spawnArgs, batches, deps } = setup();
  const stream = createScreenStream(deps);

  stream.start('restart-serial');
  assert.equal(spawnArgs.length, 1);

  await sleep(20);
  children[0].emit('exit');
  await sleep(60);
  assert.equal(spawnArgs.length, 2);

  await sleep(20);
  children[1].stderr.emit('data', Buffer.from('boom'));
  children[1].emit('exit');
  await sleep(60);
  assert.equal(spawnArgs.length, 3);

  await sleep(20);
  children[2].stderr.emit('data', Buffer.from('boom'));
  children[2].emit('exit');
  await sleep(60);

  assert.equal(spawnArgs.length, 3);
  assert.equal(stream.running(), '');

  const errBatch = batches.find((b) => typeof b.error === 'string');
  assert.ok(errBatch);
  assert.ok(errBatch!.error!.includes('screenrecord stopped'));
  assert.ok(errBatch!.error!.includes('boom'));
});

test('stop before anything posted leaves no timers; stop twice without throwing', async () => {
  const { deps } = setup();
  const stream = createScreenStream(deps);

  stream.stop();
  stream.stop();

  stream.start('some-serial');
  stream.stop();
  stream.stop();

  await sleep(30);
  assert.equal(stream.running(), '');
});
