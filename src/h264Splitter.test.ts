import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createH264Splitter, avcCodecFromSps } from './h264Splitter.ts';

const sc4 = Buffer.from([0, 0, 0, 1]);
const sc3 = Buffer.from([0, 0, 1]);

function nal(type: number, ...payload: number[]): Buffer {
  return Buffer.from([0x60 | type, ...payload]);
}

test('avcCodecFromSps', () => {
  assert.equal(avcCodecFromSps(Buffer.from([0x67, 0x42, 0xe0, 0x1f, 0x99])), 'avc1.42e01f');
  assert.equal(avcCodecFromSps(Buffer.from([0x67])), '');
  assert.equal(avcCodecFromSps(Buffer.from([])), '');
});

test('basic stream split', () => {
  const sps = nal(7, 0x42, 0xe0, 0x1f, 0x99);
  const pps = nal(8, 0xce, 0x3c, 0x80);
  const idr = nal(5, 0x88, 0x84, 0x00, 0x21);
  const slice = nal(1, 0x9a, 0x00, 0x11);

  const stream = Buffer.concat([sc4, sps, sc4, pps, sc4, idr, sc4, slice, sc4]);

  const splitter = createH264Splitter();
  const chunks = splitter.push(stream);

  assert.equal(chunks.length, 2);

  const c1 = chunks[0];
  assert.equal(c1.key, true);
  assert.equal(c1.codec, 'avc1.42e01f');
  assert.deepEqual(
    c1.data,
    Buffer.concat([sc4, sps, sc4, pps, sc4, idr]),
  );

  const c2 = chunks[1];
  assert.equal(c2.key, false);
  assert.equal(c2.codec, undefined);
  assert.deepEqual(c2.data, Buffer.concat([sc4, slice]));

  const flushed = splitter.flush();
  assert.equal(flushed.length, 0);
});

test('last NAL stays pending until flush', () => {
  const sps = nal(7, 0x42, 0xe0, 0x1f, 0x99);
  const pps = nal(8, 0xce, 0x3c, 0x80);
  const idr = nal(5, 0x88, 0x84, 0x00, 0x21);
  const slice = nal(1, 0x9a, 0x00, 0x11);

  const stream = Buffer.concat([sc4, sps, sc4, pps, sc4, idr, sc4, slice]);

  const splitter = createH264Splitter();
  const chunks = splitter.push(stream);

  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].key, true);

  const flushed = splitter.flush();
  assert.equal(flushed.length, 1);
  assert.deepEqual(flushed[0].data, Buffer.concat([sc4, slice]));
  assert.equal(flushed[0].key, false);
});

test('byte-by-byte push matches single push', () => {
  const sps = nal(7, 0x42, 0xe0, 0x1f, 0x99);
  const pps = nal(8, 0xce, 0x3c, 0x80);
  const idr = nal(5, 0x88, 0x84, 0x00, 0x21);
  const slice = nal(1, 0x9a, 0x00, 0x11);

  const stream = Buffer.concat([sc4, sps, sc4, pps, sc4, idr, sc4, slice, sc4]);

  const single = createH264Splitter();
  const expected = single.push(stream);
  expected.push(...single.flush());

  const splitter = createH264Splitter();
  const actual: ReturnType<typeof splitter.push> = [];
  for (let i = 0; i < stream.length; i++) {
    actual.push(...splitter.push(stream.subarray(i, i + 1)));
  }
  actual.push(...splitter.flush());

  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(actual[i].key, expected[i].key);
    assert.equal(actual[i].codec, expected[i].codec);
    assert.deepEqual(actual[i].data, expected[i].data);
  }
});

test('3-byte start codes accepted and normalized to 4-byte', () => {
  const sps = nal(7, 0x42, 0xe0, 0x1f, 0x99);
  const pps = nal(8, 0xce, 0x3c, 0x80);
  const idr = nal(5, 0x88, 0x84, 0x00, 0x21);
  const slice = nal(1, 0x9a, 0x00, 0x11);

  const stream = Buffer.concat([sc3, sps, sc3, pps, sc3, idr, sc3, slice, sc3]);

  const splitter = createH264Splitter();
  const chunks = splitter.push(stream);

  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].key, true);
  assert.equal(chunks[0].codec, 'avc1.42e01f');
  assert.deepEqual(
    chunks[0].data,
    Buffer.concat([sc4, sps, sc4, pps, sc4, idr]),
  );
  assert.deepEqual(chunks[1].data, Buffer.concat([sc4, slice]));
});

test('garbage before first start code discarded; AUD/SEI in prefix', () => {
  const aud = nal(9, 0xf0);
  const sei = nal(6, 0x05, 0x01, 0x80);
  const sps = nal(7, 0x42, 0xe0, 0x1f, 0x99);
  const pps = nal(8, 0xce, 0x3c, 0x80);
  const idr = nal(5, 0x88, 0x84, 0x00, 0x21);
  const slice = nal(1, 0x9a, 0x00, 0x11);

  const garbage = Buffer.from([0xff, 0xab, 0xcd]);
  const stream = Buffer.concat([
    garbage,
    sc4, aud,
    sc4, sei,
    sc4, sps,
    sc4, pps,
    sc4, idr,
    sc4, slice,
    sc4,
  ]);

  const splitter = createH264Splitter();
  const chunks = splitter.push(stream);

  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].key, true);
  assert.equal(chunks[0].codec, 'avc1.42e01f');
  assert.deepEqual(
    chunks[0].data,
    Buffer.concat([sc4, aud, sc4, sei, sc4, sps, sc4, pps, sc4, idr]),
  );
  assert.equal(chunks[1].key, false);
  assert.deepEqual(chunks[1].data, Buffer.concat([sc4, slice]));
});

test('reset clears pending state', () => {
  const sps = nal(7, 0x42, 0xe0, 0x1f, 0x99);
  const pps = nal(8, 0xce, 0x3c, 0x80);
  const idr = nal(5, 0x88, 0x84, 0x00, 0x21);
  const slice = nal(1, 0x9a, 0x00, 0x11);

  const first = Buffer.concat([sc4, sps, sc4, pps, sc4, idr, sc4, slice]);
  const splitter = createH264Splitter();
  const chunks = splitter.push(first);
  assert.equal(chunks.length, 1);

  splitter.reset();

  const flushed = splitter.flush();
  assert.equal(flushed.length, 0);

  const second = Buffer.concat([sc4, sps, sc4, pps, sc4, idr, sc4, slice, sc4]);
  const chunks2 = splitter.push(second);
  assert.equal(chunks2.length, 2);
  assert.equal(chunks2[0].key, true);
  assert.equal(chunks2[0].codec, 'avc1.42e01f');
  assert.equal(chunks2[1].key, false);
});
