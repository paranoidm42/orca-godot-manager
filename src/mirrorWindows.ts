export function windowsProjectCheck(remotePath: string): string {
  // base64 lets cmd and PowerShell default shells, and non-ASCII folder names, pass it through unchanged
  const quotedPath = "'" + remotePath.replace(/['\u2018\u2019\u201A\u201B]/g, (c) => c + c) + "'";
  const script =
    "$p=" + quotedPath + "; if ($p.StartsWith('~/')) { $p = Join-Path $env:USERPROFILE $p.Substring(2) }; if (Test-Path -LiteralPath (Join-Path $p 'project.godot')) { exit 0 } else { exit 1 }";
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return "powershell -NoProfile -NonInteractive -EncodedCommand " + encoded;
}
