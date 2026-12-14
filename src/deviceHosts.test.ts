import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceHosts, findForwardPid } from './deviceHosts';
import type { HostDeps, HostLink, HostsSaved } from './deviceHosts';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeDeps(options: any = {}) {
  let saved: HostsSaved = clone(options.saved ?? { hosts: [], links: [] });
  const sshCalls: { target: string; command: string }[] = [];
  const adbCalls: string[][] = [];
  const tunnels: string[][] = [];
  const savedAtTunnel: HostsSaved[] = [];
  const killed: number[] = [];
  const portOpenCalls: number[] = [];
  const delays: number[] = [];
  const saveCalls: HostsSaved[] = [];

  const deps: HostDeps = {
    ssh: async (target, command) => {
      sshCalls.push({ target, command });

      if (options.sshFail && options.sshFail(target, command)) {
        return { code: 1, stdout: '', stderr: 'failed' };
      }

      if (command.includes(' devices -l')) {
        const stdout =
          typeof options.scanOutput === 'function'
            ? options.scanOutput(target, command)
            : options.scanOutput ?? 'List of devices attached\n';
        return { code: 0, stdout, stderr: '' };
      }

      if (command.includes('shell getprop service.adb.tcp.port')) {
        const stdout =
          typeof options.getprop === 'function'
            ? options.getprop(target, command)
            : options.getprop ?? '';
        return { code: 0, stdout, stderr: '' };
      }

      if (command.includes(' forward tcp:0 tcp:')) {
        const stdout =
          typeof options.forwardPort === 'function'
            ? options.forwardPort(target, command)
            : options.forwardPort ?? '40000';
        return { code: 0, stdout: `${stdout}\n`, stderr: '' };
      }

      if (command.includes(' forward --remove ')) {
        return { code: options.forwardRemoveCode ?? 0, stdout: '', stderr: '' };
      }

      if (command.includes(' tcpip 5555')) {
        return { code: options.tcpipCode ?? 0, stdout: '', stderr: '' };
      }

      if (command.includes(' wait-for-device')) {
        return { code: options.waitForDeviceCode ?? 0, stdout: '', stderr: '' };
      }

      if (command.includes(' usb')) {
        return { code: options.usbCode ?? 0, stdout: '', stderr: '' };
      }

      return { code: 0, stdout: '', stderr: '' };
    },

    adb: async (args) => {
      adbCalls.push([...args]);

      if (args[0] === 'devices') {
        let stdout =
          typeof options.adbDevices === 'function'
            ? options.adbDevices(args, clone(saved))
            : options.adbDevices;

        if (stdout === undefined) {
          stdout =
            'List of devices attached\n' +
            saved.links.map((link) => `127.0.0.1:${link.localPort}\tdevice`).join('\n');
        }

        return { code: 0, stdout, stderr: '' };
      }

      if (args[0] === 'connect') {
        return { code: options.connectCode ?? 0, stdout: 'connected', stderr: '' };
      }

      if (args[0] === 'disconnect') {
        return { code: options.disconnectCode ?? 0, stdout: 'disconnected', stderr: '' };
      }

      return { code: 0, stdout: '', stderr: '' };
    },

    startTunnel: (args) => {
      tunnels.push([...args]);
      savedAtTunnel.push(clone(saved));
    },

    processListing: async () => {
      if (typeof options.processListing === 'function') {
        return options.processListing(clone(saved));
      }
      return options.processListing ?? '';
    },

    kill: (pid) => {
      killed.push(pid);
    },

    portOpen: async (port) => {
      portOpenCalls.push(port);
      if (typeof options.portOpen === 'function') {
        return options.portOpen(port);
      }
      return options.portOpen ?? tunnels.length > 0; // a port is free until our tunnel starts
    },

    delay: async (ms) => {
      delays.push(ms);
    },

    load: async () => clone(saved),

    save: async (value) => {
      saved = clone(value);
      saveCalls.push(clone(value));
    },
  };

  return {
    deps,
    sshCalls,
    adbCalls,
    tunnels,
    savedAtTunnel,
    killed,
    portOpenCalls,
    delays,
    saveCalls,
    getSaved: () => clone(saved),
  };
}

function makeLink(overrides: Partial<HostLink> = {}): HostLink {
  return {
    target: 'host',
    serial: 'ABC123',
    localPort: 16000,
    remoteHost: '127.0.0.1',
    remotePort: 5555,
    forwarded: false,
    switched: false,
    ...overrides,
  };
}

function tunnelArgsFor(link: HostLink): string[] {
  return [
    '-N',
    '-L',
    `127.0.0.1:${link.localPort}:${link.remoteHost}:${link.remotePort}`,
    '-o',
    'ServerAliveInterval=30',
    '-o',
    'ServerAliveCountMax=3',
    '-o',
    'ExitOnForwardFailure=yes',
    '-o',
    'BatchMode=yes',
    '--',
    link.target,
  ];
}

test('bad target and serial are rejected without any ssh call', async () => {
  const fake = makeDeps({ saved: { hosts: ['host'], links: [] } });
  const hosts = createDeviceHosts(fake.deps);

  const badTarget = await hosts.add(' -bad');
  assert.equal(badTarget.ok, false);

  const badSerial = await hosts.connect('host', '-bad');
  assert.equal(badSerial.ok, false);

  assert.equal(fake.sshCalls.length, 0);
});

test('emulator endpoint is the emulator port plus one and is not forwarded', async () => {
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [] },
    scanOutput:
      'List of devices attached\n' +
      'emulator-5554\tdevice product:sdk model:Pixel device:foo transport_id:1\n',
  });
  const hosts = createDeviceHosts(fake.deps);

  const result = await hosts.connect('host', 'emulator-5554');

  assert.equal(result.ok, true);
  assert.equal(result.localSerial, '127.0.0.1:16000');

  const saved = fake.getSaved();
  assert.equal(saved.links.length, 1);
  assert.equal(saved.links[0].target, 'host');
  assert.equal(saved.links[0].serial, 'emulator-5554');
  assert.equal(saved.links[0].localPort, 16000);
  assert.equal(saved.links[0].remoteHost, '127.0.0.1');
  assert.equal(saved.links[0].remotePort, 5555);
  assert.equal(saved.links[0].forwarded, false);
  assert.equal(saved.links[0].switched, false);

  assert.equal(fake.tunnels.length, 1);
  assert.deepEqual(
    fake.tunnels[0],
    tunnelArgsFor(makeLink({ serial: 'emulator-5554', remotePort: 5555 })),
  );

  assert.ok(
    fake.adbCalls.some((args) => args[0] === 'connect' && args[1] === '127.0.0.1:16000'),
  );
});

test('USB flow runs tcpip, wait-for-device and forward with exact tunnel args', async () => {
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [] },
    scanOutput: 'List of devices attached\nABC123\tdevice model:Pixel_5\n',
    getprop: '',
    forwardPort: '40000',
  });
  const hosts = createDeviceHosts(fake.deps);

  const result = await hosts.connect('host', 'ABC123');

  assert.equal(result.ok, true);
  assert.equal(result.localSerial, '127.0.0.1:16000');

  const saved = fake.getSaved();
  assert.equal(saved.links.length, 1);
  assert.equal(saved.links[0].serial, 'ABC123');
  assert.equal(saved.links[0].localPort, 16000);
  assert.equal(saved.links[0].remoteHost, '127.0.0.1');
  assert.equal(saved.links[0].remotePort, 40000);
  assert.equal(saved.links[0].forwarded, true);
  assert.equal(saved.links[0].switched, true);

  assert.ok(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' tcpip 5555")),
  );
  assert.ok(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' wait-for-device")),
  );
  assert.ok(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' forward tcp:0 tcp:5555")),
  );

  assert.equal(fake.tunnels.length, 1);
  assert.deepEqual(
    fake.tunnels[0],
    [
      '-N',
      '-L',
      '127.0.0.1:16000:127.0.0.1:40000',
      '-o',
      'ServerAliveInterval=30',
      '-o',
      'ServerAliveCountMax=3',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'BatchMode=yes',
      '--',
      'host',
    ],
  );

  assert.equal(fake.savedAtTunnel.length, 1);
  assert.equal(fake.savedAtTunnel[0].links.length, 1);
});

test('phone already in tcpip mode is not switched again', async () => {
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [] },
    scanOutput: 'List of devices attached\nABC123\tdevice model:Pixel_5\n',
    getprop: '5555',
    forwardPort: '41000',
  });
  const hosts = createDeviceHosts(fake.deps);

  const result = await hosts.connect('host', 'ABC123');

  assert.equal(result.ok, true);
  assert.equal(result.localSerial, '127.0.0.1:16000');

  const saved = fake.getSaved();
  assert.equal(saved.links.length, 1);
  assert.equal(saved.links[0].forwarded, true);
  assert.equal(saved.links[0].switched, false);
  assert.equal(saved.links[0].remotePort, 41000);

  assert.equal(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' tcpip 5555")),
    false,
  );
  assert.equal(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' wait-for-device")),
    false,
  );
  assert.ok(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' forward tcp:0 tcp:5555")),
  );
});

test('unauthorized local device returns the approval message', async () => {
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [] },
    scanOutput: 'List of devices attached\nABC123\tdevice model:Pixel_5\n',
    getprop: '5555',
    forwardPort: '42000',
    adbDevices: 'List of devices attached\n127.0.0.1:16000\tunauthorized\n',
  });
  const hosts = createDeviceHosts(fake.deps);

  const result = await hosts.connect('host', 'ABC123');

  assert.equal(result.ok, true);
  assert.equal(result.localSerial, '127.0.0.1:16000');
  assert.equal(
    result.message,
    'Approve the USB debugging prompt on the phone, then press Refresh Devices.',
  );
});

test('tunnel that never opens triggers cleanup including usb switch back', async () => {
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [] },
    scanOutput: 'List of devices attached\nABC123\tdevice model:Pixel_5\n',
    getprop: '',
    forwardPort: '43000',
    portOpen: async () => false,
    usbCode: 0,
  });
  const hosts = createDeviceHosts(fake.deps);

  const result = await hosts.connect('host', 'ABC123');

  assert.equal(result.ok, false);
  assert.ok(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' usb")),
  );
  assert.equal(fake.getSaved().links.length, 0);
});

test('disconnect keeps link when switching phone back to usb fails', async () => {
  const link = makeLink({
    target: 'host',
    serial: 'ABC123',
    localPort: 16000,
    remotePort: 40000,
    forwarded: true,
    switched: true,
  });

  const fake = makeDeps({
    saved: { hosts: ['host'], links: [link] },
    usbCode: 1,
  });
  const hosts = createDeviceHosts(fake.deps);

  const result = await hosts.disconnect('host', 'ABC123');

  assert.equal(result.ok, false);
  assert.equal(
    result.message,
    'Could not switch the phone back to USB mode; its network adb port may still be open. Press Disconnect again.',
  );
  assert.equal(fake.getSaved().links.length, 1);

  assert.ok(
    fake.adbCalls.some(
      (args) => args[0] === 'disconnect' && args[1] === '127.0.0.1:16000',
    ),
  );
  assert.ok(
    fake.sshCalls.some((call) =>
      call.command.includes("-s 'ABC123' forward --remove tcp:40000"),
    ),
  );
  assert.ok(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' usb")),
  );
});

test('findForwardPid matches only the exact tunnel argv and supports quoted ssh', () => {
  const link = makeLink({
    target: 'host',
    serial: 'ABC123',
    localPort: 16000,
    remoteHost: '127.0.0.1',
    remotePort: 5555,
    forwarded: false,
    switched: false,
  });
  const args = tunnelArgsFor(link);
  const joined = args.join(' ');

  assert.equal(
    findForwardPid(`4242 /usr/bin/ssh ${joined}\n`, link),
    4242,
  );

  assert.equal(
    findForwardPid(`4242 /usr/bin/ssh ${joined} -v\n`, link),
    null,
  );

  const otherTargetArgs = tunnelArgsFor(makeLink({ target: 'other-host' })).join(' ');
  assert.equal(
    findForwardPid(`5252 /usr/bin/ssh ${otherTargetArgs}\n`, link),
    null,
  );

  assert.equal(
    findForwardPid(`6262 "/usr/bin/ssh" ${joined}\n`, link),
    6262,
  );
});

test('remove disconnects the host links before removing the host', async () => {
  const link = makeLink({
    target: 'host',
    serial: 'ABC123',
    localPort: 16000,
    remotePort: 40000,
    forwarded: true,
    switched: false,
  });

  const fake = makeDeps({
    saved: { hosts: ['host'], links: [link] },
  });
  const hosts = createDeviceHosts(fake.deps);

  const result = await hosts.remove('host');

  assert.equal(result.ok, true);
  assert.ok(
    fake.adbCalls.some(
      (args) => args[0] === 'disconnect' && args[1] === '127.0.0.1:16000',
    ),
  );
  assert.ok(
    fake.sshCalls.some((call) =>
      call.command.includes("-s 'ABC123' forward --remove tcp:40000"),
    ),
  );

  const saved = fake.getSaved();
  assert.deepEqual(saved.hosts, []);
  assert.deepEqual(saved.links, []);
});

test('restore returns false without adb when there are no saved links', async () => {
  const fake = makeDeps({ saved: { hosts: ['host'], links: [] } });
  const hosts = createDeviceHosts(fake.deps);

  const restored = await hosts.restore();

  assert.equal(restored, false);
  assert.equal(fake.adbCalls.length, 0);
});

test('restore skips links that are already listed', async () => {
  const link = makeLink({ localPort: 16000 });
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [link] },
    adbDevices: 'List of devices attached\n127.0.0.1:16000\tdevice\n',
  });
  const hosts = createDeviceHosts(fake.deps);

  const restored = await hosts.restore();

  assert.equal(restored, false);
  assert.equal(fake.adbCalls.length, 1);
  assert.equal(fake.adbCalls[0][0], 'devices');
  assert.equal(fake.adbCalls.some((args) => args[0] === 'connect'), false);
  assert.equal(fake.portOpenCalls.length, 0);
});

test('restore connects a missing link when its tunnel is already up', async () => {
  const link = makeLink({ localPort: 16001 });
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [link] },
    adbDevices: 'List of devices attached\n',
    portOpen: async () => true,
  });
  const hosts = createDeviceHosts(fake.deps);

  const restored = await hosts.restore();

  assert.equal(restored, true);
  assert.deepEqual(fake.adbCalls, [
    ['devices'],
    ['connect', '127.0.0.1:16001'],
  ]);
  assert.equal(fake.tunnels.length, 0);
});

test('restore starts a tunnel for a missing link when the port is down', async () => {
  const link = makeLink({ localPort: 16002 });
  let portChecks = 0;
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [link] },
    adbDevices: 'List of devices attached\n',
    portOpen: async () => {
      portChecks++;
      return portChecks > 1;
    },
  });
  const hosts = createDeviceHosts(fake.deps);

  const restored = await hosts.restore();

  assert.equal(restored, true);
  assert.equal(fake.tunnels.length, 1);
  assert.deepEqual(fake.tunnels[0], tunnelArgsFor(link));
  assert.ok(
    fake.adbCalls.some(
      (args) => args[0] === 'connect' && args[1] === '127.0.0.1:16002',
    ),
  );
});

test('restore disconnects then connects an offline link', async () => {
  const link = makeLink({ localPort: 16003 });
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [link] },
    adbDevices: 'List of devices attached\n127.0.0.1:16003\toffline\n',
    portOpen: async () => true,
  });
  const hosts = createDeviceHosts(fake.deps);

  const restored = await hosts.restore();

  assert.equal(restored, true);
  assert.deepEqual(
    fake.adbCalls.map((args) => args.join(' ')),
    [
      'devices',
      'disconnect 127.0.0.1:16003',
      'connect 127.0.0.1:16003',
    ],
  );
});

test('restore recreates the server forward for a missing forwarded link', async () => {
  const link = makeLink({ remotePort: 40000, forwarded: true });
  const fake = makeDeps({
    saved: { hosts: ['host'], links: [link] },
    adbDevices: 'List of devices attached\n',
    getprop: '5555',
    portOpen: async () => true,
  });

  await createDeviceHosts(fake.deps).restore();

  assert.ok(
    fake.sshCalls.some((call) => call.command.includes("-s 'ABC123' forward tcp:40000 tcp:5555")),
  );
});
