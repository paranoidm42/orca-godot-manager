(function () {
  'use strict'

  let viewRoot = null

  function mount(root) {
    viewRoot = root
    root.innerHTML = `
      <div class="gb-stack">
        <div class="gb-card">
          <div class="gb-card-head">
            <div class="gb-card-title"><span data-role="dot" class="gb-dot gb-dot-off"></span><span>Android device</span></div>
            <span data-role="status" class="gb-badge gb-badge-info">Checking</span>
          </div>
          <div data-role="explain" class="gb-small gb-muted" hidden></div>
          <div class="gb-row">
            <select class="gb-select gb-grow" data-role="device" aria-label="Android device"></select>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="refresh">${GB.icon('refresh')}<span>Refresh Devices</span></button>
          </div>
          <div data-role="devices"></div>
        </div>
        <div data-role="live"></div>
        <div class="gb-card">
          <div class="gb-card-head">
            <div class="gb-card-title">Device tools</div>
          </div>
          <div class="gb-row gb-wrap">
            <button type="button" class="gb-btn gb-btn-primary gb-btn-sm" data-action="scrcpy">${GB.icon('eye')}<span>scrcpy</span></button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="screencap">${GB.icon('camera')}<span>Screenshot</span></button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="keep-awake"><span data-role="awake-label">Keep Awake</span></button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="logcat">${GB.icon('terminal')}<span data-role="logcat-label">Godot / GLES3 logcat</span></button>
          </div>
          <div class="gb-row gb-wrap" data-role="device-keys">
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="home">Home</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="back">Back</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="recents">Recents</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="menu">Menu</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="rotate">Rotate</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="auto-rotate">Auto-rotate</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="power">Power</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="volume-up">Vol +</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="volume-down">Vol −</button>
          </div>
          <div data-role="tool-hints"></div>
          <div data-role="drop"></div>
        </div>

        <div data-role="hosts"></div>

        <div class="gb-card">
          <div class="gb-card-head">
            <div class="gb-card-title">${GB.icon('box')}<span>Build &amp; Deploy</span></div>
          </div>
          <div class="gb-card-sub">Godot exports APKs and AABs locally through the Android export preset of the project. Install APK only; AABs are not installable with adb install.</div>
          <div data-role="progress"></div>
          <div class="gb-grid-2">
            <label class="gb-field">
              <span class="gb-field-label">Version name</span>
              <input class="gb-input gb-mono" data-role="ver-name" placeholder="0.9.5" />
            </label>
            <label class="gb-field">
              <span class="gb-field-label">Version code</span>
              <input class="gb-input gb-mono" data-role="ver-code" inputmode="numeric" />
            </label>
          </div>
          <div class="gb-field-help">Written into the export preset before building. Google Play needs a higher code for every upload.</div>
          <div class="gb-action-grid">
            <button type="button" class="gb-btn gb-btn-primary" data-action="build">${GB.icon('box')}<span>Build APK</span></button>
            <button type="button" class="gb-btn gb-btn-warning" data-action="build-aab">${GB.icon('box')}<span>Build AAB</span></button>
            <button type="button" class="gb-btn gb-btn-success" data-action="install">${GB.icon('download')}<span>Install APK</span></button>
            <button type="button" class="gb-btn gb-btn-primary" data-action="launch">${GB.icon('rocket')}<span>Launch</span></button>
            <button type="button" class="gb-btn gb-btn-danger" data-action="force-stop">${GB.icon('stop')}<span>Force Stop</span></button>
            <button type="button" class="gb-btn gb-btn-danger" data-action="uninstall">${GB.icon('trash')}<span>Uninstall</span></button>
          </div>
          <div data-role="build-hints"></div>
        </div>

        <div class="gb-card" data-role="remote-card">
          <div class="gb-card-head">
            <div class="gb-card-title">Remote AVD &amp; ADB tunnel</div>
            <span data-role="tunnel" class="gb-badge gb-badge-neutral">Tunnel stopped</span>
          </div>
          <div class="gb-callout gb-callout-warning" data-role="tunnel-warn" hidden>No ADB tunnel: the remote AVD will not appear as a device until you press Start tunnel. USB devices do not need it.</div>
          <div data-role="avd-status" class="gb-small gb-muted"></div>
          <div class="gb-grid-2">
            <button type="button" class="gb-btn gb-btn-success gb-btn-sm" data-action="avd-start">${GB.icon('play')}<span>Start remote AVD</span></button>
            <button type="button" class="gb-btn gb-btn-danger gb-btn-sm" data-action="avd-stop">${GB.icon('stop')}<span>Stop remote AVD</span></button>
            <button type="button" class="gb-btn gb-btn-primary gb-btn-sm" data-action="tunnel-start">${GB.icon('link')}<span>Start tunnel</span></button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="tunnel-stop">${GB.icon('stop')}<span>Stop tunnel</span></button>
          </div>
          <div data-role="avd-hints"></div>
        </div>

        <div data-role="procs"></div>
      </div>
    `

    GB.hostsCard.mount(GB.q(root, '[data-role="hosts"]'))
    GB.liveView.mount(GB.q(root, '[data-role="live"]'))
    GB.dropZone.mount(GB.q(root, '[data-role="drop"]'))

    root.addEventListener('click', (event) => {
      const el = event.target instanceof Element ? event.target.closest('[data-action]') : null
      if (!el || !root.contains(el)) return
      const action = el.getAttribute('data-action')
      if (!action) return

      if (action === 'refresh') {
        GB.actions.refreshAndroid()
        return
      }

      if (action === 'build') {
        const version = GB.state.androidVersion || {}
        GB.actions.androidAction('build', () => GB.rpc('android.build', {
          versionName: version.name == null ? '' : version.name,
          versionCode: version.code == null ? '' : version.code
        }, 30000))
        return
      }

      if (action === 'build-aab') {
        const version = GB.state.androidVersion || {}
        GB.actions.androidAction('buildAab', () => GB.rpc('android.buildAab', {
          versionName: version.name == null ? '' : version.name,
          versionCode: version.code == null ? '' : version.code
        }, 30000))
        return
      }

      if (action === 'install') {
        const serial = GB.state.androidSerial
        GB.actions.androidAction('install', () => GB.rpc('android.install', { serial }, 120000))
        return
      }

      if (action === 'launch') {
        const serial = GB.state.androidSerial
        GB.actions.androidAction('launch', () => GB.rpc('android.package', { action: 'launch', serial }))
        return
      }

      if (action === 'force-stop') {
        const serial = GB.state.androidSerial
        GB.actions.androidAction('stop', () => GB.rpc('android.package', { action: 'stop', serial }))
        return
      }

      if (action === 'uninstall') {
        const serial = GB.state.androidSerial
        GB.actions.androidAction('uninstall', () => GB.rpc('android.package', { action: 'uninstall', serial }))
        return
      }

      if (action === 'scrcpy') {
        const serial = GB.state.androidSerial
        GB.actions.androidAction('scrcpy', () => GB.rpc('android.scrcpy', { serial }))
        return
      }

      if (action === 'key') {
        const serial = GB.state.androidSerial
        const key = el.getAttribute('data-key')
        GB.actions.androidAction('key', () => GB.rpc('android.key', { key, serial }))
        return
      }

      if (action === 'screencap') {
        const serial = GB.state.androidSerial
        GB.actions.androidAction('screencap', () => GB.rpc('android.screencap', { serial }))
        return
      }

      if (action === 'keep-awake') {
        const serial = GB.state.androidSerial
        const enabled = !GB.state.keepAwake
        GB.actions.androidAction('keepAwake', () => GB.rpc('android.keepAwake', { enabled, serial }))
        return
      }

      if (action === 'logcat') {
        const serial = GB.state.androidSerial
        const logcatRunning = GB.state.processes.some((process) =>
          process.status === 'running' && process.id === `android-godot-gles3-logcat-${serial}`
        )
        GB.actions.androidAction('logcat', () => GB.rpc('android.logcat', { enabled: !logcatRunning, serial }))
        return
      }

      if (action === 'avd-start') {
        GB.actions.androidAction('avd', () => GB.rpc('android.avd', { action: 'start' }))
        return
      }

      if (action === 'avd-stop') {
        GB.actions.androidAction('avd', () => GB.rpc('android.avd', { action: 'stop' }))
        return
      }

      if (action === 'tunnel-start') {
        GB.actions.androidAction('tunnel', () => GB.rpc('android.tunnel', { action: 'start' }))
        return
      }

      if (action === 'tunnel-stop') {
        GB.actions.androidAction('tunnel', () => GB.rpc('android.tunnel', { action: 'stop' }))
        return
      }

      if (action === 'stop') {
        const id = el.getAttribute('data-id')
        if (id) GB.actions.stopProcess(id)
      }
    })

    root.addEventListener('change', (event) => {
      const select = event.target instanceof Element ? event.target.closest('[data-role="device"]') : null
      if (!select || !root.contains(select)) return
      const value = select.value
      GB.set({ androidSerial: value })
      GB.actions.refreshAndroid(value)
    })

    root.addEventListener('input', (event) => {
      const input = event.target instanceof Element ? event.target.closest('[data-role="ver-name"], [data-role="ver-code"]') : null
      if (!input || !root.contains(input)) return
      const nameInput = GB.q(root, '[data-role="ver-name"]')
      const codeInput = GB.q(root, '[data-role="ver-code"]')
      GB.set({
        androidVersion: {
          name: nameInput ? nameInput.value : '',
          code: codeInput ? codeInput.value : ''
        }
      })
    })
  }

  function update(state) {
    const root = viewRoot
    if (!root) return

    const settings = state.settings || {}
    const remoteOn = Boolean(settings.remoteEnabled)
    const android = state.android || null
    const devices = android?.devices || []
    const connected = Boolean(android?.connected)
    const loading = Boolean(state.androidLoading)
    const busy = Boolean(state.busy)
    const serial = state.androidSerial || ''
    const androidVersion = state.androidVersion || null
    GB.setValue(GB.q(root, '[data-role="ver-name"]'), androidVersion?.name == null ? '' : androidVersion.name)
    GB.setValue(GB.q(root, '[data-role="ver-code"]'), androidVersion?.code == null ? '' : androidVersion.code)
    const gates = GBLogic.actionGates(
      settings,
      android,
      serial,
      Boolean(state.project && state.project.projectFileExists)
    )
    const logcatRunning = state.processes.some((process) =>
      process.status === 'running' && process.id === `android-godot-gles3-logcat-${serial}`
    )

    const disableAction = (action, disabled) => {
      GB.setDisabled(GB.q(root, `[data-action="${action}"]`), disabled)
    }

    GB.show(GB.q(root, '[data-role="remote-card"]'), remoteOn)
    GB.show(
      GB.q(root, '[data-role="tunnel-warn"]'),
      remoteOn && Boolean(android) && !android.tunnelRunning
    )

    const dot = GB.q(root, '[data-role="dot"]')
    GB.setClass(dot, 'gb-dot-busy', loading)
    GB.setClass(dot, 'gb-dot-ok', !loading && connected)
    GB.setClass(dot, 'gb-dot-off', !loading && !connected)

    const status = GB.q(root, '[data-role="status"]')
    GB.setText(status, loading ? 'Checking' : connected ? 'Connected' : 'Disconnected')
    GB.setClass(status, 'gb-badge-info', loading)
    GB.setClass(status, 'gb-badge-ok', !loading && connected)
    GB.setClass(status, 'gb-badge-danger', !loading && !connected)

    const explain = GB.q(root, '[data-role="explain"]')
    let explainText = ''
    if (loading) explainText = 'Checking local and tunnel devices…'
    else if (!connected) explainText = devices.length > 0
      ? 'ADB devices detected, but none are online or authorized.'
      : remoteOn
        ? 'No ADB device connected.'
        : 'No ADB device connected. Connect a device by USB (enable USB debugging) or start an emulator.'
    GB.setText(explain, explainText)
    GB.show(explain, Boolean(explainText))

    const onlineDevices = devices.filter((device) => device.state === 'device')
    const deviceOptions = onlineDevices.length > 0
      ? onlineDevices.map((device) => ({
        value: device.serial,
        label: device.model ? `${device.model} · ${device.serial}` : device.serial
      }))
      : [{ value: '', label: 'No available devices' }]
    const deviceSelect = GB.q(root, '[data-role="device"]')
    GB.setOptions(deviceSelect, deviceOptions, serial)
    GB.setDisabled(deviceSelect, !connected || busy)
    GB.setDisabled(GB.q(root, '[data-action="refresh"]'), loading || busy)

    const devicesHtml = devices.map((device) => {
      const detail = device.model ? `${device.model} · ${device.state}` : device.state
      return `<div class="gb-kv"><span class="gb-kv-key gb-mono">${GB.esc(device.serial)}</span><span class="gb-kv-val">${GB.esc(detail)}</span></div>`
    }).join('')
    GB.setHtml(GB.q(root, '[data-role="devices"]'), devicesHtml)

    const progress = state.androidProgress
    let progressHtml = ''
    if (progress) {
      const operation = progress.operation === 'apk-build'
        ? 'APK build'
        : progress.operation === 'aab-export'
          ? 'AAB export'
          : 'APK deploy'
      const progressStatus = progress.status === 'running' ? 'in progress' : progress.status
      const tone = progress.status === 'failed'
        ? 'gb-callout-danger'
        : progress.status === 'succeeded'
          ? 'gb-callout-success'
          : 'gb-callout-neutral'
      progressHtml = `<div class="gb-callout ${tone}"><div class="gb-callout-body">${GB.esc(`${operation} · ${progressStatus} — ${progress.message}`)}</div></div>`
    }
    GB.setHtml(GB.q(root, '[data-role="progress"]'), progressHtml)

    disableAction('build', busy || Boolean(state.androidJob?.running) || gates.build !== null)
    disableAction('build-aab', busy || Boolean(state.androidJob?.running) || gates.build !== null)
    disableAction('install', busy || gates.device !== null)
    disableAction('launch', busy || gates.packageAction !== null)
    disableAction('force-stop', busy || gates.packageAction !== null)
    disableAction('uninstall', busy || gates.packageAction !== null)

    const buildHints = GBLogic.gateHints([
      ['Build APK/AAB', gates.build],
      ['Install APK', gates.device],
      ['Launch/Stop/Uninstall', gates.packageAction]
    ]).map((line) => `<div class="gb-hint">${GB.esc(line)}</div>`).join('')
    GB.setHtml(GB.q(root, '[data-role="build-hints"]'), buildHints)

    disableAction('scrcpy', busy || gates.scrcpy !== null)
    disableAction('screencap', busy || gates.device !== null)
    root.querySelectorAll('[data-action="key"]').forEach((b) => GB.setDisabled(b, busy || gates.device !== null))
    disableAction('keep-awake', busy || gates.device !== null)
    disableAction('logcat', busy || gates.device !== null)

    GB.setText(GB.q(root, '[data-role="awake-label"]'), state.keepAwake ? 'Restore screen timeout' : 'Keep Awake')
    GB.setText(GB.q(root, '[data-role="logcat-label"]'), logcatRunning ? 'Stop Godot / GLES3 logcat' : 'Godot / GLES3 logcat')

    const toolHints = GBLogic.gateHints([
      ['scrcpy', gates.scrcpy],
      ['Screenshot/Keep Awake/logcat', gates.device]
    ]).map((line) => `<div class="gb-hint">${GB.esc(line)}</div>`).join('')
    GB.setHtml(GB.q(root, '[data-role="tool-hints"]'), toolHints)

    const tunnelRunning = Boolean(android?.tunnelRunning)
    const tunnelOwned = Boolean(android?.tunnelOwned)
    const tunnel = GB.q(root, '[data-role="tunnel"]')
    GB.setText(
      tunnel,
      tunnelRunning && tunnelOwned
        ? 'Tunnel active'
        : tunnelRunning && !tunnelOwned
          ? 'External tunnel'
          : 'Tunnel stopped'
    )
    GB.setClass(tunnel, 'gb-badge-ok', tunnelRunning && tunnelOwned)
    GB.setClass(tunnel, 'gb-badge-warn', tunnelRunning && !tunnelOwned)
    GB.setClass(tunnel, 'gb-badge-neutral', !tunnelRunning)

    const avdStatusText = !android?.remoteConfigured
      ? 'Set Remote SSH target in Settings > Remote SSH AVD to control a remote AVD or tunnel.'
      : android?.remoteAvd
        ? `Remote AVD running: ${android.remoteAvd}`
        : 'Remote AVD stopped.'
    GB.setText(GB.q(root, '[data-role="avd-status"]'), avdStatusText)

    disableAction('avd-start', busy || gates.avdStart !== null)
    disableAction('avd-stop', busy || gates.avdStop !== null)
    disableAction('tunnel-start', busy || gates.tunnelStart !== null)
    disableAction('tunnel-stop', busy || gates.tunnelStop !== null)

    const avdHints = GBLogic.gateHints([
      ['Start AVD', gates.avdStart],
      ['Stop AVD', gates.avdStop],
      ['Start tunnel', gates.tunnelStart],
      ['Stop tunnel', gates.tunnelStop]
    ]).map((line) => `<div class="gb-hint">${GB.esc(line)}</div>`).join('')
    GB.setHtml(GB.q(root, '[data-role="avd-hints"]'), avdHints)

    const processRows = state.processes
      .filter((process) => process.status === 'running' && process.id.startsWith('android-'))
      .map((process) => `<div class="gb-proc"><span class="gb-dot gb-dot-ok"></span><span class="gb-proc-label">${GB.esc(`${process.label} · running`)}</span><button type="button" class="gb-btn gb-btn-danger gb-btn-sm" data-action="stop" data-id="${GB.esc(process.id)}">${GB.icon('stop')}<span>Stop</span></button></div>`)
      .join('')
    const procsHtml = processRows
      ? `<div class="gb-card"><div class="gb-card-head"><div class="gb-card-title">Running</div></div><div class="gb-proc-list">${processRows}</div></div>`
      : ''
    GB.setHtml(GB.q(root, '[data-role="procs"]'), procsHtml)
  }

  GB.registerView('android', { mount, update })
})();
