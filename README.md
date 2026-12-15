# Godot Builder

Godot Builder is an Orca right-sidebar panel for local Godot development, with optional Web and Android build controls. It is **zero-config**: it discovers your tools and project settings and only asks for values it cannot find. The Godot view works without ADB, SSH or a device.

## Install

```
orca plugin install paranoidm42/orca-godot-manager
```

The plugin is a `trusted-worker`: it runs its own Node.js code with your user account's access to the machine, so Orca asks you to approve it. Read the code first.

## Requirements

- Orca 1.4.247 or newer.
- Godot 4 for the project you work on. Web and Android builds need the matching export templates and an export preset.
- Android (optional): Android platform-tools (`adb`), the Android SDK and JDK that Godot's Android export needs, and optionally `scrcpy`.
- Device servers and the remote emulator (optional): a **Linux** server reachable with OpenSSH **key** login (no password prompts, host already in `known_hosts`), with `bash` and `adb` on `PATH` or in `~/Android/Sdk/platform-tools`. The emulator also needs KVM and an existing AVD.

**Platforms:** developed and used on Windows. macOS and Linux paths exist in the code but have not been tried; reports are welcome. On Linux, "copy output" needs `wl-copy` or `xclip`.

## Server projects (optional)

Keep the project on a server (where your agents and git live) and still open, play and build it on this computer. The **Server folder** card on the Godot tab mirrors a server folder into a local folder (default `~/GodotMirrors/<name>`). By default the copy is **one-way**: server changes arrive, local changes are overwritten and never reach the server. Choose **two-way** when adding if you also edit here. Local projects work as before; nothing changes unless you add a mirror.

1. Install [Mutagen](https://github.com/mutagen-io/mutagen/releases) on **this** computer only: put `mutagen` and `mutagen-agents.tar.gz` on `PATH` or in `~/.godot-builder/mutagen`. The server needs nothing extra beyond SSH key login.
2. Enter `user@server` (and a port or key file if the server needs one; the plugin saves them as a `gb-…` entry in `~/.ssh/config`) and press **Connect**. Then browse the server's folders (Godot projects are marked), choose the local folder with the folder dialog, and press **Mirror**.
3. Press **Open** and use the other cards as usual. Switching the branch of a server project changes the server's folder, so the card asks first. **Pause** and **Remove** never delete local files.

- `.git`, `.godot/`, `build/`, `android/build/` and `.game-ops-backups/` are not synced: git stays on the server and each side imports for itself. Signing credentials live in `.godot/`, so set them once in the mirror before a release build.
- **Exclude** more files with comma-separated patterns (`*.psd, assets/raw/, .claude/worktrees/`) when adding, or later with the ⊘ button on the mirror. Files already copied are not deleted; excluding files the game loads breaks it.
- **Windows as the server:** set PowerShell as its SSH default shell (with `cmd.exe` Mutagen cannot connect on non-English Windows): as administrator, `New-ItemProperty -Path HKLM:\SOFTWARE\OpenSSH -Name DefaultShell -Value "C:\Program Files\PowerShell\7\pwsh.exe" -Force`. The plugin copies the Mutagen agent there itself.
- In two-way mode, a file changed on both sides is reported as a conflict and neither copy is overwritten.
- Do not put a mirror inside OneDrive, Dropbox or a similar synced folder.

## Settings (three cards)

1. **Global Tools** - Godot, ADB and scrcpy executables. **Auto-Detect Tools** scans `PATH`, the Android SDK (`ANDROID_HOME`, `ANDROID_SDK_ROOT`, standard SDK folders) and standard Godot/scrcpy install folders. A path you type is never overwritten (`default < auto-detect < your setting`).
2. **Project Settings** - read from the selected project: app name and `user://` folder from `project.godot`; Android package (`package/unique_name`), Android preset, Web preset and Web output folder from `export_presets.cfg`. Leave a field empty to use the auto value; a value you type is saved to `.godot-builder.json` in the project (`default < legacy global setting < auto-discovery < .godot-builder.json`). Optional **Custom Web build command** replaces the built-in Web export.
3. **Remote SSH AVD** - off by default. When off, the Remote card and *Test SSH Connection* are hidden and the Android checklist counts only local requirements (Godot, export preset, package, ADB, device). When on, set the SSH target (`user@192.168.1.10`), AVD name (`pixel_api35`) and the emulator path on the remote host. Users who already had an SSH target configured keep the feature on after upgrading.

## Godot

Choose the project folder on the **Project** card (folder dialog, typed path or a recent folder); it stays until you change it, whatever chat or Orca workspace is focused. In a git repository (local or mirrored) the card lists branches and worktrees: picking a branch runs `git switch` without force, picking a server worktree mirrors it. For a project on a server, use the **Server folder** card below it. GLES3/Vulkan Play, Editor and Import are separate actions; only processes Godot Builder started are stopped.

**Fresh Run / Snapshots** work on the real `user://` folder (`%APPDATA%\Godot\app_userdata\<name>`, `~/Library/Application Support/Godot/app_userdata/<name>`, `~/.local/share/godot/app_userdata/<name>`, or the custom user dir from `project.godot`). Fresh Run lists the actual files (size, modified time) so you tick what to delete; the files are snapshotted first and put back if the game fails to launch. Named snapshots (for example "Before Boss") live in `<project>/.game-ops-backups/snapshots`. *Restore* overwrites only the files in the snapshot; *Full Restore* also removes files created after it. A safety snapshot is taken before every restore or Fresh Run. `logs/`, `shader_cache/`, `vulkan/` and `.godot/` are never listed, copied or deleted; restore and Fresh Run are blocked while a Godot process for the project runs; every path is checked to stay inside `user://` (no traversal, no symlink escapes). Tests redirect the user data folder with `GAME_OPS_APPDATA_OVERRIDE`.

**Tests** - gdUnit4 (`addons/gdUnit4`) and GUT (`addons/gut`) are detected; the suite list is built from the real `tests/` (or `test/`) folders. Without a runner the card says "No test runner detected". Output is summarized as passed, errors, failures and orphans. Console output is rate-limited, and `PERF fps=...` lines feed a bounded FPS series with a chart and per-run history. Godot opens in its own window; Orca panels cannot embed it.

## Web

Build Web runs `godot --headless --import`, then `godot --headless --export-release "<Web preset>" <output>/index.html`. The output folder is one setting (default `build/web`). With a **Custom Web build command** (for example `bash tools/web_build.sh`) that command runs instead, in the project folder, with `GODOT`, `WEB_OUTPUT_DIR` and `WEB_PRESET` set; on Windows a leading `bash`/`sh` is run with Git Bash directly. Builds run in the background with a progress timer. Serve locally starts a static server on `127.0.0.1` only (port 8060 or the next free one) with the wasm MIME type and COOP/COEP headers, no directory listing and path-traversal protection.

## Android

Default workflow is local USB/ADB. Build APK/AAB through the project's Android preset (saved under `build/`), install only the APK, launch/stop/uninstall the package, scrcpy, screenshot, keep-awake and Godot/GLES3 logcat. With Remote SSH AVD on, start/stop the remote emulator and the ADB tunnel through your OpenSSH setup (batch mode); only the tunnel process Godot Builder started is stopped. The tunnel and the remote emulator keep running when the plugin worker or Orca exits, until you press Stop. No SSH credentials are read or stored.

**File drop box**: drag files onto the box in *Device tools* to copy them to the phone's `Download` folder. APKs are copied too, never installed. Large files go through Orca's message limit slowly, so the worker first looks for the same file (name, size, modified time) in the project, `~/Downloads` and your home folder and, after comparing its first bytes, pushes it straight from disk. Screenshots are saved to `~/Downloads`.

**Device servers**: add any number of `user@host` machines in Settings, then on the Android tab scan the devices attached to their `adb`, and connect one so it appears in the local `adb` as `127.0.0.1:16000` and up. A USB phone is switched to network adb (`adb tcpip`) while connected, which also opens that port on the phone's Wi-Fi; **Disconnect** switches it back to USB.

## Develop and validate

```
npm install
orca plugin types .
npm run typecheck
npm test
orca plugin validate .
orca plugin dev load .
orca plugin dev reload .
```

Pure modules (`projectParser`, `exportPresetParser`, `toolDetector`, `configResolver`, `saveSnapshotManager`, `exportRunner`, `testRunner`, `remoteProvider`, `deviceProvider`) take narrow ports from `src/ports.ts` and have no direct `fs`/`os`/`child_process` access.

The visible plugin and panel title are **Godot Builder**; the stable plugin/panel id remains `remote-ops`.

## Agent skill

`skills/godot-mobile-test/SKILL.md` teaches Claude Code and other agents to run phone tests through this plugin. Copy it to `~/.claude/skills/godot-mobile-test/SKILL.md` (or your agent's skills folder). If the plugin is installed from git, use the key `paranoidm42.remote-ops` in its commands instead of `local.remote-ops`.

## License

MIT, see [LICENSE](LICENSE).
