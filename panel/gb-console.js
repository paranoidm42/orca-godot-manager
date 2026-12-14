(function () {
  'use strict';

  const GB = window.GB;
  const GBLogic = window.GBLogic;

  let mountedRoot = null;
  const els = {
    count: null,
    body: null,
    search: null,
    stream: null,
    copyBtn: null
  };

  function buildLineElement(line) {
    const row = document.createElement('div');
    row.className = 'gb-log-line gb-log-' + line.stream;

    const tag = document.createElement('span');
    tag.className = 'gb-log-tag';
    tag.textContent = '[' + line.id + ':' + line.stream + '] ';

    row.appendChild(tag);
    row.appendChild(document.createTextNode(line.text));
    return row;
  }

  function scrollToBottom() {
    if (!els.body) return;
    els.body.scrollTop = els.body.scrollHeight;
  }

  function rebuild() {
    const body = els.body;
    if (!body) return;

    body.innerHTML = '';

    const lines = GBLogic.filterConsoleOutput(
      GB.state.output,
      GB.state.logFilter,
      GB.state.logStream
    );
    const visible = lines.slice(-GBLogic.VISIBLE_CONSOLE_LINES);

    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'gb-console-empty';
      empty.textContent = 'No output yet.';
      body.appendChild(empty);
    } else {
      for (const line of visible) {
        body.appendChild(buildLineElement(line));
      }
    }

    scrollToBottom();
  }

  function append(line) {
    if (!els.body) return;

    const matches = GBLogic.filterConsoleOutput(
      [line],
      GB.state.logFilter,
      GB.state.logStream
    );
    if (matches.length === 0) return;

    const body = els.body;
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 24;

    const empty = body.querySelector('.gb-console-empty');
    if (empty) empty.remove();

    body.appendChild(buildLineElement(line));

    while (body.children.length > GBLogic.VISIBLE_CONSOLE_LINES) {
      body.removeChild(body.firstChild);
    }

    if (atBottom) scrollToBottom();
  }

  function mount(rootEl) {
    if (!rootEl || mountedRoot === rootEl) return;
    mountedRoot = rootEl;

    rootEl.innerHTML =
      '<div class="gb-card gb-console">' +
        '<div class="gb-card-head">' +
          '<div class="gb-card-title">' +
            GB.icon('terminal') +
            '<span>Live logs</span>' +
            '<span data-role="count" class="gb-muted gb-small">0/0</span>' +
          '</div>' +
          '<div class="gb-card-actions">' +
            '<button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="clear">' +
              GB.icon('eraser') +
              '<span>Clear</span>' +
            '</button>' +
            '<button type="button" class="gb-btn gb-btn-ghost gb-btn-sm" data-action="copy">' +
              GB.icon('copy') +
              '<span>Copy</span>' +
            '</button>' +
          '</div>' +
        '</div>' +
        '<div class="gb-console-tools">' +
          '<input class="gb-input gb-console-search" type="search" placeholder="Search logs…" aria-label="Search logs">' +
          '<select class="gb-select" aria-label="Log stream">' +
            '<option value="all">All streams</option>' +
            '<option value="stdout">stdout</option>' +
            '<option value="stderr">stderr</option>' +
            '<option value="system">system</option>' +
          '</select>' +
        '</div>' +
        '<div class="gb-console-body" data-role="body" role="log" aria-live="polite"></div>' +
      '</div>';

    els.count = GB.q(rootEl, '[data-role="count"]');
    els.body = GB.q(rootEl, '[data-role="body"]');
    els.search = GB.q(rootEl, '.gb-console-search');
    els.stream = GB.q(rootEl, '.gb-select');
    els.copyBtn = GB.q(rootEl, '[data-action="copy"]');

    rootEl.addEventListener('click', function (event) {
      const target = event.target;
      if (!target || !target.closest) return;

      const button = target.closest('[data-action]');
      if (!button || !rootEl.contains(button)) return;

      const action = button.getAttribute('data-action');
      if (action === 'clear') {
        GB.actions.clearOutput();
      } else if (action === 'copy') {
        GB.actions.copyConsole();
      }
    });

    if (els.search) {
      els.search.addEventListener('input', function () {
        GB.state.logFilter = els.search.value;
        rebuild();
        GB.set({});
      });
    }

    if (els.stream) {
      els.stream.addEventListener('change', function () {
        GB.state.logStream = els.stream.value;
        rebuild();
        GB.set({});
      });
    }

    rebuild();
  }

  function update(state) {
    const output = state.output || [];
    const filtered = GBLogic.filterConsoleOutput(
      output,
      state.logFilter,
      state.logStream
    );
    const visible = Math.min(filtered.length, GBLogic.VISIBLE_CONSOLE_LINES);

    if (els.count) {
      GB.setText(els.count, visible + '/' + output.length);
    }

    if (els.copyBtn) {
      GB.setDisabled(els.copyBtn, visible === 0);
    }

    if (els.search) {
      GB.setValue(els.search, state.logFilter);
    }

    if (els.stream) {
      GB.setValue(els.stream, state.logStream);
    }
  }

  GB.console = {
    mount: mount,
    append: append,
    rebuild: rebuild,
    update: update
  };

  GB.fps = {
    update: function (containerEl, process) {
      if (!containerEl) return;

      if (!process) {
        GB.setHtml(containerEl, '');
        return;
      }

      const target = GBLogic.FPS_TARGET;
      const samples = process.fpsSamples || [];
      const summary = GBLogic.summarizeFpsSamples(samples);
      const chart = summary ? GBLogic.buildFpsChart(samples) : null;
      const label = GB.esc(process.label);

      if (!summary || !chart) {
        GB.setHtml(
          containerEl,
          '<div class="gb-card gb-fps">' +
            '<div class="gb-card-head">' +
              '<div class="gb-card-title">FPS trend · ' + label + '</div>' +
            '</div>' +
            '<div class="gb-muted gb-small">Waiting for PERF fps samples…</div>' +
          '</div>'
        );
        return;
      }

      const currentClass = summary.current < target ? 'gb-badge-danger' : 'gb-badge-ok';
      const nowClass = summary.current < target ? 'gb-badge-danger' : 'gb-badge-neutral';
      const minClass = summary.minimum < target ? 'gb-badge-warn' : 'gb-badge-neutral';
      const belowClass = summary.belowTarget > 0 ? 'gb-badge-danger' : 'gb-badge-neutral';
      const height = chart.upperHeight + chart.lowerHeight;

      let rects = '';
      (chart.bars || []).forEach(function (bar, index) {
        if (!bar || bar.fps === null || bar.fps === undefined) return;

        const className = bar.below ? 'gb-fps-bar-low' : 'gb-fps-bar-ok';
        const x = index * 6 + 1;
        const y = chart.upperHeight - bar.upper;
        const barHeight = bar.upper + bar.lower;

        rects +=
          '<rect class="' + className + '"' +
            ' x="' + x + '"' +
            ' y="' + y + '"' +
            ' width="4"' +
            ' height="' + barHeight + '"' +
            ' rx="1"></rect>';
      });

      const ticks = (chart.ticks || []).map(function (tick) {
        return '<span>' + GB.esc(tick) + '</span>';
      }).join('');

      const html =
        '<div class="gb-card gb-fps">' +
          '<div class="gb-card-head">' +
            '<div class="gb-card-title">FPS trend · ' + label + '</div>' +
            '<span class="gb-badge ' + currentClass + '">' + summary.current.toFixed(1) + ' FPS</span>' +
          '</div>' +
          '<div class="gb-fps-stats">' +
            '<span class="gb-badge ' + nowClass + '">Now ' + summary.current.toFixed(1) + '</span>' +
            '<span class="gb-badge ' + minClass + '">Min ' + summary.minimum.toFixed(1) + '</span>' +
            '<span class="gb-badge gb-badge-neutral">Avg ' + summary.average.toFixed(1) + '</span>' +
            '<span class="gb-badge ' + belowClass + '">' + summary.belowTarget + ' below ' + target + '</span>' +
          '</div>' +
          '<svg class="gb-fps-svg" viewBox="0 0 360 ' + height + '" preserveAspectRatio="none" role="img" aria-label="FPS chart">' +
            rects +
            '<line class="gb-fps-target" x1="0" y1="' + chart.upperHeight + '" x2="360" y2="' + chart.upperHeight + '"></line>' +
          '</svg>' +
          '<div class="gb-muted gb-small">max ' + GB.esc(chart.maximum) + ' · target ' + target + '</div>' +
          '<div class="gb-fps-axis">' + ticks + '</div>' +
          '<div class="gb-muted gb-small">' + target + ' FPS target line · red bars below target · last ' + GBLogic.FPS_HISTORY_LIMIT + ' samples, ≥5s apart</div>' +
        '</div>';

      GB.setHtml(containerEl, html);
    }
  };
})();
