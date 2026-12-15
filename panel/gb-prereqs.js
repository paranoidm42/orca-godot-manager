(function () {
  'use strict';
  var container = null;
  var items = [], platform = '', busy = false, busyId = '', message = '', loaded = false;
  var skill = null;
  var serverTargets = [], chosenServer = '';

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
    if (skill && skill.available) {
      var allOk = skill.targets.length > 0, any = false;
      for (var s = 0; s < skill.targets.length; s++) { if (!skill.targets[s].upToDate) allOk = false; if (skill.targets[s].installed) any = true; }
      h += '<div class="gb-row gb-wrap"><div class="gb-grow"><div>Agent skill (godot-mobile-test)</div><div class="gb-small gb-muted">Lets Claude Code run phone tests through this plugin.</div></div>';
      h += allOk ? '<span class="gb-badge gb-badge-ok">Installed</span>' : '<button class="gb-btn gb-btn-sm gb-btn-success" data-action="skill-install"' + dis + '>' + GB.icon('download') + (any ? ' Update skill' : ' Install skill') + '</button>';
      h += '</div>';
      h += '<div class="gb-row gb-wrap"><div class="gb-grow"><div>Agent skill on a server</div><div class="gb-small gb-muted">Installs the server-side phone-test skill where your agent works on the game (adb runs there).</div></div></div>';
      h += '<div class="gb-row gb-wrap">';
      h += '<select class="gb-input gb-mono gb-grow" data-role="skill-server" aria-label="Server"' + dis + '>';
      if (serverTargets.length === 0) {
        h += '<option value="" disabled selected>No servers known</option>';
      } else {
        for (var t = 0; t < serverTargets.length; t++) {
          var tgt = serverTargets[t];
          h += '<option value="' + esc(tgt) + '"' + (tgt === chosenServer ? ' selected' : '') + '>' + esc(tgt) + '</option>';
        }
      }
      h += '</select>';
      h += '<button class="gb-btn gb-btn-sm gb-btn-success" data-action="skill-server"' + (busy || serverTargets.length === 0 ? ' disabled' : '') + '>' + GB.icon('download') + ' Install on server</button>';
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
      skill = await GB.rpc('skill.status', undefined, 10000);
      var list = [];
      try {
        var hr = await GB.rpc('hosts.list', undefined, 10000);
        var hosts = (hr && hr.hosts) || [];
        for (var a = 0; a < hosts.length; a++) { if (typeof hosts[a] === 'string' && hosts[a]) list.push(hosts[a]); }
      } catch (_) {}
      try {
        var mr = await GB.rpc('mirror.list', undefined, 10000);
        var mirrors = (mr && mr.mirrors) || [];
        for (var b = 0; b < mirrors.length; b++) {
          var mt = mirrors[b] && mirrors[b].target;
          if (typeof mt === 'string' && mt) list.push(mt);
        }
      } catch (_) {}
      try {
        var rt = GB.state && GB.state.settings && GB.state.settings.remoteDeviceTarget;
        rt = rt == null ? '' : String(rt).trim();
        if (rt) list.push(rt);
      } catch (_) {}
      var uniq = [];
      for (var c = 0; c < list.length; c++) { if (uniq.indexOf(list[c]) === -1) uniq.push(list[c]); }
      serverTargets = uniq;
      if (uniq.indexOf(chosenServer) === -1) chosenServer = uniq.length ? uniq[0] : '';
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
    } else if (action === 'skill-install') {
      busy = true; render();
      GB.rpc('skill.install', {}, 15000).then(function (r) { message = (r && r.message) || ''; return refresh(); }, function (e) { message = errText(e); }).then(function () { busy = false; render(); });
    } else if (action === 'skill-server') {
      if (busy || !chosenServer) return;
      busy = true;
      message = 'Installing on ' + chosenServer + '…';
      render();
      GB.rpc('skill.installServer', { target: chosenServer }, 60000).then(function (r) {
        message = (r && r.message) || '';
      }, function (e) {
        message = errText(e);
      }).then(function () {
        busy = false;
        render();
      });
    } else if (action === 'install-all') {
      runInstallAll();
    }
  }

  function mount(el) {
    container = el;
    container.className = 'gb-card';
    if (!container.__gbPrereq) {
      container.addEventListener('click', onClick);
      container.__gbPrereq = true;
    }
    if (!container.__gbPrereqChange) {
      container.addEventListener('change', function (e) {
        var sel = e.target && e.target.closest ? e.target.closest('select[data-role="skill-server"]') : null;
        if (!sel) return;
        chosenServer = sel.value;
      });
      container.__gbPrereqChange = true;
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
