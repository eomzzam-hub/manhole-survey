/* app.js — PipeOne Manhole (맨홀조사) offline DXF field survey PWA */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var qsa = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var TWO_PI = Math.PI * 2;
  var FONT_STACK = 'system-ui, -apple-system, "Noto Sans KR", "Noto Sans CJK KR", "Malgun Gothic", sans-serif';

  /* ============ small utils ============ */
  function toast(msg, type, ms) {
    var wrap = $('toastWrap');
    var d = document.createElement('div');
    d.className = 'toast' + (type ? ' ' + type : '');
    d.textContent = msg;
    wrap.appendChild(d);
    setTimeout(function () { d.style.opacity = '0'; d.style.transition = 'opacity .25s'; setTimeout(function () { d.remove(); }, 260); }, ms || 2400);
  }
  function download(blob, name) {
    var a = document.createElement('a');
    var url = URL.createObjectURL(blob);
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 3000);
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function stampNow() {
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
  }
  function sanitizeFileName(s) { return String(s).replace(/[\\/:*?"<>|\s]+/g, '_'); }
  function fmtM(n) { return (Math.round(n * 100) / 100).toFixed(2); }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  /* Block the synthetic "ghost click" that mobile browsers fire right after a canvas tap
     (it would otherwise land on a button of the bottom sheet that just opened). */
  function guardGhostClick(ms) {
    var h = function (e) { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', h, true);
    setTimeout(function () { window.removeEventListener('click', h, true); }, ms || 450);
  }
  var confirmCb = null;
  function showConfirm(title, msg, onYes, yesLabel) {
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    $('confirmYes').textContent = yesLabel || '확인';
    confirmCb = onYes;
    $('confirmDialog').classList.remove('hidden');
  }

  /* ============ IndexedDB (safe) ============ */
  var IDB = (function () {
    var dbp = null;
    function open() {
      if (dbp) return dbp;
      dbp = new Promise(function (res, rej) {
        try {
          var r = indexedDB.open('pipeone-manhole', 1);
          r.onupgradeneeded = function () {
            var db = r.result;
            if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
            if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
            if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
          };
          r.onsuccess = function () { res(r.result); };
          r.onerror = function () { rej(r.error); };
        } catch (e) { rej(e); }
      });
      return dbp;
    }
    function get(store, key) {
      return open().then(function (db) {
        return new Promise(function (res) { var q = db.transaction(store, 'readonly').objectStore(store).get(key); q.onsuccess = function () { res(q.result); }; q.onerror = function () { res(undefined); }; });
      }).catch(function () { return undefined; });
    }
    function put(store, val, key) {
      return open().then(function (db) {
        return new Promise(function (res, rej) { var tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(val, key); tx.oncomplete = function () { res(); }; tx.onerror = function () { rej(tx.error); }; });
      }).catch(function () {});
    }
    function del(store, key) {
      return open().then(function (db) {
        return new Promise(function (res) { var tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key); tx.oncomplete = function () { res(); }; tx.onerror = function () { res(); }; });
      }).catch(function () {});
    }
    function getAll(store) {
      return open().then(function (db) {
        return new Promise(function (res) { var q = db.transaction(store, 'readonly').objectStore(store).getAll(); q.onsuccess = function () { res(q.result || []); }; q.onerror = function () { res([]); }; });
      }).catch(function () { return []; });
    }
    return { get: get, put: put, del: del, getAll: getAll };
  })();

  /* ============ state ============ */
  function defaultSettings() {
    return {
      layerName: '_HT_맨홀조사', textHeight: 0.7, textColor: 84, textStyle: 'auto', depthText: true, depthHeight: 1.0,
      crs: 'EPSG:5186', offX: 0, offY: 0, textScale: 1.0, statusOverlay: true
    };
  }
  var state = {
    fileName: '', hash: '', bytes: null, model: null,
    manholes: [], newManholes: {}, saved: {},
    settings: defaultSettings(), layerVis: {}, lastSaved: null,
    photos: {}, photoUrls: {},
    activeId: null, mode: 'idle', moveTargetId: null,
    rotateMode: false,
    gps: { on: false, lat: null, lon: null, acc: null, x: null, y: null, heading: null, abs: false, watchId: null, err: '' },
    nextNewNum: 1,
    sheet: null, // open manhole form state
    crsNote: ''
  };
  var view = { cx: 0, cy: 0, scale: 1, rot: 0 }; // cx,cy = shifted coords (world - R.ox/oy)
  var R = { ox: 0, oy: 0, cells: new Map(), textCells: new Map(), cs: 120, layerColors: [], aciCache: {}, W: 0, H: 0, dpr: 1, drawing: false };
  var canvas = null, ctx = null, dirty = true, rafPending = false;

  /* ============ ACI colors ============ */
  function adaptAci(aci, dark) {
    var key = aci + (dark ? 'd' : '');
    if (R.aciCache[key]) return R.aciCache[key];
    var css;
    if (!aci || aci === 7) css = '#2A2635';
    else if (aci > 255 || aci < 0) css = '#2A2635';
    else {
      var v = DXFIO.ACI[aci] || 0x808080;
      var r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
      var lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum > 0.62) { var f = 0.46 / lum; r = Math.round(r * f); g = Math.round(g * f); b = Math.round(b * f); }
      else if (lum > 0.5) { var f2 = 0.5 / lum; r = Math.round(r * f2); g = Math.round(g * f2); b = Math.round(b * f2); }
      css = 'rgb(' + r + ',' + g + ',' + b + ')';
    }
    R.aciCache[key] = css;
    return css;
  }

  /* ============ render index ============ */
  function addPrimToPath(path, p) {
    var ox = R.ox, oy = R.oy, i;
    if (p.k === 0) {
      path.moveTo(p.x1 - ox, p.y1 - oy); path.lineTo(p.x2 - ox, p.y2 - oy);
    } else if (p.k === 1) {
      var pts = p.pts;
      if (pts.length < 4) return;
      path.moveTo(pts[0] - ox, pts[1] - oy);
      for (i = 2; i < pts.length; i += 2) path.lineTo(pts[i] - ox, pts[i + 1] - oy);
      if (p.closed) path.closePath();
    } else if (p.k === 2) {
      path.moveTo(p.cx - ox + p.r, p.cy - oy);
      path.arc(p.cx - ox, p.cy - oy, p.r, 0, TWO_PI);
    } else if (p.k === 3) {
      path.moveTo(p.cx - ox + p.r * Math.cos(p.a0), p.cy - oy + p.r * Math.sin(p.a0));
      path.arc(p.cx - ox, p.cy - oy, p.r, p.a0, p.a1);
    } else if (p.k === 4) {
      path.moveTo(p.x - ox + 0.45, p.y - oy);
      path.arc(p.x - ox, p.y - oy, 0.45, 0, TWO_PI);
    }
  }
  function buildRenderIndex(model) {
    var b = model.bbox;
    R.ox = (b.minx + b.maxx) / 2; R.oy = (b.miny + b.maxy) / 2;
    R.cells.clear(); R.textCells.clear();
    var cs = R.cs, ox = R.ox, oy = R.oy;
    var prims = model.prims, i;
    for (i = 0; i < prims.length; i++) {
      var p = prims[i];
      var x0 = Math.floor((p.minx - ox) / cs), x1 = Math.floor((p.maxx - ox) / cs);
      var y0 = Math.floor((p.miny - oy) / cs), y1 = Math.floor((p.maxy - oy) / cs);
      if (x1 - x0 > 60) x1 = x0 + 60; if (y1 - y0 > 60) y1 = y0 + 60;
      var ck = p.l + ':' + (p.c || 0);
      for (var cx = x0; cx <= x1; cx++) {
        for (var cy = y0; cy <= y1; cy++) {
          var key = cx * 100003 + cy;
          var bucket = R.cells.get(key);
          if (!bucket) { bucket = new Map(); R.cells.set(key, bucket); }
          var path = bucket.get(ck);
          if (!path) { path = new Path2D(); bucket.set(ck, path); }
          addPrimToPath(path, p);
        }
      }
    }
    var texts = model.texts;
    for (i = 0; i < texts.length; i++) {
      var t = texts[i];
      var mx = (t.minx + t.maxx) / 2, my = (t.miny + t.maxy) / 2;
      var kx = Math.floor((mx - ox + 30) / cs), ky = Math.floor((my - oy + 30) / cs);
      var tk = kx * 100003 + ky;
      var arr = R.textCells.get(tk);
      if (!arr) { arr = []; R.textCells.set(tk, arr); }
      arr.push(i);
    }
    R.buckets = R.cells; R.tbuckets = R.textCells;
  }

  /* ============ view helpers ============ */
  function resizeCanvas() {
    if (!canvas) return;
    var rect = canvas.getBoundingClientRect();
    var W = Math.max(1, Math.round(rect.width)), H = Math.max(1, Math.round(rect.height));
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    R.W = W; R.H = H; R.dpr = dpr;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    dirty = true; scheduleDraw();
  }
  function w2s(wx, wy) {
    var dx = (wx - R.ox) - view.cx, dy = (wy - R.oy) - view.cy;
    var c = Math.cos(view.rot), s = Math.sin(view.rot);
    return [R.W / 2 + (dx * c + dy * s) * view.scale, R.H / 2 + (dx * s - dy * c) * view.scale];
  }
  function s2w(sx, sy) {
    var rx = (sx - R.W / 2) / view.scale, ry = (sy - R.H / 2) / view.scale;
    var c = Math.cos(view.rot), s = Math.sin(view.rot);
    var dx = rx * c + ry * s, dy = rx * s - ry * c;
    return [dx + view.cx + R.ox, dy + view.cy + R.oy];
  }
  function fitToBBox(b, pad) {
    if (!b) return;
    var W = R.W || 390, H = R.H || 700;
    var bw = Math.max(1, b.maxx - b.minx), bh = Math.max(1, b.maxy - b.miny);
    var s = Math.min(W / bw, H / bh) * (pad || 0.88);
    view.scale = Math.max(0.01, s);
    view.cx = (b.minx + b.maxx) / 2 - R.ox;
    view.cy = (b.miny + b.maxy) / 2 - R.oy;
    scheduleDraw(); saveSessionSoon();
  }
  function fitAll() {
    if (!state.model) return;
    fitToBBox(state.model.bbox, 0.9);
  }
  function fitManholes() {
    var ms = allManholes(); if (!ms.length) { fitAll(); return; }
    var b = { minx: Infinity, miny: Infinity, maxx: -Infinity, maxy: -Infinity };
    ms.forEach(function (m) { var p = getPos(m); if (p.x < b.minx) b.minx = p.x; if (p.x > b.maxx) b.maxx = p.x; if (p.y < b.miny) b.miny = p.y; if (p.y > b.maxy) b.maxy = p.y; });
    fitToBBox(b, 0.92);
  }

  /* ============ draw ============ */
  function draw() {
    dirty = false;
    if (!ctx) return;
    var W = R.W, H = R.H, dpr = R.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);
    if (!state.model) return;

    // visible world AABB (absolute)
    var c0 = s2w(0, 0), c1 = s2w(W, 0), c2 = s2w(0, H), c3 = s2w(W, H);
    var minx = Math.min(c0[0], c1[0], c2[0], c3[0]), maxx = Math.max(c0[0], c1[0], c2[0], c3[0]);
    var miny = Math.min(c0[1], c1[1], c2[1], c3[1]), maxy = Math.max(c0[1], c1[1], c2[1], c3[1]);
    var cs = R.cs, ox = R.ox, oy = R.oy;
    var gx0 = Math.floor((minx - ox) / cs) - 1, gx1 = Math.floor((maxx - ox) / cs) + 1;
    var gy0 = Math.floor((miny - oy) / cs) - 1, gy1 = Math.floor((maxy - oy) / cs) + 1;
    var scale = view.scale;
    var layers = state.model.layers;
    var vis = layerVisArray();

    // ---- geometry ----
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(view.rot);
    ctx.scale(scale, -scale);
    ctx.translate(-view.cx, -view.cy);
    var lw = 1.05 / scale;
    ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (var gx = gx0; gx <= gx1; gx++) {
      for (var gy = gy0; gy <= gy1; gy++) {
        var bucket = R.cells.get(gx * 100003 + gy);
        if (!bucket) continue;
        bucket.forEach(function (path, ck) {
          var sep = ck.indexOf(':');
          var li = +ck.slice(0, sep), aci = +ck.slice(sep + 1);
          if (!vis[li]) return;
          var baseCol = aci || (layers[li] ? layers[li].color : 7);
          ctx.strokeStyle = adaptAci(baseCol);
          ctx.stroke(path);
        });
      }
    }
    ctx.restore();

    // ---- text ----
    var minPx = 3.0, maxTexts = 3000, drawn = 0;
    var textScale = state.settings.textScale || 1;
    var tminx = Math.floor((minx - ox - 30) / cs) - 1, tmaxx = Math.floor((maxx - ox + 30) / cs) + 1;
    var tminy = Math.floor((miny - oy - 30) / cs) - 1, tmaxy = Math.floor((maxy - oy + 30) / cs) + 1;
    var texts = state.model.texts;
    ctx.textBaseline = 'alphabetic';
    var lastFont = '';
    for (var tx = tminx; tx <= tmaxx && drawn < maxTexts; tx++) {
      for (var ty = tminy; ty <= tmaxy && drawn < maxTexts; ty++) {
        var arr = R.textCells.get(tx * 100003 + ty);
        if (!arr) continue;
        for (var k = 0; k < arr.length && drawn < maxTexts; k++) {
          var t = texts[arr[k]];
          if (!vis[t.l]) continue;
          var px = t.h * scale * textScale;
          if (px < minPx || px > 600) continue;
          var p = w2s(t.ax !== undefined && (t.ha || t.va) ? t.ax : t.x, t.ay !== undefined && (t.ha || t.va) ? t.ay : t.y);
          var margin = px * t.text.length;
          if (p[0] < -margin || p[0] > W + margin || p[1] < -px * 2 || p[1] > H + px * 2) continue;
          var layer = layers[t.l];
          var col = adaptAci(t.c || (layer ? layer.color : 7));
          ctx.fillStyle = col;
          var fontStr = '500 ' + px.toFixed(1) + 'px ' + FONT_STACK;
          if (fontStr !== lastFont) { ctx.font = fontStr; lastFont = fontStr; }
          ctx.save();
          ctx.translate(p[0], p[1]);
          if (t.rot) ctx.rotate(view.rot - t.rot);
          ctx.textAlign = t.ha === 1 ? 'center' : t.ha === 2 ? 'right' : 'left';
          ctx.textBaseline = t.va === 3 ? 'top' : t.va === 2 ? 'middle' : t.va === 1 ? 'bottom' : 'alphabetic';
          ctx.fillText(t.text, 0, 0);
          ctx.restore();
          drawn++;
        }
      }
    }

    // ---- manhole status overlay (screen space) ----
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state.settings.statusOverlay) {
      var r = Math.max(2.2, Math.min(7.5, scale * 9));
      var ms = allManholes();
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        var pos = getPos(m);
        var sp = w2s(pos.x, pos.y);
        if (sp[0] < -20 || sp[0] > W + 20 || sp[1] < -20 || sp[1] > H + 20) continue;
        var st = getStatus(m);
        ctx.beginPath(); ctx.arc(sp[0], sp[1], r + 1.7, 0, TWO_PI);
        ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fill();
        ctx.beginPath(); ctx.arc(sp[0], sp[1], r, 0, TWO_PI);
        ctx.fillStyle = STATUS_COLORS[st] || STATUS_COLORS.none; ctx.fill();
        if (m.id === state.activeId) {
          ctx.beginPath(); ctx.arc(sp[0], sp[1], r + 5.5, 0, TWO_PI);
          ctx.strokeStyle = '#4F1B87'; ctx.lineWidth = 2.5; ctx.stroke();
        }
      }
    }

    // ---- GPS ----
    if (state.gps.on && state.gps.x != null) {
      var gp = w2s(state.gps.x, state.gps.y);
      var accPx = state.gps.acc ? Math.min(Math.max(state.gps.acc * scale, 8), 220) : 0;
      if (accPx) {
        ctx.beginPath(); ctx.arc(gp[0], gp[1], accPx, 0, TWO_PI);
        ctx.fillStyle = 'rgba(37,99,235,.10)'; ctx.fill();
        ctx.strokeStyle = 'rgba(37,99,235,.35)'; ctx.lineWidth = 1; ctx.stroke();
      }
      if (state.gps.heading != null) {
        // translucent heading cone
        var ang = (state.gps.heading - 90) * Math.PI / 180 + view.rot;
        ctx.save();
        ctx.translate(gp[0], gp[1]); ctx.rotate(ang);
        var grad = ctx.createRadialGradient(0, 0, 4, 0, 0, 66);
        grad.addColorStop(0, 'rgba(37,99,235,.42)'); grad.addColorStop(1, 'rgba(37,99,235,0)');
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 66, -0.55, 0.55); ctx.closePath();
        ctx.fillStyle = grad; ctx.fill();
        ctx.restore();
      }
      ctx.beginPath(); ctx.arc(gp[0], gp[1], 9, 0, TWO_PI); ctx.fillStyle = 'rgba(37,99,235,.22)'; ctx.fill();
      ctx.beginPath(); ctx.arc(gp[0], gp[1], 5.5, 0, TWO_PI); ctx.fillStyle = '#2563EB'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    }

    var nb = $('northBadge');
    nb.style.transform = 'rotate(' + view.rot + 'rad)';
  }
  function scheduleDraw() {
    dirty = true;
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () { rafPending = false; if (dirty) draw(); });
  }
  function layerVisArray() {
    var layers = state.model.layers, out = new Array(layers.length);
    for (var i = 0; i < layers.length; i++) out[i] = state.layerVis[layers[i].name] !== false;
    return out;
  }

  /* ============ manhole model ============ */
  var STATUS_COLORS = { done: '#0E9F6E', blocked: '#DC2626', unconfirmed: '#E8790C', new: '#C79A3E', none: '#9CA3AF', dummy: '#6B7280' };
  var STATUS_LABEL = { done: '조사완료', blocked: '개폐불가', unconfirmed: '확인불가', new: '신규추가', none: '미조사', dummy: '번호오류' };
  var DUMMY_NO = '2147483647';

  function allManholes() {
    var out = state.manholes.slice();
    var keys = Object.keys(state.newManholes);
    for (var i = 0; i < keys.length; i++) out.push(state.newManholes[keys[i]]);
    return out;
  }
  function findManhole(id) {
    if (id == null) return null;
    if (id[0] === 'n') return state.newManholes[id] || null;
    if (id[0] === 'm') return state.manholes[+id.slice(1)] || null;
    return null;
  }
  function getPos(m) {
    var s = state.saved[m.id];
    if (s && s.x != null) return { x: s.x, y: s.y };
    return { x: m.x, y: m.y };
  }
  function basePos(m) { return { x: m.x, y: m.y }; }
  function getNo(m) {
    var s = state.saved[m.id];
    if (s && s.no) return s.no;
    return m.no;
  }
  function getStatus(m) {
    if (m.dummy && !(state.saved[m.id] && state.saved[m.id].no)) {
      var sv = state.saved[m.id];
      if (!sv) return 'dummy';
    }
    var s = state.saved[m.id];
    if (m.isNew) return 'new';
    if (s) return s.mode === 'blocked' ? 'blocked' : s.mode === 'unconfirmed' ? 'unconfirmed' : 'done';
    if (m.gis) return m.gis.status;
    if (m.dummy) return 'dummy';
    return 'none';
  }
  function isCounted(m) { return !(m.dummy && !(state.saved[m.id] && state.saved[m.id].no)); }

  function updateProgress() {
    var ms = allManholes();
    var total = 0, done = 0, blocked = 0, unconf = 0, none = 0, nw = 0, dummy = 0;
    ms.forEach(function (m) {
      if (m.isNew) { nw++; return; }
      if (!isCounted(m)) { dummy++; return; }
      total++;
      var st = getStatus(m);
      if (st === 'done') done++; else if (st === 'blocked') blocked++; else if (st === 'unconfirmed') unconf++; else none++;
    });
    var complete = done + blocked + unconf;
    $('pbDone').textContent = complete;
    $('pbTotal').textContent = total;
    return { total: total, done: done, blocked: blocked, unconf: unconf, none: none, newCount: nw, dummy: dummy, complete: complete };
  }

  /* ============ form <-> record ============ */
  var CIRC = ['1호', '2호', '3호', '4호', '5호'];
  var CIRC_SUB = { '1호': 'Ø900', '2호': 'Ø1200', '3호': 'Ø1500', '4호': 'Ø1800', '5호': 'Ø2100' };
  var SQ = ['특1호', '특2호', '특3호', '특4호', '특5호'];
  var SQ_SUB = { '특1호': '600×900', '특2호': '1200×1200', '특3호': '1400×1200', '특4호': '1800×1200', '특5호': 'D×1200' };
  var MATS = ['주철', '철판', '스틸', '콘크리트', '직접입력'];
  var AB_MAIN = ['이상없음', '연결관접합부', '연결관돌출', '표면손상', '주변부파손', '토사퇴적', '잡석', '지장물', '모르타르', '수위', '매몰'];
  var AB_EXTRA = ['주위파손', '추락방지', '사다리파손', '오수뚜껑', '균열', '뿌리침입', '타관통과'];
  var AB_LABEL = { '수위': '수위(숫자입력)', '이상없음': '이상없음' };
  var BLOCK_REASONS = ['교통방해', '밀폐', '주차', '진입불가', '매몰', '기타'];
  var UNCONF_REASONS = ['맨홀확인불가', '매몰'];

  function cleanBlockReason(tok) {
    if (!tok) return '';
    var m = /^개폐불가\((.*)\)$/.exec(tok);
    return m ? m[1] : tok;
  }
  function formFromManhole(m) {
    var g = m.gis;
    var f = {
      mode: 'done', no: '', material: '', materialCustom: '', lid: '', lidCustom: '',
      innerType: '', innerLabel: '', specialD: '', actualW: '', actualH: '', otherLabel: '', note: '',
      ladder: '', invert: '', fall: '', in1: '', in2: '', in3: '', out: '',
      abnormal: [], water: '', blockReason: '', x: null, y: null
    };
    if (m.isNew && /^NEW-/.test(m.no)) f.no = m.no;
    if (g) {
      f.mode = g.status === 'blocked' ? 'blocked' : g.status === 'unconfirmed' ? 'unconfirmed' : 'done';
      if (MATS.indexOf(g.material) >= 0) f.material = g.material; else if (g.material) { f.material = '직접입력'; f.materialCustom = g.material; }
      if (g.lidSize === '648') f.lid = '648'; else if (g.lidSize) { f.lid = '직접입력'; f.lidCustom = g.lidSize; }
      if (g.innerType === '원형') { f.innerType = '원형'; f.innerLabel = g.innerLabel; }
      else if (g.innerType === '사각') { f.innerType = '사각'; f.innerLabel = g.innerLabel; }
      else if (g.innerLabel) { f.innerType = '기타'; f.otherLabel = g.innerLabel; }
      f.ladder = g.ladder || ''; f.invert = g.invert || ''; f.fall = g.fall || '';
      f.out = g.depth || '';
      f.blockReason = cleanBlockReason(g.blockReason);
      (g.abnormal || []).forEach(function (tok) {
        if (tok.indexOf('개폐불가') === 0) return;
        if (tok === '맨홀확인불가' || tok === '매몰') { if (f.mode === 'unconfirmed' && tok === f.blockReason) return; }
        var wm = /^수위\s*(-?\d+)?$/.exec(tok);
        if (wm) { f.water = wm[1] || ''; return; }
        if (f.abnormal.indexOf(tok) < 0) f.abnormal.push(tok);
      });
      if (f.mode === 'unconfirmed' && f.blockReason === '매몰' && f.abnormal.indexOf('매몰') >= 0) {
        f.abnormal = f.abnormal.filter(function (t) { return t !== '매몰'; });
      }
    }
    if (f.mode === 'unconfirmed' && !f.blockReason) f.blockReason = '맨홀확인불가';
    return f;
  }
  function saveFormToRecord(m, form) {
    var rec = {
      mode: form.mode, no: form.no || '', material: form.material, materialCustom: form.materialCustom,
      lid: form.lid, lidCustom: form.lidCustom, innerType: form.innerType, innerLabel: form.innerLabel,
      specialD: form.specialD, actualW: form.actualW, actualH: form.actualH, otherLabel: form.otherLabel, note: form.note,
      ladder: form.ladder, invert: form.invert, fall: form.fall,
      in1: form.in1, in2: form.in2, in3: form.in3, out: form.out,
      abnormal: form.abnormal.slice(), water: form.water, blockReason: form.blockReason,
      updatedAt: Date.now()
    };
    if (form.x != null && form.y != null) { rec.x = form.x; rec.y = form.y; }
    return rec;
  }
  function recordToForm(rec) {
    return {
      mode: rec.mode, no: rec.no || '', material: rec.material || '', materialCustom: rec.materialCustom || '',
      lid: rec.lid || '', lidCustom: rec.lidCustom || '', innerType: rec.innerType || '', innerLabel: rec.innerLabel || '',
      specialD: rec.specialD || '', actualW: rec.actualW || '', actualH: rec.actualH || '', otherLabel: rec.otherLabel || '',
      note: rec.note || '', ladder: rec.ladder || '', invert: rec.invert || '', fall: rec.fall || '',
      in1: rec.in1 || '', in2: rec.in2 || '', in3: rec.in3 || '', out: rec.out || '',
      abnormal: (rec.abnormal || []).slice(), water: rec.water || '', blockReason: rec.blockReason || '',
      x: rec.x != null ? rec.x : null, y: rec.y != null ? rec.y : null
    };
  }
  function fmtDepth(v) {
    v = String(v == null ? '' : v).trim().replace(',', '.');
    return v === '' ? '-' : v;
  }
  function matText(f) { return (f.material === '직접입력' ? f.materialCustom : f.material || '').trim() || '-'; }
  function lidText(f) { return (f.lid === '직접입력' ? f.lidCustom : f.lid || '').trim() || '-'; }
  function innerText(f) {
    if (f.innerType === '원형') return f.innerLabel ? ('원형' + f.innerLabel.replace(/^원형/, '')) : '-';
    if (f.innerType === '사각') {
      if (!f.innerLabel) return '-';
      if (f.innerLabel === '특5호' && f.specialD.trim()) return '특5호(D' + f.specialD.trim() + ')';
      return f.innerLabel;
    }
    if (f.innerType === '기타') {
      var w = f.actualW.trim(), h = f.actualH.trim();
      if (w && h) return '기타(' + w + '×' + h + ')';
      if (f.otherLabel.trim()) return f.otherLabel.trim();
      return f.note && !f.otherLabel ? '기타' : '기타';
    }
    return '-';
  }
  function collectAbnormal(f) {
    var out = [];
    for (var i = 0; i < f.abnormal.length; i++) {
      var t = f.abnormal[i];
      if (t === '수위') continue;
      out.push(t);
    }
    if (f.abnormal.indexOf('수위') >= 0 || f.water.trim() !== '') {
      if (f.abnormal.indexOf('이상없음') < 0 || f.water.trim() !== '') out.push('수위' + f.water.trim());
    }
    return out;
  }
  function buildRecordText(no, f, depthFallbackOk) {
    no = (no || '-').trim() || '-';
    if (f.mode === 'blocked') {
      var r = (f.blockReason || '').trim();
      return '-/-/-/-/-/-/' + no + '/' + (r ? '개폐불가(' + r + ')' : '개폐불가');
    }
    if (f.mode === 'unconfirmed') {
      var r2 = (f.blockReason || '맨홀확인불가').trim();
      return '-/-/-/-/-/-/' + no + '/' + r2;
    }
    var parts = [
      matText(f), lidText(f), innerText(f),
      '사다리:' + (f.ladder || '-'), '인버트:' + (f.invert || '-'), '추락방지:' + (f.fall || '-'),
      '유입1:' + fmtDepth(f.in1), '유출:' + fmtDepth(f.out), no, '유입2:' + fmtDepth(f.in2), '유입3:' + fmtDepth(f.in3)
    ];
    var ab = collectAbnormal(f);
    if (ab.length) parts.push('이상:' + ab.join(','));
    if (f.note.trim()) parts.push('실측:' + f.note.trim());
    return parts.join('/');
  }

  /* GIS change detection */
  function computeChanges(m, f) {
    var g = m.gis; if (!g) return [];
    var out = [];
    function add(key, label, oldV, newV) {
      oldV = (oldV == null ? '' : String(oldV)).trim(); newV = (newV == null ? '' : String(newV)).trim();
      if (oldV === '' || oldV === '-') return;
      if (oldV !== newV) out.push({ key: key, label: label, old: oldV, new: newV === '' ? '-' : newV });
    }
    add('material', '재질', g.material, matText(f) === '-' ? '' : matText(f));
    add('lid', '뚜껑', g.lidSize, lidText(f) === '-' ? '' : lidText(f));
    var curInner = innerText(f); if (curInner === '-') curInner = '';
    var gInner = g.innerRaw || '';
    if (g.innerType === '원형' && curInner.indexOf('원형') === 0) curInner = curInner.replace(/^원형/, '');
    add('inner', '내부크기', gInner, curInner);
    add('ladder', '사다리', g.ladder, f.ladder === '-' ? '' : f.ladder);
    add('invert', '인버트', g.invert, f.invert === '-' ? '' : f.invert);
    add('fall', '추락방지', g.fall, f.fall === '-' ? '' : f.fall);
    add('depth', '유출깊이', g.depth, f.out);
    var gTokens = (g.abnormal || []).filter(function (t) { return t.indexOf('개폐불가') !== 0 && t !== '맨홀확인불가' && t !== '매몰' || (g.status === 'done' && t === '매몰'); })
      .map(function (t) { var wm = /^수위\s*(-?\d+)?$/.exec(t); return wm ? '수위' + (wm[1] || '') : t; }).filter(function (t) { return t.length > 0; });
    var cTokens = collectAbnormal(f);
    if (g.status === 'done') {
      var a = gTokens.slice().sort().join(','), b = cTokens.slice().sort().join(',');
      if (gTokens.length && a !== b) out.push({ key: 'abnormal', label: '이상항목', old: gTokens.join(','), new: cTokens.join(',') || '-' });
    }
    if (g.status !== f.mode) out.push({ key: 'mode', label: '상태', old: STATUS_LABEL[g.status] || g.status, new: STATUS_LABEL[f.mode] || f.mode });
    return out;
  }

  /* ============ hit test & tap ============ */
  function findManholeAt(sx, sy) {
    var best = null, bestD = 1e9;
    var ms = allManholes();
    var thr = Math.max(22, Math.min(30, 16 + view.scale * 0));
    for (var i = 0; i < ms.length; i++) {
      var pos = getPos(ms[i]);
      var sp = w2s(pos.x, pos.y);
      var d = Math.hypot(sp[0] - sx, sp[1] - sy);
      if (d < bestD) { bestD = d; best = ms[i]; }
    }
    if (best && bestD <= thr) return best;
    return null;
  }
  function setMode(mode, targetId) {
    state.mode = mode; state.moveTargetId = targetId || null;
    var banner = $('modeBanner');
    if (mode === 'add') {
      banner.classList.remove('hidden'); banner.classList.remove('mode-move');
      $('modeBannerText').textContent = '지도의 빈 곳을 탭해 새 맨홀을 추가하세요';
      $('btnAdd').classList.add('active');
    } else if (mode === 'move') {
      var m = findManhole(state.moveTargetId);
      banner.classList.remove('hidden'); banner.classList.add('mode-move');
      $('modeBannerText').textContent = '이동할 새 위치를 탭하세요 — 맨홀 ' + getNo(m);
      $('qaMove').classList.add('activeMove');
    } else {
      banner.classList.add('hidden');
      $('btnAdd').classList.remove('active');
      $('qaMove').classList.remove('activeMove');
    }
    scheduleDraw();
  }
  function handleTap(sx, sy) {
    if (!state.model) return;
    if (state.mode === 'add') {
      var w = s2w(sx, sy);
      var id = 'n' + Date.now().toString(36) + (state.nextNewNum);
      var num = state.nextNewNum++;
      var no = 'NEW-' + String(num).padStart(3, '0');
      state.newManholes[id] = { id: id, no: no, x: w[0], y: w[1], origX: w[0], origY: w[1], isNew: true, dummy: false, gis: null };
      setMode('idle');
      updateProgress();
      openManholeSheet(id, true);
      guardGhostClick(500);
      toast('새 맨홀 추가: ' + no + ' (금색)', 'good');
      return;
    }
    if (state.mode === 'move') {
      var w2 = s2w(sx, sy);
      var m = findManhole(state.moveTargetId);
      if (m && state.sheet && state.sheet.id === m.id) {
        state.sheet.form.x = w2[0]; state.sheet.form.y = w2[1];
        setMode('idle');
        $('manholeSheet').classList.remove('hidden');
        refreshSheet();
        guardGhostClick(500);
        toast('위치 변경됨 — 저장을 눌러 적용하세요');
      } else { setMode('idle'); }
      return;
    }
    var hit = findManholeAt(sx, sy);
    if (hit) { openManholeSheet(hit.id, false); guardGhostClick(500); }
  }

  /* ============ canvas gestures ============ */
  function bindGestures() {
    var pointers = new Map();
    var pinch = null, drag = null;
    canvas.addEventListener('pointerdown', function (e) {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
        pinch = null;
      } else if (pointers.size === 2) {
        var arr = Array.from(pointers.values());
        var mid = { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 };
        var d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
        var rect = canvas.getBoundingClientRect();
        var wx = s2w(mid.x - rect.left, mid.y - rect.top);
        pinch = { d: Math.max(1, d), mid: mid, world: wx, scale0: view.scale };
        if (drag) drag.moved = 999;
      }
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!pointers.has(e.pointerId)) return;
      var prev = pointers.get(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      var rect = canvas.getBoundingClientRect();
      if (pointers.size === 2 && pinch) {
        var arr = Array.from(pointers.values());
        var mid = { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 };
        var d = Math.max(1, Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y));
        var newScale = Math.max(0.01, Math.min(120, pinch.scale0 * d / pinch.d));
        view.scale = newScale;
        // keep pinch.world under mid
        var mx = mid.x - rect.left, my = mid.y - rect.top;
        var rx = (mx - R.W / 2) / view.scale, ry = (my - R.H / 2) / view.scale;
        var c = Math.cos(view.rot), s = Math.sin(view.rot);
        view.cx = pinch.world[0] - R.ox - (rx * c + ry * s);
        view.cy = pinch.world[1] - R.oy - (rx * s - ry * c);
        dirty = true; scheduleDraw();
      } else if (pointers.size === 1 && drag) {
        var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        var c2 = Math.cos(view.rot), s2 = Math.sin(view.rot);
        view.cx -= (dx * c2 + dy * s2) / view.scale;
        view.cy -= (dx * s2 - dy * c2) / view.scale;
        dirty = true; scheduleDraw();
      }
    });
    function endPointer(e) {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) {
        if (drag && drag.moved < 9 && performance.now() - drag.t < 600) {
          var rect = canvas.getBoundingClientRect();
          handleTap(e.clientX - rect.left, e.clientY - rect.top);
        }
        drag = null;
        saveSessionSoon();
      } else if (pointers.size === 1) {
        var p = Array.from(pointers.values())[0];
        drag = { x: p.x, y: p.y, t: performance.now(), moved: 999 };
      }
    }
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('wheel', function (e) {
      if (!state.model) return;
      e.preventDefault();
      var rect = canvas.getBoundingClientRect();
      var mx = e.clientX - rect.left, my = e.clientY - rect.top;
      var wpt = s2w(mx, my);
      var factor = Math.exp(-e.deltaY * 0.0014);
      view.scale = Math.max(0.01, Math.min(120, view.scale * factor));
      var rx = (mx - R.W / 2) / view.scale, ry = (my - R.H / 2) / view.scale;
      var c = Math.cos(view.rot), s = Math.sin(view.rot);
      view.cx = wpt[0] - R.ox - (rx * c + ry * s);
      view.cy = wpt[1] - R.oy - (rx * s - ry * c);
      dirty = true; scheduleDraw();
    }, { passive: false });
  }
  function zoomBy(factor) {
    if (!state.model) return;
    var cx = R.W / 2, cy = R.H / 2;
    var wpt = s2w(cx, cy);
    view.scale = Math.max(0.01, Math.min(120, view.scale * factor));
    var rx = (cx - R.W / 2) / view.scale, ry = (cy - R.H / 2) / view.scale;
    var c = Math.cos(view.rot), s = Math.sin(view.rot);
    view.cx = wpt[0] - R.ox - (rx * c + ry * s);
    view.cy = wpt[1] - R.oy - (rx * s - ry * c);
    dirty = true; scheduleDraw(); saveSessionSoon();
  }

  /* ============ layers ============ */
  function defaultLayerVis(model) {
    var vis = {};
    model.layers.forEach(function (L) {
      var n = L.name;
      var off = (n === 'Defpoints' || n === '맨홀지반고' || n === 'HT_맨홀제원' || n.indexOf('!!조사제외') === 0);
      vis[n] = !off;
    });
    return vis;
  }
  var PRESETS = [
    { id: 'core', label: '조사 핵심', on: ['맨홀NO', 'HT_시점깊이값', 'HT_종점깊이값', '_HT_맨홀조사', 'RSB601', 'SSB601', 'SB109', '!!조사대상_대보제원', '!!조사대상_대보번호', 'SBA003', 'SBA004', '연결관_SBA003', '연결관_SBA004', '연결관_SBA900', '연결관_SBA000', '연결관_SBA999'] },
    { id: 'mh', label: '맨홀 정보', on: ['맨홀NO', 'HT_맨홀제원', 'HT_시점깊이값', 'HT_종점깊이값', '_HT_맨홀조사', 'RSB601', 'SSB601'] },
    { id: 'target', label: '조사대상', on: ['맨홀NO', '!!조사대상_대보제원', '!!조사대상_대보번호', 'RSB601', 'SSB601'] },
    { id: 'default', label: '기본' },
    { id: 'all', label: '전체 ON' }
  ];
  function applyPreset(p) {
    if (!state.model) return;
    if (p.id === 'default') state.layerVis = defaultLayerVis(state.model);
    else if (p.id === 'all') state.model.layers.forEach(function (L) { state.layerVis[L.name] = true; });
    else {
      var on = {}; p.on.forEach(function (n) { on[n] = true; });
      state.model.layers.forEach(function (L) { state.layerVis[L.name] = on[L.name] === true || (p.id === 'core' && L.name.indexOf('_HT_맨홀조사') === 0); });
    }
    scheduleDraw(); renderLayerList(); saveSessionSoon();
  }
  function renderLayerList() {
    if (!state.model) return;
    var list = $('layerList');
    var filter = ($('layerSearch').value || '').trim().toLowerCase();
    var layers = state.model.layers.map(function (L, i) { return { L: L, i: i }; });
    layers.sort(function (a, b) { return (b.L.count || 0) - (a.L.count || 0) || a.L.name.localeCompare(b.L.name); });
    var html = '', shown = 0, onCount = 0;
    layers.forEach(function (o) {
      var L = o.L;
      var visible = state.layerVis[L.name] !== false;
      if (visible) onCount++;
      if (filter && L.name.toLowerCase().indexOf(filter) < 0) return;
      shown++;
      var sw = adaptAci(L.color);
      html += '<label class="layerRow"><input type="checkbox" data-layer="' + escHtml(L.name) + '"' + (visible ? ' checked' : '') + '>' +
        '<span class="swatch" style="background:' + sw + '"></span>' +
        '<span class="layerName">' + escHtml(L.name) + '</span><span class="layerNum">' + (L.count || 0) + '</span></label>';
    });
    list.innerHTML = html || '<div class="setNote" style="padding:14px">검색 결과 없음</div>';
    $('layerCountText').textContent = 'ON ' + onCount + ' / ' + state.model.layers.length + '개 레이어';
    qsa('input[data-layer]', list).forEach(function (cb) {
      cb.addEventListener('change', function () {
        state.layerVis[cb.getAttribute('data-layer')] = cb.checked;
        scheduleDraw(); saveSessionSoon();
        var on = 0; state.model.layers.forEach(function (L) { if (state.layerVis[L.name] !== false) on++; });
        $('layerCountText').textContent = 'ON ' + on + ' / ' + state.model.layers.length + '개 레이어';
      });
    });
  }
  function renderPresetRow() {
    var row = $('presetRow');
    row.innerHTML = PRESETS.map(function (p) { return '<button class="presetChip" data-preset="' + p.id + '">' + p.label + '</button>'; }).join('');
    qsa('button[data-preset]', row).forEach(function (b) {
      b.addEventListener('click', function () {
        var p = PRESETS.filter(function (x) { return x.id === b.getAttribute('data-preset'); })[0];
        if (p) applyPreset(p);
      });
    });
  }

  /* ============ Manhole sheet ============ */
  function openManholeSheet(id, isNew) {
    var m = findManhole(id); if (!m) return;
    state.activeId = id;
    var rec = state.saved[id];
    var form = rec ? recordToForm(rec) : formFromManhole(m);
    if (rec && rec.no) form.no = rec.no;
    if (!form.no && (m.dummy || m.isNew)) form.no = '';
    state.sheet = { id: id, form: form, dirty: false };
    $('manholeSheet').classList.remove('hidden');
    renderSheetStatic();
    refreshSheet();
    scheduleDraw();
  }
  function renderSheetStatic() {
    var m = findManhole(state.sheet.id);
    var f = state.sheet.form;
    var no = getNo(m) || '';
    // number field
    var showNoInput = m.dummy || m.isNew;
    $('mhDummyWarn').classList.toggle('hidden', !showNoInput);
    if (showNoInput) {
      $('mhDummyWarn').firstElementChild.textContent = m.dummy ? '더미 번호(2147483647)로 표시된 맨홀입니다. 맨홀번호를 확인해 주세요.' : '신규 맨홀입니다. 맨홀번호를 입력하세요 (임시번호 ' + m.no + ').';
      $('mhNoInput').value = f.no || '';
    }
    // GIS box
    if (m.gis) { $('gisBox').classList.remove('hidden'); $('gisRaw').textContent = m.gis.raw; }
    else $('gisBox').classList.add('hidden');
    // build chip grids (static per mode)
    buildMatChips(); buildLidChips(); buildBlockChips(); buildAbChips();
    // bind values
    $('matCustom').value = f.materialCustom; $('lidCustom').value = f.lidCustom;
    $('specialD').value = f.specialD; $('actualW').value = f.actualW; $('actualH').value = f.actualH; $('otherLabel').value = f.otherLabel;
    $('mhNote').value = f.note; $('dIn1').value = f.in1; $('dOut').value = f.out; $('dIn2').value = f.in2; $('dIn3').value = f.in3;
    $('waterVal').value = f.water; $('blockCustom').value = (BLOCK_REASONS.indexOf(f.blockReason) < 0 && UNCONF_REASONS.indexOf(f.blockReason) < 0) ? f.blockReason : '';
  }
  function buildMatChips() {
    var f = state.sheet.form;
    $('matChips').innerHTML = MATS.map(function (v) { return '<button class="chip" data-val="' + v + '">' + v + '</button>'; }).join('');
    qsa('#matChips .chip').forEach(function (b) { b.addEventListener('click', function () { f.material = b.getAttribute('data-val'); state.sheet.dirty = true; refreshSheet(); }); });
  }
  function buildLidChips() {
    var f = state.sheet.form;
    $('lidChips').innerHTML = '<button class="chip" data-val="648">648</button><button class="chip" data-val="직접입력">직접입력</button>';
    qsa('#lidChips .chip').forEach(function (b) { b.addEventListener('click', function () { f.lid = b.getAttribute('data-val'); state.sheet.dirty = true; refreshSheet(); }); });
  }
  function buildBlockChips() {
    var f = state.sheet.form;
    var presets = f.mode === 'unconfirmed' ? UNCONF_REASONS : BLOCK_REASONS;
    var list = presets.slice();
    if (f.blockReason && list.indexOf(f.blockReason) < 0) list.unshift(f.blockReason);
    $('blockReasonChips').innerHTML = list.map(function (r) { return '<button class="chip" data-val="' + escHtml(r) + '">' + escHtml(r) + '</button>'; }).join('');
    qsa('#blockReasonChips .chip').forEach(function (b) {
      b.addEventListener('click', function () {
        f.blockReason = b.getAttribute('data-val');
        if (f.blockReason === '기타') $('blockCustom').value = ''; else $('blockCustom').value = (BLOCK_REASONS.indexOf(f.blockReason) < 0 && UNCONF_REASONS.indexOf(f.blockReason) < 0) ? f.blockReason : '';
        state.sheet.dirty = true; refreshSheet();
      });
    });
  }
  function buildAbChips() {
    var f = state.sheet.form;
    var extra = AB_EXTRA.slice();
    f.abnormal.forEach(function (t) { if (AB_MAIN.indexOf(t) < 0 && extra.indexOf(t) < 0) extra.push(t); });
    var html = AB_MAIN.map(function (v) { return '<button class="chip" data-val="' + v + '">' + (AB_LABEL[v] || v) + '</button>'; }).join('');
    html += '<div style="grid-column:1/-1;border-top:1px dashed #E6E0EE;margin:2px 0 0"></div>';
    html += extra.map(function (v) { return '<button class="chip" data-val="' + escHtml(v) + '">' + escHtml(v) + '</button>'; }).join('');
    $('abChips').innerHTML = html;
    qsa('#abChips .chip').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-val');
        var idx = f.abnormal.indexOf(v);
        if (v === '이상없음') { f.abnormal = idx >= 0 ? [] : ['이상없음']; f.water = ''; }
        else {
          if (idx >= 0) { f.abnormal.splice(idx, 1); if (v === '수위') f.water = ''; }
          else { f.abnormal = f.abnormal.filter(function (t) { return t !== '이상없음'; }); f.abnormal.push(v); }
        }
        state.sheet.dirty = true; refreshSheet();
      });
    });
  }
  function refreshSheet() {
    if (!state.sheet) return;
    var m = findManhole(state.sheet.id);
    var f = state.sheet.form;
    var no = (f.no && (m.dummy || m.isNew)) ? f.no : getNo(m);
    var st = m.isNew ? 'new' : (f.mode === 'blocked' ? 'blocked' : f.mode === 'unconfirmed' ? 'unconfirmed' : 'done');
    $('mhNo').textContent = no || '-';
    var pos = (f.x != null) ? { x: f.x, y: f.y } : getPos(m);
    var bp = basePos(m);
    var moved = dist(pos, bp) > 0.01;
    var sub = 'X ' + pos.x.toFixed(2) + ' · Y ' + pos.y.toFixed(2);
    if (moved) sub += ' · 원위치에서 ' + fmtM(dist(pos, bp)) + 'm 이동';
    if (m.gis) sub += ' · GIS 기록 있음';
    $('mhSub').textContent = sub;
    var chip = $('mhStatusChip');
    chip.className = 'statusChip st-' + st;
    chip.textContent = (m.isNew ? '신규추가' : STATUS_LABEL[st] || st) + (state.saved[m.id] ? ' · 저장됨' : '');

    // mode UI
    var blockedMode = f.mode !== 'done';
    $('blockPanel').classList.toggle('hidden', !blockedMode);
    $('mhFields').classList.toggle('hidden', blockedMode);
    if (blockedMode) {
      $('blockTitle').textContent = f.mode === 'blocked' ? '개폐불가 사유 선택' : '확인불가 사유 선택';
      $('blockNote').textContent = f.mode === 'blocked' ? '기록: 개폐불가(사유)' : '기록: 확인불가 사유';
      buildBlockChips();
      var presets = f.mode === 'unconfirmed' ? UNCONF_REASONS : BLOCK_REASONS;
      var isCustom = f.blockReason && presets.indexOf(f.blockReason) < 0 && f.blockReason !== '기타';
      var isEtc = f.blockReason === '기타';
      $('blockCustomWrap').classList.toggle('hidden', !(isEtc || isCustom));
      qsa('#blockReasonChips .chip').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-val') === f.blockReason || (isCustom && b.getAttribute('data-val') === f.blockReason)); });
    } else {
      $('qaBlock').classList.remove('activeBlock');
      $('qaUnconf').classList.remove('activeUnconf');
    }
    $('qaBlock').classList.toggle('activeBlock', f.mode === 'blocked');
    $('qaUnconf').classList.toggle('activeUnconf', f.mode === 'unconfirmed');

    // material chips
    qsa('#matChips .chip').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-val') === f.material); });
    $('matCustomWrap').classList.toggle('hidden', f.material !== '직접입력');
    qsa('#lidChips .chip').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-val') === f.lid); });
    $('lidCustomWrap').classList.toggle('hidden', f.lid !== '직접입력');

    // inner
    qsa('#innerTypeSeg button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-type') === f.innerType); });
    var innerHtml = '';
    if (f.innerType === '원형') innerHtml = CIRC.map(function (v) { return '<button class="chip" data-val="' + v + '">' + v + '<small>' + CIRC_SUB[v] + '</small></button>'; }).join('');
    else if (f.innerType === '사각') innerHtml = SQ.map(function (v) { return '<button class="chip" data-val="' + v + '">' + v + '<small>' + SQ_SUB[v] + '</small></button>'; }).join('');
    else if (f.innerType === '기타') innerHtml = '';
    $('innerChips').innerHTML = innerHtml;
    qsa('#innerChips .chip').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-val') === f.innerLabel); b.addEventListener('click', function () { f.innerLabel = b.getAttribute('data-val'); state.sheet.dirty = true; refreshSheet(); }); });
    $('specialDWrap').classList.toggle('hidden', !(f.innerType === '사각' && f.innerLabel === '특5호'));
    $('otherWrap').classList.toggle('hidden', f.innerType !== '기타');
    $('innerChips').style.display = (f.innerType === '원형' || f.innerType === '사각') ? '' : 'none';

    // 유무
    qsa('.ynBtns').forEach(function (grp) {
      var key = grp.getAttribute('data-key');
      qsa('button', grp).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-val') === f[key]); });
    });

    // 수위
    $('waterWrap').classList.toggle('hidden', f.abnormal.indexOf('수위') < 0);
    qsa('#abChips .chip').forEach(function (b) { b.classList.toggle('on', f.abnormal.indexOf(b.getAttribute('data-val')) >= 0); });

    // depth warning
    var warns = [];
    var nums = {};
    ['in1', 'out', 'in2', 'in3'].forEach(function (k) { var v = parseFloat(String(f[k]).replace(',', '.')); if (isFinite(v)) nums[k] = v; });
    if (nums.in1 != null && nums.out != null && nums.out < nums.in1) warns.push('유출 깊이(' + nums.out + ')가 유입1(' + nums.in1 + ')보다 작습니다 — 역경사 확인');
    ['in1', 'out', 'in2', 'in3'].forEach(function (k) { if (nums[k] != null && nums[k] > 10) warns.push(({ in1: '유입1', out: '유출', in2: '유입2', in3: '유입3' })[k] + ' 값 ' + nums[k] + 'm > 10m — 소수점 누락 확인 (예: 15.3 → 1.53)'); });
    var dw = $('depthWarn');
    if (warns.length) { dw.textContent = '⚠ ' + warns.join(' / '); dw.classList.remove('hidden'); } else dw.classList.add('hidden');

    // photos
    $('photoNoDisp').textContent = no || '-';
    ['A', 'B'].forEach(function (slot) {
      var key = state.sheet.id + '|' + slot;
      var ph = state.photos[key];
      var btn = $('btnPhoto' + slot), img = $('photoThumb' + slot), lab = $('photoLabel' + slot), file = $('photoFile' + slot), sv = $('btnSavePhoto' + slot);
      if (ph) {
        if (!state.photoUrls[key]) state.photoUrls[key] = URL.createObjectURL(ph.blob);
        img.src = state.photoUrls[key]; img.classList.remove('hidden'); lab.classList.add('hidden');
        btn.classList.add('has');
        file.textContent = sanitizeFileName(no || '맨홀') + '-' + slot + '.jpg';
        sv.classList.remove('hidden');
      } else {
        img.classList.add('hidden'); img.removeAttribute('src'); lab.classList.remove('hidden'); btn.classList.remove('has');
        file.textContent = '-'; sv.classList.add('hidden');
      }
    });

    // preview
    var pv = buildRecordText(no || '-', f);
    $('pvText').textContent = pv;
    $('pvLayerName').textContent = state.settings.layerName;
    var meta = [];
    meta.push('레이어 ' + state.settings.layerName + ' · 높이 ' + state.settings.textHeight);
    if (f.mode === 'done' && state.settings.depthText) {
      var dmeta = [];
      if (parseFloat(f.out) > 0) dmeta.push('HT_시점깊이값 (' + String(f.out).trim() + ')');
      if (parseFloat(f.in1) > 0) dmeta.push('HT_종점깊이값 (' + String(f.in1).trim() + ')');
      if (dmeta.length) meta.push('깊이 텍스트: ' + dmeta.join(' · '));
    }
    $('pvMeta').textContent = meta.join(' | ');

    // GIS changes
    var ch = computeChanges(m, f);
    ['material', 'lid', 'inner', 'yn', 'depth', 'ab', 'mode'].forEach(function (k) {
      var el = $('chg-' + k); if (el) el.textContent = '';
    });
    var mapKeyToEl = { material: 'material', lid: 'lid', inner: 'inner', ladder: 'yn', invert: 'yn', fall: 'yn', depth: 'depth', abnormal: 'ab', mode: 'mode' };
    var chKeys = {};
    ch.forEach(function (c) {
      chKeys[c.key] = true;
      var el = $('chg-' + mapKeyToEl[c.key]);
      if (el) { var line = '변경 · ' + c.label + ': 기존 ' + c.old + ' → ' + c.new; el.textContent = el.textContent ? el.textContent + '\n' + line : line; el.style.whiteSpace = 'pre-line'; }
    });
    function markChips(sel, on) { qsa(sel).forEach(function (b) { b.classList.toggle('changed', !!on && b.classList.contains('on')); }); }
    markChips('#matChips .chip', chKeys.material);
    markChips('#lidChips .chip', chKeys.lid);
    $('matCustom').classList.toggle('changed', !!chKeys.material && f.material === '직접입력');
    $('lidCustom').classList.toggle('changed', !!chKeys.lid && f.lid === '직접입력');
    markChips('#innerChips .chip', chKeys.inner);
    $('actualW').classList.toggle('changed', !!chKeys.inner && f.innerType === '기타');
    $('actualH').classList.toggle('changed', !!chKeys.inner && f.innerType === '기타');
    $('otherLabel').classList.toggle('changed', !!chKeys.inner && f.innerType === '기타');
    $('specialD').classList.toggle('changed', !!chKeys.inner && f.innerLabel === '특5호');
    ['ladder', 'invert', 'fall'].forEach(function (k) {
      qsa('.ynBtns[data-key="' + k + '"] button').forEach(function (b) { b.classList.toggle('changed', !!chKeys[k] && b.classList.contains('on')); });
    });
    $('dOut').classList.toggle('changed', !!chKeys.depth);
    markChips('#abChips .chip', chKeys.abnormal);
    $('blockPanel').classList.toggle('changed', !!chKeys.mode);
    var badge = $('gisChangeBadge');
    if (m.gis && ch.length) { badge.classList.remove('hidden'); badge.textContent = 'GIS 변경 ' + ch.length + '항목'; } else badge.classList.add('hidden');
    // mode warning on save when blocked without reason
    state.sheet.changes = ch;
  }
  function bindSheetEvents() {
    function form() { return state.sheet ? state.sheet.form : null; }
    $('mhNoInput').addEventListener('input', function () { if (!form()) return; form().no = this.value.trim(); state.sheet.dirty = true; refreshSheet(); });
    $('matCustom').addEventListener('input', function () { form().materialCustom = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('lidCustom').addEventListener('input', function () { form().lidCustom = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('specialD').addEventListener('input', function () { form().specialD = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('actualW').addEventListener('input', function () { form().actualW = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('actualH').addEventListener('input', function () { form().actualH = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('otherLabel').addEventListener('input', function () { form().otherLabel = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('mhNote').addEventListener('input', function () { form().note = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('dIn1').addEventListener('input', function () { form().in1 = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('dOut').addEventListener('input', function () { form().out = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('dIn2').addEventListener('input', function () { form().in2 = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('dIn3').addEventListener('input', function () { form().in3 = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('waterVal').addEventListener('input', function () { form().water = this.value; state.sheet.dirty = true; refreshSheet(); });
    $('blockCustom').addEventListener('input', function () {
      var f = form(); var v = this.value.trim();
      var presets = f.mode === 'unconfirmed' ? UNCONF_REASONS : BLOCK_REASONS;
      // if 기타 selected or custom existing
      if (f.blockReason === '기타' || (f.blockReason && presets.indexOf(f.blockReason) < 0)) f.blockReason = v || '기타';
      state.sheet.dirty = true; refreshSheet();
    });
    qsa('#innerTypeSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        var f = form();
        f.innerType = b.getAttribute('data-type');
        if (f.innerType === '원형' && CIRC.indexOf(f.innerLabel) < 0) f.innerLabel = '';
        if (f.innerType === '사각' && SQ.indexOf(f.innerLabel) < 0) f.innerLabel = '';
        if (f.innerType === '기타') f.innerLabel = '';
        state.sheet.dirty = true; refreshSheet();
      });
    });
    qsa('.ynBtns button').forEach(function (b) {
      b.addEventListener('click', function () {
        var f = form(); var key = b.parentElement.getAttribute('data-key'); var v = b.getAttribute('data-val');
        f[key] = (f[key] === v) ? '' : v;
        state.sheet.dirty = true; refreshSheet();
      });
    });
    $('btnAddCustomAb').addEventListener('click', function () {
      var f = form(); var v = $('customAbInput').value.trim(); if (!v) return;
      if (v.indexOf('수위') === 0) { f.abnormal = f.abnormal.filter(function (t) { return t !== '이상없음' && t !== '수위'; }); f.abnormal.push('수위'); f.water = v.replace(/^수위\s*/, ''); }
      else if (f.abnormal.indexOf(v) < 0) { f.abnormal = f.abnormal.filter(function (t) { return t !== '이상없음'; }); f.abnormal.push(v); }
      $('customAbInput').value = ''; state.sheet.dirty = true; refreshSheet();
    });
    $('btnSizeGuide').addEventListener('click', function () { $('sizeGuideModal').classList.remove('hidden'); });

    // quick actions
    $('qaCopy').addEventListener('click', function () {
      var f = form(); var ls = state.lastSaved;
      if (!ls) { toast('아직 저장한 맨홀이 없어요', 'warn'); return; }
      f.material = ls.material; f.materialCustom = ls.materialCustom; f.lid = ls.lid; f.lidCustom = ls.lidCustom;
      f.innerType = ls.innerType; f.innerLabel = ls.innerLabel; f.specialD = ls.specialD; f.actualW = ls.actualW; f.actualH = ls.actualH; f.otherLabel = ls.otherLabel;
      f.ladder = ls.ladder; f.invert = ls.invert; f.fall = ls.fall;
      $('matCustom').value = f.materialCustom; $('lidCustom').value = f.lidCustom; $('specialD').value = f.specialD; $('actualW').value = f.actualW; $('actualH').value = f.actualH; $('otherLabel').value = f.otherLabel;
      state.sheet.dirty = true; refreshSheet();
      toast('직전 값 복사: 맨홀 ' + (ls.no || '') + ' (' + matText(f) + ' · ' + lidText(f) + ' · ' + innerText(f) + ')', 'good');
    });
    $('qaMove').addEventListener('click', function () {
      if (!state.sheet) return;
      state.activeId = state.sheet.id;
      $('manholeSheet').classList.add('hidden');
      setMode('move', state.sheet.id);
    });
    $('qaUnconf').addEventListener('click', function () {
      var f = form();
      if (f.mode === 'unconfirmed') { f.mode = 'done'; }
      else { f.mode = 'unconfirmed'; if (!f.blockReason) f.blockReason = '맨홀확인불가'; }
      state.sheet.dirty = true; refreshSheet();
    });
    $('qaBlock').addEventListener('click', function () {
      var f = form();
      if (f.mode === 'blocked') f.mode = 'done';
      else { f.mode = 'blocked'; if (BLOCK_REASONS.indexOf(f.blockReason) < 0) f.blockReason = ''; }
      state.sheet.dirty = true; refreshSheet();
    });
    $('btnBackDone').addEventListener('click', function () {
      var f = form(); f.mode = 'done'; f.blockReason = ''; $('blockCustom').value = '';
      // restore abnormal-only items are kept
      state.sheet.dirty = true; refreshSheet();
    });

    // photos
    $('btnPhotoA').addEventListener('click', function () { $('photoInputA').click(); });
    $('btnPhotoB').addEventListener('click', function () { $('photoInputB').click(); });
    ['A', 'B'].forEach(function (slot) {
      $('photoInput' + slot).addEventListener('change', async function () {
        var file = this.files && this.files[0]; this.value = '';
        if (!file || !state.sheet) return;
        var blob = await processPhotoFile(file);
        var key = state.sheet.id + '|' + slot;
        var m = findManhole(state.sheet.id);
        var no = (state.sheet.form.no && (m.dummy || m.isNew)) ? state.sheet.form.no : getNo(m);
        if (state.photoUrls[key]) { URL.revokeObjectURL(state.photoUrls[key]); delete state.photoUrls[key]; }
        state.photos[key] = { id: state.sheet.id, slot: slot, blob: blob, manholeNo: no, ts: Date.now() };
        await IDB.put('photos', { id: state.sheet.id, slot: slot, blob: blob, manholeNo: no, ts: Date.now() }, key);
        refreshSheet();
        toast('사진 ' + slot + ' 저장됨: ' + sanitizeFileName(no || '맨홀') + '-' + slot + '.jpg', 'good');
      });
      $('btnSavePhoto' + slot).addEventListener('click', function () {
        if (!state.sheet) return;
        var key = state.sheet.id + '|' + slot; var ph = state.photos[key]; if (!ph) return;
        var m = findManhole(state.sheet.id);
        var no = (state.sheet.form.no && (m.dummy || m.isNew)) ? state.sheet.form.no : getNo(m);
        download(ph.blob, sanitizeFileName(no || '맨홀') + '-' + slot + '.jpg');
      });
    });

    $('mhSave').addEventListener('click', saveSheet);
    $('mhCancel').addEventListener('click', tryCloseSheet);
    $('mhClose').addEventListener('click', tryCloseSheet);
  }
  function tryCloseSheet() {
    if (state.sheet && state.sheet.dirty) {
      var s = state.sheet;
      showConfirm('저장하지 않고 닫을까요?', '변경한 내용이 저장되지 않습니다.', function () {
        $('manholeSheet').classList.add('hidden');
        state.sheet = null; state.activeId = null; scheduleDraw();
      }, '저장 안 함');
      $('confirmNo').textContent = '계속 편집';
    } else {
      $('manholeSheet').classList.add('hidden');
      state.sheet = null; state.activeId = null; scheduleDraw();
    }
  }
  function saveSheet() {
    if (!state.sheet) return;
    var s = state.sheet, m = findManhole(s.id), f = s.form;
    if (m.dummy && !(f.no || '').trim()) { toast('맨홀번호를 먼저 입력해 주세요', 'warn'); $('mhNoInput').focus(); return; }
    if (m.isNew && !(f.no || '').trim()) { f.no = m.no; }
    if (f.mode === 'blocked' && !(f.blockReason || '').trim()) { toast('개폐불가 사유를 선택해 주세요', 'warn'); return; }
    if (f.mode === 'unconfirmed' && !(f.blockReason || '').trim()) f.blockReason = '맨홀확인불가';
    if (f.mode === 'done' && f.innerType === '사각' && f.innerLabel === '특5호' && !f.specialD.trim()) { /* allowed */ }
    var rec = saveFormToRecord(m, f);
    state.saved[s.id] = rec;
    if (m.isNew) { if (f.no) m.no = f.no; }
    if (f.mode === 'done') {
      state.lastSaved = {
        no: getNo(m), material: f.material, materialCustom: f.materialCustom, lid: f.lid, lidCustom: f.lidCustom,
        innerType: f.innerType, innerLabel: f.innerLabel, specialD: f.specialD, actualW: f.actualW, actualH: f.actualH, otherLabel: f.otherLabel,
        ladder: f.ladder, invert: f.invert, fall: f.fall
      };
    }
    state.sheet = null; state.activeId = null;
    $('manholeSheet').classList.add('hidden');
    updateProgress(); scheduleDraw(); saveSessionSoon(true);
    toast('저장됨 — 맨홀 ' + getNo(m), 'good');
  }
  async function processPhotoFile(file) {
    try {
      var bmp = await createImageBitmap(file);
      var maxDim = 1600, w = bmp.width, h = bmp.height;
      var sc = Math.min(1, maxDim / Math.max(w, h));
      var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
      var c = document.createElement('canvas'); c.width = cw; c.height = ch;
      var cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cw, ch); cx.drawImage(bmp, 0, 0, cw, ch);
      if (bmp.close) bmp.close();
      var blob = await new Promise(function (res) { c.toBlob(function (b) { res(b); }, 'image/jpeg', 0.85); });
      if (blob) return blob;
    } catch (e) { /* fallback */ }
    return file;
  }

  /* ============ Progress / stats sheet ============ */
  function openStatsSheet() {
    if (!state.model) return;
    var st = updateProgress();
    var ms = allManholes();
    var total = st.total || 1;
    var bar = '<div class="statBar">' +
      '<i style="width:' + (st.done / total * 100) + '%;background:var(--done)"></i>' +
      '<i style="width:' + (st.blocked / total * 100) + '%;background:var(--blocked)"></i>' +
      '<i style="width:' + (st.unconf / total * 100) + '%;background:var(--unconf)"></i>' +
      '<i style="width:' + (st.none / total * 100) + '%;background:#D1D5DB"></i></div>';
    var grid = '<div class="statGrid">' +
      '<div class="statCard"><b style="color:var(--done)">' + st.done + '</b><span>조사완료</span></div>' +
      '<div class="statCard"><b style="color:var(--blocked)">' + st.blocked + '</b><span>개폐불가</span></div>' +
      '<div class="statCard"><b style="color:var(--unconf)">' + st.unconf + '</b><span>확인불가</span></div>' +
      '<div class="statCard"><b style="color:var(--none)">' + st.none + '</b><span>미조사</span></div>' +
      '<div class="statCard"><b style="color:var(--new)">' + st.newCount + '</b><span>신규추가</span></div>' +
      '<div class="statCard"><b>' + (st.complete) + ' / ' + st.total + '</b><span>완료 / 전체</span></div>' +
      '</div>';
    var list = '<div class="statList">' +
      '<div><span>전체 맨홀 (더미 제외)</span><b>' + st.total + '</b></div>' +
      '<div><span>조사기록 있음 (완료+불가)</span><b>' + st.complete + ' (' + Math.round(st.complete / total * 100) + '%)</b></div>' +
      '<div><span>더미 번호(2147483647)</span><b>' + st.dummy + '</b></div>' +
      '<div><span>신규 추가</span><b>' + st.newCount + '</b></div>' +
      '<div><span>저장된 사진</span><b>' + Object.keys(state.photos).length + '장</b></div>' +
      '</div>';
    var warn = st.dummy ? '<div class="statWarn">⚠ 맨홀번호 더미값(2147483647) ' + st.dummy + '건이 있습니다. 도면 내 번호오류(회색) 맨홀을 탭해 번호를 확인·입력해 주세요.</div>' : '';
    $('statsBody').innerHTML = bar + grid + list + warn;
    $('statsSheet').classList.remove('hidden');
  }

  /* ============ Photos sheet ============ */
  function openPhotosSheet() {
    if (!state.model) return;
    var keys = Object.keys(state.photos);
    $('photoCountDisp').textContent = '(' + keys.length + '장)';
    keys.sort();
    var html = '';
    if (!keys.length) html = '<div class="setNote" style="padding:16px 4px">저장된 사진이 없습니다. 맨홀 입력창에서 A/B 촬영을 하면 여기에 모입니다.</div>';
    keys.forEach(function (key) {
      var ph = state.photos[key];
      if (!state.photoUrls[key]) state.photoUrls[key] = URL.createObjectURL(ph.blob);
      var m = findManhole(ph.id);
      var no = m ? getNo(m) : ph.manholeNo || '';
      var fname = sanitizeFileName(no || '맨홀') + '-' + ph.slot + '.jpg';
      html += '<div class="photoListItem"><img src="' + state.photoUrls[key] + '" alt="">' +
        '<div class="photoListMeta"><b>맨홀 ' + escHtml(no) + ' · ' + ph.slot + '</b><span>' + escHtml(fname) + ' · ' + Math.round(ph.blob.size / 1024) + 'KB</span>' +
        '<button class="linkBtn" data-phdl="' + escHtml(key) + '">저장 (다운로드)</button></div></div>';
    });
    $('photoList').innerHTML = html;
    qsa('#photoList button[data-phdl]').forEach(function (b) {
      b.addEventListener('click', function () {
        var ph = state.photos[b.getAttribute('data-phdl')];
        var m = findManhole(ph.id); var no = m ? getNo(m) : ph.manholeNo || '';
        download(ph.blob, sanitizeFileName(no || '맨홀') + '-' + ph.slot + '.jpg');
      });
    });
    $('photosSheet').classList.remove('hidden');
  }
  async function downloadPhotosZip() {
    var keys = Object.keys(state.photos);
    if (!keys.length) { toast('저장된 사진이 없어요', 'warn'); return; }
    var files = [], used = {};
    for (var i = 0; i < keys.length; i++) {
      var ph = state.photos[keys[i]];
      var m = findManhole(ph.id); var no = m ? getNo(m) : ph.manholeNo || '';
      var name = sanitizeFileName(no || '맨홀') + '-' + ph.slot + '.jpg';
      if (used[name]) { used[name]++; name = name.replace(/\.jpg$/, '_' + used[name] + '.jpg'); } else used[name] = 1;
      var buf = new Uint8Array(await ph.blob.arrayBuffer());
      files.push({ name: name, data: buf });
    }
    var zip = ZIP.createZip(files);
    download(new Blob([zip], { type: 'application/zip' }), baseName() + '_사진_' + stampNow() + '.zip');
    toast(files.length + '장 ZIP 저장됨', 'good');
  }
  function baseName() { return (state.fileName || '도면').replace(/\.dxf$/i, ''); }

  /* ============ Export DXF / CSV ============ */
  function buildExportRecords() {
    var recs = [];
    var s = state.settings;
    var ms = allManholes();
    var off = s.depthHeight * 1.6;
    ms.forEach(function (m) {
      var sv = state.saved[m.id];
      if (!sv) return;
      var f = recordToForm(sv);
      var no = getNo(m);
      var pos = getPos(m);
      var text = buildRecordText(no, f);
      recs.push({ x: pos.x, y: pos.y, text: text, layer: s.layerName, height: s.textHeight, color: s.textColor, rot: 0, wf: 1 });
      if (s.depthText && f.mode === 'done') {
        var outV = String(f.out).trim(), inV = String(f.in1).trim();
        if (outV && isFinite(parseFloat(outV))) {
          recs.push({ x: pos.x, y: pos.y + off, text: '(' + outV + ')', layer: 'HT_시점깊이값', height: s.depthHeight, color: 50, rot: 0, wf: 0.75 });
        }
        if (inV && isFinite(parseFloat(inV))) {
          recs.push({ x: pos.x, y: pos.y - off, text: '(' + inV + ')', layer: 'HT_종점깊이값', height: s.depthHeight, color: 130, rot: 0, wf: 0.75 });
        }
      }
    });
    return recs;
  }
  function exportDXF() {
    if (!state.model) return;
    var recs = buildExportRecords();
    if (!recs.length) { toast('저장된 조사 기록이 없습니다. 맨홀을 탭해 조사 내용을 저장해 주세요.', 'warn'); return; }
    try {
      var res = DXFIO.buildDXFExport(state.bytes, state.model, recs, { layerColor: state.settings.textColor, textStyle: state.settings.textStyle === 'auto' ? null : state.settings.textStyle });
      var blob = new Blob([res.bytes], { type: 'application/dxf' });
      download(blob, baseName() + '_맨홀조사_' + stampNow() + '.dxf');
      toast('DXF 저장: TEXT ' + res.textCount + '개 추가' + (res.layerCount ? ' · 레이어 ' + res.layerCount + '개 추가' : '') + ' (' + (res.bytes.length / 1048576).toFixed(1) + 'MB)', 'good', 3200);
    } catch (e) {
      console.error(e);
      toast('DXF 저장 실패: ' + e.message, 'err', 4000);
    }
  }
  function csvCell(v) {
    v = v == null ? '' : String(v);
    if (/[",\n\r]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }
  function exportCSV() {
    if (!state.model) return;
    var header = ['맨홀번호', '상태', '신규여부', '더미번호여부', 'X', 'Y', '원본X', '원본Y', '위치변경(m)',
      '기존_상태', '기존_재질', '기존_뚜껑', '기존_내부크기', '기존_사다리', '기존_인버트', '기존_유출깊이', '기존_이상항목', '기존_원문',
      '조사_재질', '조사_뚜껑', '조사_내부크기', '조사_실측메모', '조사_사다리', '조사_인버트', '조사_추락방지', '유입1', '유입2', '유입3', '유출',
      '이상항목', '개폐불가사유', '사진번호', '사진A파일', '사진B파일', '변경항목', '도면기록텍스트', '수정시각'];
    var lines = [header.map(csvCell).join(',')];
    var ms = allManholes();
    ms.forEach(function (m) {
      var sv = state.saved[m.id];
      var g = m.gis;
      var f = sv ? recordToForm(sv) : formFromManhole(m);
      var no = getNo(m);
      var pos = getPos(m), bp = basePos(m);
      var moved = dist(pos, bp);
      var st = getStatus(m);
      var abn = collectAbnormal(f).join(',');
      var changes = sv && g ? computeChanges(m, f) : [];
      var chgStr = changes.map(function (c) { return c.label + ': ' + c.old + ' → ' + c.new; }).join('; ');
      var ts = sv && sv.updatedAt ? new Date(sv.updatedAt).toISOString() : '';
      var hasA = !!state.photos[m.id + '|A'], hasB = !!state.photos[m.id + '|B'];
      var row = [
        no, STATUS_LABEL[st] || st, m.isNew ? 'Y' : '', (m.dummy && !(sv && sv.no)) ? 'Y' : '',
        pos.x.toFixed(3), pos.y.toFixed(3), bp.x.toFixed(3), bp.y.toFixed(3), moved > 0.01 ? moved.toFixed(2) : '',
        g ? (STATUS_LABEL[g.status] || g.status) : '', g ? g.material : '', g ? g.lidSize : '', g ? g.innerRaw : '', g ? g.ladder : '', g ? g.invert : '',
        g ? g.depth : '', g ? (g.abnormal || []).join(',') : '', g ? g.raw : '',
        sv ? matText(f) : '', sv ? lidText(f) : '', sv ? innerText(f) : '', sv ? f.note : '', sv ? f.ladder : '', sv ? f.invert : '', sv ? f.fall : '',
        sv ? fmtDepth(f.in1) : '', sv ? fmtDepth(f.in2) : '', sv ? fmtDepth(f.in3) : '', sv ? fmtDepth(f.out) : '',
        sv ? abn : '', sv ? f.blockReason : '', no,
        hasA ? sanitizeFileName(no) + '-A.jpg' : '', hasB ? sanitizeFileName(no) + '-B.jpg' : '',
        chgStr, sv ? buildRecordText(no, f) : (g ? g.raw : ''), ts
      ];
      lines.push(row.map(csvCell).join(','));
    });
    var csv = '\uFEFF' + lines.join('\r\n') + '\r\n';
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    download(blob, baseName() + '_맨홀조사_' + stampNow() + '.csv');
    toast('CSV 저장됨 (' + ms.length + '행)', 'good');
  }

  /* ============ Settings ============ */
  function openSettings() {
    var s = state.settings;
    $('setLayerName').value = s.layerName;
    $('setTextHeight').value = s.textHeight;
    $('setTextColor').value = s.textColor;
    $('setDepthText').checked = !!s.depthText;
    $('setDepthHeight').value = s.depthHeight;
    $('setCrs').value = s.crs;
    $('setOffX').value = s.offX;
    $('setOffY').value = s.offY;
    $('setTextScale').value = s.textScale;
    $('setStatusOverlay').checked = !!s.statusOverlay;
    // text style options
    var sel = $('setTextStyle');
    var opts = '<option value="auto">자동 (GHS 우선)</option>';
    if (state.model) state.model.styles.forEach(function (st) { opts += '<option value="' + escHtml(st.name) + '">' + escHtml(st.name) + (st.font ? ' (' + escHtml(st.font) + ')' : '') + '</option>'; });
    sel.innerHTML = opts;
    sel.value = s.textStyle || 'auto';
    if (sel.value !== (s.textStyle || 'auto')) sel.value = 'auto';
    $('setCrsNote').textContent = state.crsNote || '';
    $('setStorageNote').textContent = '도면·조사자료·사진은 이 기기(IndexedDB)에 자동 저장됩니다. 도면 ' + (state.bytes ? (state.bytes.length / 1048576).toFixed(1) + 'MB' : '-') + ' · 저장된 맨홀 ' + Object.keys(state.saved).length + ' · 신규 ' + Object.keys(state.newManholes).length + ' · 사진 ' + Object.keys(state.photos).length + '장';
    $('settingsModal').classList.remove('hidden');
  }
  function saveSettings() {
    var s = state.settings;
    var oldCrs = s.crs, oldOx = s.offX, oldOy = s.offY;
    s.layerName = ($('setLayerName').value || '_HT_맨홀조사').trim() || '_HT_맨홀조사';
    s.textHeight = Math.max(0.05, parseFloat($('setTextHeight').value) || 0.7);
    s.textColor = Math.min(255, Math.max(1, parseInt($('setTextColor').value, 10) || 84));
    s.textStyle = $('setTextStyle').value || 'auto';
    s.depthText = $('setDepthText').checked;
    s.depthHeight = Math.max(0.05, parseFloat($('setDepthHeight').value) || 1.0);
    s.crs = $('setCrs').value;
    s.offX = parseFloat($('setOffX').value) || 0;
    s.offY = parseFloat($('setOffY').value) || 0;
    s.textScale = parseFloat($('setTextScale').value) || 1.0;
    s.statusOverlay = $('setStatusOverlay').checked;
    $('chkStatusOverlay').checked = s.statusOverlay;
    $('settingsModal').classList.add('hidden');
    if (oldCrs !== s.crs || oldOx !== s.offX || oldOy !== s.offY) updateGpsFix();
    if (state.sheet) refreshSheet();
    dirty = true; scheduleDraw(); saveSessionSoon(true);
    toast('설정 저장됨', 'good');
  }
  function resetCurrentData() {
    showConfirm('이 도면의 조사자료 초기화', '저장한 조사 기록·신규 맨홀·사진을 모두 삭제합니다.\n(원본 DXF 파일은 그대로입니다)', async function () {
      state.saved = {}; state.newManholes = {}; state.lastSaved = null; state.nextNewNum = 1;
      var keys = Object.keys(state.photos);
      for (var i = 0; i < keys.length; i++) { await IDB.del('photos', keys[i]); if (state.photoUrls[keys[i]]) URL.revokeObjectURL(state.photoUrls[keys[i]]); }
      state.photos = {}; state.photoUrls = {};
      updateProgress(); scheduleDraw(); saveSessionSoon(true);
      $('settingsModal').classList.add('hidden');
      toast('초기화 완료', 'good');
    }, '초기화');
  }

  /* ============ GPS + compass ============ */
  function gpsChip() {
    var g = state.gps;
    var chip = $('gpsChip');
    if (!g.on) { chip.classList.add('hidden'); return; }
    chip.classList.remove('hidden');
    var dot = chip.querySelector('.dot');
    var txt = $('gpsText');
    if (g.err) { dot.classList.add('searching'); txt.textContent = 'GPS 오류: ' + g.err; }
    else if (g.x != null) {
      dot.classList.remove('searching');
      txt.textContent = 'GPS ±' + (g.acc != null ? Math.round(g.acc) : '?') + 'm' + (g.heading != null ? (g.abs ? ' · 방위 ' + Math.round(g.heading) + '°' : ' · 상대방위') : ' · 방위 대기') + (state.rotateMode ? ' · 자동회전' : '');
    } else { dot.classList.add('searching'); txt.textContent = 'GPS 수신 중… (첫 수신 30초~2분)'; }
  }
  function updateGpsFix() {
    var g = state.gps;
    if (g.lat == null) return;
    var p = GEO.tmForward(g.lon, g.lat, state.settings.crs, state.settings.offX, state.settings.offY);
    g.x = p.x; g.y = p.y;
    gpsChip(); scheduleDraw();
  }
  function onPosition(pos) {
    var g = state.gps;
    g.lat = pos.coords.latitude; g.lon = pos.coords.longitude; g.acc = pos.coords.accuracy; g.err = '';
    updateGpsFix();
  }
  function startGPS() {
    if (!navigator.geolocation) { toast('이 브라우저는 위치 기능을 지원하지 않습니다', 'err'); return; }
    var g = state.gps;
    g.on = true; g.err = '';
    $('btnGps').classList.add('on', 'gpsOn');
    gpsChip();
    try {
      g.watchId = navigator.geolocation.watchPosition(onPosition, function (err) {
        g.err = err.code === 1 ? '위치 권한 거부' : err.code === 3 ? '시간 초과' : '위치 사용 불가';
        gpsChip();
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    } catch (e) { g.err = '시작 실패'; gpsChip(); }
    enableOrientation();
    toast('GPS 추적 시작 — 첫 위치는 30초~2분 걸릴 수 있어요', '', 3200);
  }
  function stopGPS() {
    var g = state.gps;
    g.on = false; g.err = '';
    if (g.watchId != null) { try { navigator.geolocation.clearWatch(g.watchId); } catch (e) {} g.watchId = null; }
    $('btnGps').classList.remove('on', 'gpsOn');
    gpsChip(); scheduleDraw();
  }
  function toggleGPS() { if (state.gps.on) stopGPS(); else startGPS(); }
  function onOrient(e) {
    var g = state.gps;
    var h = null;
    if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) { h = e.webkitCompassHeading; g.abs = true; }
    else if (typeof e.alpha === 'number' && !isNaN(e.alpha)) {
      if (e.absolute === true) { h = (360 - e.alpha) % 360; g.abs = true; }
      else if (!g.abs) { h = (360 - e.alpha) % 360; }
    }
    if (h == null) return;
    g.heading = h;
    if (state.rotateMode) { view.rot = -h * Math.PI / 180; dirty = true; scheduleDraw(); }
    gpsChip();
  }
  async function enableOrientation() {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        try { await DeviceOrientationEvent.requestPermission(); } catch (e) { /* keep going: listeners are harmless if not granted */ }
      }
    } catch (e) {}
    if (!state._orientBound) {
      state._orientBound = true;
      window.addEventListener('deviceorientationabsolute', onOrient, true);
      window.addEventListener('deviceorientation', onOrient, true);
    }
  }
  async function toggleRotate() {
    if (!state.rotateMode) {
      await enableOrientation();
      state.rotateMode = true;
      $('btnRotate').classList.add('on');
      $('rotateLabel').textContent = '내 방향';
      if (state.gps.heading != null) { view.rot = -state.gps.heading * Math.PI / 180; } else { toast('나침반 방위 수신 대기 중… (GPS 버튼으로 위치·나침반을 켜세요)'); }
    } else {
      state.rotateMode = false; view.rot = 0;
      $('btnRotate').classList.remove('on');
      $('rotateLabel').textContent = '북쪽 위';
    }
    dirty = true; scheduleDraw(); saveSessionSoon();
  }

  /* ============ session persistence ============ */
  var saveTimer = null;
  function sessionObj() {
    return {
      hash: state.hash, fileName: state.fileName, saved: state.saved, newManholes: state.newManholes,
      settings: state.settings, layerVis: state.layerVis, lastSaved: state.lastSaved,
      view: { cx: view.cx + R.ox, cy: view.cy + R.oy, scale: view.scale, rotateMode: state.rotateMode },
      nextNewNum: state.nextNewNum, savedAt: Date.now()
    };
  }
  function saveSessionSoon(now) {
    if (!state.model) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { IDB.put('kv', sessionObj(), 'session:' + state.hash); }, now ? 20 : 400);
  }
  async function restoreSession(hash) {
    var sess = await IDB.get('kv', 'session:' + hash);
    if (!sess) return false;
    state.saved = sess.saved || {};
    state.newManholes = sess.newManholes || {};
    state.settings = Object.assign(defaultSettings(), sess.settings || {});
    state.layerVis = Object.assign(defaultLayerVis(state.model), sess.layerVis || {});
    state.lastSaved = sess.lastSaved || null;
    state.nextNewNum = sess.nextNewNum || 1;
    if (sess.view) {
      view.scale = sess.view.scale || view.scale;
      view.cx = (sess.view.cx != null ? sess.view.cx : (R.ox + view.cx)) - R.ox;
      view.cy = (sess.view.cy != null ? sess.view.cy : (R.oy + view.cy)) - R.oy;
      state.rotateMode = !!sess.view.rotateMode;
      if (state.rotateMode) { $('btnRotate').classList.add('on'); $('rotateLabel').textContent = '내 방향'; }
    }
    // photos for this doc
    var all = await IDB.getAll('photos');
    all.forEach(function (p) { if (p && p.id) state.photos[p.id + '|' + p.slot] = p; });
    return true;
  }

  /* ============ DXF loading ============ */
  function hashBytes(bytes) {
    var h = 2166136261 >>> 0;
    var n = bytes.length;
    var step = n > 200000 ? Math.floor(n / 200000) : 1;
    for (var i = 0; i < n; i += step) { h ^= bytes[i]; h = Math.imul(h, 16777619) >>> 0; }
    return (h >>> 0).toString(16) + '_' + n;
  }
  function showLoading(text, sub) {
    $('loadingOverlay').classList.remove('hidden');
    $('loadingText').textContent = text || '도면 분석 중…';
    $('loadingSub').textContent = sub || '';
  }
  function hideLoading() { $('loadingOverlay').classList.add('hidden'); }
  function nextTick() { return new Promise(function (r) { setTimeout(r, 30); }); }

  async function loadDXF(name, arrayBuffer, opts) {
    opts = opts || {};
    showLoading('도면 분석 중…', name);
    await nextTick();
    try {
      var bytes = new Uint8Array(arrayBuffer);
      var hash = hashBytes(bytes);
      var model = DXFIO.parse(bytes);
      state.bytes = bytes; state.model = model; state.fileName = name; state.hash = hash;
      buildRenderIndex(model);
      var base = DXFIO.buildManholeBase(model);
      state.manholes = base.manholes.map(function (m, i) { m.id = 'm' + i; return m; });
      state.saved = {}; state.newManholes = {}; state.photos = {}; state.photoUrls = {}; state.lastSaved = null; state.nextNewNum = 1;
      state.settings = defaultSettings(); state.layerVis = defaultLayerVis(model);
      state.activeId = null; state.sheet = null; state.mode = 'idle'; setMode('idle');
      // CRS suggestion
      var sug = GEO.suggestCRS(model.bbox.minx, model.bbox.maxx, model.bbox.miny, model.bbox.maxy);
      state.settings.crs = sug.code; state.crsNote = '도면 범위에서 자동 추정: ' + sug.note + ' — GPS 위치가 도면과 안 맞으면 좌표계·보정값을 바꿔 보세요.';
      view.rot = 0; state.rotateMode = false;
      $('btnRotate').classList.remove('on'); $('rotateLabel').textContent = '북쪽 위';

      var restored = false;
      if (!opts.skipRestore) restored = await restoreSession(hash);
      if (restored) { state.crsNote = sug.note + ' (저장된 좌표계 ' + state.settings.crs + ')'; }
      await IDB.put('files', { name: name, hash: hash, buf: arrayBuffer.slice(0) }, 'current');
      await IDB.put('kv', { hash: hash, name: name, ts: Date.now() }, 'lastDoc');

      document.body.classList.add('loaded');
      $('emptyState').classList.add('hidden');
      $('northBadge').classList.remove('hidden');
      ['btnAdd', 'btnExportDxf', 'btnExportCsv', 'btnPhotos'].forEach(function (id) { $(id).disabled = false; });
      resizeCanvas();
      if (!restored) fitManholes(); else { dirty = true; }
      $('chkStatusOverlay').checked = !!state.settings.statusOverlay;
      renderPresetRow(); renderLayerList(); updateProgress(); scheduleDraw();
      if (state.gps.on) updateGpsFix();
      var st = updateProgress();
      var msg = name + ' 로드 완료 · ' + model.entityCount.toLocaleString() + '객체 / ' + model.layers.length + '레이어 · ' + Math.round(model.parseMs) + 'ms';
      if (state.model.encoding === 'cp949') msg += ' [CP949]';
      toast(msg, 'good', 3500);
      if (restored) toast('이전 작업 자동 복원됨 (맨홀 ' + Object.keys(state.saved).length + '건 저장)', 'good', 3000);
      var dummyCount = state.manholes.filter(function (m) { return m.dummy && !(state.saved[m.id] && state.saved[m.id].no); }).length;
      if (dummyCount) toast('⚠ 더미 번호(2147483647) ' + dummyCount + '건 감지 — 진한 회색 링으로 표시, 탭해서 번호 확인', 'warn', 4200);
      // diagnostics for verification
      state.diag = {
        encoding: model.encoding, parseMs: model.parseMs, entities: model.entityCount, layers: model.layers.length,
        prims: model.prims.length, texts: model.texts.length, inserts: model.inserts.length,
        manholes: state.manholes.length, htMatched: base.htMatched, htCount: base.htCount,
        statuses: st, restored: restored, bbox: model.bbox
      };
    } catch (e) {
      console.error(e);
      toast('도면을 읽지 못했습니다: ' + e.message, 'err', 5000);
    } finally {
      hideLoading();
    }
  }
  async function onPickFile(file) {
    if (!file) return;
    var buf = await file.arrayBuffer();
    await loadDXF(file.name, buf);
  }

  /* ============ startup: restore last file from IndexedDB ============ */
  async function tryAutoRestore() {
    try {
      var cur = await IDB.get('files', 'current');
      if (!cur || !cur.buf) return;
      await loadDXF(cur.name, cur.buf, {});
    } catch (e) { /* ignore */ }
  }

  /* ============ init ============ */
  function bindAll() {
    $('btnOpenDxf').addEventListener('click', function () { $('fileDxf').click(); });
    $('btnEmptyOpen').addEventListener('click', function () { $('fileDxf').click(); });
    $('fileDxf').addEventListener('change', function () { var f = this.files && this.files[0]; this.value = ''; if (f) onPickFile(f); });
    $('btnSettings').addEventListener('click', openSettings);
    $('setSave').addEventListener('click', saveSettings);
    $('btnResetData').addEventListener('click', resetCurrentData);
    $('progressBadge').addEventListener('click', openStatsSheet);
    $('btnLayers').addEventListener('click', function () { if (!state.model) return; renderLayerList(); $('layerSheet').classList.remove('hidden'); });
    $('layerSearch').addEventListener('input', renderLayerList);
    $('btnAllOn').addEventListener('click', function () { if (!state.model) return; state.model.layers.forEach(function (L) { state.layerVis[L.name] = true; }); renderLayerList(); scheduleDraw(); saveSessionSoon(); });
    $('btnAllOff').addEventListener('click', function () { if (!state.model) return; state.model.layers.forEach(function (L) { state.layerVis[L.name] = false; }); renderLayerList(); scheduleDraw(); saveSessionSoon(); });
    $('chkStatusOverlay').addEventListener('change', function () { state.settings.statusOverlay = this.checked; scheduleDraw(); saveSessionSoon(); });
    $('btnGps').addEventListener('click', toggleGPS);
    $('btnRotate').addEventListener('click', toggleRotate);
    $('btnZoomIn').addEventListener('click', function () { zoomBy(1.5); });
    $('btnZoomOut').addEventListener('click', function () { zoomBy(1 / 1.5); });
    $('btnFit').addEventListener('click', fitAll);
    $('btnAdd').addEventListener('click', function () {
      if (!state.model) return;
      if (state.mode === 'add') setMode('idle'); else setMode('add');
    });
    $('btnModeCancel').addEventListener('click', function () {
      setMode('idle');
      if (state.sheet) $('manholeSheet').classList.remove('hidden');
    });
    $('btnExportDxf').addEventListener('click', exportDXF);
    $('btnExportCsv').addEventListener('click', exportCSV);
    $('btnPhotos').addEventListener('click', openPhotosSheet);
    $('btnZipPhotos').addEventListener('click', downloadPhotosZip);
    $('confirmYes').addEventListener('click', function () { $('confirmDialog').classList.add('hidden'); if (confirmCb) { var cb = confirmCb; confirmCb = null; cb(); } });
    $('confirmNo').addEventListener('click', function () { $('confirmDialog').classList.add('hidden'); confirmCb = null; $('confirmNo').textContent = '취소'; });
    // overlay close buttons & backdrop
    qsa('[data-close]').forEach(function (b) { b.addEventListener('click', function () { $(b.getAttribute('data-close')).classList.add('hidden'); }); });
    qsa('.overlay').forEach(function (ov) {
      ov.addEventListener('pointerdown', function (e) { ov._downOnBackdrop = (e.target === ov); });
      ov.addEventListener('click', function (e) {
        if (e.target !== ov || !ov._downOnBackdrop) return;
        ov._downOnBackdrop = false;
        if (ov.id === 'manholeSheet') { tryCloseSheet(); return; }
        if (ov.id === 'confirmDialog') { $('confirmNo').click(); return; }
        ov.classList.add('hidden');
      });
    });
    bindSheetEvents();
    window.addEventListener('resize', resizeCanvas);
    window.addEventListener('orientationchange', function () { setTimeout(resizeCanvas, 250); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') saveSessionSoon(true); });
    window.addEventListener('beforeunload', function () { if (state.model) { try { IDB.put('kv', sessionObj(), 'session:' + state.hash); } catch (e) {} } });
  }

  function init() {
    canvas = $('map'); ctx = canvas.getContext('2d');
    bindGestures(); bindAll(); resizeCanvas();
    if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }
    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
    }
    draw();
    // auto restore last opened DXF after slight delay (so first paint shows empty state)
    setTimeout(tryAutoRestore, 150);
    // expose for tests
    window.__pm = {
      state: state, view: view, R: R,
      openManholeSheet: openManholeSheet, refreshSheet: refreshSheet, saveSheet: saveSheet,
      exportDXF: exportDXF, exportCSV: exportCSV, buildExportRecords: buildExportRecords,
      loadDXF: loadDXF, fitManholes: fitManholes, fitAll: fitAll, draw: draw, scheduleDraw: scheduleDraw,
      w2s: w2s, s2w: s2w, setMode: setMode, handleTap: handleTap, openStatsSheet: openStatsSheet,
      updateProgress: updateProgress, buildRecordText: buildRecordText, getPos: getPos, getNo: getNo, getStatus: getStatus,
      allManholes: allManholes, downloadPhotosZip: downloadPhotosZip, zoomBy: zoomBy
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
