export function processListArgs(platform: string): string[] {
  if (platform === 'win32') {
    return [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`,
    ];
  }
  return ['-axo', 'pid=,command='];
}

export function findOwnTunnelPid(listing: string, target: string): number | null {
  if (!target) {
    return null;
  }

  const expectedArgs =
    `-N -L 127.0.0.1:5554:127.0.0.1:5554 ` +
    `-L 127.0.0.1:5555:127.0.0.1:5555 ` +
    `-o ServerAliveInterval=30 -o ServerAliveCountMax=3 ` +
    `-o ExitOnForwardFailure=yes -o BatchMode=yes -- ${target}`;

  for (const rawLine of listing.split(/\r?\n/)) {
    const line = rawLine.trimStart();
    if (!line) {
      continue;
    }

    const pidMatch = /^(\d+)\s+([\s\S]*)$/.exec(line);
    if (!pidMatch) {
      continue;
    }

    const pid = Number(pidMatch[1]);
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      continue;
    }

    const commandLine = pidMatch[2];

    let executable: string;
    let rest: string;

    if (commandLine.startsWith('"')) {
      const quoteEnd = commandLine.indexOf('"', 1);
      if (quoteEnd === -1) {
        continue;
      }
      executable = commandLine.slice(1, quoteEnd);
      rest = commandLine.slice(quoteEnd + 1);
    } else {
      const executableMatch = /^(\S+)([\s\S]*)$/.exec(commandLine);
      if (!executableMatch) {
        continue;
      }
      executable = executableMatch[1];
      rest = executableMatch[2];
    }

    const basename = executable.replace(/\\/g, '/').split('/').pop() || '';
    if (basename !== 'ssh' && basename !== 'ssh.exe') {
      continue;
    }

    const normalizedRest = rest.trim().replace(/\s+/g, ' ');
    if (normalizedRest === expectedArgs) {
      return pid;
    }
  }

  return null;
}
