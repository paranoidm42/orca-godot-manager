(function () {
  'use strict';
  var containerEl = null;
  var lastHtml = '';
  var state = { resolution: null, busy: false };
  var typedPath = '', picking = false, message = '', shownPath = '';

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

    // Head
    h += '<div class="gb-card-head"><div class="gb-card-title">' + GB.icon('folder') + ' Project</div>';
    if (resolution && resolution.branch) {
      h += '<span class="gb-badge gb-badge-info">' + esc(resolution.branch) + '</span>';
    }
    h += '</div>';

    var active = findActive(resolution);
    var activePath = '';
    if (resolution) activePath = resolution.activePath || (active && active.path) || '';
    if (!activePath && active) activePath = active.path || '';

    if (resolution && resolution.remote) h += '<div class="gb-small gb-muted">Git on ' + esc(resolution.remote) + '</div>';
    if (resolution && resolution.dirty > 0) {
      h += '<div class="gb-small gb-muted">' + esc(resolution.dirty) + ' uncommitted change(s); switching keeps them, git refuses if they would be overwritten.</div>';
    }

    // Branch select
    var branches = (resolution && resolution.branches) || [];
    if (branches.length > 0) {
      h += '<div class="gb-row gb-wrap">';
      h += '<label class="gb-small gb-muted">Branch</label>';
      h += '<select class="gb-select gb-grow" data-role="target-branch"' + (busy ? ' disabled' : '') + '>';
      for (var b = 0; b < branches.length; b++) {
        var br = branches[b];
        var bsel = (br === resolution.branch) ? ' selected' : '';
        h += '<option value="' + esc(br) + '"' + bsel + '>' + esc(br) + '</option>';
      }
      h += '</select>';
      h += '</div>';
    }

    // Active path
    if (activePath) {
      h += '<div class="gb-path gb-small gb-mono" style="word-break:break-all;white-space:normal">' + esc(activePath) + '</div>';
    } else {
      h += '<div class="gb-small gb-muted">No folder chosen.</div>';
    }

    if (active && !active.hasProjectFile) {
      h += '<div class="gb-hint">This folder has no project.godot.</div>';
    }

    // Choose folder button
    h += '<div class="gb-row gb-wrap">';
    h += '<button class="gb-btn gb-btn-primary" data-action="target-pick"' + dis + '>' + GB.icon('folder') + ' Choose folder…</button>';
    h += '</div>';

    // Typed path row
    h += '<div class="gb-row">';
    h += '<input class="gb-input gb-mono gb-grow" data-role="target-path" aria-label="Project folder" placeholder="or type a folder path" value="' + esc(typedPath) + '"' + (busy ? ' disabled' : '') + '>';
    h += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="target-use"' + dis + '>Use</button>';
    h += '</div>';

    // Worktree select
    var worktrees = [];
    var recents = [];
    var projects = (resolution && resolution.projects) || [];
    for (var i = 0; i < projects.length; i++) {
      var p = projects[i];
      if (!p) continue;
      if (p.source === 'worktree') worktrees.push(p);
      else if (p.source === 'recent' && p.path !== activePath && !p.active) recents.push(p);
    }

    if (!(resolution && resolution.serverTarget) && worktrees.length >= 1) {
      h += '<div class="gb-row gb-wrap">';
      h += '<label class="gb-small gb-muted">Git worktree</label>';
      h += '<select class="gb-select gb-grow" data-role="target-worktree"' + (busy ? ' disabled' : '') + '>';
      for (var w = 0; w < worktrees.length; w++) {
        var wp = worktrees[w];
        var wlabel = wp.branch || wp.label || folderName(wp.path);
        var sel = (wp.active || wp.path === activePath) ? ' selected' : '';
        h += '<option value="' + esc(wp.path) + '"' + sel + '>' + esc(wlabel) + ' — ' + esc(folderName(wp.path)) + '</option>';
      }
      h += '</select>';
      h += '</div>';
    }

    // Server worktree select
    var serverWorktrees = (resolution && resolution.serverWorktrees) || [];
    var serverTarget = (resolution && resolution.serverTarget) || '';
    if (serverTarget && serverWorktrees.length > 0) {
      h += '<div class="gb-row gb-wrap">';
      h += '<label class="gb-small gb-muted">Server worktree</label>';
      h += '<select class="gb-select gb-grow" data-role="target-server-worktree"' + (busy ? ' disabled' : '') + '>';
      for (var sw = 0; sw < serverWorktrees.length; sw++) {
        var swp = serverWorktrees[sw];
        var swlabel = (swp.branch || '') + ' — ' + folderName(swp.path);
        var swsel = swp.current ? ' selected' : '';
        h += '<option value="' + esc(swp.path) + '"' + swsel + '>' + esc(swlabel) + '</option>';
      }
      h += '</select>';
      h += '</div>';
    }

    if (recents.length > 0) {
      h += '<div class="gb-row gb-wrap">';
      h += '<label class="gb-small gb-muted">Recent folders</label>';
      h += '<select class="gb-select gb-grow" data-role="target-recent"' + (busy ? ' disabled' : '') + '>';
      h += '<option value="">Choose…</option>';
      for (var r = 0; r < recents.length; r++) {
        var rp = recents[r];
        h += '<option value="' + esc(rp.path) + '">' + esc(folderName(rp.path)) + ' — ' + esc(rp.path) + '</option>';
      }
      h += '</select>';
      h += '</div>';
    }

    // Refresh
    h += '<div class="gb-row gb-wrap">';
    h += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="target-refresh"' + dis + '>' + GB.icon('refresh') + ' Refresh</button>';
    h += '</div>';

    // Message hint
    h += '<div class="gb-hint">' + (busy ? 'Working…' : esc(message)) + '</div>';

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
      switchBranch(t.value);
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
        var res2 = await GB.rpc('mirror.add', { target: serverTarget, remotePath: remotePath }, 120000);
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

  function mount(container) {
    container.className = 'gb-card';
    containerEl = container;
    lastHtml = '';
    container.addEventListener('click', onClick);
    container.addEventListener('change', onChange);
    container.addEventListener('input', onInput);
    container.addEventListener('keydown', onKeydown);
    render();
  }

  function update(newState) {
    state = { resolution: newState.resolution, busy: newState.busy };
    var next = (newState.resolution && newState.resolution.activePath) || '';
    if (next !== shownPath) { shownPath = next; message = ''; }
    render();
  }

  GB.targetCard = { mount: mount, update: update };
})();
