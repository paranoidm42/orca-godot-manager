import { Buffer } from 'node:buffer';

export interface H264Chunk { key: boolean; data: Buffer; codec?: string }

export function avcCodecFromSps(nal: Buffer): string {
  if (nal.length < 4) return '';
  const hex = (b: number) => b.toString(16).padStart(2, '0');
  return 'avc1.' + hex(nal[1]) + hex(nal[2]) + hex(nal[3]);
}

const START_CODE = Buffer.from([0, 0, 0, 1]);
const PATTERN = Buffer.from([0, 0, 1]);

export function createH264Splitter(): { push(data: Buffer): H264Chunk[]; flush(): H264Chunk[]; reset(): void } {
  let pending: Buffer = Buffer.alloc(0);
  let prefix: Buffer = Buffer.alloc(0);
  let sps: Buffer | null = null;
  let seenStart = false;

  function reset() {
    pending = Buffer.alloc(0);
    prefix = Buffer.alloc(0);
    sps = null;
    seenStart = false;
  }

  function handleNal(nal: Buffer, out: H264Chunk[]) {
    if (nal.length === 0) return;
    const type = nal[0] & 0x1f;
    if (type === 6 || type === 7 || type === 8 || type === 9) {
      prefix = Buffer.concat([prefix, START_CODE, nal]);
      if (type === 7) sps = Buffer.from(nal);
      return;
    }
    if (type === 1 || type === 5) {
      const parts: Buffer[] = [];
      if (prefix.length > 0) parts.push(prefix);
      parts.push(START_CODE, nal);
      const data = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      let codec: string | undefined;
      if (sps) {
        const c = avcCodecFromSps(sps);
        if (c) codec = c;
      }
      out.push({ key: type === 5, data, codec });
      prefix = Buffer.alloc(0);
      sps = null;
      return;
    }
    // other types ignored
  }

  function processPending(final: boolean): H264Chunk[] {
    const out: H264Chunk[] = [];
    let buf = pending;
    let searchFrom = 0;
    let lastIdx = -1;
    let lastStartLen = 0;
    let idx: number;
    while ((idx = buf.indexOf(PATTERN, searchFrom)) !== -1) {
      let start = idx;
      let startLen = 3;
      if (idx > 0 && buf[idx - 1] === 0) {
        start = idx - 1;
        startLen = 4;
      }
      if (!seenStart) {
        // Discard data before first start code
        seenStart = true;
        lastIdx = start;
        lastStartLen = startLen;
        searchFrom = start + startLen;
        continue;
      }
      // NAL between lastIdx+lastStartLen and start
      let nalEnd = start;
      // If 4-byte start, leading zero of previous NAL trailing bytes... actually
      // start already points to the extra 00 for 4-byte codes, which belongs to
      // the previous NAL's trailing bytes and must be trimmed.
      if (startLen === 4) {
        // start = idx-1 points to extra zero; it's trailing of previous NAL, so trim
        // nalEnd is start (which is idx-1), and we do NOT include that zero.
      }
      const nalStart = lastIdx + lastStartLen;
      if (nalEnd > nalStart) {
        handleNal(buf.subarray(nalStart, nalEnd), out);
      }
      lastIdx = start;
      lastStartLen = startLen;
      searchFrom = start + startLen;
    }

    if (final) {
      if (seenStart) {
        const nalStart = lastIdx + lastStartLen;
        if (nalStart < buf.length) {
          handleNal(buf.subarray(nalStart), out);
        }
        pending = Buffer.alloc(0);
      } else {
        pending = Buffer.alloc(0);
      }
    } else {
      if (seenStart) {
        // Keep from lastIdx onward (to preserve start code) plus unscanned tail
        // Retain from lastIdx so we can re-detect; but also keep up to 3 unscanned tail bytes.
        pending = Buffer.from(buf.subarray(lastIdx));
      } else {
        // No start code yet: keep last 3 bytes to catch straddling start codes
        if (buf.length > 3) {
          pending = Buffer.from(buf.subarray(buf.length - 3));
        } else {
          pending = Buffer.from(buf);
        }
      }
    }
    return out;
  }

  function push(data: Buffer): H264Chunk[] {
    pending = pending.length === 0 ? Buffer.from(data) : Buffer.concat([pending, data]);
    return processPending(false);
  }

  function flush(): H264Chunk[] {
    return processPending(true);
  }

  return { push, flush, reset };
}
