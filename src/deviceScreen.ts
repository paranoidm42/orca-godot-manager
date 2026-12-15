export function isSerial(s: unknown): s is string {
  return typeof s === 'string' && s.length <= 128 && /^(?!-)[A-Za-z0-9._:-]+$/.test(s);
}

export function pngSize(base64: string): { width: number; height: number } | null {
  const buf = Buffer.from(base64.slice(0, 64), 'base64');
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) return null;
  return { width, height };
}

export function touchArgs(input: {
  kind: string;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  ms?: number;
}): string[] | null {
  const toCoord = (n: number): number | null => {
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    const r = Math.round(n);
    if (r < 0 || r > 20000) return null;
    return r;
  };

  if (input.kind === 'tap') {
    const x = toCoord(input.x);
    const y = toCoord(input.y);
    if (x === null || y === null) return null;
    return ['shell', 'input', 'tap', String(x), String(y)];
  }

  if (input.kind === 'swipe') {
    const x = toCoord(input.x);
    const y = toCoord(input.y);
    if (x === null || y === null) return null;
    if (input.x2 === undefined || input.y2 === undefined) return null;
    const x2 = toCoord(input.x2);
    const y2 = toCoord(input.y2);
    if (x2 === null || y2 === null) return null;
    let ms = input.ms === undefined ? 200 : input.ms;
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
    ms = Math.round(ms);
    if (ms < 50) ms = 50;
    if (ms > 3000) ms = 3000;
    return ['shell', 'input', 'swipe', String(x), String(y), String(x2), String(y2), String(ms)];
  }

  return null;
}
