(function () {
  'use strict';
  var container = null;
  var items = [], platform = '', busy = false, busyId = '', message = '', loaded = false;
  var listenerAttached = false;

  function esc(v) { return GB.esc(v == null ? '' : String(v)); }
  function errText(e) { return (e && e.message) ? e.message : String(e); }
  function isWindows() { return platform === 'win32' || platform === 'windows' || platform === 'win'; }
  function hasMissing() {
    for (var i = 0; i < items.length; i++) { if (!items[i].installed) return true; }
    return false;
  }
  function canInstallAny() {
    for (var i = 0; i < items.length; i++) {
      if (!items[i].installed && items[i].canInstall) return true;
    }
    return false;
  }

  function render() {
    if (!container) return;
    var dis = busy ? ' disabled' : '';
    var h = '';
    h += '<div class="gb-card-head"><div class="gb-card-title">' + GB.icon('server') + ' Required tools</div>';
    h += '<div class="gb-card-sub">' + (isWindows()
      ? 'Checks what this computer needs. Missing tools can be installed with winget.'
      : 'Missing tools need your package manager; hints are shown.') + '</div></div>';
    h += '<div class="gb-row gb-wrap">';
    h += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="recheck"' + dis + '>' + GB.icon('refresh') + ' Recheck</button>';
    if (hasMissing() && canInstallAny()) {
      h += '<button class="gb-btn gb-btn-sm gb-btn-primary" data-action="install-all"' + dis + '>' + GB.icon('download') + ' Install all missing</button>';
    }
    h += '</div>';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var sub = it.detail || it.hint || '';
      h += '<div class="gb-row gb-wrap"><div class="gb-grow"><div>' + esc(it.label) + '</div>';
      h += '<div class="gb-small gb-muted gb-trunc" title="' + esc(sub) + '">' + esc(sub) + '</div></div>';
      if (it.installed) {
        h += '<span class="gb-badge gb-badge-ok">OK</span>';
      } else if (it.canInstall) {
        h += '<button class="gb-btn gb-btn-sm gb-btn-success" data-action="install" data-id="' + esc(it.id) + '"' + dis + '>' + GB.icon('download') + ' Install</button>';
      } else {
        h += '<span class="gb-badge gb-badge-warn">Missing</span>';
      }
      h += '</div>';
    }
    h += '<div class="gb-hint">' + esc(message) + '</div>';
    GB.setHtml(container, h);
  }

  async function refresh() {
    try {
      var res = await GB.rpc('prereq.status', undefined, 60000);
      platform = (res && res.platform) || '';
      items = (res && res.items) || [];
    } catch (e) {
      message = errText(e);
    }
  }

  async function doInstall(it) {
    try {
      var res = await GB.rpc('prereq.install', { id: it.id }, 900000);
      message = (res && res.message) || '';
      try {
        await GB.rpc('tools.detect', { rescan: true }, 30000);
      } catch (_) {}
      await refresh();
      return (res && res.ok) ? null : (message || 'Install failed');
    } catch (e) {
      message = errText(e);
      return message;
    }
  }

  async function runInstall(id) {
    if (busy) return;
    var it = null;
    for (var i = 0; i < items.length; i++) { if (items[i].id === id) { it = items[i]; break; } }
    if (!it) return;
    busy = true;
    busyId = id;
    message = 'Installing ' + it.label + '… (can take a minute)';
    render();
    try {
      await doInstall(it);
    } finally {
      busy = false;
      busyId = '';
      render();
    }
  }

  async function runInstallAll() {
    if (busy) return;
    busy = true;
    busyId = '';
    render();
    var targets = [];
    for (var i = 0; i < items.length; i++) {
      if (!items[i].installed && items[i].canInstall) targets.push(items[i]);
    }
    var installed = 0;
    var failure = null;
    for (var k = 0; k < targets.length; k++) {
      var it = targets[k];
      busyId = it.id;
      message = 'Installing ' + it.label + '… (can take a minute)';
      render();
      var err = await doInstall(it);
      if (err) { failure = err; break; }
      installed++;
    }
    busy = false;
    busyId = '';
    if (failure) {
      message = failure;
    } else {
      message = 'Installed ' + installed + ' tool(s).';
    }
    render();
  }

  async function runRecheck() {
    if (busy) return;
    busy = true;
    busyId = '';
    message = 'Checking…';
    render();
    try {
      await refresh();
      message = '';
    } catch (e) {
      message = errText(e);
    } finally {
      busy = false;
      busyId = '';
      render();
    }
  }

  function onClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('button[data-action]') : null;
    if (!btn || busy) return;
    var action = btn.getAttribute('data-action');
    if (action === 'recheck') {
      runRecheck();
    } else if (action === 'install') {
      runInstall(btn.getAttribute('data-id'));
    } else if (action === 'install-all') {
      runInstallAll();
    }
  }

  function mount(el) {
    container = el;
    container.className = 'gb-card';
    if (!listenerAttached) {
      container.addEventListener('click', onClick);
      listenerAttached = true;
    }
    render();
    if (!loaded) {
      loaded = true;
      (async function () {
        await refresh();
        render();
      })();
    }
  }

  GB.prereqsCard = { mount: mount };
})();
