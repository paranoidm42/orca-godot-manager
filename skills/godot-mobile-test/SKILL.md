---
name: godot-mobile-test
description: Run phone tests for a Godot game through the Godot Builder Orca plugin (physical phones or emulators on the user's SSH servers, remote emulator pixel_api35, ADB tunnel, APK build/install/launch, screenshots, taps, logcat). Use when asked to test on the phone or emulator ("telefon testi", "test on device"), or to start or stop the remote AVD or tunnel.
---

# Godot Ops

Godot Builder (plugin key `paranoidm42.remote-ops` when installed from git, `local.remote-ops` as a dev plugin) controls the emulator and the build. `adb` drives the running game.

```powershell
$orca = 'orca'   # or the full path to orca.exe
$adb = 'adb'   # or the full path to adb.exe
& $orca plugin dev request local.remote-ops <method> --data '<json>' --timeout-ms 120000
```

## Plugin methods

| Method | `--data` | Does |
|---|---|---|
| `android.inspect` | `{}` | Devices, tunnel and AVD state; connects adb through the tunnel |
| `android.avd` | `{"action":"start"}` or `"stop"` | Remote emulator |
| `android.tunnel` | `{"action":"start"}`, `"stop"`, `"restart"` | ADB tunnel |
| `android.testSsh` | `{}` | SSH and emulator binary check |
| `android.build` / `android.buildAab` | `{}` or `{"versionName":"1.0","versionCode":"12"}` | Start a debug APK / release AAB export; returns at once. A version is written into the export preset |
| `android.job` | `{}` | Build progress. Poll until `job.running` is false (this also keeps the plugin worker alive), then check `job.ok` |
| `android.install` | `{"serial":"emulator-5554"}` | Install that APK |
| `android.package` | `{"action":"launch","serial":"…"}`, `"stop"`, `"uninstall"` | Control the installed game |
| `android.screencap` | `{"serial":"…"}` | Save a screenshot to the user's Downloads; the message holds the path |
| `game.projects` / `game.selectProject` | `{}` / `{"path":"…"}` | Pick the active project |
| `hosts.list` | `{}` | Saved device servers and connected devices |
| `hosts.add` / `hosts.remove` | `{"target":"user@host"}` | Manage servers |
| `hosts.scan` | `{"target":"user@host"}` | Devices attached to adb on that server |
| `hosts.connect` / `hosts.disconnect` | `{"target":"user@host","serial":"…"}` | Make a device local (`localSerial`, e.g. `127.0.0.1:16000`) or release it |

Check `ok` and `message` in every result. `uninstall` deletes the game's save data: only run it when asked.

A connected device can drop out of `adb devices` when the local adb server restarts (a Godot export does this). Run `android.inspect` to re-attach it; do not `adb kill-server`.

## Which device

If the user names a device (model, serial or server), use exactly that one; never fall back to another device:

1. `hosts.list`, then `hosts.scan` each server (or the one named). Match on `model` or `serial`.
2. If it has no `localSerial`, `hosts.connect`. Use the returned `localSerial` as `<serial>` everywhere below. If the message asks to approve a prompt on the phone, tell the user and wait.
3. When finished, `hosts.disconnect` only a device you connected. This returns a phone to USB mode.

If it is not found, or several match, say what you found and ask. With no device named, use the emulator as below.

## Phone test

1. `android.inspect`. Note what was already running.
2. Emulator only: if `remoteAvd` is null, `android.avd` start. If `tunnelRunning` is false, `android.tunnel` start.
3. Repeat `android.inspect` until `connected` is true. Use one `serial` with state `device` (the same emulator can be listed twice). Wait for boot:
   `& $adb -s <serial> shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'`
4. `android.build` (skip if the code did not change), `android.install`, `android.package` launch.
5. Drive and observe. Use these commands directly; do not write your own adb wrapper script.
   - Screenshot (one command, nothing left on the device): `& $adb -s <serial> exec-out screencap -p > <scratchpad>\shot.png`, then look at the file. Needs PowerShell 7.4+ or Git Bash; Windows PowerShell 5.1 corrupts the PNG. `android.screencap` `{"serial":"…"}` is for a screenshot the user wants to keep: it saves to their Downloads folder.
   - Input: `shell input tap X Y`, `shell input swipe X1 Y1 X2 Y2 MS`, `shell input keyevent BACK` (coordinates are screenshot pixels).
   - Logs: `logcat -c` before the test, `logcat -d -s godot:V` after. Report errors and FPS lines.
6. Do "Clean up" below, on success, failure or giving up. Then stop only what you started (`android.avd` stop, `android.tunnel` stop), unless the user wants it left running.

## Clean up

Never leave the apps you opened running: the game, Play Store, a browser, Settings, anything launched with `am start`, `monkey`, a tap or `android.package` launch.

- Before opening an app, check whether it already runs (`& $adb -s <serial> shell pidof <package>`) and keep a list of the ones you started.
- Before the closing reply (and before `hosts.disconnect`), close each of them: `android.package` `{"action":"stop",…}` for the game, `& $adb -s <serial> shell am force-stop <package>` for the rest. Then `shell input keyevent HOME` and delete any files you put in `/sdcard`.
- Ask the user first, naming the app and why, if closing could lose or interrupt something:
  - it was already running before you opened it, or you did not open it;
  - a sign-in, account, consent, payment or purchase screen is in progress;
  - the user still has to do something on it, or asked to see or try it;
  - a download, install, update or upload is running;
  - it holds unsaved input or game progress that stopping would discard.
- No answer means leave it open and say so.
- In the closing reply, say what you closed and what is still open.

The emulator has no window (`-no-window`); screenshots are the way to see it. `scrcpy` gives a live view if it is installed.
