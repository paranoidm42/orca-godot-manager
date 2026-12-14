export interface PresetInfo {
  packageName: string;
  versionCode: string;
  versionName: string;
}

export function parsePresetInfo(cfg: string, presetName: string): PresetInfo | null {
  let currentPreset: number | null = null;
  let currentOptions: number | null = null;

  const presetNames = new Map<number, string>();
  const optionsByIndex = new Map<number, PresetInfo>();

  const stripQuotes = (value: string): string => {
    const trimmed = value.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1);
    }
    return trimmed;
  };

  const getOptions = (index: number): PresetInfo => {
    let info = optionsByIndex.get(index);
    if (!info) {
      info = { packageName: '', versionCode: '', versionName: '' };
      optionsByIndex.set(index, info);
    }
    return info;
  };

  for (const rawLine of cfg.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;

    const presetMatch = /^\[preset\.(\d+)\]$/.exec(line);
    if (presetMatch) {
      currentPreset = Number(presetMatch[1]);
      currentOptions = null;
      continue;
    }

    const optionsMatch = /^\[preset\.(\d+)\.options\]$/.exec(line);
    if (optionsMatch) {
      currentOptions = Number(optionsMatch[1]);
      currentPreset = null;
      getOptions(currentOptions);
      continue;
    }

    if (line.startsWith('[')) {
      currentPreset = null;
      currentOptions = null;
      continue;
    }

    const equalsIndex = line.indexOf('=');
    if (equalsIndex === -1) continue;

    const key = line.slice(0, equalsIndex).trim();
    const value = stripQuotes(line.slice(equalsIndex + 1));

    if (currentPreset !== null) {
      if (key === 'name') {
        presetNames.set(currentPreset, value);
      }
      continue;
    }

    if (currentOptions !== null) {
      const info = getOptions(currentOptions);
      if (key === 'package/unique_name') {
        info.packageName = value;
      } else if (key === 'version/code') {
        info.versionCode = value;
      } else if (key === 'version/name') {
        info.versionName = value;
      }
    }
  }

  let matchingIndex: number | null = null;
  for (const [index, name] of presetNames) {
    if (name === presetName) {
      matchingIndex = index;
      break;
    }
  }

  if (matchingIndex === null) return null;

  const info = optionsByIndex.get(matchingIndex);
  if (!info) {
    return { packageName: '', versionCode: '', versionName: '' };
  }

  return {
    packageName: info.packageName,
    versionCode: info.versionCode,
    versionName: info.versionName,
  };
}

export type SignerKind = 'debug' | 'release' | 'unsigned' | 'unknown';

export function signerKind(jarsignerOutput: string): SignerKind {
  const lower = jarsignerOutput.toLowerCase();

  if (lower.includes('jar is unsigned')) {
    return 'unsigned';
  }
  if (jarsignerOutput.includes('CN=Android Debug')) {
    return 'debug';
  }
  if (jarsignerOutput.includes('jar verified')) {
    return 'release';
  }

  return 'unknown';
}

export function describeArtifact(
  sizeBytes: number,
  info: PresetInfo | null,
  signer: SignerKind,
): string {
  const KB = 1024;
  const MB = 1024 * 1024;

  let sizeText: string;
  if (sizeBytes < MB) {
    sizeText = `${(sizeBytes / KB).toFixed(1)} KB`;
  } else {
    sizeText = `${(sizeBytes / MB).toFixed(1)} MB`;
  }

  const packageText =
    info && info.packageName.length > 0 ? info.packageName : 'package unknown';

  const versionText =
    info && info.versionCode.length > 0
      ? `version code ${info.versionCode}`
      : 'version code unknown';

  let signerText: string;
  switch (signer) {
    case 'debug':
      signerText = 'debug-signed';
      break;
    case 'release':
      signerText = 'release-signed';
      break;
    case 'unsigned':
      signerText = 'UNSIGNED';
      break;
    case 'unknown':
      signerText = 'signature unknown';
      break;
  }

  return `${sizeText}, ${packageText}, ${versionText}, ${signerText}`;
}

export function signingWarning(
  artifact: 'apk' | 'aab',
  signer: SignerKind,
): string {
  if (artifact === 'aab' && signer === 'debug') {
    return ' Warning: this AAB is debug-signed; Play Console will reject it.';
  }

  if (artifact === 'aab' && signer === 'unsigned') {
    return ' Warning: this AAB is unsigned; Play Console will reject it.';
  }

  return '';
}
