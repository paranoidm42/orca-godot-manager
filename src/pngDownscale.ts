import { deflateSync, inflateSync } from 'node:zlib';

const CRC_TABLE: Uint32Array = (() => {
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
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

interface Chunk {
  type: string;
  data: Buffer;
}

function readChunks(png: Buffer): Chunk[] | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 8) return null;
  for (let i = 0; i < 8; i++) {
    if (png[i] !== sig[i]) return null;
  }
  const chunks: Chunk[] = [];
  let offset = 8;
  while (offset + 8 <= png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > png.length) return null;
    const data = png.subarray(dataStart, dataEnd);
    chunks.push({ type, data });
    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }
  return chunks;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const crcInput = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function downscalePng(
  png: Buffer,
  maxWidth: number
): { png: Buffer; width: number; height: number; srcWidth: number; srcHeight: number } | null {
  const chunks = readChunks(png);
  if (!chunks) return null;

  let ihdr: Buffer | null = null;
  const idatParts: Buffer[] = [];

  for (const chunk of chunks) {
    if (chunk.type === 'IHDR') {
      ihdr = chunk.data;
    } else if (chunk.type === 'IDAT') {
      idatParts.push(chunk.data);
    }
  }

  if (!ihdr || ihdr.length < 13) return null;

  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const colorType = ihdr[9];
  const interlace = ihdr[12];
  if (width < 1 || height < 1 || width > 8192 || height > 16384) return null;

  if (bitDepth !== 8) return null;
  if (interlace !== 0) return null;
  if (colorType !== 2 && colorType !== 6) return null;

  const channels = colorType === 2 ? 3 : 4;
  const bpp = channels;

  if (idatParts.length === 0) return null;

  const compressed = Buffer.concat(idatParts);
  let inflated: Buffer;
  try {
    inflated = inflateSync(compressed, { maxOutputLength: height * (1 + width * channels) + 1024 });
  } catch {
    return null;
  }

  const rowBytes = width * channels;
  const expectedLen = height * (1 + rowBytes);
  if (inflated.length < expectedLen) return null;

  // Unfilter scanlines
  const raw = new Uint8Array(height * rowBytes);
  let srcPos = 0;
  for (let y = 0; y < height; y++) {
    const filterType = inflated[srcPos];
    srcPos++;
    const rowStart = y * rowBytes;
    const prevRowStart = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const rawByte = inflated[srcPos + x];
      const left = x >= bpp ? raw[rowStart + x - bpp] : 0;
      const up = y > 0 ? raw[prevRowStart + x] : 0;
      const upLeft = y > 0 && x >= bpp ? raw[prevRowStart + x - bpp] : 0;
      let value: number;
      switch (filterType) {
        case 0:
          value = rawByte;
          break;
        case 1:
          value = (rawByte + left) & 0xff;
          break;
        case 2:
          value = (rawByte + up) & 0xff;
          break;
        case 3:
          value = (rawByte + Math.floor((left + up) / 2)) & 0xff;
          break;
        case 4:
          value = (rawByte + paeth(left, up, upLeft)) & 0xff;
          break;
        default:
          return null;
      }
      raw[rowStart + x] = value;
    }
    srcPos += rowBytes;
  }

  let outWidth: number;
  let outHeight: number;
  let scale = 1;

  if (width <= maxWidth) {
    outWidth = width;
    outHeight = height;
    scale = 1;
  } else {
    outWidth = maxWidth;
    outHeight = Math.max(1, Math.round((height * maxWidth) / width));
    scale = 0
  }

  // Output RGB buffer
  const outChannels = 3;
  const outRowBytes = outWidth * outChannels;
  const outPixels = new Uint8Array(outHeight * outRowBytes);

  if (scale === 1) {
    for (let y = 0; y < height; y++) {
      const srcRow = y * rowBytes;
      const dstRow = y * outRowBytes;
      for (let x = 0; x < width; x++) {
        const s = srcRow + x * channels;
        const d = dstRow + x * 3;
        outPixels[d] = raw[s];
        outPixels[d + 1] = raw[s + 1];
        outPixels[d + 2] = raw[s + 2];
      }
    }
  } else {
    for (let oy = 0; oy < outHeight; oy++) {
      const y0 = Math.floor((oy * height) / outHeight);
      let y1 = Math.floor(((oy + 1) * height) / outHeight);
      if (y1 < y0 + 1) y1 = y0 + 1;
      if (y1 > height) y1 = height;
      const dstRow = oy * outRowBytes;
      for (let ox = 0; ox < outWidth; ox++) {
        const x0 = Math.floor((ox * width) / outWidth);
        let x1 = Math.floor(((ox + 1) * width) / outWidth);
        if (x1 < x0 + 1) x1 = x0 + 1;
        if (x1 > width) x1 = width;

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let sy = y0; sy < y1; sy++) {
          const srcRow = sy * rowBytes;
          for (let sx = x0; sx < x1; sx++) {
            const s = srcRow + sx * channels;
            sumR += raw[s];
            sumG += raw[s + 1];
            sumB += raw[s + 2];
            count++;
          }
        }
        const d = dstRow + ox * 3;
        outPixels[d] = Math.round(sumR / count);
        outPixels[d + 1] = Math.round(sumG / count);
        outPixels[d + 2] = Math.round(sumB / count);
      }
    }
  }

  // Apply Sub filter to output rows
  const subFiltered = Buffer.alloc(outHeight * (1 + outRowBytes));
  let outPos = 0;
  for (let y = 0; y < outHeight; y++) {
    subFiltered[outPos] = 1;
    outPos++;
    const rowStart = y * outRowBytes;
    for (let x = 0; x < outRowBytes; x++) {
      const cur = outPixels[rowStart + x];
      const left = x >= outChannels ? outPixels[rowStart + x - outChannels] : 0;
      subFiltered[outPos + x] = (cur - left) & 0xff;
    }
    outPos += outRowBytes;
  }

  let idatCompressed: Buffer;
  try {
    idatCompressed = deflateSync(subFiltered, { level: 1 });
  } catch {
    return null;
  }

  // Build IHDR
  const ihdrOut = Buffer.alloc(13);
  ihdrOut.writeUInt32BE(outWidth, 0);
  ihdrOut.writeUInt32BE(outHeight, 4);
  ihdrOut[8] = 8;
  ihdrOut[9] = 2;
  ihdrOut[10] = 0;
  ihdrOut[11] = 0;
  ihdrOut[12] = 0;

  const sigBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const outPng = Buffer.concat([
    sigBuf,
    makeChunk('IHDR', ihdrOut),
    makeChunk('IDAT', idatCompressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);

  return {
    png: outPng,
    width: outWidth,
    height: outHeight,
    srcWidth: width,
    srcHeight: height,
  };
}
