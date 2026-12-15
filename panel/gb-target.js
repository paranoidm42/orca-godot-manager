(function () {
  'use strict';
  var containerEl = null;
  var lastHtml = '';
  var state = { resolution: null, busy: false };
  var typedPath = '', picking = false, message = '', shownPath = '', pendingBranch = '';
  var moreOpen = false;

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
    h += '<div class="gb-card-title">' + GB.icon('folder') + ' ' + esc(activePath ? folderName(activePath) : 'Project') + '</div>';
    h += '<span class="gb-grow"></span>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm gb-btn-icon" data-action="target-pick" aria-label="Choose folder…" title="Choose folder…"' + dis + '>' + GB.icon('folder') + '</button>';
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

    // Collect worktrees / recents
    var worktrees = [];
    var recents = [];
    var projects = (resolution && resolution.projects) || [];
    for (var i = 0; i < projects.length; i++) {
      var p = projects[i];
      if (!p) continue;
      if (p.source === 'worktree') worktrees.push(p);
      else if (p.source === 'recent' && p.path !== activePath && !p.active) recents.push(p);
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
    if (recents.length > 0) {
      h += '<select class="gb-select" data-role="target-recent" aria-label="Recent folders"' + (busy ? ' disabled' : '') + '>';
      h += '<option value="">Recent folders…</option>';
      for (var r = 0; r < recents.length; r++) {
        var rp = recents[r];
        h += '<option value="' + esc(rp.path) + '">' + esc(folderName(rp.path)) + ' — ' + esc(rp.path) + '</option>';
      }
      h += '</select>';
    }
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

  GB.targetCard = { mount: mount, update: update };
})();
