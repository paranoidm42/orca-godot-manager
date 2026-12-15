(function () {
  'use strict';

  var container = null;
  var running = false;
  var inflight = false;
  var fails = 0;
  var timer = null;
  var startedAt = 0;
  var imgEl = null;
  var statusEl = null;
  var btnEl = null;

  function errText(e) { return (e && e.message) ? e.message : String(e); }

  function stop(stepMessage) {
    running = false;
    inflight = false;
    if (timer) { clearTimeout(timer); timer = null; }
    if (stepMessage != null && statusEl) {
      statusEl.textContent = stepMessage;
    }
    updateButton();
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

  function schedule(delay, fn) {
    if (timer) { clearTimeout(timer); timer = null; }
    timer = setTimeout(fn, delay);
  }

  function requestSoon() {
    if (!running) return;
    if (inflight) return;
    schedule(120, tick);
  }

  function tick() {
    timer = null;
    if (!running) return;
    if (inflight) return;
    if (!GB.state.androidSerial) {
      stop('Select a device first');
      return;
    }
    if (!document.body.contains(container) || GB.state.view !== 'screen') {
      schedule(500, tick);
      return;
    }
    inflight = true;
    startedAt = Date.now();
    var serial = GB.state.androidSerial;
    GB.rpc('android.frame', { serial: serial }, 15000).then(function (res) {
      inflight = false;
      if (!running) return;
      if (res && res.ok) {
        fails = 0;
        var elapsed = Date.now() - startedAt;
        if (imgEl && res.image) {
          imgEl.src = 'data:image/png;base64,' + res.image;
          devW = res.width || 0; devH = res.height || 0;
          imgEl.style.display = '';
        }
        if (statusEl) {
          var w = res.width || (imgEl ? imgEl.naturalWidth : 0) || 0;
          var h = res.height || (imgEl ? imgEl.naturalHeight : 0) || 0;
          statusEl.textContent = w + '\u00d7' + h + ' \u00b7 ' + elapsed + ' ms';
        }
        schedule(Math.max(0, 150 - elapsed), tick);
      } else {
        fails++;
        var msg = (res && res.message) ? res.message : 'Frame failed';
        if (statusEl) statusEl.textContent = msg;
        if (fails >= 3) {
          stop(msg);
        } else {
          schedule(Math.max(0, 150 - (Date.now() - startedAt)), tick);
        }
      }
    }, function (e) {
      inflight = false;
      if (!running) return;
      fails++;
      var msg = errText(e);
      if (statusEl) statusEl.textContent = msg;
      if (fails >= 3) {
        stop(msg);
      } else {
        schedule(Math.max(0, 150 - (Date.now() - startedAt)), tick);
      }
    });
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
    tick();
  }

  function onToggle() {
    if (running) {
      stop(null);
    } else {
      start();
    }
  }

  function clientToDevice(clientX, clientY) {
    var rect = imgEl.getBoundingClientRect();
    var nw = devW || imgEl.naturalWidth || 0;
    var nh = devH || imgEl.naturalHeight || 0;
    if (!rect.width || !rect.height || !nw || !nh) return null;
    var x = (clientX - rect.left) / rect.width * nw;
    var y = (clientY - rect.top) / rect.height * nh;
    x = Math.max(0, Math.min(nw - 1, Math.round(x)));
    y = Math.max(0, Math.min(nh - 1, Math.round(y)));
    return { x: x, y: y };
  }

  var devW = 0, devH = 0;
  var pointer = { active: false, id: null, startX: 0, startY: 0, startTime: 0 };

  function onPointerDown(e) {
    if (!running) return;
    if (!imgEl) return;
    if (pointer.active) return;
    pointer.active = true;
    pointer.id = e.pointerId;
    pointer.startX = e.clientX;
    pointer.startY = e.clientY;
    pointer.startTime = Date.now();
    try { imgEl.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  }

  function sendTouch(payload) {
    var serial = GB.state.androidSerial;
    if (!serial) return;
    payload.serial = serial;
    GB.rpc('android.touch', payload, 15000).then(function (res) {
      if (res && !res.ok && statusEl && res.message) {
        statusEl.textContent = res.message;
      }
    }, function (e) {
      if (statusEl) statusEl.textContent = errText(e);
    }).then(function () {
      requestSoon();
    });
  }

  function onPointerUp(e) {
    if (!pointer.active || e.pointerId !== pointer.id) return;
    pointer.active = false;
    pointer.id = null;
    try { imgEl.releasePointerCapture(e.pointerId); } catch (_) {}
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
    try { imgEl.releasePointerCapture(e.pointerId); } catch (_) {}
  }

  function render() {
    var h = '';
    h += '<div class="gb-card-head"><div class="gb-card-title">' + GB.icon('eye') + ' Screen</div>';
    h += '<div class="gb-card-sub">Mirror the phone here. Click to tap, drag to swipe. Slow over a tunnel, fast over USB.</div></div>';
    h += '<div class="gb-row gb-wrap">';
    h += '<button class="' + (running ? 'gb-btn gb-btn-sm gb-btn-danger' : 'gb-btn gb-btn-sm gb-btn-primary') + '" data-action="toggle">';
    h += running ? (GB.icon('stop') + ' Stop') : (GB.icon('play') + ' Start');
    h += '</button>';
    h += '<span class="gb-small gb-muted" data-role="status"></span>';
    h += '</div>';
    h += '<div style="display:flex;gap:10px;align-items:flex-start">';
    h += '<div class="gb-live-wrap" style="flex:1 1 auto;min-width:0;text-align:center">';
    h += '<img data-role="screen" alt="Phone screen" draggable="false" style="max-width:100%;max-height:72vh;border-radius:8px;touch-action:none;cursor:pointer;display:none;user-select:none">';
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
  }

  function pressKey(key) {
    var serial = GB.state.androidSerial;
    if (!serial) { if (statusEl) statusEl.textContent = 'Select a device first'; return; }
    GB.rpc('android.key', { key: key, serial: serial }, 15000).then(function (r) {
      if (statusEl) statusEl.textContent = (r && r.message) || '';
      requestSoon();
    }, function (err) { if (statusEl) statusEl.textContent = (err && err.message) || String(err); });
  }

  function onClick(e) {
    var kb = e.target && e.target.closest ? e.target.closest('button[data-action="key"]') : null;
    if (kb) { pressKey(kb.getAttribute('data-key')); return; }
    var btn = e.target && e.target.closest ? e.target.closest('button[data-action="toggle"]') : null;
    if (!btn) return;
    onToggle();
  }

  function mount(el) {
    container = el;
    container.className = 'gb-card';
    render();
    updateButton();
    if (!container.__gbLive) {
      container.__gbLive = true;
      container.addEventListener('click', onClick);
      imgEl.addEventListener('pointerdown', onPointerDown);
      imgEl.addEventListener('pointerup', onPointerUp);
      imgEl.addEventListener('pointercancel', onPointerCancel);
    }
  }

  GB.liveView = { mount: mount };
  GB.views = GB.views || {};
  GB.views.screen = { mount: function (el) { var card = document.createElement('div'); el.appendChild(card); mount(card); } };
})();
