export interface Orphan {
  pid: number;
  name: string;
  bytes: number;
}

export function orphanCommand(parentPid: number): string {
  if (!Number.isInteger(parentPid) || parentPid <= 0) {
    throw new RangeError("parentPid must be a positive integer");
  }

  return `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parentPid}" | ForEach-Object { "$($_.ProcessId)\`t$($_.Name)\`t$($_.WorkingSetSize)" }`;
}

export function parseOrphans(listing: string): Orphan[] {
  const orphans: Orphan[] = [];

  for (const line of listing.split(/\r?\n/)) {
    if (line.length === 0) {
      continue;
    }

    const parts = line.split("\t");
    if (parts.length !== 3) {
      continue;
    }

    const pidText = parts[0].trim();
    if (!/^\d+$/.test(pidText)) {
      continue;
    }

    const pid = Number(pidText);
    if (!Number.isSafeInteger(pid) || pid < 0) {
      continue;
    }

    const name = parts[1];
    const bytesText = parts[2].trim();

    let bytes = 0;
    if (bytesText.length > 0) {
      const parsedBytes = Number(bytesText);
      if (!Number.isFinite(parsedBytes)) {
        continue;
      }
      bytes = parsedBytes;
    }

    orphans.push({ pid, name, bytes });
  }

  return orphans;
}

export function formatOrphans(label: string, orphans: readonly Orphan[]): string | null {
  if (orphans.length === 0) {
    return null;
  }

  const items = orphans
    .map((orphan) => {
      const megabytes = (orphan.bytes / 1048576).toFixed(1);
      return `${orphan.name} (PID ${orphan.pid}, ${megabytes} MB)`;
    })
    .join(", ");

  const totalBytes = orphans.reduce((sum, orphan) => sum + orphan.bytes, 0);
  const totalMegabytes = (totalBytes / 1048576).toFixed(1);

  return `Leftover after ${label} exited: ${items}. Total ${totalMegabytes} MB still in use.`;
}
