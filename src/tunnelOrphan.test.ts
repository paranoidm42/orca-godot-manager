import test from 'node:test';
import assert from 'node:assert/strict';
import { findOwnTunnelPid } from './tunnelOrphan';

const TUNNEL_ARGS =
  '-N -L 127.0.0.1:5554:127.0.0.1:5554 -L 127.0.0.1:5555:127.0.0.1:5555 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -o BatchMode=yes --';

function commandFor(exe: string, target: string): string {
  return `${exe} ${TUNNEL_ARGS} ${target}`;
}

test('findOwnTunnelPid matches a Windows ssh.exe path', () => {
  const target = 'user@host';
  const command = commandFor('C:\\Windows\\System32\\OpenSSH\\ssh.exe', target);
  assert.equal(findOwnTunnelPid(`   12345 ${command}`, target), 12345);
});

test('findOwnTunnelPid matches unix ssh', () => {
  const target = 'user@host';
  const command = commandFor('ssh', target);
  assert.equal(findOwnTunnelPid(`23456 ${command}`, target), 23456);
});

test('findOwnTunnelPid matches a quoted executable path with spaces', () => {
  const target = 'user@host';
  const exe = '"C:\\Program Files\\OpenSSH\\ssh.exe"';
  const command = commandFor(exe, target);
  assert.equal(findOwnTunnelPid(`34567 ${command}`, target), 34567);
});

test('findOwnTunnelPid rejects a different target', () => {
  const command = commandFor('ssh', 'other@host');
  assert.equal(findOwnTunnelPid(`45678 ${command}`, 'user@host'), null);
});

test('findOwnTunnelPid rejects a target that is a suffix of another', () => {
  const command = commandFor('ssh', 'xuser@host');
  assert.equal(findOwnTunnelPid(`56789 ${command}`, 'user@host'), null);
});

test('findOwnTunnelPid rejects an extra trailing remote command', () => {
  const target = 'user@host';
  const command = `${commandFor('ssh', target)} echo hi`;
  assert.equal(findOwnTunnelPid(`67890 ${command}`, target), null);
});

test('findOwnTunnelPid rejects a different forward port', () => {
  const target = 'user@host';
  const command =
    'ssh -N -L 127.0.0.1:5554:127.0.0.1:5554 -L 127.0.0.1:5556:127.0.0.1:5555 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -o BatchMode=yes -- ' +
    target;
  assert.equal(findOwnTunnelPid(`78901 ${command}`, target), null);
});

test('findOwnTunnelPid rejects a non-ssh executable', () => {
  const target = 'user@host';
  const command = commandFor('bash', target);
  assert.equal(findOwnTunnelPid(`89012 ${command}`, target), null);
});

test('findOwnTunnelPid rejects an empty target', () => {
  const command = commandFor('ssh', 'user@host');
  assert.equal(findOwnTunnelPid(`90123 ${command}`, ''), null);
});
