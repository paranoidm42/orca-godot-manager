(function () {
  'use strict';

  const VIEW_NAMES = ['godot', 'android', 'screen', 'web', 'settings'];
  let initialized = false;

  function onlineDeviceCount(state) {
    const devices = state && state.android && Array.isArray(state.android.devices)
      ? state.android.devices
      : [];
    return devices.filter(function (device) {
      return device && device.state === 'device';
    }).length;
  }

  function runningProcessCount(state) {
    const processes = state && Array.isArray(state.processes) ? state.processes : [];
    return processes.filter(function (process) {
      return process && process.status === 'running';
    }).length;
  }

  function activeProjectLabel(state) {
    const resolution = state && state.resolution ? state.resolution : null;
    let label = '';

    if (resolution && Array.isArray(resolution.projects)) {
      const active = resolution.projects.find(function (project) {
        return project && project.active;
      });
      if (active && active.label) label = active.label;
    }

    if (!label && resolution && resolution.activePath) {
      const path = String(resolution.activePath).replace(/[\\/]+$/, '');
      const parts = path.split(/[\\/]+/);
      label = parts[parts.length - 1] || path;
    }

    return label || 'no project';
  }

  function noticeTitle(notice) {
    const tone = notice.tone || 'neutral';
    if (notice.hint && notice.hint.title) return notice.hint.title;
    if (tone === 'danger') return 'Error';
    if (tone === 'success') return 'Done';
    if (tone === 'warning') return 'Warning';
    return 'Info';
  }

  function renderNotice(notice) {
    if (!notice) return '';

    const tone = notice.tone || 'neutral';
    const hint = notice.hint || null;
    const title = noticeTitle(notice);
    let body = '';

    if (hint) {
      body += '<div>' + GB.esc(hint.what || '') + '</div>';
      body += '<div>What to do: ' + GB.esc(hint.todo || '') + '</div>';
      if (hint.raw) {
        body += '<details class="gb-details"><summary>Raw output</summary><pre class="gb-pre">' +
          GB.esc(hint.raw) +
          '</pre></details>';
      }
    } else {
      body = GB.esc(notice.text || '');
    }

    return '<div class="gb-callout gb-callout-' + GB.esc(tone) + '">' +
      '<div class="gb-row gb-row-between">' +
      '<div class="gb-callout-title">' + GB.esc(title) + '</div>' +
      '<button type="button" class="gb-btn gb-btn-ghost gb-btn-icon gb-btn-sm" aria-label="Dismiss" data-action="dismiss-notice">×</button>' +
      '</div>' +
      '<div class="gb-callout-body">' + body + '</div>' +
      '</div>';
  }

  GB.shell = {
    update: function (state) {
      state = state || GB.state || {};

      const tabs = document.querySelectorAll('#gb-tabs .gb-tab[data-view]');
      tabs.forEach(function (tab) {
        const active = tab.dataset.view === state.view;
        GB.setClass(tab, 'is-active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.tabIndex = active ? 0 : -1;
      });

      VIEW_NAMES.forEach(function (name) {
        const viewEl = document.getElementById('gb-view-' + name);
        if (viewEl) GB.show(viewEl, name === state.view);
      });

      const consoleEl = document.getElementById('gb-console');
      if (consoleEl) GB.show(consoleEl, state.view !== 'settings' && state.view !== 'screen');
      if (GB.console && typeof GB.console.update === 'function') {
        GB.console.update(state);
      }

      const online = onlineDeviceCount(state);
      const countEl = document.querySelector('[data-role="android-count"]');
      if (countEl) {
        GB.setText(countEl, String(online));
        GB.show(countEl, online > 0);
      }

      const noticeEl = document.getElementById('gb-notice');
      if (noticeEl) GB.setHtml(noticeEl, renderNotice(state.notice));

      const statusRoot = document.getElementById('gb-statusbar') || document;
      const connected = !!(state.android && state.android.connected);
      const connDot = statusRoot.querySelector('[data-role="conn-dot"]');
      if (connDot) {
        connDot.className = connected ? 'gb-dot gb-dot-ok' : 'gb-dot gb-dot-off';
      }

      GB.setText(statusRoot.querySelector('[data-role="conn"]'), connected ? 'connected' : 'disconnected');
      GB.setText(statusRoot.querySelector('[data-role="devices"]'), online + ' device(s)');
      GB.setText(statusRoot.querySelector('[data-role="running"]'), runningProcessCount(state) + ' running');

      const targetEl = statusRoot.querySelector('[data-role="target"]');
      if (targetEl) {
        GB.setText(targetEl, activeProjectLabel(state));
        targetEl.title = state.resolution && state.resolution.activePath
          ? state.resolution.activePath
          : '';
      }

      GB.show(statusRoot.querySelector('[data-role="busy"]'), !!state.busy);
    }
  };

  function activateTab(view) {
    if (!view) return;

    GB.set({ view: view, notice: null });

    if ((view === 'android' || view === 'screen' || view === 'settings') && GB.actions && typeof GB.actions.refreshAndroid === 'function') {
      GB.actions.refreshAndroid();
    } else if (view === 'web' && GB.actions && typeof GB.actions.refreshWeb === 'function') {
      GB.actions.refreshWeb();
    }
  }

  function setupTabs() {
    const tabsRoot = document.getElementById('gb-tabs');
    if (!tabsRoot) return;

    tabsRoot.addEventListener('click', function (event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const tab = target.closest('.gb-tab[data-view]');
      if (!tab || !tabsRoot.contains(tab)) return;

      event.preventDefault();
      activateTab(tab.dataset.view);
    });

    tabsRoot.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const tab = target.closest('.gb-tab[data-view]');
      if (!tab || !tabsRoot.contains(tab)) return;

      const tabs = Array.prototype.slice.call(
        tabsRoot.querySelectorAll('.gb-tab[data-view]')
      );
      const index = tabs.indexOf(tab);
      if (index === -1) return;

      const offset = event.key === 'ArrowRight' ? 1 : -1;
      const nextIndex = (index + offset + tabs.length) % tabs.length;
      const next = tabs[nextIndex];
      if (!next) return;

      event.preventDefault();
      next.focus();
      activateTab(next.dataset.view);
    });
  }

  function setupNoticeDismiss() {
    const noticeEl = document.getElementById('gb-notice');
    if (!noticeEl) return;

    noticeEl.addEventListener('click', function (event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const button = target.closest('[data-action="dismiss-notice"]');
      if (!button || !noticeEl.contains(button)) return;

      event.preventDefault();
      GB.set({ notice: null });
    });
  }

  function init() {
    if (initialized) return;
    initialized = true;

    document.querySelectorAll('[data-icon]').forEach(function (el) {
      el.innerHTML = GB.icon(el.dataset.icon);
    });

    VIEW_NAMES.forEach(function (name) {
      const view = GB.views && GB.views[name];
      if (!view || typeof view.mount !== 'function') {
        console.error('Missing GB view:', name);
        return;
      }
      view.mount(document.getElementById('gb-view-' + name));
    });

    if (GB.console && typeof GB.console.mount === 'function') {
      GB.console.mount(document.getElementById('gb-console'));
    }

    setupTabs();
    setupNoticeDismiss();

    if (GB.actions && typeof GB.actions.bootstrap === 'function') {
      GB.actions.bootstrap();
    }
    GB.set({});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
