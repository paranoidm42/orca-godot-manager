(function () {
  'use strict';

  let rootEl = null;

  const TOOL_KEYS = {
    godotExecutable: 'godot',
    adbPath: 'adb',
    scrcpyPath: 'scrcpy'
  };

  const PROJECT_KEYS = ['androidPackage', 'androidPreset', 'webPreset', 'webOutputDir', 'customWebBuildCmd'];

  const LABEL_FALLBACKS = {
    scrcpyPath: 'scrcpy executable',
    androidPackage: 'Android package',
    androidPreset: 'Android export preset',
    webPreset: 'Web export preset',
    webOutputDir: 'Web output directory',
    customWebBuildCmd: 'Custom web build command'
  };

  function settingLabel(key) {
    const item = (GB.SETTING_NAMES || []).find((entry) => entry.key === key);
    return item ? item.label : (LABEL_FALLBACKS[key] || key);
  }

  function settingHelp(key) {
    return (GBLogic.SETTING_HELP || {})[key] || '';
  }

  function fieldHtml(key, options) {
    const opts = options || {};
    const id = `gb-set-${key}`;
    const label = settingLabel(key);
    const help = settingHelp(key);
    const badge = opts.badge === false
      ? ''
      : `<span class="gb-badge" data-role="badge-${GB.esc(key)}"></span>`;
    const placeholder = opts.placeholder == null
      ? ''
      : ` placeholder="${GB.esc(opts.placeholder)}"`;
    const list = opts.list
      ? ` list="${GB.esc(opts.list)}"`
      : '';
    const path = opts.path === false
      ? ''
      : `<div class="gb-toolpath" data-role="path-${GB.esc(key)}"></div>`;
    const warn = opts.warn || '';
    return `<div class="gb-field"><div class="gb-fieldhead"><label class="gb-field-label" for="${GB.esc(id)}">${GB.esc(label)}</label>${badge}</div><input id="${GB.esc(id)}" class="gb-input gb-mono" data-key="${GB.esc(key)}" spellcheck="false" autocomplete="off"${placeholder}${list}>${path}<div class="gb-field-help">${GB.esc(help)}</div>${warn}</div>`;
  }

  function setBadge(node, label, className) {
    if (!node) return;
    GB.setText(node, label);
    node.className = 'gb-badge' + (className ? ' ' + className : '');
  }

  function autoPlaceholder(key, projectConfig) {
    const discovered = projectConfig && projectConfig.discovered ? projectConfig.discovered : {};
    const values = projectConfig && projectConfig.values ? projectConfig.values : {};
    const sources = projectConfig && projectConfig.sources ? projectConfig.sources : {};
    let value = '';

    if (Object.prototype.hasOwnProperty.call(discovered, key)) {
      value = discovered[key];
    } else if (sources[key] !== 'override') {
      value = values[key];
    }

    if (key === 'webOutputDir' && (value == null || value === '')) value = 'build/web';
    if (key === 'customWebBuildCmd' && (value == null || value === '')) value = 'optional, e.g. bash tools/web_build.sh';

    return value == null ? '' : String(value);
  }

  function mount(root) {
    rootEl = root;

    const targetWarn = '<div class="gb-field-warn" data-role="target-warn" hidden>Warning: no user in the target; use user@host.</div>';

    root.innerHTML = [
      '<div class="gb-card">',
      '<div class="gb-card-head">',
      '<div class="gb-card-title">' + GB.icon('wrench') + '<span>Global Tools</span></div>',
      '<button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="detect">' + GB.icon('search') + '<span>Auto-Detect Tools</span></button>',
      '</div>',
      '<div class="gb-card-sub">Godot, ADB and scrcpy are looked up on PATH and in standard install folders. A path you type here is never overwritten.</div>',
      fieldHtml('godotExecutable'),
      fieldHtml('adbPath'),
      fieldHtml('scrcpyPath'),
      fieldHtml('defaultProjectRoot', { badge: false, path: false }),
      '</div>',

      '<div class="gb-card">',
      '<div class="gb-card-head">',
      '<div class="gb-card-title">' + GB.icon('godot') + '<span>Project Settings</span></div>',
      '</div>',
      '<div class="gb-card-sub">Detected from project.godot and export_presets.cfg. Leave a field empty to use the auto value; a value you type is saved to .godot-builder.json in the project.</div>',
      '<div class="gb-callout gb-callout-warning" data-role="project-warning" hidden>Select a Godot project on the Godot tab to see its settings.</div>',
      '<div class="gb-kv" data-role="project-appname-row" hidden><span class="gb-kv-key">App name</span><span class="gb-kv-val" data-role="project-appname"></span></div>',
      fieldHtml('androidPackage'),
      fieldHtml('androidPreset', { list: 'gb-dl-android' }),
      fieldHtml('webPreset', { list: 'gb-dl-web' }),
      fieldHtml('webOutputDir'),
      fieldHtml('customWebBuildCmd'),
      '<datalist id="gb-dl-android"></datalist>',
      '<datalist id="gb-dl-web"></datalist>',
      '<div class="gb-callout gb-callout-danger" data-role="override-error" hidden></div>',
      '</div>',

      '<div class="gb-card">',
      '<div class="gb-card-head">',
      '<div class="gb-card-title">' + GB.icon('server') + '<span>Remote SSH AVD</span></div>',
      '</div>',
      '<label class="gb-switch"><input type="checkbox" class="gb-switch-input" data-role="remote-enabled"><span class="gb-switch-track"></span><span class="gb-switch-text">Enable Remote SSH AVD</span></label>',
      '<div class="gb-card-sub" data-role="remote-sub"></div>',
      '<div data-role="remote-fields" hidden>',
      fieldHtml('remoteDeviceTarget', { badge: false, path: false, placeholder: 'user@192.168.1.10', warn: targetWarn }),
      '<div class="gb-row"><input class="gb-input gb-mono" data-role="ssh-port" aria-label="SSH port" placeholder="Port (22)" inputmode="numeric" style="max-width:96px"><input class="gb-input gb-mono gb-grow" data-role="ssh-key" aria-label="SSH key file" placeholder="Key file (optional): ~/.ssh/id_ed25519"><button type="button" class="gb-btn gb-btn-sm gb-btn-primary" data-action="ssh-apply">Apply</button></div>',
      '<div class="gb-row"><input class="gb-input gb-mono gb-grow" data-role="ssh-jump" aria-label="SSH jump host" placeholder="Jump host (optional): user@bastion"></div>',
      '<div class="gb-small gb-muted">Port, key and jump host are saved to ~/.ssh/config as a gb-… entry, and the target above becomes that name.</div>',
      fieldHtml('remoteAvdName', { badge: false, path: false, placeholder: 'pixel_api35' }),
      fieldHtml('remoteEmulatorBinary', { badge: false, path: false, placeholder: '~/Android/Sdk/emulator/emulator' }),
      '</div>',
      '<div data-role="prereqs"></div>',
      '<div data-role="host-admin"></div>',
      '</div>',

      '<div class="gb-row gb-row-end">',
      '<button type="button" class="gb-btn gb-btn-primary" data-action="save">' + GB.icon('save') + '<span>Save Settings</span></button>',
      '</div>',

      '<div class="gb-card">',
      '<div class="gb-card-head">',
      '<div class="gb-card-title">Connection &amp; setup check</div>',
      '<div class="gb-card-actions gb-wrap">',
      '<span data-role="summary" class="gb-badge gb-badge-warn">0 need action</span>',
      '<button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="check">' + GB.icon('refresh') + '<span>Check</span></button>',
      '<button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="ssh" disabled>' + GB.icon('server') + '<span>Test SSH Connection</span></button>',
      '<button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="toggle-checklist">' + GB.icon('chevron') + '<span data-role="toggle-label">Hide</span></button>',
      '</div>',
      '</div>',
      '<div data-role="checklist"></div>',
      '</div>'
    ].join('');

    GB.prereqsCard.mount(rootEl.querySelector('[data-role="prereqs"]'));
    GB.hostsCard.mountAdmin(rootEl.querySelector('[data-role="host-admin"]'));

    root.addEventListener('input', (event) => {
      const input = event.target && event.target.closest ? event.target.closest('input[data-key]') : null;
      if (!input || !root.contains(input)) return;
      const key = input.getAttribute('data-key');
      if (!key) return;

      GB.set({ form: { ...(GB.state.form || {}), [key]: input.value } });
    });

    root.addEventListener('change', (event) => {
      const toggle = event.target && event.target.closest ? event.target.closest('[data-role="remote-enabled"]') : null;
      if (!toggle || !root.contains(toggle)) return;

      GB.set({ form: { ...(GB.state.form || {}), remoteEnabled: !!toggle.checked } });
    });

    root.addEventListener('click', (event) => {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target || !root.contains(target)) return;

      if (target.closest('[data-role="host-admin"] [data-action]')) return;

      const detect = target.closest('[data-action="detect"]');
      if (detect) {
        GB.actions.detectTools();
        return;
      }

      const check = target.closest('[data-action="check"]');
      if (check) {
        GB.actions.refreshAndroid();
        return;
      }

      const apply = target.closest('[data-action="ssh-apply"]');
      if (apply) {
        GB.actions.applySshOptions(rootEl.querySelector('[data-role="ssh-port"]').value, rootEl.querySelector('[data-role="ssh-key"]').value, rootEl.querySelector('[data-role="ssh-jump"]').value);
        return;
      }

      const ssh = target.closest('[data-action="ssh"]');
      if (ssh) {
        GB.actions.testSsh();
        return;
      }

      const toggleChecklist = target.closest('[data-action="toggle-checklist"]');
      if (toggleChecklist) {
        const currentRows = GBLogic.setupChecklist(GB.state.settings, GB.state.android, GB.state.sshTest);
        const currentNeedAction = currentRows.filter((row) => row.status === 'action').length;
        const currentOpen = GB.state.checklistOpen != null ? GB.state.checklistOpen : currentNeedAction > 0;
        GB.actions.setChecklistOpen(!currentOpen);
        return;
      }

      const save = target.closest('[data-action="save"]');
      if (save) {
        GB.actions.saveSettings();
      }
    });
  }

  function update(state) {
    if (!rootEl) return;

    const form = state.form || {};
    const tools = state.tools || null;
    const projectConfig = state.projectConfig || null;
    const hasProject = !!(projectConfig && projectConfig.hasProject);
    const busy = !!state.busy;

    rootEl.querySelectorAll('input[data-key]').forEach((input) => {
      const key = input.getAttribute('data-key');
      if (key) GB.setValue(input, form[key] == null ? '' : form[key]);
    });

    const remoteEnabled = !!form.remoteEnabled;
    const remoteToggle = rootEl.querySelector('[data-role="remote-enabled"]');
    GB.setChecked(remoteToggle, remoteEnabled);
    GB.show(rootEl.querySelector('[data-role="remote-fields"]'), remoteEnabled);
    GB.setText(
      rootEl.querySelector('[data-role="remote-sub"]'),
      remoteEnabled
        ? 'SSH credentials are not read or stored by Godot Builder (key login only).'
        : 'Off: Android uses local USB/ADB only. Turn on to run the emulator on another machine over SSH.'
    );

    const targetValue = String(form.remoteDeviceTarget == null ? '' : form.remoteDeviceTarget);
    GB.show(
      rootEl.querySelector('[data-role="target-warn"]'),
      Boolean(targetValue.trim() && !targetValue.includes('@'))
    );

    Object.keys(TOOL_KEYS).forEach((key) => {
      const tool = TOOL_KEYS[key];
      const info = tools && tools[tool] ? tools[tool] : null;
      const input = rootEl.querySelector(`input[data-key="${key}"]`);
      if (input) input.placeholder = (info && info.detected) || 'Not detected';

      let label = '';
      let className = '';
      if (info) {
        if (info.source === 'configured') {
          label = 'Manual';
          className = 'gb-badge-info';
        } else if (info.source === 'detected') {
          label = 'Auto';
          className = 'gb-badge-ok';
        } else {
          label = 'Not found';
          className = 'gb-badge-danger';
        }

        if (info.path && info.exists === false) {
          label = 'Missing';
          className = 'gb-badge-warn';
        }
      }

      setBadge(rootEl.querySelector(`[data-role="badge-${key}"]`), label, className);
      GB.setText(
        rootEl.querySelector(`[data-role="path-${key}"]`),
        info && info.path ? `Using: ${info.path}` : ''
      );
    });

    const values = projectConfig && projectConfig.values ? projectConfig.values : {};
    const sources = projectConfig && projectConfig.sources ? projectConfig.sources : {};

    PROJECT_KEYS.forEach((key) => {
      const input = rootEl.querySelector(`input[data-key="${key}"]`);
      if (input) {
        GB.setDisabled(input, !hasProject);
        input.placeholder = hasProject ? autoPlaceholder(key, projectConfig) : '';
      }

      let label = '';
      let className = '';
      if (hasProject) {
        if (sources[key] === 'override') {
          label = 'Override';
          className = 'gb-badge-info';
        } else if (sources[key] === 'auto') {
          label = 'Auto';
          className = 'gb-badge-ok';
        } else if (sources[key] === 'legacy') {
          label = 'Legacy';
          className = 'gb-badge-neutral';
        } else if (sources[key] === 'default') {
          label = 'Default';
          className = 'gb-badge-neutral';
        }
      }

      setBadge(rootEl.querySelector(`[data-role="badge-${key}"]`), label, className);

      const value = values[key] == null ? '' : String(values[key]);
      GB.setText(
        rootEl.querySelector(`[data-role="path-${key}"]`),
        hasProject && value ? `Using: ${value}` : ''
      );
    });

    GB.show(rootEl.querySelector('[data-role="project-warning"]'), !hasProject);
    GB.show(rootEl.querySelector('[data-role="project-appname-row"]'), hasProject);
    GB.setText(
      rootEl.querySelector('[data-role="project-appname"]'),
      hasProject ? (values.appName || 'unknown') : ''
    );

    const overrideError = projectConfig && projectConfig.overrideError
      ? String(projectConfig.overrideError)
      : '';
    const overrideErrorEl = rootEl.querySelector('[data-role="override-error"]');
    GB.setText(overrideErrorEl, overrideError);
    GB.show(overrideErrorEl, Boolean(overrideError));

    const presets = projectConfig && Array.isArray(projectConfig.presets) ? projectConfig.presets : [];
    const presetOptions = (platform) => presets
      .filter((preset) => preset && String(preset.platform).toLowerCase() === platform)
      .map((preset) => `<option value="${GB.esc(preset.name)}"></option>`)
      .join('');
    GB.setHtml(rootEl.querySelector('#gb-dl-android'), presetOptions('android'));
    GB.setHtml(rootEl.querySelector('#gb-dl-web'), presetOptions('web'));

    GB.setDisabled(rootEl.querySelector('[data-action="detect"]'), busy);
    GB.setDisabled(rootEl.querySelector('[data-action="save"]'), busy);

    updateChecklist(state);
  }

  function updateChecklist(state) {
    if (!rootEl) return;

    const settings = state.settings || {};
    const remoteOn = Boolean(settings.remoteEnabled);
    const remoteTarget = settings.remoteDeviceTarget || '';
    const busy = Boolean(state.busy);
    const rows = GBLogic.setupChecklist(state.settings || {}, state.android || null, state.sshTest);
    const needAction = rows.filter((row) => row.status === 'action').length;
    const okCount = rows.filter((row) => row.status === 'ok').length;
    const checklistOpen = state.checklistOpen != null ? state.checklistOpen : needAction > 0;

    const summary = rootEl.querySelector('[data-role="summary"]');
    GB.setText(summary, needAction ? `${needAction} need action` : `${okCount} of ${rows.length} OK`);
    GB.setClass(summary, 'gb-badge-warn', needAction > 0);
    GB.setClass(summary, 'gb-badge-ok', needAction === 0);

    const toggleLabel = rootEl.querySelector('[data-role="toggle-label"]');
    GB.setText(toggleLabel, checklistOpen ? 'Hide' : 'Show');

    const checklist = rootEl.querySelector('[data-role="checklist"]');
    // The ring is always visible; the chips (open) or the one-line summary (closed) sit beside it.
    const total = rows.length;
    const ratio = total ? okCount / total : 0;
    const circumference = 2 * Math.PI * 34;
    const offset = circumference * (1 - ratio);
    let side;
    let actionHints = '';
    if (checklistOpen) {
      const chips = rows.map((row) => {
        const chipClass = row.status === 'ok'
          ? 'gb-chip-ok'
          : row.status === 'action'
            ? 'gb-chip-action'
            : 'gb-chip-info';
        const iconName = row.status === 'ok' ? 'check' : row.status === 'action' ? 'warn' : 'info';
        const stateLabel = row.status === 'ok' ? 'OK' : row.status === 'action' ? 'Action' : 'Info';
        return `<div class="gb-chip ${chipClass}" title="${GB.esc(row.detail)}"><span class="gb-chip-label">${GB.esc(row.label)}</span><span class="gb-chip-state">${GB.icon(iconName)}${stateLabel}</span></div>`;
      }).join('');
      side = `<div class="gb-chips">${chips}</div>`;
      actionHints = rows
        .filter((row) => row.status === 'action')
        .map((row) => `<div class="gb-hint">${GB.esc(`${row.label}: ${row.detail}`)}</div>`)
        .join('');
    } else {
      const collapsed = needAction
        ? `${needAction} of ${total} checks need action. Press Show for details.`
        : `${okCount} of ${total} checks OK.`;
      side = `<div class="gb-small gb-muted">${GB.esc(collapsed)}</div>`;
    }
    GB.setHtml(checklist, `
        <div class="gb-checklist">
          <svg class="gb-ring" viewBox="0 0 80 80" width="80" height="80" aria-label="${GB.esc(`${okCount} of ${total} checks OK`)}">
            <circle class="gb-ring-track" cx="40" cy="40" r="34" stroke-width="7" fill="none"></circle>
            <circle class="gb-ring-value" cx="40" cy="40" r="34" stroke-width="7" fill="none" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" transform="rotate(-90 40 40)"></circle>
            <text class="gb-ring-text" x="40" y="40">${okCount} of ${total}</text>
            <text class="gb-ring-sub" x="40" y="54">OK</text>
          </svg>
          ${side}
        </div>
        ${actionHints}
      `);

    GB.show(rootEl.querySelector('[data-action="ssh"]'), remoteOn);
    GB.setDisabled(rootEl.querySelector('[data-action="ssh"]'), busy || !remoteTarget.trim());
    GB.setDisabled(rootEl.querySelector('[data-action="check"]'), busy || Boolean(state.androidLoading));
  }

  GB.registerView('settings', { mount, update });
})();
