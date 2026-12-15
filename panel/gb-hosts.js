(function () {
  'use strict';
  var CARD_TITLE = 'Device servers';
  var adminEl = null, androidEl = null;
  var hosts = [], links = [], scans = {};
  var inputValue = '', portValue = '', jumpValue = '', keyValue = '', busy = false, activeEl = null, restoring = false, restoreTimer = null;
  var adminMsg = '', androidMsg = '', loaded = false;
  function esc(v) { return GB.esc(v == null ? '' : String(v)); }
  function reBtn(t, s, d) { return '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="reconnect" data-target="' + esc(t) + '" data-serial="' + esc(s) + '"' + d + '>' + GB.icon('refresh') + ' Reconnect</button>'; }
  function errText(e) { return (e && e.message) ? e.message : String(e); }
  function isRemote(host) { return host === ((GB.state && GB.state.settings && GB.state.settings.remoteDeviceTarget) || '').trim(); }
  function hintFor(el) {
    var msg = el === adminEl ? adminMsg : androidMsg;
    return busy && activeEl === el ? 'Working…' : esc(msg);
  }

  function render() {
    if (adminEl) {
      var dis = busy ? ' disabled' : '';
      var h = '<div class="gb-card-title">' + GB.icon('server') + ' ' + CARD_TITLE + '</div>';
      h += '<div class="gb-card-sub">Servers whose adb devices you manage on the Android tab. Key login only.</div>';
      h += '<div class="gb-row gb-wrap"><input class="gb-input gb-mono gb-grow" aria-label="Server" placeholder="user@192.168.1.10" value="' + esc(inputValue) + '"' + (busy ? ' disabled' : '') + '>';
      h += '<button class="gb-btn gb-btn-sm gb-btn-primary" data-action="add"' + dis + '>' + GB.icon('link') + ' Add server</button></div>';
      h += '<div class="gb-row"><input class="gb-input gb-mono" aria-label="SSH port" placeholder="Port (22)" inputmode="numeric" style="max-width:96px" value="' + esc(portValue) + '"' + (busy ? ' disabled' : '') + '><input class="gb-input gb-mono gb-grow" aria-label="SSH key" placeholder="Key file (optional): ~/.ssh/id_ed25519" value="' + esc(keyValue) + '"' + (busy ? ' disabled' : '') + '></div>';
      h += '<div class="gb-row"><input class="gb-input gb-mono gb-grow" aria-label="Jump host" placeholder="Jump host (optional): user@bastion" value="' + esc(jumpValue) + '"' + (busy ? ' disabled' : '') + '></div>';
      h += '<div class="gb-hint">' + hintFor(adminEl) + '</div>';
      for (var i = 0; i < hosts.length; i++) {
        var host = hosts[i];
        h += '<div class="gb-row gb-wrap"><div class="gb-grow"><strong>' + esc(host) + '</strong></div>';
        if (isRemote(host)) h += '<span class="gb-badge gb-badge-neutral">Remote SSH AVD</span>';
        h += '<button class="gb-btn gb-btn-sm gb-btn-danger" data-action="remove" data-target="' + esc(host) + '"' + dis + '>' + GB.icon('trash') + ' Remove</button>';
        h += '</div>';
      }
      GB.setHtml(adminEl, h);
    }
    if (androidEl) {
      var dis2 = busy ? ' disabled' : '';
      var a = '';
      a += '<div class="gb-card-head"><div class="gb-card-title">' + GB.icon('server') + ' ' + CARD_TITLE + '</div>';
      a += '<div class="gb-card-sub">Use phones and emulators attached to adb on your other servers. Key login only.</div></div>';
      a += '<div class="gb-hint">' + hintFor(androidEl) + '</div>';
      if (!hosts.length) a += '<div class="gb-hint">Add a server in Settings.</div>';
      for (var k = 0; k < hosts.length; k++) {
        var hst = hosts[k];
        var scan = scans[hst] || null;
        var scanSerials = {};
        if (scan) for (var s = 0; s < scan.length; s++) scanSerials[scan[s].serial] = true;
        a += '<div class="gb-row gb-wrap" style="margin-top:12px"><div class="gb-grow"><strong>' + esc(hst) + '</strong></div>';
        a += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="scan" data-target="' + esc(hst) + '"' + dis2 + '>' + GB.icon('refresh') + ' Scan</button></div>';
        var hostLinks = (links || []).filter(function (l) { return l && l.target === hst; });
        for (var j = 0; j < hostLinks.length; j++) {
          var l = hostLinks[j];
          if (l.serial && !scanSerials[l.serial]) {
            a += '<div class="gb-row gb-wrap"><div class="gb-grow"><div>' + esc(l.serial) + '</div>';
            a += '<div class="gb-small gb-muted">' + esc('127.0.0.1:' + l.localPort) + '</div></div>';
            a += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="disconnect" data-target="' + esc(hst) + '" data-serial="' + esc(l.serial) + '"' + dis2 + '>' + GB.icon('stop') + ' Disconnect</button>' + reBtn(hst, l.serial, dis2) + '</div>';
          }
        }
        if (scan) {
          for (var d = 0; d < scan.length; d++) {
            var dev = scan[d];
            a += '<div class="gb-row gb-wrap"><div class="gb-grow"><div>' + esc(dev.model || dev.serial) + '</div>';
            a += '<div class="gb-small gb-muted">' + esc(dev.serial) + ' · ' + esc(dev.state) + '</div></div>';
            if (dev.localSerial) {
              a += '<span class="gb-badge gb-badge-ok">' + esc(dev.localSerial) + '</span>';
              a += '<button class="gb-btn gb-btn-sm gb-btn-ghost" data-action="disconnect" data-target="' + esc(hst) + '" data-serial="' + esc(dev.serial) + '"' + dis2 + '>' + GB.icon('stop') + ' Disconnect</button>' + reBtn(hst, dev.serial, dis2);
            } else if (dev.state === 'device') {
              a += '<button class="gb-btn gb-btn-sm gb-btn-success" data-action="connect" data-target="' + esc(hst) + '" data-serial="' + esc(dev.serial) + '"' + dis2 + '>' + GB.icon('link') + ' Connect</button>';
            } else {
              a += '<span class="gb-badge gb-badge-warn">' + esc(dev.state) + '</span>';
            }
            a += '</div>';
          }
        }
      }
      GB.setHtml(androidEl, a);
    }
  }
  async function refreshList() {
    var res = await GB.rpc('hosts.list', {});
    hosts = (res && res.hosts) || [];
    links = (res && res.links) || [];
  }
  async function scanHost(target) {
    try {
      var res = await GB.rpc('hosts.scan', { target: target }, 30000);
      scans[target] = (res && res.devices) || [];
      return (res && res.message) || 'Scanned';
    } catch (e) { return errText(e); }
  }
  async function run(fn, el) {
    if (busy) return;
    busy = true;
    activeEl = el;
    render();
    try {
      var msg = await fn();
      if (el === adminEl) adminMsg = msg || '';
      else androidMsg = msg || '';
    } catch (e) {
      if (el === adminEl) adminMsg = errText(e); else androidMsg = errText(e);
    } finally {
      busy = false;
      activeEl = null;
      render();
    }
  }
  async function firstLoad() {
    if (loaded) return;
    loaded = true;
    try { await refreshList(); } catch (e) { adminMsg = errText(e); }
    render();
    for (var i = 0; i < hosts.length; i++) await scanHost(hosts[i]);
    render();
  }
  function startRestoreTimer() {
    if (restoreTimer) return;
    restoreTimer = setInterval(async function () {
      if (restoring || busy || !links.length) return;
      if (!GB.state || GB.state.view !== 'android') return;
      restoring = true;
      try {
        var res = await GB.rpc('hosts.restore', undefined, 30000);
        if (res && res.restored) GB.actions.refreshAndroid();
      } catch (_) {}
      finally { restoring = false; }
    }, 10000);
  }
  function onClick(e, admin) {
    var btn = e.target && e.target.closest ? e.target.closest('button[data-action]') : null;
    if (!btn || busy) return;
    var action = btn.getAttribute('data-action');
    var target = btn.getAttribute('data-target');
    var serial = btn.getAttribute('data-serial');
    var el = admin ? adminEl : androidEl;
    if (action === 'add') {
      var val = inputValue.trim();
      if (!val) { run(async function () { return 'Type the server in the first box (user@host). Port, key and jump host are the optional boxes below.'; }, el); return; }
      if (keyValue.trim() && keyValue.indexOf('@') > -1 && !/[\\/]/.test(keyValue)) { run(async function () { return 'The key box wants a key file path, not user@host.'; }, el); return; }
      run(async function () {
        if (portValue.trim() || keyValue.trim() || jumpValue.trim()) {
          // port and key live in ~/.ssh/config under a gb-… name, which becomes the server entry
          var conn = await GB.rpc('server.connect', { host: val, port: portValue.trim(), key: keyValue.trim(), jump: jumpValue.trim() }, 60000);
          if (!conn.ok) return conn.message;
          val = conn.target; portValue = ''; keyValue = ''; jumpValue = '';
        }
        var res = await GB.rpc('hosts.add', { target: val });
        inputValue = '';
        await refreshList();
        render();
        await scanHost(val);
        return (res && res.message) || 'Added';
      }, el);
    } else if (action === 'remove') {
      run(async function () {
        var res = await GB.rpc('hosts.remove', { target: target });
        delete scans[target];
        await refreshList();
        return (res && res.message) || 'Removed';
      }, el);
    } else if (action === 'scan') {
      run(async function () { return await scanHost(target); }, el);
    } else if (action === 'connect') {
      run(async function () {
        var res = await GB.rpc('hosts.connect', { target: target, serial: serial }, 90000);
        try { if (GB.actions && GB.actions.refreshAndroid) GB.actions.refreshAndroid(); } catch (_) {}
        await refreshList();
        await scanHost(target);
        return (res && res.message) || 'Connected';
      }, el);
    } else if (action === 'reconnect') {
      run(async function () {
        await GB.rpc('hosts.disconnect', { target: target, serial: serial }, 60000);
        var res = await GB.rpc('hosts.connect', { target: target, serial: serial }, 90000);
        try { if (GB.actions && GB.actions.refreshAndroid) GB.actions.refreshAndroid(); } catch (_) {}
        await refreshList();
        await scanHost(target);
        return (res && res.message) || 'Reconnected';
      }, el);
    } else if (action === 'disconnect') {
      run(async function () {
        var res = await GB.rpc('hosts.disconnect', { target: target, serial: serial }, 60000);
        try { if (GB.actions && GB.actions.refreshAndroid) GB.actions.refreshAndroid(); } catch (_) {}
        await refreshList();
        await scanHost(target);
        return (res && res.message) || 'Disconnected';
      }, el);
    }
  }
  function mountAdmin(container) {
    adminEl = container;
    container.addEventListener('input', function (e) {
      var label = e.target && e.target.getAttribute ? e.target.getAttribute('aria-label') : '';
      if (label === 'Server') inputValue = e.target.value;
      else if (label === 'SSH port') portValue = e.target.value;
      else if (label === 'SSH key') keyValue = e.target.value;
      else if (label === 'Jump host') jumpValue = e.target.value;
    });
    container.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.getAttribute && e.target.getAttribute('aria-label') === 'Server') {
        e.preventDefault();
        var addBtn = container.querySelector('[data-action="add"]');
        if (addBtn) addBtn.click();
      }
    });
    container.addEventListener('click', function (e) { onClick(e, true); });
    render();
    firstLoad();
  }
  function mount(container) { container.className = 'gb-card';
    androidEl = container;
    container.addEventListener('click', function (e) { onClick(e, false); });
    render(); firstLoad();
  }

  startRestoreTimer();
  GB.hostsCard = { mount: mount, mountAdmin: mountAdmin };
})();
