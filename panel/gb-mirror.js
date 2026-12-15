(function () {
  'use strict';
  var CARD_TITLE = 'Server folder';
  var CARD_SUB = 'A live copy of a project that lives on a server, to run and build it here.';
  var containerEl = null;
  var installed = true, installHint = '', defaultRoot = '', mirrors = [], hosts = [];
  var message = '';
  var expanded = false, loaded = false, busy = false;
  var serverValue = '', folderValue = '', localValue = '', modeValue = 'one-way';
  var excludeValue = '';
  var addExpanded = false;
  var addExcludeValue = '';
  var excludeEditor = {}; // name -> { text: edited text, excludeValue: edited value } or true for open with default
  var confirmingRemove = {}; // name -> true
  var refreshTimer = null, refreshing = false;

  function esc(v) { return GB.esc(v == null ? '' : String(v)); }
  function errText(e) { return (e && e.message) ? e.message : String(e); }

  function mirrorBadge(m) {
    if (m.paused) return 'Paused';
    if (m.conflicts > 0) return m.conflicts + (m.conflicts === 1 ? ' conflict' : ' conflicts');
    if (!m.connected) return 'Connecting';
    if (m.status === 'watching') return 'In sync';
    if (typeof m.status === 'string' && m.status.indexOf('halted') === 0) return 'Halted';
    return 'Syncing';
  }

  function render() {
    if (!containerEl) return;
    var dis = busy ? ' disabled' : '';
    var count = mirrors.length;
    var h = '';
    h += '<details data-role="mirror-fold"' + (expanded ? ' open' : '') + '>';
    h += '<summary class="gb-card-title" title="' + esc(CARD_SUB) + '">' + GB.icon('server') + ' ' + CARD_TITLE + (count > 0 ? ' <span class="gb-badge gb-badge-neutral">' + count + '</span>' : '') + '</summary>';

    if (!loaded) {
      h += '<div class="gb-hint">Loading…</div>';
      h += '</details>';
      GB.setHtml(containerEl, h);
      return;
    }

    if (!installed) {
      h += '<div class="gb-hint">' + esc(installHint || 'Not installed.') + '</div>';
      h += '<div class="gb-row gb-wrap"><button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="refresh"' + dis + '>' + GB.icon('refresh') + ' Refresh</button></div>';
      if (busy || message) h += '<div class="gb-hint">' + (busy ? 'Working…' : esc(message)) + '</div>';
      h += '</details>';
      GB.setHtml(containerEl, h);
      return;
    }

    // Mirror list
    for (var i = 0; i < mirrors.length; i++) {
      var m = mirrors[i] || {};
      var name = m.name || '';
      var openDis = (busy || !m.ready) ? ' disabled' : '';
      var targetTitle = (m.target || '') + ':' + (m.remotePath || '');
      var badgeClass = 'gb-badge-neutral';
      if (m.status === 'watching' && !m.paused && !(m.conflicts > 0)) badgeClass = 'gb-badge-ok';
      else if ((m.conflicts > 0) || (typeof m.status === 'string' && m.status.indexOf('halted') === 0)) badgeClass = 'gb-badge-warn';
      h += '<div class="gb-row">';
      h += '<strong class="gb-trunc gb-grow" title="' + esc(targetTitle) + '">' + esc(String(m.remotePath || name).split('/').pop()) + '</strong>';
      h += '<span class="gb-badge ' + badgeClass + '">' + esc(mirrorBadge(m)) + '</span>';
      h += '<span class="gb-badge gb-badge-neutral">' + (m.oneWay ? 'read-only' : 'two-way') + '</span>';
      h += '<button class="gb-btn gb-btn-sm gb-btn-icon gb-btn-primary" data-action="open" data-name="' + esc(name) + '" aria-label="Open" title="Open"' + openDis + '>' + GB.icon('folder') + '</button>';
      if (m.paused) {
        h += '<button class="gb-btn gb-btn-sm gb-btn-icon gb-btn-ghost" data-action="resume" data-name="' + esc(name) + '" aria-label="Resume" title="Resume"' + dis + '>' + GB.icon('play') + '</button>';
      } else {
        h += '<button class="gb-btn gb-btn-sm gb-btn-icon gb-btn-ghost" data-action="pause" data-name="' + esc(name) + '" aria-label="Pause" title="Pause"' + dis + '>' + GB.icon('stop') + '</button>';
      }
      h += '<button class="gb-btn gb-btn-sm gb-btn-icon gb-btn-ghost" data-action="excludes" data-name="' + esc(name) + '" aria-label="Exclude files" title="Exclude files"' + dis + '>⊘</button>';
      if (confirmingRemove[name]) {
        h += '<button class="gb-btn gb-btn-sm gb-btn-danger" data-action="remove" data-name="' + esc(name) + '" title="Confirm remove (local files are kept)"' + dis + '>Confirm</button>';
      } else {
        h += '<button class="gb-btn gb-btn-sm gb-btn-icon gb-btn-danger" data-action="remove" data-name="' + esc(name) + '" aria-label="Remove (local files are kept)" title="Remove (local files are kept)"' + dis + '>' + GB.icon('trash') + '</button>';
      }
      h += '</div>';
      h += '<div class="gb-small gb-muted gb-trunc" title="' + esc(targetTitle) + '">' + esc(targetTitle) + '</div>';
      if (excludeEditor[name]) {
        var ev = excludeEditor[name];
        var etxt = (ev && typeof ev === 'object' && 'text' in ev) ? ev.text : ((m.excludes || []).join(', '));
        h += '<div class="gb-row">';
        h += '<input class="gb-input gb-mono gb-grow" aria-label="Exclude patterns" data-name="' + esc(name) + '" value="' + esc(etxt) + '"' + dis + '>';
        h += '<button class="gb-btn gb-btn-sm gb-btn-primary" data-action="excludes-save" data-name="' + esc(name) + '"' + dis + '>Save</button>';
        h += '</div>';
        h += '<div class="gb-small gb-muted">Comma separated. Files already copied here are not deleted.</div>';
      } else if (m.excludes && m.excludes.length) {
        h += '<div class="gb-small gb-muted gb-trunc" title="' + esc(m.excludes.join(', ')) + '">Excluded: ' + esc(m.excludes.join(', ')) + '</div>';
      }
      if (m.error) h += '<div class="gb-hint">' + esc(m.error) + '</div>';
      if (m.conflicts > 0 && m.conflictPaths && m.conflictPaths.length) {
        h += '<div class="gb-hint">Changed on both sides: delete the copy you do not want, then the other one is synced.</div>';
        for (var c = 0; c < m.conflictPaths.length; c++) {
          h += '<div class="gb-small gb-mono">' + esc(m.conflictPaths[c]) + '</div>';
        }
      }
    }

    // Add form
    var localPlaceholder = (defaultRoot || '') + '/<folder name>';
    var addOpen = addExpanded || count === 0;
    h += '<details class="gb-details" data-role="mirror-add"' + (addOpen ? ' open' : '') + '>';
    h += '<summary>Add server folder</summary>';
    h += '<div class="gb-stack">';
    h += '<input class="gb-input gb-mono gb-grow" list="gb-mirror-hosts" aria-label="Mirror server" placeholder="user@server" value="' + esc(serverValue) + '"' + (busy ? ' disabled' : '') + '>';
    h += '<input class="gb-input gb-mono gb-grow" aria-label="Server folder" placeholder="~/projects/my-game" value="' + esc(folderValue) + '"' + (busy ? ' disabled' : '') + '>';
    h += '<input class="gb-input gb-mono gb-grow" aria-label="Exclude" placeholder="Exclude (optional): *.psd, assets/raw/" value="' + esc(addExcludeValue) + '"' + (busy ? ' disabled' : '') + '>';
    h += '<select class="gb-select" aria-label="Sync mode"' + (busy ? ' disabled' : '') + '><option value="one-way">One-way (server → here, read-only)</option><option value="two-way"' + (modeValue === 'two-way' ? ' selected' : '') + '>Two-way</option></select>';
    h += '<div class="gb-row">';
    h += '<input class="gb-input gb-mono gb-grow" aria-label="Local folder" placeholder="' + esc(localPlaceholder) + '" value="' + esc(localValue) + '"' + (busy ? ' disabled' : '') + '>';
    h += '<button class="gb-btn gb-btn-sm gb-btn-primary" data-action="add"' + dis + '>' + GB.icon('folder') + ' Mirror</button>';
    h += '</div>';
    if (hosts.length) {
      h += '<datalist id="gb-mirror-hosts">';
      for (var hi = 0; hi < hosts.length; hi++) h += '<option value="' + esc(hosts[hi]) + '"></option>';
      h += '</datalist>';
    }
    h += '</div>';
    h += '</details>';

    if (busy || message) h += '<div class="gb-hint">' + (busy ? 'Working…' : esc(message)) + '</div>';
    h += '</details>';
    GB.setHtml(containerEl, h);
  }

  async function refreshList() {
    if (refreshing) return;
    refreshing = true;
    try {
      var res = await GB.rpc('mirror.list', undefined, 60000);
      installed = !!(res && res.installed);
      installHint = (res && res.installHint) || '';
      defaultRoot = (res && res.defaultRoot) || '';
      mirrors = (res && res.mirrors) || [];
      message = (res && res.message) || message;
    } finally {
      refreshing = false;
    }
  }

  async function refreshHosts() {
    try {
      var res = await GB.rpc('hosts.list', {});
      hosts = (res && res.hosts) || [];
    } catch (_) {}
  }

  async function run(fn) {
    if (busy) return;
    busy = true;
    render();
    try {
      var msg = await fn();
      message = msg || '';
    } catch (e) {
      message = errText(e);
    } finally {
      busy = false;
      render();
    }
  }

  async function firstLoad() {
    if (loaded) return;
    busy = true;
    render();
    try {
      await loadDraft();
      await refreshHosts();
      await refreshList();
    } catch (e) {
      message = errText(e);
    } finally {
      busy = false;
      loaded = true;
      render();
    }
    startRefreshTimer();
  }

  // Orca rebuilds the panel when you switch pages, so the form is kept in plugin storage.
  var draftTimer = null;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      GB.rpc('mirror.draft', { draft: { server: serverValue, folder: folderValue, local: localValue, mode: modeValue, exclude: addExcludeValue, expanded: expanded } }).catch(function () {});
    }, 300);
  }
  async function loadDraft() {
    try {
      var res = await GB.rpc('mirror.draft', {});
      var d = res && res.draft;
      if (!d) return;
      serverValue = d.server || ''; folderValue = d.folder || ''; localValue = d.local || ''; modeValue = d.mode === 'two-way' ? 'two-way' : 'one-way';
      addExcludeValue = typeof d.exclude === 'string' ? d.exclude : '';
      expanded = !!d.expanded;
    } catch (_) {}
  }

  function hasOpenEditor() {
    for (var k in excludeEditor) { if (Object.prototype.hasOwnProperty.call(excludeEditor, k)) return true; }
    return false;
  }

  function startRefreshTimer() {
    if (refreshTimer) return;
    refreshTimer = setInterval(async function () {
      if (!expanded || !mirrors.length) return;
      if (busy || refreshing || !loaded) return;
      if (GB.state && GB.state.view !== 'godot') return;
      var ae = document.activeElement;
      if (hasOpenEditor()) return;
      if (ae && containerEl && containerEl.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
      try {
        await refreshList();
        render();
      } catch (_) {}
    }, 5000);
  }

  function onClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('button[data-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    var name = btn.getAttribute('data-name');
    if (busy && action !== 'expand') return;

    if (action === 'expand') {
      expanded = true;
      saveDraft();
      render();
      return;
    }
    if (action === 'refresh') {
      run(async function () {
        await refreshList();
        return message || 'Refreshed';
      });
      return;
    }
    if (action === 'add') {
      var srv = serverValue.trim();
      var folder = folderValue.trim();
      if (!srv || !folder) return;
      var local = localValue.trim();
      run(async function () {
        var data = { target: srv, remotePath: folder };
        if (local) data.localPath = local;
        var ex = addExcludeValue.trim();
        if (ex) data.exclude = ex;
        var res = await GB.rpc('mirror.add', Object.assign({ mode: modeValue }, data), 120000);
        if (res && res.ok) { serverValue = ''; folderValue = ''; localValue = ''; addExcludeValue = ''; saveDraft(); }
        await refreshHosts();
        await refreshList();
        expanded = true;
        return (res && res.message) || 'Mirrored';
      });
      return;
    }
    if (action === 'excludes') {
      if (excludeEditor[name]) delete excludeEditor[name];
      else excludeEditor[name] = { text: ((mirrors.filter(function (x) { return x && x.name === name; })[0] || {}).excludes || []).join(', ') };
      render();
      return;
    }
    if (action === 'excludes-save') {
      var nm = name;
      var ev = excludeEditor[nm];
      var val = (ev && typeof ev === 'object' && 'text' in ev) ? ev.text : '';
      run(async function () {
        var res = await GB.rpc('mirror.exclude', { name: nm, exclude: val }, 120000);
        if (res && res.ok) delete excludeEditor[nm];
        await refreshList();
        return (res && res.message) || 'Saved';
      });
      return;
    }
    if (action === 'open') {
      var m = null;
      for (var i = 0; i < mirrors.length; i++) { if (mirrors[i] && mirrors[i].name === name) { m = mirrors[i]; break; } }
      if (!m || !m.ready || !m.localPath) return;
      run(async function () {
        await GB.actions.selectProject(m.localPath);
        return 'Opened ' + m.localPath;
      });
      return;
    }
    if (action === 'pause') {
      run(async function () {
        var res = await GB.rpc('mirror.pause', { name: name }, 60000);
        await refreshList();
        return (res && res.message) || 'Paused';
      });
      return;
    }
    if (action === 'resume') {
      run(async function () {
        var res = await GB.rpc('mirror.resume', { name: name }, 60000);
        await refreshList();
        return (res && res.message) || 'Resumed';
      });
      return;
    }
    if (action === 'remove') {
      if (!confirmingRemove[name]) {
        confirmingRemove[name] = true;
        render();
        return;
      }
      run(async function () {
        var res = await GB.rpc('mirror.remove', { name: name }, 60000);
        delete confirmingRemove[name];
        await refreshList();
        return (res && res.message) || 'Removed';
      });
      return;
    }
  }

  function mount(container) {
    container.className = 'gb-card';
    containerEl = container;
    container.addEventListener('click', onClick);
    container.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var label = t.getAttribute('aria-label');
      if (label === 'Mirror server') serverValue = t.value;
      else if (label === 'Server folder') folderValue = t.value;
      else if (label === 'Exclude') addExcludeValue = t.value;
      else if (label === 'Local folder') localValue = t.value;
      else if (label === 'Sync mode') modeValue = t.value;
      else if (label === 'Exclude patterns') {
        var n = t.getAttribute('data-name');
        if (n != null) excludeEditor[n] = { text: t.value };
        return;
      }
      else return;
      saveDraft();
    });
    container.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var label = t.getAttribute('aria-label');
      if (label === 'Mirror server' || label === 'Server folder' || label === 'Local folder' || label === 'Exclude') {
        e.preventDefault();
        var addBtn = container.querySelector('[data-action="add"]');
        if (addBtn) addBtn.click();
      } else if (label === 'Exclude patterns') {
        e.preventDefault();
        var sn = t.getAttribute('data-name');
        var saveBtn = container.querySelector('[data-action="excludes-save"][data-name="' + sn + '"]');
        if (saveBtn) saveBtn.click();
      }
    });
    container.addEventListener('toggle', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var role = t.getAttribute('data-role');
      if (role === 'mirror-fold') {
        if (expanded !== t.open) {
          expanded = t.open;
          saveDraft();
        }
      } else if (role === 'mirror-add') {
        addExpanded = t.open;
      }
    }, true);
    render();
    firstLoad();
  }

  GB.mirrorCard = { mount: mount };
})();
