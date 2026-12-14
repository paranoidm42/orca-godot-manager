(function () {
  'use strict';

  function mount(root) {
    root.innerHTML = `
      <div class="gb-stack gb-gap-sm">
        <section class="gb-card">
          <div class="gb-card-head">
            <div class="gb-card-title">${GB.icon('folder')}<span>Target</span></div>
            <span class="gb-badge gb-badge-neutral" data-role="mode">Auto</span>
          </div>
          <div class="gb-row gb-gap-sm">
            <select class="gb-select gb-grow" data-role="project" aria-label="Project / worktree"></select>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-icon" data-action="refresh" title="Refresh" aria-label="Refresh">${GB.icon('refresh')}</button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="auto">${GB.icon('pin')}<span>Auto</span></button>
          </div>
          <div data-role="follow"></div>
          <div class="gb-row gb-gap-sm">
            <input class="gb-input gb-grow" data-role="manual" placeholder="Enter project/worktree path" aria-label="Project folder" />
            <button type="button" class="gb-btn gb-btn-primary gb-btn-sm" data-action="use"><span>Use</span></button>
          </div>
          <div class="gb-path gb-small">${GB.icon('folder')}<span class="gb-mono" data-role="root"></span></div>
        </section>

        <section class="gb-card">
          <div class="gb-actionbar">
            <button type="button" class="gb-btn gb-btn-primary" data-action="run-gles3">${GB.icon('play')}<span>GLES3 Play</span></button>
            <button type="button" class="gb-btn gb-btn-ghost" data-action="restart">${GB.icon('refresh')}<span>Restart GLES3</span></button>
            <button type="button" class="gb-btn gb-btn-warning" data-action="run-vulkan">${GB.icon('bolt')}<span>Vulkan Play</span></button>
            <button type="button" class="gb-btn gb-btn-ghost" data-action="run-editor">${GB.icon('gear')}<span>Editor</span></button>
            <button type="button" class="gb-btn gb-btn-ghost" data-action="run-import">${GB.icon('download')}<span>Import</span></button>
          </div>
        </section>
        <div data-role="mirrors"></div>

        <section class="gb-card">
          <div class="gb-card-head">
            <div class="gb-card-title">${GB.icon('bolt')}<span>Fresh Run</span></div>
          </div>
          <div class="gb-card-sub">Pick the user:// files to delete for a clean start. Everything you pick is backed up as a snapshot first; if the game fails to launch the files are put back.</div>
          <div class="gb-kv"><span class="gb-kv-key">User data folder</span><span class="gb-kv-val gb-mono" data-role="user-data"></span></div>
          <div class="gb-row gb-gap-sm gb-wrap">
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="files-all"><span>Select all</span></button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="files-none"><span>Clear</span></button>
            <span class="gb-small gb-muted" data-role="files-count"></span>
          </div>
          <div class="gb-filelist" data-role="files"></div>
          <div class="gb-hint" data-role="gles-hint" hidden>Stop the running game before Fresh Run or Restore.</div>
          <label class="gb-switch">
            <input type="checkbox" class="gb-switch-input" data-role="fresh-confirm" />
            <span class="gb-switch-track"></span>
            <span class="gb-switch-text">Back up and delete the ticked files</span>
          </label>
          <div class="gb-row gb-row-end gb-wrap">
            <button type="button" class="gb-btn gb-btn-primary gb-btn-sm" data-action="fresh">${GB.icon('bolt')}<span>Fresh Run</span></button>
            <button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="fresh-logcat">${GB.icon('terminal')}<span>Fresh Run + Logcat</span></button>
          </div>
        </section>

        <section class="gb-card">
          <div class="gb-card-head">
            <div class="gb-card-title">${GB.icon('save')}<span>Snapshots</span></div>
          </div>
          <div class="gb-card-sub">Named snapshots of the user:// folder. Restore never touches logs or caches. A safety snapshot is made automatically before every restore.</div>
          <div class="gb-row gb-gap-sm gb-wrap">
            <input class="gb-input gb-grow" data-role="snap-name" placeholder="Snapshot name, e.g. Before Boss" maxlength="80" aria-label="Snapshot name" />
            <button type="button" class="gb-btn gb-btn-primary gb-btn-sm" data-action="snap-create"><span>Save snapshot</span></button>
          </div>
          <div data-role="snapshots"></div>
          <label class="gb-switch">
            <input type="checkbox" class="gb-switch-input" data-role="restore-confirm" />
            <span class="gb-switch-track"></span>
            <span class="gb-switch-text">Confirm: restoring replaces files in the user data folder</span>
          </label>
        </section>

        <section class="gb-card">
          <div class="gb-card-head">
            <div class="gb-card-title">${GB.icon('test')}<span>Unit tests</span></div>
            <span class="gb-badge gb-badge-neutral" data-role="runner"></span>
          </div>
          <div class="gb-row gb-gap-sm">
            <select class="gb-select gb-grow" data-role="suite" aria-label="Test suite"></select>
            <button type="button" class="gb-btn gb-btn-success gb-btn-sm" data-action="run-suite">${GB.icon('check')}<span>Run Suite</span></button>
          </div>
          <div class="gb-small gb-muted" data-role="tests-hint" hidden>Install gdUnit4 or GUT in addons/ to run tests from here.</div>
          <div data-role="summaries"></div>
        </section>

        <div data-role="procs"></div>
        <div data-role="fps"></div>
      </div>
    `;

    GB.mirrorCard.mount(GB.q(root, '[data-role="mirrors"]'));

    root.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target ? target.closest('[data-action]') : null;
      if (!button || !root.contains(button)) return;
      const action = button.dataset.action;
      if (action === 'refresh') {
        void GB.actions.refreshProjects();
      } else if (action === 'auto') {
        void GB.actions.selectProject('');
      } else if (action === 'use') {
        void GB.actions.selectProject(GB.state.manualPath.trim());
      } else if (action === 'run-gles3') {
        void GB.actions.runGodot('gles3');
      } else if (action === 'run-vulkan') {
        void GB.actions.runGodot('vulkan');
      } else if (action === 'run-editor') {
        void GB.actions.runGodot('editor');
      } else if (action === 'run-import') {
        void GB.actions.runGodot('import');
      } else if (action === 'restart') {
        void GB.actions.restartGles3();
      } else if (action === 'fresh') {
        void GB.actions.freshRun();
      } else if (action === 'fresh-logcat') {
        void GB.actions.freshRun(true);
      } else if (action === 'files-all') {
        GB.actions.selectFiles('all');
      } else if (action === 'files-none') {
        GB.actions.selectFiles('none');
      } else if (action === 'snap-create') {
        void GB.actions.createSnapshot();
      } else if (action === 'snap-restore') {
        void GB.actions.restoreSnapshot(button.dataset.id, 'overwrite');
      } else if (action === 'snap-restore-full') {
        void GB.actions.restoreSnapshot(button.dataset.id, 'full');
      } else if (action === 'snap-delete') {
        void GB.actions.deleteSnapshot(button.dataset.id);
      } else if (action === 'run-suite') {
        void GB.actions.runTests();
      } else if (action === 'stop') {
        void GB.actions.stopProcess(button.dataset.id);
      }
    });

    root.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const role = target.dataset.role;
      if (role === 'project') {
        void GB.actions.selectProject(target.value);
      } else if (role === 'fresh-confirm') {
        GB.set({ freshConfirm: target.checked });
      } else if (role === 'restore-confirm') {
        GB.set({ restoreConfirm: target.checked });
      } else if (role === 'file') {
        GB.actions.toggleFile(target.dataset.rel, target.checked);
      } else if (role === 'suite') {
        GB.set({ suite: target.value });
      }
    });

    root.addEventListener('input', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const role = target.dataset.role;
      if (role === 'manual') {
        GB.state.manualPath = target.value;
        GB.set({});
      } else if (role === 'snap-name') {
        GB.state.snapName = target.value;
        GB.set({});
      }
    });
  }

  function update(state) {
    const root = GB.state.root || document.querySelector('#gb-view-godot');
    if (!root) return;

    const busy = !!state.busy;
    const processes = state.processes || [];
    const glesRunning = processes.some((process) => process.id === 'godot-gles3' && process.status === 'running');
    const pinned = state.resolution?.mode === 'pinned';
    const project = state.project;
    const saveInfo = state.saveInfo;
    const files = saveInfo?.files ?? [];
    const snapshots = saveInfo?.snapshots ?? [];
    const selectedCount = files.filter((file) => state.saveSel[file.rel]).length;
    const blocked = glesRunning || Boolean(saveInfo?.blocker);
    const fpsProcess = processes.find((process) => process.status === 'running' && process.fpsSamples.length > 0)
      ?? [...processes].reverse().find((process) => process.fpsSamples.length > 0)
      ?? processes.find((process) => process.status === 'running');

    const mode = GB.q(root, '[data-role="mode"]');
    if (mode) {
      GB.setText(mode, pinned ? 'Pinned' : 'Auto');
      GB.setClass(mode, 'gb-badge-info', pinned);
      GB.setClass(mode, 'gb-badge-neutral', !pinned);
    }

    const projectSelect = GB.q(root, '[data-role="project"]');
    const projectOptions = state.projects.length
      ? state.projects.map((item) => ({
          value: item.path,
          label: `${item.label}${item.branch ? ' · ' + item.branch : ''}${item.hasProjectFile ? '' : ' · no project.godot'}`
        }))
      : [{ value: '', label: 'Select project' }];
    GB.setOptions(projectSelect, projectOptions, state.projectPath);
    GB.setDisabled(projectSelect, busy);

    const autoButton = GB.q(root, '[data-action="auto"]');
    GB.setDisabled(autoButton, busy || !pinned);

    const follow = GB.q(root, '[data-role="follow"]');
    const followLabel = GBLogic.projectFollowLabel(state.resolution);
    if (follow) {
      if (state.resolution?.fallback) {
        GB.setHtml(follow, `<div class="gb-callout gb-callout-warning"><div class="gb-callout-title">${GB.esc(followLabel)}</div><div class="gb-callout-body gb-small">Focus a workspace with project.godot or pin a project to change the target.</div></div>`);
      } else {
        GB.setHtml(follow, `<div class="gb-small">${GB.esc(followLabel)}</div>`);
      }
    }

    const manual = GB.q(root, '[data-role="manual"]');
    GB.setValue(manual, state.manualPath);
    const useButton = GB.q(root, '[data-action="use"]');
    GB.setDisabled(useButton, !state.manualPath.trim() || busy);

    const rootText = GB.q(root, '[data-role="root"]');
    GB.setText(rootText, project?.projectRoot || 'Choose a project folder to get started.');

    GB.setDisabled(GB.q(root, '[data-action="run-gles3"]'), busy || !project?.projectFileExists);
    GB.setDisabled(GB.q(root, '[data-action="restart"]'), busy || !glesRunning);
    GB.setDisabled(GB.q(root, '[data-action="run-vulkan"]'), busy || !project?.projectFileExists);
    GB.setDisabled(GB.q(root, '[data-action="run-editor"]'), busy || !project?.projectFileExists);
    GB.setDisabled(GB.q(root, '[data-action="run-import"]'), busy || !project?.projectFileExists);

    const userData = saveInfo?.userDir || project?.userDataError || project?.userDataDir || 'unknown';
    GB.setText(GB.q(root, '[data-role="user-data"]'), userData);

    const glesHint = GB.q(root, '[data-role="gles-hint"]');
    GB.show(glesHint, blocked);
    if (glesHint) {
      GB.setText(glesHint, saveInfo?.blocker ? 'Stop the running game first: ' + saveInfo.blocker : 'Stop the running game before Fresh Run or Restore.');
    }

    const filesHtml = files.length
      ? files.map((file) => {
          const rel = file.rel;
          const checked = state.saveSel[rel] ? ' checked' : '';
          const size = GBLogic.formatBytes(file.size);
          const date = new Date(file.modified).toLocaleString();
          return `<label class="gb-filerow"><input type="checkbox" class="gb-checkbox" data-role="file" data-rel="${GB.esc(rel)}"${checked}><span class="gb-filename" title="${GB.esc(rel)}">${GB.esc(rel)}</span><span class="gb-filemeta">${GB.esc(size)} · ${GB.esc(date)}</span></label>`;
        }).join('')
      : `<div class="gb-small gb-muted">${GB.esc(saveInfo?.error || 'No save files found in the user data folder yet.')}</div>`;
    GB.setHtml(GB.q(root, '[data-role="files"]'), filesHtml);
    GB.setText(GB.q(root, '[data-role="files-count"]'), `${selectedCount} of ${files.length} selected`);

    GB.setChecked(GB.q(root, '[data-role="fresh-confirm"]'), state.freshConfirm);
    GB.setChecked(GB.q(root, '[data-role="restore-confirm"]'), state.restoreConfirm);

    const freshDisabled = !state.freshConfirm || busy || !project?.projectFileExists || blocked || !selectedCount;
    GB.setDisabled(GB.q(root, '[data-action="fresh"]'), freshDisabled);
    GB.setDisabled(GB.q(root, '[data-action="fresh-logcat"]'), freshDisabled);

    const snapNameInput = GB.q(root, '[data-role="snap-name"]');
    GB.setValue(snapNameInput, state.snapName);
    GB.setDisabled(GB.q(root, '[data-action="snap-create"]'), busy || !state.snapName.trim() || !files.length);

    const kindMap = {
      named: { label: 'Snapshot', cls: 'gb-badge-info' },
      'fresh-run': { label: 'Fresh Run', cls: 'gb-badge-neutral' },
      'pre-restore': { label: 'Safety', cls: 'gb-badge-neutral' }
    };
    const snapshotsHtml = snapshots.map((snap) => {
      const kind = kindMap[snap.kind] || { label: 'Snapshot', cls: 'gb-badge-neutral' };
      const name = snap.name || '';
      return `<div class="gb-snaprow"><div class="gb-snaphead"><span class="gb-snapname" title="${GB.esc(name)}">${GB.esc(name)}</span><span class="gb-badge ${kind.cls}">${kind.label}</span></div><div class="gb-snapmeta">${snap.fileCount} file(s) · ${GB.esc(GBLogic.formatBytes(snap.bytes))} · ${GB.esc(new Date(snap.createdAt).toLocaleString())}</div><div class="gb-snapactions"><button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="snap-restore" data-id="${GB.esc(snap.id)}">Restore</button><button type="button" class="gb-btn gb-btn-warning gb-btn-sm" data-action="snap-restore-full" data-id="${GB.esc(snap.id)}" title="Also removes save files created after this snapshot">Full Restore</button><button type="button" class="gb-btn gb-btn-danger gb-btn-sm" data-action="snap-delete" data-id="${GB.esc(snap.id)}">Delete</button></div></div>`;
    }).join('');
    const snapshotsInfo = snapshots.length
      ? '<div class="gb-small gb-muted">Restore overwrites only the files stored in the snapshot. Full Restore also removes save files that were created after it.</div>'
      : '<div class="gb-small gb-muted">No snapshots yet.</div>';
    GB.setHtml(GB.q(root, '[data-role="snapshots"]'), snapshotsHtml + snapshotsInfo);

    const snapshotsRoot = GB.q(root, '[data-role="snapshots"]');
    if (snapshotsRoot) {
      snapshotsRoot.querySelectorAll('[data-action="snap-restore"], [data-action="snap-restore-full"]').forEach((button) => {
        GB.setDisabled(button, !state.restoreConfirm || busy || blocked);
      });
      snapshotsRoot.querySelectorAll('[data-action="snap-delete"]').forEach((button) => {
        GB.setDisabled(button, busy);
      });
    }

    const projectConfig = state.projectConfig;
    const suites = projectConfig?.tests?.suites ?? [];
    const suiteSelect = GB.q(root, '[data-role="suite"]');
    const suiteOptions = suites.length
      ? suites.map((item) => ({ value: item.id, label: item.label }))
      : [{ value: '', label: 'No test folders found' }];
    GB.setOptions(suiteSelect, suiteOptions, state.suite);

    const runnerBadge = GB.q(root, '[data-role="runner"]');
    GB.setText(runnerBadge, projectConfig?.tests?.runnerLabel || 'No test runner detected');

    const testsHint = GB.q(root, '[data-role="tests-hint"]');
    const hasRunner = Boolean(projectConfig?.tests?.runner);
    GB.show(testsHint, !hasRunner);
    if (testsHint) GB.setText(testsHint, 'Install gdUnit4 or GUT in addons/ to run tests from here.');

    const runSuite = GB.q(root, '[data-action="run-suite"]');
    GB.setDisabled(runSuite, busy || !project?.projectFileExists || !hasRunner || !state.suite);

    const summaries = GB.q(root, '[data-role="summaries"]');
    const summariesHtml = processes.filter((process) => process.summary).map((process) => {
      const summary = process.summary;
      const passed = summary?.passed ?? 0;
      const errors = summary?.errors ?? 0;
      const failures = summary?.failures ?? 0;
      const orphans = summary?.orphans ?? 0;
      const ok = errors + failures === 0;
      return `<div class="gb-row gb-row-between"><span class="gb-small">${GB.esc(process.label)}: passed ${passed} · errors ${errors} · failures ${failures} · orphans ${orphans}</span><span class="gb-badge ${ok ? 'gb-badge-ok' : 'gb-badge-danger'}">${ok ? 'Pass' : 'Fail'}</span></div>`;
    }).join('');
    GB.setHtml(summaries, summariesHtml);

    const running = processes.filter((process) => process.status === 'running');
    const procs = GB.q(root, '[data-role="procs"]');
    const procsHtml = running.length
      ? `<section class="gb-card"><div class="gb-card-head"><div class="gb-card-title"><span>Running</span></div></div><div class="gb-proc-list">${running.map((process) => `<div class="gb-proc"><span class="gb-dot gb-dot-ok"></span><span class="gb-proc-label">${GB.esc(process.label)} · running</span><button type="button" class="gb-btn gb-btn-danger gb-btn-sm" data-action="stop" data-id="${GB.esc(process.id)}">${GB.icon('stop')}<span>Stop</span></button></div>`).join('')}</div></section>`
      : '';
    GB.setHtml(procs, procsHtml);

    const fps = GB.q(root, '[data-role="fps"]');
    if (fps) GB.fps.update(fps, fpsProcess);
  }

  GB.registerView('godot', { mount, update });
})();
