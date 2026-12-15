(function () {
  'use strict';
  var containerEl = null;
  var lastHtml = '';
  var state = { resolution: null, busy: false };
  var typedPath = '', picking = false, message = '', shownPath = '', pendingBranch = '';
  var moreOpen = false;
  var mirrors = [];

  function esc(v) { return GB.esc(v == null ? '' : String(v)); }
  function errText(e) { return (e && e.message) ? e.message : String(e); }

  function folderName(p) {
    if (!p) return '';
    var parts = String(p).split(/[\\/]/);
    for (var i = parts.length - 1; i >= 0; i--) {
      if (parts[i]) return parts[i];
    }
    return String(p);
  }

  function normPath(p) { return String(p == null ? '' : p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(); }

  function findActive(resolution) {
    if (!resolution) return null;
    var projects = resolution.projects || [];
    var activePath = resolution.activePath || '';
    for (var i = 0; i < projects.length; i++) {
      var p = projects[i];
      if (p && p.active) return p;
    }
    if (activePath) {
      for (var j = 0; j < projects.length; j++) {
        if (projects[j] && projects[j].path === activePath) return projects[j];
      }
    }
    return null;
  }

  function render() {
    if (!containerEl) return;
    var resolution = state.resolution || null;
    var busy = !!state.busy || picking;
    var dis = busy ? ' disabled' : '';
    var h = '';

    var active = findActive(resolution);
    var activePath = '';
    if (resolution) activePath = resolution.activePath || (active && active.path) || '';
    if (!activePath && active) activePath = active.path || '';

    // Head
    h += '<div class="gb-row">';
    h += '<select class="gb-select gb-grow gb-btn-sm" data-role="target-project" aria-label="Project" title="Project"' + dis + '>';

    // Build project options
    var projects = (resolution && resolution.projects) || [];
    var mirrorLocal = {};
    for (var mi = 0; mi < mirrors.length; mi++) {
      if (mirrors[mi] && mirrors[mi].localPath) mirrorLocal[normPath(mirrors[mi].localPath)] = true;
    }

    var group1 = [];
    var seen1 = {};
    function addGroup1(path) {
      if (!path) return;
      var key = normPath(path);
      if (!key || seen1[key] || mirrorLocal[key]) return;
      seen1[key] = true;
      group1.push(path);
    }

    var otherCount = 0;
    for (var pi = 0; pi < projects.length; pi++) {
      var pp = projects[pi];
      if (!pp || !pp.path) continue;
      if (pp.source === 'worktree') continue;
      addGroup1(pp.path);
      otherCount++;
    }

    if (activePath) {
      var activeNorm = normPath(activePath);
      if (!seen1[activeNorm] && !mirrorLocal[activeNorm]) {
        if (active && active.path === activePath) addGroup1(activePath);
        else if (!otherCount) {
          // active is worktree or unreferenced
          if (!active || active.source !== 'worktree') addGroup1(activePath);
        }
      }
    }
    if (active && active.path && active.source === 'worktree' && !mirrorLocal[normPath(active.path)] && !seen1[normPath(active.path)]) {
      addGroup1(active.path);
    }
    if (activePath && !seen1[normPath(activePath)] && !mirrorLocal[normPath(activePath)]) {
      // ensure active option present
      if (!(active && active.path === activePath)) addGroup1(activePath);
    }

    var activeN = normPath(activePath);
    if (group1.length > 0) {
      h += '<optgroup label="This PC">';
      for (var g1 = 0; g1 < group1.length; g1++) {
        var gp = group1[g1];
        var gsel = (normPath(gp) === activeN) ? ' selected' : '';
        h += '<option value="' + esc(gp) + '"' + gsel + '>' + esc(folderName(gp)) + '</option>';
      }
      h += '</optgroup>';
    }
    if (mirrors.length > 0) {
      var mirrorOpts = '';
      var seenM = {};
      for (var mm = 0; mm < mirrors.length; mm++) {
        var m2 = mirrors[mm];
        if (!m2 || !m2.localPath) continue;
        var mkey = normPath(m2.localPath);
        if (seenM[mkey]) continue;
        seenM[mkey] = true;
        var msel = (mkey === activeN) ? ' selected' : '';
        var mtext = folderName(m2.remotePath || m2.localPath) + ' · ' + (m2.target || '');
        mirrorOpts += '<option value="' + esc(m2.localPath) + '"' + msel + '>' + esc(mtext) + '</option>';
      }
      if (mirrorOpts) {
        h += '<optgroup label="Server folders">' + mirrorOpts + '</optgroup>';
      }
    }
    if (h.indexOf('<option') === -1) {
      h += '<option value="" selected disabled>No project yet</option>';
    }
    h += '</select>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm gb-btn-icon" data-action="target-pick" aria-label="Add local folder…" title="Add local folder…"' + dis + '>' + GB.icon('folder') + '</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm gb-btn-icon" data-action="target-add-server" aria-label="Add server folder…" title="Add server folder…"' + dis + '>' + GB.icon('server') + '</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm gb-btn-icon" data-action="target-refresh" aria-label="Refresh" title="Refresh"' + dis + '>' + GB.icon('refresh') + '</button>';
    h += '</div>';

    // Active path
    if (activePath) {
      h += '<div class="gb-small gb-muted gb-mono gb-trunc" title="' + esc(activePath) + '">' + esc(activePath) + '</div>';
    } else {
      h += '<div class="gb-small gb-muted">No folder chosen.</div>';
    }

    if (active && !active.hasProjectFile) {
      h += '<div class="gb-hint">This folder has no project.godot.</div>';
    }

    // Collect worktrees
    var worktrees = [];
    for (var i = 0; i < projects.length; i++) {
      var p = projects[i];
      if (!p) continue;
      if (p.source === 'worktree') worktrees.push(p);
    }

    var branches = (resolution && resolution.branches) || [];
    var serverWorktrees = (resolution && resolution.serverWorktrees) || [];
    var serverTarget = (resolution && resolution.serverTarget) || '';
    var showWorktree = !serverTarget && worktrees.length >= 1;
    var showServer = !!serverTarget && serverWorktrees.length > 0;

    // Selects side by side
    var selectCount = (branches.length > 0 ? 1 : 0) + (showWorktree ? 1 : 0) + (showServer ? 1 : 0);
    if (selectCount > 0) {
      h += selectCount > 1 ? '<div class="gb-grid-2">' : '<div class="gb-stack">';
      if (branches.length > 0) {
        h += '<select class="gb-select" data-role="target-branch" aria-label="Branch" title="Branch"' + (busy ? ' disabled' : '') + '>';
        for (var b = 0; b < branches.length; b++) {
          var br = branches[b];
          var bsel = (br === (pendingBranch || resolution.branch)) ? ' selected' : '';
          h += '<option value="' + esc(br) + '"' + bsel + '>' + esc(br) + '</option>';
        }
        h += '</select>';
      }
      if (showWorktree) {
        h += '<select class="gb-select" data-role="target-worktree" aria-label="Git worktree" title="Git worktree"' + (busy ? ' disabled' : '') + '>';
        for (var w = 0; w < worktrees.length; w++) {
          var wp = worktrees[w];
          var wtext = esc(folderName(wp.path));
          var sel = (wp.active || wp.path === activePath) ? ' selected' : '';
          h += '<option value="' + esc(wp.path) + '"' + sel + '>' + wtext + '</option>';
        }
        h += '</select>';
      }
      if (showServer) {
        h += '<select class="gb-select" data-role="target-server-worktree" aria-label="Server worktree" title="Server worktree"' + (busy ? ' disabled' : '') + '>';
        for (var sw = 0; sw < serverWorktrees.length; sw++) {
          var swp = serverWorktrees[sw];
          var swtext = esc(folderName(swp.path));
          var swsel = swp.current ? ' selected' : '';
          h += '<option value="' + esc(swp.path) + '"' + swsel + '>' + swtext + '</option>';
        }
        h += '</select>';
      }
      h += '</div>';
    }

    // A server branch switch changes the folder everyone works in, so it is confirmed first.
    if (pendingBranch) {
      h += '<div class="gb-hint">Switch the server folder to ' + esc(pendingBranch) + '? Anyone working there is switched too, and uncommitted changes move along.</div>';
      h += '<div class="gb-row"><button class="gb-btn gb-btn-sm gb-btn-warning" data-action="target-switch-yes"' + dis + '>Switch</button>';
      h += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="target-switch-no"' + dis + '>Cancel</button></div>';
    }

    // Resolution line
    var bits = [];
    if (resolution && resolution.branch && !branches.length) bits.push(esc(resolution.branch));
    if (resolution && resolution.remote) bits.push('on ' + esc(resolution.remote));
    if (resolution && resolution.readOnly) bits.push('read-only copy');
    if (resolution && resolution.dirty > 0) bits.push(esc(resolution.dirty) + ' uncommitted');
    if (bits.length > 0) {
      h += '<div class="gb-small gb-muted" title="Switching keeps uncommitted changes; git refuses if they would be overwritten.">' + bits.join(' · ') + '</div>';
    }

    // Other folder details
    var isOpen = moreOpen;
    h += '<details class="gb-details" data-role="target-more"' + (isOpen ? ' open' : '') + '>';
    h += '<summary>Other folder</summary>';
    h += '<div class="gb-stack">';
    h += '<div class="gb-row">';
    h += '<input class="gb-input gb-mono gb-grow" data-role="target-path" aria-label="Project folder" placeholder="or type a folder path" value="' + esc(typedPath) + '"' + (busy ? ' disabled' : '') + '>';
    h += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="target-use"' + dis + '>Use</button>';
    h += '</div>';
    h += '</div>';
    h += '</details>';

    // Message hint
    if (busy || message) {
      h += '<div class="gb-hint">' + (busy ? 'Working…' : esc(message)) + '</div>';
    }

    if (h === lastHtml) return;
    lastHtml = h;
    GB.setHtml(containerEl, h);
  }

  async function pickFolder() {
    if (state.busy || picking) return;
    message = ''; picking = true;
    render();
    try {
      var res = await GB.rpc('game.pickFolder', undefined, 120000);
      if (res && res.ok) {
        await GB.actions.selectProject(res.path);
      } else {
        showMessage((res && res.message) || 'No folder selected.');
      }
    } catch (e) {
      showMessage(errText(e));
    } finally {
      picking = false;
      render();
    }
  }

  function showMessage(msg) { message = msg || ''; render(); }

  async function useTyped() {
    var value = typedPath.trim();
    if (!value) return;
    if (state.busy || picking) return;
    message = ''; picking = true;
    render();
    try {
      await GB.actions.selectProject(value);
      typedPath = '';
    } catch (e) {
      showMessage(errText(e));
    } finally {
      picking = false;
      render();
    }
  }

  function onClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('button[data-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    if ((state.busy || picking) && action !== 'target-refresh') return;

    if (action === 'target-switch-yes' || action === 'target-switch-no') {
      var chosen = pendingBranch;
      pendingBranch = '';
      if (action === 'target-switch-yes') switchBranch(chosen);
      else render();
      return;
    }
    if (action === 'target-pick') {
      pickFolder();
      return;
    }
    if (action === 'target-add-server') {
      if (GB.mirrorCard && GB.mirrorCard.openAdd) GB.mirrorCard.openAdd();
      return;
    }
    if (action === 'target-use') {
      useTyped();
      return;
    }
    if (action === 'target-refresh') {
      GB.actions.refreshProjects();
      return;
    }
  }

  function onChange(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var role = t.getAttribute('data-role');
    if (role === 'target-project') {
      if (t.value) GB.actions.selectProject(t.value);
      return;
    }
    if (role === 'target-worktree' || role === 'target-recent') {
      var value = t.value;
      if (value) GB.actions.selectProject(value);
      return;
    }
    if (role === 'target-branch') {
      if (state.resolution && state.resolution.serverTarget) { pendingBranch = t.value === state.resolution.branch ? '' : t.value; render(); }
      else switchBranch(t.value);
      return;
    }
    if (role === 'target-server-worktree') {
      switchServerWorktree(t.value);
      return;
    }
  }

  async function switchBranch(branch) {
    if (!branch) return;
    if (state.busy || picking) return;
    message = ''; picking = true;
    render();
    try {
      var res = await GB.rpc('game.switchBranch', { branch: branch }, 60000);
      showMessage((res && res.message) || (res && res.ok ? 'Switched.' : 'Failed.'));
      await GB.actions.refreshProjects();
      if (GB.actions.refreshProject) await GB.actions.refreshProject();
    } catch (e) {
      showMessage(errText(e));
    } finally {
      picking = false;
      render();
    }
  }

  async function switchServerWorktree(remotePath) {
    if (!remotePath) return;
    if (state.busy || picking) return;
    var serverTarget = (state.resolution && state.resolution.serverTarget) || '';
    message = ''; picking = true;
    showMessage('Mirroring that worktree…');
    try {
      var localPath = '';
      var res = await GB.rpc('mirror.list');
      var mirrors = (res && res.mirrors) || [];
      for (var i = 0; i < mirrors.length; i++) {
        var m = mirrors[i];
        if (m && m.target === serverTarget && m.remotePath === remotePath) { localPath = m.localPath; break; }
      }
      if (!localPath) {
        var res2 = await GB.rpc('mirror.add', { target: serverTarget, remotePath: remotePath, mode: state.resolution && state.resolution.readOnly ? 'one-way' : 'two-way' }, 120000);
        if (!res2 || !res2.ok) {
          showMessage((res2 && res2.message) || 'Mirror failed.');
          return;
        }
        localPath = res2.localPath;
      }
      await GB.actions.selectProject(localPath);
    } catch (e) {
      showMessage(errText(e));
    } finally {
      picking = false;
      lastHtml = '';
      render();
    }
  }

  function onInput(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-role') === 'target-path') {
      typedPath = t.value;
    }
  }

  function onKeydown(e) {
    if (e.key !== 'Enter') return;
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-role') === 'target-path') {
      e.preventDefault();
      useTyped();
    }
  }

  function onToggle(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-role') === 'target-more') {
      moreOpen = !!t.open;
    }
  }

  function mount(container) {
    container.className = 'gb-card';
    containerEl = container;
    lastHtml = '';
    container.addEventListener('click', onClick);
    container.addEventListener('change', onChange);
    container.addEventListener('input', onInput);
    container.addEventListener('keydown', onKeydown);
    container.addEventListener('toggle', onToggle, true);
    render();
  }

  function update(newState) {
    state = { resolution: newState.resolution, busy: newState.busy };
    var next = (newState.resolution && newState.resolution.activePath) || '';
    if (next !== shownPath) { shownPath = next; message = ''; pendingBranch = ''; }
    render();
  }

  function setMirrors(list) {
    mirrors = Array.isArray(list) ? list.slice() : [];
    lastHtml = '';
    render();
  }

  GB.targetCard = { mount: mount, update: update, setMirrors: setMirrors };
})();
