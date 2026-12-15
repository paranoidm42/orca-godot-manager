import test from 'node:test';
import assert from 'node:assert/strict';
import { downscalePng } from './pngDownscale.ts';
import { deflateSync, inflateSync } from 'node:zlib';

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(
  width: number,
  height: number,
  channels: 3 | 4,
  pixelFn: (x: number, y: number) => number[],
): Buffer {
  const colorType = channels === 4 ? 6 : 2;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const px = pixelFn(x, y);
      const off = y * (stride + 1) + 1 + x * channels;
      for (let c = 0; c < channels; c++) {
        raw[off + c] = px[c] & 0xff;
      }
    }
  }
  const idat = deflateSync(raw, { level: 1 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function decodeRgb(png: Buffer): { width: number; height: number; rgb: Uint8Array } {
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts: Buffer[] = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('ascii', off + 4, off + 8);
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (type === 'IHDR') {
      width = png.readUInt32BE(dataStart);
      height = png.readUInt32BE(dataStart + 4);
      bitDepth = png[dataStart + 8];
      colorType = png[dataStart + 9];
    } else if (type === 'IDAT') {
      idatParts.push(png.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    off = dataEnd + 4;
  }
  assert.equal(bitDepth, 8, 'expected bitDepth 8');
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  assert.ok(channels === 3 || channels === 4, `unsupported colorType ${colorType}`);
  const raw = inflateSync(Buffer.concat(idatParts));
  const stride = width * channels;
  const out = new Uint8Array(width * height * channels);
  const prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      cur[i] = raw[rowStart + 1 + i];
    }
    const recon = new Uint8Array(stride);
    if (filter === 0) {
      for (let i = 0; i < stride; i++) recon[i] = cur[i];
    } else if (filter === 1) {
      for (let i = 0; i < stride; i++) {
        const left = i >= channels ? recon[i - channels] : 0;
        recon[i] = (cur[i] + left) & 0xff;
      }
    } else if (filter === 2) {
      for (let i = 0; i < stride; i++) {
        recon[i] = (cur[i] + prev[i]) & 0xff;
      }
    } else if (filter === 4) {
      for (let i = 0; i < stride; i++) {
        const a = i >= channels ? recon[i - channels] : 0;
        const b = prev[i];
        const c = i >= channels ? prev[i - channels] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        let pred: number;
        if (pa <= pb && pa <= pc) pred = a;
        else if (pb <= pc) pred = b;
        else pred = c;
        recon[i] = (cur[i] + pred) & 0xff;
      }
    } else {
      assert.fail(`unsupported filter ${filter}`);
    }
    for (let i = 0; i < stride; i++) {
      out[y * stride + i] = recon[i];
      prev[i] = recon[i];
    }
  }
  return { width, height, rgb: out };
}

function assertPixel(
  rgb: Uint8Array,
  width: number,
  channels: number,
  x: number,
  y: number,
  expected: number[],
): void {
  const off = (y * width + x) * channels;
  for (let c = 0; c < channels; c++) {
    assert.equal(rgb[off + c], expected[c], `pixel (${x},${y}) channel ${c}`);
  }
}

test('downscale 8x4 solid RGBA to maxWidth 4', () => {
  const png = encodePng(8, 4, 4, () => [200, 100, 50, 255]);
  const result = downscalePng(png, 4);
  assert.ok(result !== null);
  assert.equal(result.width, 4);
  assert.equal(result.height, 2);
  assert.equal(result.srcWidth, 8);
  assert.equal(result.srcHeight, 4);
  const decoded = decodeRgb(result.png);
  assert.equal(decoded.width, 4);
  assert.equal(decoded.height, 2);
  const channels = decoded.rgb.length / (decoded.width * decoded.height);
  for (let y = 0; y < decoded.height; y++) {
    for (let x = 0; x < decoded.width; x++) {
      assertPixel(decoded.rgb, decoded.width, channels, x, y, [200, 100, 50]);
    }
  }
});

test('downscale 16x2 left white right black to maxWidth 8', () => {
  const png = encodePng(16, 2, 3, (x) => (x < 8 ? [255, 255, 255] : [0, 0, 0]));
  const result = downscalePng(png, 8);
  assert.ok(result !== null);
  assert.equal(result.width, 8);
  assert.equal(result.height, 1);
  const decoded = decodeRgb(result.png);
  assert.equal(decoded.width, 8);
  assert.equal(decoded.height, 1);
  const channels = decoded.rgb.length / (decoded.width * decoded.height);
  for (let x = 0; x < 4; x++) {
    assertPixel(decoded.rgb, decoded.width, channels, x, 0, [255, 255, 255]);
  }
  for (let x = 4; x < 8; x++) {
    assertPixel(decoded.rgb, decoded.width, channels, x, 0, [0, 0, 0]);
  }
});

test('width <= maxWidth keeps size', () => {
  const png = encodePng(6, 3, 4, (x, y) => [x * 10, y * 10, 50, 255]);
  const result = downscalePng(png, 100);
  assert.ok(result !== null);
  assert.equal(result.width, 6);
  assert.equal(result.height, 3);
  assert.equal(result.srcWidth, 6);
  assert.equal(result.srcHeight, 3);
});

test('garbage buffer returns null', () => {
  const garbage = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(downscalePng(garbage, 4), null);
});

test('PNG with bitDepth 16 in IHDR returns null', () => {
  const width = 2;
  const height = 1;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 * 2 + 1) * height);
  const idat = deflateSync(raw, { level: 1 });
  const bad = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  assert.equal(downscalePng(bad, 4), null);
});

test('preserves pixels through filter 2 (Up) and filter 4 (Paeth)', () => {
  const width = 5;
  const height = 3;
  const channels = 4;
  const pixels: number[][][] = [];
  for (let y = 0; y < height; y++) {
    const row: number[][] = [];
    for (let x = 0; x < width; x++) {
      row.push([(x * 37 + y * 11) & 0xff, (x * 53 + y * 7) & 0xff, (x * 19 + y * 23) & 0xff, 255]);
    }
    pixels.push(row);
  }
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  const prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const cur = new Uint8Array(stride);
    for (let x = 0; x < width; x++) {
      const px = pixels[y][x];
      for (let c = 0; c < channels; c++) {
        cur[x * channels + c] = px[c];
      }
    }
    const filter = y % 2 === 0 ? 2 : 4;
    raw[y * (stride + 1)] = filter;
    const recon = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      let pred: number;
      if (filter === 2) {
        pred = prev[i];
      } else {
        const a = i >= channels ? recon[i - channels] : 0;
        const b = prev[i];
        const c = i >= channels ? prev[i - channels] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        if (pa <= pb && pa <= pc) pred = a;
        else if (pb <= pc) pred = b;
        else pred = c;
      }
      recon[i] = cur[i];
      raw[y * (stride + 1) + 1 + i] = (cur[i] - pred) & 0xff;
    }
    for (let i = 0; i < stride; i++) prev[i] = cur[i];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = deflateSync(raw, { level: 1 });
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const result = downscalePng(png, width);
  assert.ok(result !== null);
  assert.equal(result.width, width);
  assert.equal(result.height, height);
  const decoded = decodeRgb(result.png);
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  const decodedChannels = decoded.rgb.length / (decoded.width * decoded.height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      assertPixel(decoded.rgb, decoded.width, decodedChannels, x, y, pixels[y][x]);
    }
  }
});
