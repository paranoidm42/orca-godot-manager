(function () {
  'use strict';
  var LIMIT = 2147483648, CHUNK = 42000, MAX_RETRY = 30;
  var statusList = null, input = null, box = null;
  var queue = Promise.resolve(), guarded = false, lastSend = 0;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function errText(e) { return (e && e.message) ? e.message : String(e); }
  function isRate(e) {
    var m = errText(e).toLowerCase();
    return m.indexOf('too many') >= 0 || m.indexOf('rate_limited') >= 0;
  }
  function randomId() {
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789', out = '', a = new Uint8Array(16);
    crypto.getRandomValues(a);
    for (var i = 0; i < 16; i++) out += chars[a[i] % chars.length];
    return out;
  }
  function setStatus(line, text) {
    if (!line || !line.status) return;
    if (line.cancelled && text !== 'Cancelled') return;
    line.status.textContent = text == null ? '' : String(text);
  }
  function removeCancel(line) {
    if (line && line.button && line.button.parentNode) line.button.parentNode.removeChild(line.button);
    if (line) line.button = null;
  }
  function pruneLines() {
    while (statusList && statusList.children.length > 5) {
      var victim = null;
      for (var i = 0; i < statusList.children.length; i++) {
        var child = statusList.children[i];
        if (!child.__line || !child.__line.busy) { victim = child; break; }
      }
      if (!victim) break;
      statusList.removeChild(victim);
    }
  }
  function addLine(file) {
    var el = document.createElement('div');
    var nm = document.createElement('span');
    var st = document.createElement('span');
    var line;
    nm.textContent = file.name + ' — ';
    el.appendChild(nm);
    el.appendChild(st);
    line = { el: el, status: st, busy: true, cancelled: false, button: null, job: null };
    el.__line = line;
    statusList.appendChild(el);
    pruneLines();
    return line;
  }
  function progressText(offset, size) {
    var pct = size > 0 ? Math.min(100, Math.floor(offset * 100 / size)) : 100;
    return pct + '% (slow path through Orca)';
  }
  function workingText(direct) {
    return 'Copying…' + (direct ? ' (full speed, from this PC)' : '');
  }
  function toBase64(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      var end = Math.min(i + 0x8000, bytes.length);
      for (var j = i; j < end; j++) bin += String.fromCharCode(bytes[j]);
    }
    return btoa(bin);
  }
  function gap() {
    var wait = 120 - (Date.now() - lastSend);
    return wait > 0 ? sleep(wait) : Promise.resolve();
  }
  async function rpcRetry(name, inputData, timeout, job) {
    var attempt = 0;
    while (true) {
      if (job && job.cancelled) return null;
      try {
        return await GB.rpc(name, inputData, timeout);
      } catch (e) {
        if (job && job.cancelled) return null;
        if (!isRate(e) || attempt >= MAX_RETRY) throw e;
        attempt++;
        await sleep(2000);
        if (job && job.cancelled) return null;
      }
    }
  }
  async function sendChunk(inputData, job) {
    var attempt = 0;
    while (true) {
      if (job && job.cancelled) return null;
      await gap();
      if (job && job.cancelled) return null;
      lastSend = Date.now();
      try {
        return await GB.rpc('android.upload', inputData, 30000);
      } catch (e) {
        if (job && job.cancelled) return null;
        if (!isRate(e) || attempt >= MAX_RETRY) throw e;
        attempt++;
        await sleep(2000);
        if (job && job.cancelled) return null;
      }
    }
  }
  function cancelRemote(job) {
    rpcRetry('android.uploadCancel', { id: job.id }, 30000).catch(function () {});
  }
  function cancelJob(job, line) {
    if (!job || job.cancelled) return;
    job.cancelled = true;
    line.cancelled = true;
    setStatus(line, 'Cancelled');
    removeCancel(line);
    if (job.sent) cancelRemote(job);
  }
  async function processFile(file, serial, line, job) {
    var running = false;
    try {
      if (job.cancelled) { setStatus(line, 'Cancelled'); return; }
      if (!serial) { setStatus(line, 'Select a device first.'); return; }
      if (file.size > LIMIT) { setStatus(line, 'File is larger than 2 GB.'); return; }
      running = true;
      line.el.classList.add('gb-muted');
      var offset = 0, state = '', message = '', direct = false;
      setStatus(line, progressText(offset, file.size));
      do {
        if (job.cancelled) return;
        var buf = await file.slice(offset, offset + CHUNK).arrayBuffer();
        if (job.cancelled) return;
        var bytes = new Uint8Array(buf);
        job.sent = true;
        var res = await sendChunk({
          id: job.id, serial: serial, name: file.name, size: file.size,
          modified: file.lastModified, offset: offset, data: toBase64(bytes)
        }, job);
        if (job.cancelled) { cancelRemote(job); return; } // the worker may only now know this id
        if (job.cancelled) return;
        if (!res || res.ok === false) {
          setStatus(line, (res && res.message) || 'Upload failed');
          return;
        }
        if (res.direct) direct = true;
        offset += bytes.length;
        state = res.state || state;
        message = res.message || message;
        setStatus(line, progressText(offset, file.size));
        if (state === 'working') break;
        if (offset >= file.size) break;
      } while (true);
      while (state === 'working') {
        if (job.cancelled) return;
        setStatus(line, workingText(direct));
        await sleep(2000);
        if (job.cancelled) return;
        var st = await rpcRetry('android.uploadStatus', { id: job.id }, 30000, job);
        if (job.cancelled) return;
        if (st && st.direct) direct = true;
        if (st && st.ok === false) {
          setStatus(line, st.message || 'Upload failed');
          return;
        }
        state = (st && st.state) || '';
        message = (st && st.message) || message;
        if (state === 'working') setStatus(line, workingText(direct));
      }
      if (job.cancelled) return;
      setStatus(line, message || 'Done');
    } catch (e) {
      setStatus(line, errText(e));
    } finally {
      if (running) line.el.classList.remove('gb-muted');
      line.busy = false;
      removeCancel(line);
      pruneLines();
    }
  }
  function enqueue(files) {
    if (!files || !files.length) return;
    for (var i = 0; i < files.length; i++) {
      (function (file) {
        var serial = (GB.state && GB.state.androidSerial) ? GB.state.androidSerial : '';
        var line = addLine(file);
        var job = { id: randomId(), cancelled: false, sent: false };
        var btn = document.createElement('button');
        line.job = job;
        btn.type = 'button';
        btn.className = 'gb-btn gb-btn-ghost gb-btn-sm';
        btn.textContent = 'Cancel';
        btn.setAttribute('aria-label', 'Cancel ' + file.name);
        btn.addEventListener('click', function () { cancelJob(job, line); });
        line.el.appendChild(btn);
        line.button = btn;
        setStatus(line, 'Waiting…');
        queue = queue.then(function () { return processFile(file, serial, line, job); });
      })(files[i]);
    }
  }
  function guardWindow() {
    if (guarded) return;
    guarded = true;
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });
  }
  function mount(container) {
    guardWindow();
    while (container.firstChild) container.removeChild(container.firstChild);

    box = document.createElement('button');
    box.type = 'button';
    box.className = 'gb-dropzone';
    box.innerHTML = GB.icon('download') + ' <span>Drop files here or click to choose</span><br><small>Files are copied to Download on the selected device. Nothing is installed.</small>';

    input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.style.display = 'none';

    statusList = document.createElement('div');
    statusList.className = 'gb-small';
    statusList.setAttribute('role', 'status');
    statusList.setAttribute('aria-live', 'polite');

    box.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () { enqueue(input.files); input.value = ''; });
    box.addEventListener('dragover', function (e) { e.preventDefault(); box.classList.add('is-over'); });
    box.addEventListener('dragleave', function () { box.classList.remove('is-over'); });
    box.addEventListener('drop', function (e) {
      e.preventDefault();
      box.classList.remove('is-over');
      enqueue(e.dataTransfer && e.dataTransfer.files);
    });

    container.appendChild(box);
    container.appendChild(input);
    container.appendChild(statusList);
  }

  window.GB = window.GB || {};
  window.GB.dropZone = { mount: mount };
})();
