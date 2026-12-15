(function () {
  'use strict';

  var container = null;
  var running = false;
  var inflight = false;
  var fails = 0;
  var timer = null;
  var startedAt = 0;
  var imgEl = null;
  var canvasEl = null;
  var ctx = null;
  var statusEl = null;
  var btnEl = null;
  var selectEl = null;
  var deviceSignature = '';

  var mode = 'poll'; // 'poll' | 'stream'

  var canStream = typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';

  var decoder = null;
  var currentCodec = null;
  var waitKey = false;
  var keepaliveTimer = null;
  var watchdogTimer = null;
  var streamSubscribed = false;
  var gotFirstFrame = false;

  var frameCount = 0;
  var fpsTimer = null;
  var lastFps = 0;

  function errText(e) { return (e && e.message) ? e.message : String(e); }
  function noop() {}

  function setStatus(t) { if (statusEl) statusEl.textContent = t; }

  function clearTimers() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer = null; }
    if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
    if (fpsTimer) { clearInterval(fpsTimer); fpsTimer = null; }
  }

  function updateButton() {
    if (!btnEl) return;
    if (running) {
      btnEl.className = 'gb-btn gb-btn-sm gb-btn-danger';
      btnEl.innerHTML = GB.icon('stop') + ' Stop';
    } else {
      btnEl.className = 'gb-btn gb-btn-sm gb-btn-primary';
      btnEl.innerHTML = GB.icon('play') + ' Start';
    }
  }

  function stopStreamResources() {
    if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer = null; }
    if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
    if (fpsTimer) { clearInterval(fpsTimer); fpsTimer = null; }
    if (decoder) {
      try { decoder.close(); } catch (_) {}
      decoder = null;
    }
    currentCodec = null;
    waitKey = false;
    gotFirstFrame = false;
    lastFps = 0;
    frameCount = 0;
  }

  function stop(stepMessage) {
    running = false;
    inflight = false;
    clearTimers();
    if (mode === 'stream') {
      var serial = GB.state.androidSerial;
      try {
        GB.rpc('android.streamStop', serial ? { serial: serial } : undefined, 10000).then(noop, noop);
      } catch (_) {}
      stopStreamResources();
    }
    if (stepMessage != null) setStatus(stepMessage);
    updateButton();
  }

  function schedule(delay, fn) {
    if (timer) { clearTimeout(timer); timer = null; }
    timer = setTimeout(fn, delay);
  }

  function requestSoon() {
    if (!running) return;
    if (mode !== 'poll') return;
    if (inflight) return;
    schedule(120, tick);
  }

  function tick() {
    timer = null;
    if (!running) return;
    if (mode !== 'poll') return;
    if (inflight) return;
    if (!GB.state.androidSerial) {
      stop('Select a device first');
      return;
    }
    if (container && (!document.body.contains(container) || GB.state.view !== 'screen')) {
      schedule(500, tick);
      return;
    }
    inflight = true;
    startedAt = Date.now();
    var serial = GB.state.androidSerial;
    GB.rpc('android.frame', { serial: serial }, 15000).then(function (res) {
      inflight = false;
      if (!running || mode !== 'poll') return;
      if (res && res.ok) {
        fails = 0;
        var elapsed = Date.now() - startedAt;
        if (imgEl && res.image) {
          imgEl.src = 'data:image/png;base64,' + res.image;
          devW = res.width || 0; devH = res.height || 0;
          imgEl.style.display = '';
        }
        var w = res.width || (imgEl ? imgEl.naturalWidth : 0) || 0;
        var h = res.height || (imgEl ? imgEl.naturalHeight : 0) || 0;
        setStatus(w + '\u00d7' + h + ' \u00b7 ' + elapsed + ' ms');
        schedule(Math.max(0, 150 - elapsed), tick);
      } else {
        fails++;
        var msg = (res && res.message) ? res.message : 'Frame failed';
        setStatus(msg);
        if (fails >= 3) {
          stop(msg);
        } else {
          schedule(Math.max(0, 150 - (Date.now() - startedAt)), tick);
        }
      }
    }, function (e) {
      inflight = false;
      if (!running || mode !== 'poll') return;
      fails++;
      var msg = errText(e);
      setStatus(msg);
      if (fails >= 3) {
        stop(msg);
      } else {
        schedule(Math.max(0, 150 - (Date.now() - startedAt)), tick);
      }
    });
  }

  function startPoll() {
    mode = 'poll';
    if (canvasEl) canvasEl.style.display = 'none';
    if (imgEl) imgEl.style.display = '';
    fails = 0;
    tick();
  }

  function base64ToBytes(b64) {
    var bin = atob(b64);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function onFrame(frame) {
    try {
      var w = frame.displayWidth || 0;
      var h = frame.displayHeight || 0;
      if (canvasEl && (canvasEl.width !== w || canvasEl.height !== h)) {
        canvasEl.width = w;
        canvasEl.height = h;
      }
      if (!ctx && canvasEl) {
        try { ctx = canvasEl.getContext('2d'); } catch (_) { ctx = null; }
      }
      if (ctx) {
        try { ctx.drawImage(frame, 0, 0); } catch (e) { fallbackToPoll('Draw failed: ' + errText(e)); }
      }
      devW = w; devH = h;
      frameCount++;
      if (!gotFirstFrame) {
        gotFirstFrame = true;
        if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
        if (!fpsTimer) {
          fpsTimer = setInterval(function () {
            lastFps = frameCount;
            frameCount = 0;
            if (mode === 'stream' && devW && devH) {
              setStatus(devW + '\u00d7' + devH + ' \u00b7 live \u00b7 ' + lastFps + ' fps');
            }
          }, 1000);
        }
      }
    } catch (e) {
      try { frame.close(); } catch (_) {}
      return;
    }
    try { frame.close(); } catch (_) {}
  }

  function fallbackToPoll(message) {
    if (mode === 'poll') return;
    var stillRunning = running;
    stopStreamResources();
    try {
      GB.rpc('android.streamStop', undefined, 10000).then(noop, noop);
    } catch (_) {}
    mode = 'poll';
    if (canvasEl) canvasEl.style.display = 'none';
    if (imgEl) imgEl.style.display = '';
    if (message) setStatus(message);
    if (stillRunning) {
      startPoll();
    }
  }

  function onChunks(payload) {
    if (!running || mode !== 'stream') return;
    if (!payload) return;
    var serial = GB.state.androidSerial;
    if (payload.serial !== serial) return;
    if (payload.error) { fallbackToPoll(payload.error); return; }
    var items = payload.items;
    if (!items || !items.length) return;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item) continue;
      var bytes;
      try {
        bytes = base64ToBytes(item.data || '');
      } catch (e) {
        fallbackToPoll('Bad chunk: ' + errText(e));
        return;
      }
      if (item.codec) {
        var needNew = !decoder || decoder.state === 'closed' || item.codec !== currentCodec;
        if (needNew) {
          if (decoder) {
            try { decoder.close(); } catch (_) {}
            decoder = null;
          }
          try {
            /* eslint-disable no-new */
            decoder = new VideoDecoder({
              output: onFrame,
              error: function (e) {
                fallbackToPoll('Video decode failed: ' + (e && e.message ? e.message : e));
              }
            });
            decoder.configure({ codec: item.codec, optimizeForLatency: true, avc: { format: 'annexb' } });
            currentCodec = item.codec;
            waitKey = true;
          } catch (e) {
            decoder = null;
            currentCodec = null;
            fallbackToPoll('Video decode failed: ' + errText(e));
            return;
          }
        }
      }
      if (!decoder) continue;
      if (waitKey && !item.key) continue;
      if (item.key) waitKey = false;
      if (decoder.decodeQueueSize > 6 && !item.key) {
        waitKey = true;
        continue;
      }
      try {
        decoder.decode(new EncodedVideoChunk({
          type: item.key ? 'key' : 'delta',
          timestamp: (item.ts || 0) * 1000,
          data: bytes
        }));
      } catch (e) {
        fallbackToPoll('Decode failed: ' + errText(e));
        return;
      }
    }
  }

  function ensureStreamSubscribed() {
    if (streamSubscribed) return;
    streamSubscribed = true;
    try {
      window.orca.plugin.on('screen.chunks', onChunks);
    } catch (_) {}
  }

  function startStream() {
    mode = 'stream';
    if (imgEl) imgEl.style.display = 'none';
    if (canvasEl) { canvasEl.style.display = ''; }
    if (!ctx && canvasEl) {
      try { ctx = canvasEl.getContext('2d'); } catch (_) { ctx = null; }
    }
    gotFirstFrame = false;
    waitKey = true;
    currentCodec = null;
    frameCount = 0;
    lastFps = 0;
    ensureStreamSubscribed();
    var serial = GB.state.androidSerial;
    setStatus('Starting video\u2026');

    try {
      GB.rpc('android.streamStart', { serial: serial }, 20000).then(function (res) {
        if (!running || mode !== 'stream') return;
        if (!res || !res.ok) {
          fallbackToPoll((res && res.message) ? res.message : 'Video start failed, using screenshots.');
        }
      }, function (e) {
        if (!running || mode !== 'stream') return;
        fallbackToPoll(errText(e));
      });
    } catch (e) {
      fallbackToPoll('Video start failed: ' + errText(e));
      return;
    }

    if (keepaliveTimer) clearInterval(keepaliveTimer);
    keepaliveTimer = setInterval(function () {
      if (!running || mode !== 'stream') return;
      try {
        GB.rpc('android.streamStart', { serial: GB.state.androidSerial }, 10000).then(noop, noop);
      } catch (_) {}
    }, 5000);

    if (watchdogTimer) clearTimeout(watchdogTimer);
    watchdogTimer = setTimeout(function () {
      watchdogTimer = null;
      if (!running || mode !== 'stream') return;
      if (!gotFirstFrame) {
        fallbackToPoll('No video from the phone, using screenshots.');
      }
    }, 6000);
  }

  function start() {
    if (running) return;
    running = true;
    fails = 0;
    updateButton();
    if (!GB.state.androidSerial) {
      stop('Select a device first');
      return;
    }
    if (canStream) {
      startStream();
    } else {
      startPoll();
    }
  }

  function onToggle() {
    if (running) {
      stop(null);
    } else {
      start();
    }
  }

  function currentVisibleEl() {
    if (mode === 'stream') return canvasEl;
    return imgEl;
  }

  function clientToDevice(clientX, clientY) {
    var el = currentVisibleEl();
    if (!el) return null;
    var rect = el.getBoundingClientRect();
    var nw = devW || (imgEl ? imgEl.naturalWidth : 0) || 0;
    var nh = devH || (imgEl ? imgEl.naturalHeight : 0) || 0;
    if (!rect.width || !rect.height || !nw || !nh) return null;
    var x = (clientX - rect.left) / rect.width * nw;
    var y = (clientY - rect.top) / rect.height * nh;
    x = Math.max(0, Math.min(nw - 1, Math.round(x)));
    y = Math.max(0, Math.min(nh - 1, Math.round(y)));
    return { x: x, y: y };
  }

  var devW = 0, devH = 0;
  var pointer = { active: false, id: null, startX: 0, startY: 0, startTime: 0, targetEl: null };

  function onPointerDown(e) {
    if (!running) return;
    if (pointer.active) return;
    pointer.active = true;
    pointer.id = e.pointerId;
    pointer.startX = e.clientX;
    pointer.startY = e.clientY;
    pointer.startTime = Date.now();
    pointer.targetEl = e.currentTarget || currentVisibleEl();
    try { if (pointer.targetEl) pointer.targetEl.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  }

  function sendTouch(payload) {
    var serial = GB.state.androidSerial;
    if (!serial) return;
    payload.serial = serial;
    GB.rpc('android.touch', payload, 15000).then(function (res) {
      if (res && !res.ok && res.message) setStatus(res.message);
    }, function (e) {
      setStatus(errText(e));
    }).then(function () {
      requestSoon();
    });
  }

  function onPointerUp(e) {
    if (!pointer.active || e.pointerId !== pointer.id) return;
    pointer.active = false;
    pointer.id = null;
    var tEl = pointer.targetEl;
    pointer.targetEl = null;
    try { if (tEl) tEl.releasePointerCapture(e.pointerId); } catch (_) {}
    var start = clientToDevice(pointer.startX, pointer.startY);
    var end = clientToDevice(e.clientX, e.clientY);
    if (!start || !end) return;
    var dx = e.clientX - pointer.startX;
    var dy = e.clientY - pointer.startY;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var elapsed = Date.now() - pointer.startTime;
    if (dist < 10) {
      sendTouch({ kind: 'tap', x: end.x, y: end.y });
    } else {
      var ms = Math.max(80, Math.min(1500, elapsed));
      sendTouch({ kind: 'swipe', x: start.x, y: start.y, x2: end.x, y2: end.y, ms: ms });
    }
  }

  function onPointerCancel(e) {
    if (!pointer.active || e.pointerId !== pointer.id) return;
    pointer.active = false;
    pointer.id = null;
    var tEl = pointer.targetEl;
    pointer.targetEl = null;
    try { if (tEl) tEl.releasePointerCapture(e.pointerId); } catch (_) {}
  }

  function getDevicesForSelect() {
    var list = [];
    var src = (GB.state && GB.state.android && GB.state.android.devices) || [];
    for (var i = 0; i < src.length; i++) {
      var d = src[i];
      if (!d || d.state !== 'device') continue;
      var label = (d.model ? d.model + ' \u00b7 ' : '') + (d.serial || '');
      list.push({ value: d.serial, label: label });
    }
    return list;
  }

  function buildOptions(list, selected) {
    var opts = [{ value: '', label: 'Select a device', disabled: true }];
    if (!list.length) {
      opts.push({ value: '', label: 'No online device', disabled: true });
    } else {
      for (var i = 0; i < list.length; i++) opts.push({ value: list[i].value, label: list[i].label });
    }
    return opts;
  }

  function applyDeviceOptions(list, selected) {
    if (!selectEl) return;
    var opts = buildOptions(list, selected);
    if (typeof GB.setOptions === 'function') {
      try {
        GB.setOptions(selectEl, opts, selected);
        return;
      } catch (_) {}
    }
    var h = '';
    var found = false;
    for (var i = 0; i < opts.length; i++) {
      var o = opts[i];
      var sel = (o.value === selected) ? ' selected' : '';
      if (o.value === selected) found = true;
      h += '<option value="' + (GB.esc ? GB.esc(o.value) : o.value) + '"' +
        (o.disabled ? ' disabled' : '') + sel + '>' +
        (GB.esc ? GB.esc(o.label) : o.label) + '</option>';
    }
    if (!found && list.length) {
      // fallback ensured by caller
    }
    selectEl.innerHTML = h;
  }

  function syncDeviceSelect() {
    if (!selectEl) return;
    var list = getDevicesForSelect();
    var current = GB.state.androidSerial || '';
    var hasCurrent = false;
    for (var i = 0; i < list.length; i++) if (list[i].value === current) { hasCurrent = true; break; }
    var selected = current;
    if (!hasCurrent) {
      if (list.length) {
        selected = list[0].value;
        try { GB.set({ androidSerial: selected }); } catch (_) {}
      } else {
        selected = '';
      }
    }
    var sig = list.map(function (d) { return d.value + '|' + d.label + '|' + d.value; }).join(',') + '##' + selected;
    if (sig === deviceSignature) return;
    deviceSignature = sig;
    applyDeviceOptions(list, selected);
  }

  function onDeviceChange() {
    if (!selectEl) return;
    var val = selectEl.value;
    if (!val) return;
    try { GB.set({ androidSerial: val }); } catch (_) {}
    deviceSignature = '';
    if (running) {
      stop(null);
      start();
    }
  }

  function render() {
    var h = '';
    h += '<div class="gb-card-head"><div class="gb-card-title">' + GB.icon('eye') + ' Screen</div>';
    h += '<div class="gb-card-sub">Mirror the phone here. Click to tap, drag to swipe. Slow over a tunnel, fast over USB.</div></div>';
    h += '<div class="gb-row gb-wrap">';
    h += '<select class="gb-select" data-role="device" aria-label="Phone"></select>';
    h += '<button class="' + (running ? 'gb-btn gb-btn-sm gb-btn-danger' : 'gb-btn gb-btn-sm gb-btn-primary') + '" data-action="toggle">';
    h += running ? (GB.icon('stop') + ' Stop') : (GB.icon('play') + ' Start');
    h += '</button>';
    h += '<span class="gb-small gb-muted" data-role="status"></span>';
    h += '</div>';
    h += '<div style="display:flex;gap:10px;align-items:flex-start">';
    h += '<div class="gb-live-wrap" style="flex:1 1 auto;min-width:0;text-align:center">';
    h += '<img data-role="screen" alt="Phone screen" draggable="false" style="max-width:100%;max-height:78vh;border-radius:8px;touch-action:none;cursor:pointer;display:none;user-select:none">';
    h += '<canvas data-role="canvas" style="max-width:100%;max-height:78vh;border-radius:8px;touch-action:none;cursor:pointer;display:none;user-select:none"></canvas>';
    h += '</div>';
    h += '<div class="gb-live-keys" style="display:grid;gap:6px;width:76px;flex:0 0 76px">';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="home">Home</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="back">Back</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="recents">Recents</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="menu">Menu</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="rotate">Rotate</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="auto-rotate">Auto</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="power">Power</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="volume-up">Vol +</button>';
    h += '<button class="gb-btn gb-btn-ghost gb-btn-sm" data-action="key" data-key="volume-down">Vol −</button>';
    h += '</div></div>';
    GB.setHtml(container, h);
    btnEl = container.querySelector('button[data-action="toggle"]');
    statusEl = container.querySelector('[data-role="status"]');
    imgEl = container.querySelector('[data-role="screen"]');
    canvasEl = container.querySelector('[data-role="canvas"]');
    selectEl = container.querySelector('select[data-role="device"]');
    try { ctx = canvasEl ? canvasEl.getContext('2d') : null; } catch (_) { ctx = null; }
  }

  function restartStream() {
    if (!running || mode !== 'stream') return;
    stopStreamResources();
    var serial = GB.state.androidSerial;
    try {
      GB.rpc('android.streamStop', serial ? { serial: serial } : undefined, 10000).then(noop, noop);
    } catch (_) {}
    startStream();
  }

  function pressKey(key) {
    var serial = GB.state.androidSerial;
    if (!serial) { setStatus('Select a device first'); return; }
    GB.rpc('android.key', { key: key, serial: serial }, 15000).then(function (r) {
      if (r && r.message) setStatus(r.message);
      if (mode === 'stream') {
        if (key === 'rotate' || key === 'auto-rotate') {
          if (timer) { clearTimeout(timer); timer = null; }
          timer = setTimeout(function () {
            timer = null;
            if (running && mode === 'stream') restartStream();
          }, 700);
        }
      } else {
        requestSoon();
      }
    }, function (err) { setStatus((err && err.message) || String(err)); });
  }

  function onClick(e) {
    if (!e.target || !e.target.closest) return;
    var kb = e.target.closest('button[data-action="key"]');
    if (kb) { pressKey(kb.getAttribute('data-key')); return; }
    var btn = e.target.closest('button[data-action="toggle"]');
    if (!btn) return;
    onToggle();
  }

  function mount(el) {
    container = el;
    container.className = 'gb-card';
    render();
    updateButton();
    // initial device options + signature
    try {
      var list = getDevicesForSelect();
      var current = GB.state.androidSerial || '';
      var hasCurrent = false;
      for (var i = 0; i < list.length; i++) if (list[i].value === current) { hasCurrent = true; break; }
      var selected = current;
      if (!hasCurrent && list.length) {
        selected = list[0].value;
        try { GB.set({ androidSerial: selected }); } catch (_) {}
      } else if (!list.length) {
        selected = '';
      }
      deviceSignature = list.map(function (d) { return d.value + '|' + d.label + '|' + d.value; }).join(',') + '##' + selected;
      applyDeviceOptions(list, selected);
    } catch (_) {}
    if (!container.__gbLive) {
      container.__gbLive = true;
      container.addEventListener('click', onClick);
      if (selectEl) selectEl.addEventListener('change', onDeviceChange);
      var targets = [imgEl, canvasEl];
      for (var t = 0; t < targets.length; t++) {
        var el2 = targets[t];
        if (!el2) continue;
        el2.addEventListener('pointerdown', onPointerDown);
        el2.addEventListener('pointerup', onPointerUp);
        el2.addEventListener('pointercancel', onPointerCancel);
      }
    }
  }

  function update(state) {
    if (!selectEl) return;
    if (typeof document !== 'undefined' && document.activeElement === selectEl) return;
    try { syncDeviceSelect(); } catch (_) {}
  }

  GB.liveView = { mount: mount };
  GB.views = GB.views || {};
  GB.views.screen = {
    mount: function (el) { var card = document.createElement('div'); el.appendChild(card); mount(card); },
    update: update
  };
})();
