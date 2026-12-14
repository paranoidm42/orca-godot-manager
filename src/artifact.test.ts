import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parsePresetInfo,
  signerKind,
  describeArtifact,
  signingWarning,
  type PresetInfo,
} from './artifact';

test('parsePresetInfo reads a matching preset and options', () => {
  const cfg = [
    '[preset.0]',
    'name="Android"',
    'platform="Android"',
    '[preset.0.options]',
    'package/unique_name="com.example.game"',
    'version/code=12',
    'version/name="1.2.0"',
  ].join('\n');

  assert.deepEqual(parsePresetInfo(cfg, 'Android'), {
    packageName: 'com.example.game',
    versionCode: '12',
    versionName: '1.2.0',
  });
});

test('parsePresetInfo handles CRLF line endings', () => {
  const cfg =
    '[preset.0]\r\n' +
    'name="Android"\r\n' +
    '[preset.0.options]\r\n' +
    'package/unique_name="com.example.crlf"\r\n' +
    'version/code=7\r\n' +
    'version/name="0.7.0"\r\n';

  assert.deepEqual(parsePresetInfo(cfg, 'Android'), {
    packageName: 'com.example.crlf',
    versionCode: '7',
    versionName: '0.7.0',
  });
});

test('parsePresetInfo returns null when the preset is not found', () => {
  const cfg = [
    '[preset.0]',
    'name="Android"',
    '[preset.0.options]',
    'package/unique_name="com.example.game"',
    'version/code=12',
    'version/name="1.2.0"',
  ].join('\n');

  assert.equal(parsePresetInfo(cfg, 'iOS'), null);
});

test('signerKind detects unsigned, debug, release, and unknown output', () => {
  assert.equal(signerKind('jar is unsigned'), 'unsigned');
  assert.equal(signerKind('CN=Android Debug, O=Android, C=US'), 'debug');
  assert.equal(signerKind('jar verified.'), 'release');
  assert.equal(signerKind('something else'), 'unknown');
});

test('describeArtifact formats size, package, version, and signer', () => {
  const info: PresetInfo = {
    packageName: 'com.example.game',
    versionCode: '12',
    versionName: '1.2.0',
  };

  assert.equal(
    describeArtifact(24.1 * 1024 * 1024, info, 'release'),
    '24.1 MB, com.example.game, version code 12, release-signed',
  );
});

test('describeArtifact uses unknown placeholders when info is missing', () => {
  assert.equal(
    describeArtifact(512 * 1024, null, 'unsigned'),
    '512.0 KB, package unknown, version code unknown, UNSIGNED',
  );
});

test('signingWarning warns for debug and unsigned AABs only', () => {
  assert.equal(
    signingWarning('aab', 'debug'),
    ' Warning: this AAB is debug-signed; Play Console will reject it.',
  );
  assert.equal(
    signingWarning('aab', 'unsigned'),
    ' Warning: this AAB is unsigned; Play Console will reject it.',
  );
  assert.equal(signingWarning('apk', 'debug'), '');
  assert.equal(signingWarning('aab', 'release'), '');
});
