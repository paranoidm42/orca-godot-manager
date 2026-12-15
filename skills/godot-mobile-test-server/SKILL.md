---
name: godot-mobile-test-server
description: Test a Godot game on Android phones or emulators attached to THIS machine's adb (the server you are working on): build the APK, install, launch, screenshot, tap, swipe, read logcat. Use when asked to test on the phone/device/emulator while working on a remote server where the game folder lives.
---

# Godot mobile test (server side)

You are running on the machine that has the game folder and the phones. Everything below runs here with plain `adb`; the Godot Builder panel on the user's PC is not involved.

## Rules (shared adb server)

- Other people may use the same adb server and forwards. Never run `adb kill-server`, `adb start-server`, `adb usb`, `adb tcpip` or `adb forward --remove-all`, and do not remove forwards you did not create.
- Always target one device with `-s <serial>`. If several are attached, use the one the user named; otherwise ask.
- Do not change device settings the user did not ask for (rotation tests are fine, restore them after).

## Steps

1. Find adb and devices: `command -v adb || ls ~/Android/Sdk/platform-tools/adb`, then `adb devices -l`. Only `device` state is usable; `offline` or `unauthorized` means the phone needs attention, report it.
2. Wake the screen: `adb -s S shell input keyevent 224` (and `wm dismiss-keyguard` on Android 8+ if locked).
3. Read the package name and preset: in `export_presets.cfg` use the Android preset (`name=`) and `package/unique_name=`. If the package name is missing, tell the user instead of guessing.
4. Build (only if the user wants a fresh build): `godot --headless --path . --export-debug "<preset name>" build/android/game.apk`. Run `godot --headless --path . --import` first on a fresh clone. Export templates and the Android SDK/JDK paths must be set in Godot's editor settings; report the exact error if the export fails.
5. Install and launch: `adb -s S install -r build/android/game.apk`, then `adb -s S shell monkey -p <package> -c android.intent.category.LAUNCHER 1`.
6. Look at the screen: `adb -s S exec-out screencap -p > /tmp/screen.png` and open the image. Get the size with `adb -s S shell wm size` before computing tap coordinates.
7. Interact: `adb -s S shell input tap X Y`, `input swipe X1 Y1 X2 Y2 300`, `input keyevent 4` (back), `3` (home), `187` (recents).
8. Logs: `adb -s S logcat -c` before the action, then `adb -s S logcat -d -s godot:V *:E | tail -100`. Look for script errors and crashes (`FATAL EXCEPTION`).
9. Clean up: `adb -s S shell am force-stop <package>`; remove temporary files such as `/tmp/screen.png`.

## Reporting

Say which device and build you used, what you saw on screen, any errors from logcat, and what you could not check. Keep screenshots out of the report unless the user asks.
