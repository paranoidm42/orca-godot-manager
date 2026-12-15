import test from 'node:test';
import assert from 'node:assert/strict';
import { isSerial, pngSize, touchArgs } from './deviceScreen.ts';

test('isSerial accepts valid serials', () => {
  assert.equal(isSerial('127.0.0.1:16000'), true);
  assert.equal(isSerial('ABC123'), true);
});

test('isSerial rejects invalid serials', () => {
  assert.equal(isSerial('-s'), false);
  assert.equal(isSerial(''), false);
  assert.equal(isSerial('a b'), false);
  assert.equal(isSerial(5), false);
  assert.equal(isSerial('x;rm'), false);
});

function makePngBase64(width: number, height: number): string {
  const buf = Buffer.alloc(33);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  sig.copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf.toString('base64');
}

test('pngSize reads width and height from PNG header', () => {
  const result = pngSize(makePngBase64(1080, 2340));
  assert.deepEqual(result, { width: 1080, height: 2340 });
});

test('pngSize returns null for garbage base64', () => {
  assert.equal(pngSize('not-valid-base64!!!'), null);
});

test('pngSize returns null for zero width', () => {
  assert.equal(pngSize(makePngBase64(0, 2340)), null);
});

test('touchArgs tap rounds coordinates', () => {
  assert.deepEqual(touchArgs({ kind: 'tap', x: 10.6, y: 20.4 }), ['shell', 'input', 'tap', '11', '20']);
});

test('touchArgs swipe defaults ms to 200', () => {
  const result = touchArgs({ kind: 'swipe', x: 10, y: 20, x2: 30, y2: 40 });
  assert.equal(result![result!.length - 1], '200');
});

test('touchArgs swipe clamps ms to minimum 50', () => {
  const result = touchArgs({ kind: 'swipe', x: 10, y: 20, x2: 30, y2: 40, ms: 10 });
  assert.equal(result![result!.length - 1], '50');
});

test('touchArgs swipe clamps ms to maximum 3000', () => {
  const result = touchArgs({ kind: 'swipe', x: 10, y: 20, x2: 30, y2: 40, ms: 99999 });
  assert.equal(result![result!.length - 1], '3000');
});

test('touchArgs swipe without x2 returns null', () => {
  assert.equal(touchArgs({ kind: 'swipe', x: 10, y: 20 }), null);
});

test('touchArgs NaN returns null', () => {
  assert.equal(touchArgs({ kind: 'tap', x: NaN, y: 20 }), null);
});

test('touchArgs negative returns null', () => {
  assert.equal(touchArgs({ kind: 'tap', x: -1, y: 20 }), null);
});

test('touchArgs 30000 returns null', () => {
  assert.equal(touchArgs({ kind: 'tap', x: 30000, y: 20 }), null);
});

test('touchArgs pinch returns null', () => {
  assert.equal(touchArgs({ kind: 'pinch', x: 10, y: 20, x2: 30, y2: 40 }), null);
});
