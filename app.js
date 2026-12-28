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
  function round2(n) { return Math.round(n * 100) / 100; }
  function fmtLen(n) { return String(round2(n)); }
  function clonePt(p) { return { x: p.x, y: p.y, b: p.b || 0 }; }
  function clonePts2(pts) { var o = []; for (var i = 0; i < pts.length; i++) o.push(clonePt(pts[i])); return o; }
  function ptsEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (Math.abs(a[i].x - b[i].x) > 1e-6 || Math.abs(a[i].y - b[i].y) > 1e-6) return false;
    return true;
  }
  function polylineLen(pts) {
    var s = 0;
    for (var i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return s;
  }
  function reversePts(pts) {
    var n = pts.length, out = [];
    for (var i = 0; i < n; i++) {
      var src = pts[n - 1 - i];
      var b = 0;
      if (i < n - 1) { var ob = pts[n - 2 - i].b || 0; b = ob ? -ob : 0; }
      out.push({ x: src.x, y: src.y, b: b });
    }
    return out;
  }
  function badgeChar(n) {
    var chars = '\u2460\u2461\u2462\u2463\u2464\u2465\u2466\u2467\u2468\u2469\u246A\u246B\u246C\u246D\u246E\u246F\u2470\u2471\u2472\u2473';
    if (n >= 1 && n <= 20) return chars.charAt(n - 1);
    return '(' + n + ')';
  }
  function clockOf(dx, dy) {
    var deg = Math.atan2(dx, dy) * 180 / Math.PI;
    if (deg < 0) deg += 360;
    var h = Math.round(deg / 30);
    if (h === 0 || h === 12) return 12;
    return h;
  }
  function clockOrder(h) { return h === 12 ? 0 : h; }
  function pipeEndPoint(pipe, end) { return end === 'S' ? pipe.pts[0] : pipe.pts[pipe.pts.length - 1]; }
  function pointAlongPipe(pipe, end, distW) {
    var pts = pipe.pts, n = pts.length, acc = 0, remain = Math.max(0, distW);
    if (end === 'S') {
      if (remain <= 0) return { x: pts[0].x, y: pts[0].y };
      for (var i = 0; i < n - 1; i++) {
        var L = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
        if (acc + L >= remain) { var t = L > 0 ? (remain - acc) / L : 0; return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }; }
        acc += L;
      }
      return { x: pts[n - 1].x, y: pts[n - 1].y };
    }
    if (remain <= 0) return { x: pts[n - 1].x, y: pts[n - 1].y };
    for (var j = n - 1; j > 0; j--) {
      var L2 = Math.hypot(pts[j - 1].x - pts[j].x, pts[j - 1].y - pts[j].y);
      if (acc + L2 >= remain) { var t2 = L2 > 0 ? (remain - acc) / L2 : 0; return { x: pts[j].x + (pts[j - 1].x - pts[j].x) * t2, y: pts[j].y + (pts[j - 1].y - pts[j].y) * t2 }; }
      acc += L2;
    }
    return { x: pts[0].x, y: pts[0].y };
  }
  function normReadableDeg(deg) { while (deg > 90) deg -= 180; while (deg <= -90) deg += 180; return deg; }
  function pipeSegmentAngleDeg(pipe, end) {
    var pts = pipe.pts, n = pts.length;
    var a = end === 'S' ? pts[0] : pts[n - 1];
    var b = end === 'S' ? pts[1] : pts[n - 2];
    if (!a || !b) return 0;
    return normReadableDeg(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI);
  }
  function pipeMidInfo(pts) {
    var total = polylineLen(pts), half = total / 2, acc = 0;
    for (var i = 0; i < pts.length - 1; i++) {
      var L = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (acc + L >= half) {
        var t = L > 0 ? (half - acc) / L : 0;
        var x = pts[i].x + (pts[i + 1].x - pts[i].x) * t, y = pts[i].y + (pts[i + 1].y - pts[i].y) * t;
        var deg = normReadableDeg(Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x) * 180 / Math.PI);
        return { x: x, y: y, rotDeg: deg };
      }
      acc += L;
    }
    var n = pts.length - 1;
    return { x: pts[n].x, y: pts[n].y, rotDeg: 0 };
  }
  function dedupePts(pts) {
    var out = [pts[0]];
    for (var i = 1; i < pts.length; i++) {
      var prev = out[out.length - 1];
      if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > 0.02) out.push(pts[i]);
      else if (i === pts.length - 1) out[out.length - 1] = pts[i];
    }
    return out;
  }
  var pulseRaf = null, pulseLast = 0;
  function startPulse() {
    if (pulseRaf) return;
    function tick() {
      if (!state.focusPipeId || !state.activeId) { pulseRaf = null; scheduleDraw(); return; }
      var now = performance.now();
      if (now - pulseLast > 45) { pulseLast = now; draw(); }
      pulseRaf = requestAnimationFrame(tick);
    }
    pulseRaf = requestAnimationFrame(tick);
  }
  function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  /* Block the synthetic "ghost click" that mobile browsers fire right after a canvas tap
     (it would otherwise land on a button of the bottom sheet that just opened). */
  function guardGhostClick(ms) {
    var h = function (e) { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', h, true);
    setTimeout(function () { window.removeEventListener('click', h, true); }, ms || 450);
  }
  var confirmCb = null, confirmNoCb = null;
  function showConfirm(title, msg, onYes, yesLabel, onNo, noLabel) {
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    $('confirmYes').textContent = yesLabel || '확인';
    $('confirmNo').textContent = noLabel || '취소';
    confirmCb = onYes; confirmNoCb = onNo || null;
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
  function sanitizeTextScale(v) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    if (!isFinite(n) || n < 0.5 || n > 2.5) return 1.0;
    return Math.round(n * 100) / 100;
  }
  function defaultSettings() {
    return {
      layerName: '_HT_맨홀조사', textHeight: 0.7, textColor: 84, textStyle: 'auto', depthText: true, depthHeight: 1.0,
      crs: 'EPSG:5186', offX: 0, offY: 0, textScale: 1.0, statusOverlay: true,
      pipeLayer: '', pipeNoLayer: '', pipeSpecLayer: '', arrowLayers: '', arrowBlocks: '',
      snapTol: 1.0, splitSnap: 2.0, histLayer: '_HT_변경이력', delLayer: '_HT_삭제표시',
      autoDownload: true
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
    crsNote: '',
    // v2 pipe state
    pipes: [], pipeById: {}, pipeNet: null, pipeStats: null,
    deletedManholes: {}, changeLog: [], manualSeq: 1, nextNewPipeNum: 1,
    focusPipeId: null, newPipeA: null, np: null, delMh: null, lastExport: null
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

  /* ============ v2 connected pipe highlight (screen space) ============ */
  function polylineScreenLen(sp) {
    var s = 0;
    for (var i = 1; i < sp.length; i++) s += Math.hypot(sp[i][0] - sp[i - 1][0], sp[i][1] - sp[i - 1][1]);
    return s;
  }
  function pointAlongScreenPolyline(sp, distPx) {
    var acc = 0;
    for (var i = 0; i < sp.length - 1; i++) {
      var L = Math.hypot(sp[i + 1][0] - sp[i][0], sp[i + 1][1] - sp[i][1]);
      if (acc + L >= distPx) {
        var t = L > 0 ? (distPx - acc) / L : 0;
        return [sp[i][0] + (sp[i + 1][0] - sp[i][0]) * t, sp[i][1] + (sp[i + 1][1] - sp[i][1]) * t];
      }
      acc += L;
    }
    return sp[sp.length - 1];
  }
  function drawArrowHead(c, base, tip, color, focused) {
    var ang = Math.atan2(tip[1] - base[1], tip[0] - base[0]);
    var size = focused ? 15 : 12;
    c.save(); c.translate(tip[0], tip[1]); c.rotate(ang);
    c.beginPath(); c.moveTo(0, 0); c.lineTo(-size, -size * 0.58); c.lineTo(-size, size * 0.58); c.closePath();
    c.fillStyle = color; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 1.6; c.stroke();
    c.restore();
  }
  function drawConnectedPipes(c, W, H) {
    if (!state.model || !state.activeId || !state.pipes || !state.pipes.length) return;
    var m = findManhole(state.activeId);
    if (!m || state.deletedManholes[state.activeId]) return;
    var conns = getPipeConnections(state.activeId);
    if (!conns.length) return;
    var now = performance.now();
    for (var i = 0; i < conns.length; i++) {
      var cn = conns[i], pipe = cn.pipe;
      var col = cn.role === 'in' ? '#2563EB' : '#DC2626';
      var sp = pipe.pts.map(function (p) { return w2s(p.x, p.y); });
      if (sp.length < 2) continue;
      var focused = state.focusPipeId === pipe.id;
      var pipePx = polylineScreenLen(sp);
      if (pipePx < 4) continue;
      c.lineJoin = 'round'; c.lineCap = 'round';
      c.beginPath(); c.moveTo(sp[0][0], sp[0][1]);
      for (var j = 1; j < sp.length; j++) c.lineTo(sp[j][0], sp[j][1]);
      c.strokeStyle = 'rgba(255,255,255,0.92)'; c.lineWidth = focused ? 13 : 9; c.stroke();
      c.strokeStyle = col; c.lineWidth = focused ? 7.5 : 5; c.stroke();
      if (focused) {
        var pulse = (Math.sin(now / 170) + 1) / 2;
        c.strokeStyle = 'rgba(250,204,21,' + (0.45 + 0.55 * pulse).toFixed(2) + ')';
        c.lineWidth = 3 + pulse * 4; c.stroke();
      }
      // direction vector on screen away from the manhole along the pipe
      var spFromEnd = cn.end === 'S' ? sp : sp.slice().reverse();
      var e0 = spFromEnd[0];
      var p2 = pointAlongScreenPolyline(spFromEnd, Math.min(pipePx, 40));
      var dxs = p2[0] - e0[0], dys = p2[1] - e0[1];
      var dsl = Math.hypot(dxs, dys) || 1; dxs /= dsl; dys /= dsl;
      var nearPx = Math.min(20, pipePx * 0.22);
      var arrowLen = Math.max(8, Math.min(15, pipePx * 0.2));
      var tip, base;
      if (cn.role === 'in') {
        tip = [e0[0] + dxs * nearPx, e0[1] + dys * nearPx];
        base = [tip[0] + dxs * arrowLen, tip[1] + dys * arrowLen];
      } else {
        base = [e0[0] + dxs * nearPx, e0[1] + dys * nearPx];
        tip = [base[0] + dxs * arrowLen, base[1] + dys * arrowLen];
      }
      drawArrowHead(c, base, tip, col, focused);
      // numbered badge
      var badgePx = Math.min(Math.max(26, nearPx + arrowLen + 16), Math.max(14, pipePx - 10));
      var bp = pointAlongScreenPolyline(spFromEnd, badgePx);
      var R0 = focused ? 14 : 12;
      if (focused) {
        var pulse2 = (Math.sin(now / 170) + 1) / 2;
        c.beginPath(); c.arc(bp[0], bp[1], R0 + 3 + pulse2 * 3, 0, TWO_PI);
        c.strokeStyle = 'rgba(250,204,21,' + (0.5 + 0.5 * pulse2).toFixed(2) + ')'; c.lineWidth = 3; c.stroke();
      }
      c.beginPath(); c.arc(bp[0], bp[1], R0, 0, TWO_PI);
      c.fillStyle = col; c.fill();
      c.strokeStyle = '#fff'; c.lineWidth = 2.2; c.stroke();
      c.fillStyle = '#fff'; c.font = '800 ' + (focused ? 14 : 12.5) + 'px ' + FONT_STACK;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(i + 1), bp[0], bp[1] + 0.5);
      // pipe number label when focused
      if (focused && pipe.number) {
        var lbl = pipe.number;
        c.font = '800 11px ' + FONT_STACK;
        var tw = c.measureText(lbl).width + 12;
        var lx = bp[0] - tw / 2, ly = bp[1] - R0 - 21;
        c.fillStyle = 'rgba(26,23,36,0.9)';
        c.beginPath();
        if (c.roundRect) c.roundRect(lx, ly, tw, 18, 6); else c.rect(lx, ly, tw, 18);
        c.fill();
        c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(lbl, bp[0], ly + 9.5);
      }
    }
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
    var textScale = sanitizeTextScale(state.settings.textScale);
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
          var th = Number(t.h);
          if (!isFinite(th) || th <= 0) continue;
          var px = th * scale * textScale;
          if (!isFinite(px) || px < minPx || px > 600) continue;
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

    // ---- v2 connected pipes highlight (screen space) ----
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawConnectedPipes(ctx, W, H);

    // ---- manhole status overlay (screen space) ----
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
        if (state.deletedManholes[m.id]) {
          var xs = r + 4;
          ctx.strokeStyle = '#DC2626'; ctx.lineWidth = 2.4;
          ctx.beginPath(); ctx.moveTo(sp[0] - xs, sp[1] - xs); ctx.lineTo(sp[0] + xs, sp[1] + xs);
          ctx.moveTo(sp[0] - xs, sp[1] + xs); ctx.lineTo(sp[0] + xs, sp[1] - xs); ctx.stroke();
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

  /* ============ v2: pipe network state & operations ============ */
  function getPipeById(id) {
    if (id == null) return null;
    if (!state.pipeById) state.pipeById = {};
    if (state.pipeById[id]) return state.pipeById[id];
    for (var i = 0; i < state.pipes.length; i++) if (state.pipes[i].id === id) { state.pipeById[id] = state.pipes[i]; return state.pipes[i]; }
    return null;
  }
  function buildPipeState(model) {
    var net = DXFIO.buildPipeNetwork(model, {
      pipeLayer: state.settings.pipeLayer || '', pipeNoLayer: state.settings.pipeNoLayer || '', pipeSpecLayer: state.settings.pipeSpecLayer || '',
      arrowLayers: state.settings.arrowLayers || '', arrowBlocks: state.settings.arrowBlocks || ''
    });
    state.pipeNet = net;
    state.pipeStats = net.stats;
    state.pipes = net.pipes;
    state.pipeById = {};
    for (var i = 0; i < state.pipes.length; i++) state.pipeById[state.pipes[i].id] = state.pipes[i];
    return net;
  }
  function newManualKey() { return 'man' + (state.manualSeq++); }
  function ensureFormArrays(form) {
    if (!form.depths) form.depths = {};
    if (!form.manual) form.manual = [];
  }
  function hydrateFormDepths(m, form) {
    ensureFormArrays(form);
    if (form._hydrated) return;
    form._hydrated = true;
    if (form._hasV2Depths) return;
    if (Object.keys(form.depths).length > 0 || form.manual.length > 0) return;
    var conns = getPipeConnections(m.id);
    var in1 = form.in1 || '', out = form.out || '', in2 = form.in2 || '', in3 = form.in3 || '';
    if (conns.length) {
      var firstIn = null, firstOut = null;
      for (var i = 0; i < conns.length; i++) {
        if (conns[i].role === 'in' && !firstIn) firstIn = conns[i];
        if (conns[i].role === 'out' && !firstOut) firstOut = conns[i];
      }
      if (in1 && firstIn) form.depths[firstIn.pipe.id] = in1;
      if (out && firstOut) form.depths[firstOut.pipe.id] = out;
      if (in2) form.manual.push({ key: newManualKey(), role: 'in', depth: in2 });
      if (in3) form.manual.push({ key: newManualKey(), role: 'in', depth: in3 });
    } else {
      form.manual.push({ key: newManualKey(), role: 'in', depth: in1 });
      form.manual.push({ key: newManualKey(), role: 'out', depth: out });
      if (in2) form.manual.push({ key: newManualKey(), role: 'in', depth: in2 });
      if (in3) form.manual.push({ key: newManualKey(), role: 'in', depth: in3 });
    }
  }
  function getPipeConnections(manholeId) {
    var m = findManhole(manholeId);
    if (!m || !state.pipes || !state.pipes.length) return [];
    var pos = getPos(m);
    var tol = state.settings.snapTol != null ? state.settings.snapTol : 1.0;
    var out = [];
    for (var i = 0; i < state.pipes.length; i++) {
      var pipe = state.pipes[i];
      if (pipe.removed || pipe.deleted) continue;
      if (!pipe.pts || pipe.pts.length < 2) continue;
      var n = pipe.pts.length;
      var dS = Math.hypot(pipe.pts[0].x - pos.x, pipe.pts[0].y - pos.y);
      var dE = Math.hypot(pipe.pts[n - 1].x - pos.x, pipe.pts[n - 1].y - pos.y);
      var end = null;
      if (dS <= tol && dS <= dE) end = 'S';
      else if (dE <= tol) end = 'E';
      if (!end) continue;
      var role = end === 'S' ? 'out' : 'in';
      var d0 = end === 'S' ? { x: pipe.pts[1].x - pipe.pts[0].x, y: pipe.pts[1].y - pipe.pts[0].y } : { x: pipe.pts[n - 2].x - pipe.pts[n - 1].x, y: pipe.pts[n - 2].y - pipe.pts[n - 1].y };
      var dl = Math.hypot(d0.x, d0.y) || 1;
      var ux = d0.x / dl, uy = d0.y / dl;
      var hour = clockOf(ux, uy);
      out.push({ pipe: pipe, end: end, role: role, ux: ux, uy: uy, hour: hour, clock: hour + '시', angle: Math.atan2(uy, ux) });
    }
    out.sort(function (a, b) {
      if (a.role !== b.role) return a.role === 'in' ? -1 : 1;
      return clockOrder(a.hour) - clockOrder(b.hour);
    });
    return out;
  }
  function pipeSpecSummary(pipe) {
    if (!pipe || !pipe.specParts) return '제원 없음';
    var t = pipe.type || '?';
    var d = (pipe.dia !== '' && pipe.dia != null) ? (pipe.diaPrefix ? 'Ø' + pipe.dia : String(pipe.dia)) : '?';
    var L = pipe.specL != null ? 'L' + fmtLen(pipe.specL) + 'm' : 'L?';
    return t + ' · ' + d + ' · ' + L;
  }
  function buildPipeSpecText(pipe) {
    if (!pipe) return '';
    var parts = pipe.specParts ? pipe.specParts.slice() : null;
    if (!parts || parts.length < 4) {
      var sp = DXFIO.parsePipeSpec(pipe.specRaw || '');
      if (sp && sp.valid) parts = sp.parts.slice();
      else return pipe.specRaw || '';
    }
    parts[1] = pipe.type != null ? pipe.type : parts[1];
    if (pipe.dia !== '' && pipe.dia != null) parts[2] = (pipe.diaPrefix || '') + pipe.dia;
    if (pipe.specL != null) parts[3] = 'L' + fmtLen(pipe.specL);
    return parts.join('/');
  }
  function getSheetEntries(m, form) {
    hydrateFormDepths(m, form);
    var conns = getPipeConnections(m.id);
    var inPipes = [], outPipes = [];
    for (var i = 0; i < conns.length; i++) {
      var c = conns[i];
      var pipe = c.pipe;
      var e = {
        kind: 'pipe', key: pipe.id, pipe: pipe, conn: c, end: c.end, role: c.role, hour: c.hour, clock: c.clock,
        side: pipe.splitSide || '', depth: form.depths[pipe.id] != null ? form.depths[pipe.id] : '',
        pipeNo: pipe.number || '(번호없음)', pipeId: pipe.id, spec: pipeSpecSummary(pipe)
      };
      if (c.role === 'in') inPipes.push(e); else outPipes.push(e);
    }
    var ordered = inPipes.slice();
    var mans = form.manual || [];
    for (var a = 0; a < mans.length; a++) if (mans[a].role !== 'out') ordered.push({ kind: 'manual', key: mans[a].key, role: 'in', hour: null, clock: '', side: '', depth: mans[a].depth != null ? mans[a].depth : '', manual: mans[a] });
    for (var b = 0; b < outPipes.length; b++) ordered.push(outPipes[b]);
    for (var c2 = 0; c2 < mans.length; c2++) if (mans[c2].role === 'out') ordered.push({ kind: 'manual', key: mans[c2].key, role: 'out', hour: null, clock: '', side: '', depth: mans[c2].depth != null ? mans[c2].depth : '', manual: mans[c2] });
    for (var k = 0; k < ordered.length; k++) { ordered[k].num = k + 1; ordered[k].badge = badgeChar(k + 1); }
    return ordered;
  }
  function getDepthTokens(entries) {
    var ins = [], outs = [];
    for (var i = 0; i < entries.length; i++) { if (entries[i].role === 'in') ins.push(entries[i]); else if (entries[i].role === 'out') outs.push(entries[i]); }
    var toks = [];
    for (var a = 0; a < ins.length; a++) toks.push('유입' + (a + 1) + ':' + fmtDepth(ins[a].depth));
    if (outs.length <= 1) toks.push('유출:' + fmtDepth(outs.length ? outs[0].depth : ''));
    else for (var b = 0; b < outs.length; b++) toks.push('유출' + (b + 1) + ':' + fmtDepth(outs[b].depth));
    if (!ins.length && !outs.length) toks = ['유입1:-', '유출:-'];
    return toks;
  }
  function updateRefToMid(pipe, includeNum) {
    var mid = pipeMidInfo(pipe.pts);
    if (includeNum && pipe.numRef) {
      pipe.numRef.x = mid.x; pipe.numRef.y = mid.y + 0.4; pipe.numRef.ax = mid.x; pipe.numRef.ay = mid.y + 0.4;
      pipe.numRef.rot = mid.rotDeg;
    }
    if (pipe.specRef) {
      var specTxt = buildPipeSpecText(pipe);
      pipe.specRaw = specTxt;
      pipe.specRef.rawText = specTxt; pipe.specRef.text = specTxt;
      pipe.specRef.x = mid.x; pipe.specRef.y = mid.y - 0.7; pipe.specRef.ax = mid.x; pipe.specRef.ay = mid.y - 0.7;
      pipe.specRef.rot = mid.rotDeg;
    }
  }
  function applyPipeSpec(pipe, field, value) {
    if (!pipe) return;
    var oldType = pipe.type, oldDia = pipe.dia;
    if (field === 'type') {
      if (!value) return;
      pipe.type = value;
      if (String(oldType) !== String(pipe.type)) pipe.changes.push('관종 ' + oldType + '→' + pipe.type);
    } else {
      if (value === '' || value == null) return;
      pipe.dia = String(value);
      if (String(oldDia) !== String(pipe.dia)) pipe.changes.push('관경 ' + oldDia + '→' + pipe.dia);
    }
    pipe.specRaw = buildPipeSpecText(pipe);
    if (pipe.specRef) { pipe.specRef.rawText = pipe.specRaw; pipe.specRef.text = pipe.specRaw; }
    scheduleDraw(); saveSessionSoon(true);
  }
  function nextPipeNumber(num) {
    var s = String(num || '').trim();
    if (!s) return 'NEW-1';
    var m = /^(.*?)-(\d+)$/.exec(s);
    var base = m ? m[1] : s;
    var maxN = 0;
    state.pipes.forEach(function (p) {
      if (p.removed) return;
      var v = p.number || '';
      var mm = /^(.*?)-(\d+)$/.exec(v);
      if (mm && mm[1] === base) maxN = Math.max(maxN, parseInt(mm[2], 10));
    });
    return base + '-' + (maxN + 1);
  }
  function pickAdjacentSymBlock(pipe) {
    var pts = pipe.pts;
    if (pts && pts.length) {
      var ends = [pts[0], pts[pts.length - 1]];
      var best = null, bd = 30;
      var ms = allManholes();
      for (var i = 0; i < ms.length; i++) {
        if (state.deletedManholes[ms[i].id] || !ms[i].symName) continue;
        var p = getPos(ms[i]);
        for (var e = 0; e < 2; e++) {
          var d = Math.hypot(p.x - ends[e].x, p.y - ends[e].y);
          if (d < bd) { bd = d; best = ms[i].symName; }
        }
      }
      if (best) return best;
    }
    return 'RSB601';
  }
  function reversePipeFlow(pipeId, opts) {
    opts = opts || {};
    var pipe = getPipeById(pipeId);
    if (!pipe || pipe.removed || pipe.deleted) return false;
    pipe.pts = reversePts(pipe.pts);
    pipe.flowReversed = !pipe.flowReversed;
    pipe.len = round2(polylineLen(pipe.pts));
    var note = opts.note || '흐름 반전';
    pipe.changes.push(note + (pipe.number ? ' ' + pipe.number : ''));
    var mid = pipeMidInfo(pipe.pts);
    state.changeLog.push({ type: 'reverse', ts: Date.now(), pipeId: pipe.id, pipeNo: pipe.number, text: '흐름반전 ' + (pipe.number || pipe.id), hx: mid.x, hy: mid.y + 0.95 });
    scheduleDraw(); saveSessionSoon(true);
    return true;
  }
  function markPipeDeleted(pipeId, reason) {
    var pipe = getPipeById(pipeId);
    if (!pipe || pipe.removed || pipe.deleted) return false;
    pipe.deleted = { reason: reason || '폐관', at: Date.now() };
    pipe.changes.push('관로삭제(' + pipe.deleted.reason + ')');
    var mid = pipeMidInfo(pipe.pts);
    state.changeLog.push({ type: 'deletepipe', ts: Date.now(), pipeId: pipe.id, pipeNo: pipe.number, reason: pipe.deleted.reason,
      text: '관로삭제(' + pipe.deleted.reason + ') ' + (pipe.number || pipe.id), hx: mid.x, hy: mid.y + 1.75 });
    if (state.focusPipeId === pipe.id) state.focusPipeId = null;
    scheduleDraw(); saveSessionSoon(true);
    return true;
  }
  function findNearestPipeSnap(x, y) {
    var thr = Math.max(state.settings.splitSnap || 2, Math.min(8, 18 / Math.max(view.scale, 0.001)));
    var best = null;
    for (var i = 0; i < state.pipes.length; i++) {
      var pipe = state.pipes[i];
      if (pipe.removed || pipe.deleted || !pipe.pts || pipe.pts.length < 2) continue;
      var info = DXFIO.nearestPtOnPolyline(x, y, pipe.pts);
      if (info.dist <= thr && (!best || info.dist < best.dist)) best = { pipe: pipe, x: info.x, y: info.y, dist: info.dist, seg: info.seg, t: info.t, s: info.s, thr: thr };
    }
    return best;
  }
  function splitPipeAt(snap) {
    var pipe = snap.pipe;
    if (!pipe || pipe.removed || pipe.deleted) return null;
    var info = DXFIO.nearestPtOnPolyline(snap.x, snap.y, pipe.pts);
    var pts = pipe.pts;
    var idx = info.seg;
    var P = { x: info.x, y: info.y, b: 0 };
    var A = [];
    for (var i = 0; i <= idx; i++) A.push(clonePt(pts[i]));
    if (!A.length || Math.hypot(A[A.length - 1].x - P.x, A[A.length - 1].y - P.y) > 0.03) A.push(P);
    var B = [clonePt(P)];
    for (var j = idx + 1; j < pts.length; j++) B.push(clonePt(pts[j]));
    A = dedupePts(A); B = dedupePts(B);
    if (A.length < 2 || B.length < 2) { toast('분할 위치가 관로 끝점과 너무 가깝습니다', 'warn'); return null; }
    var id = 'n' + Date.now().toString(36) + (state.nextNewNum);
    var num = state.nextNewNum++;
    var no = 'NEW-' + String(num).padStart(3, '0');
    var symName = pickAdjacentSymBlock(pipe);
    state.newManholes[id] = {
      id: id, no: no, x: P.x, y: P.y, origX: P.x, origY: P.y, isNew: true, dummy: false, gis: null,
      symName: symName, symHandle: '', noHandle: '', splitFromPipeId: pipe.id
    };
    var oldLen = pipe.len;
    pipe.pts = A;
    pipe.splitSide = 'A';
    pipe.len = polylineLen(A);
    if (pipe.specParts) pipe.specL = round2(pipe.len);
    pipe.changes.push('관로분할(A) L' + fmtLen(oldLen) + '→' + fmtLen(pipe.len));
    updateRefToMid(pipe, true);
    var newNo = nextPipeNumber(pipe.number || '관로');
    var bLen = polylineLen(B);
    var bPipe = {
      id: 'sp' + Date.now().toString(36) + state.pipes.length, handle: '', kind: 'split',
      layer: pipe.layer, color: pipe.color, constWidth: pipe.constWidth || 0, closed: false,
      pts: B, origPts: null, number: newNo, numRef: null, origNumRef: null,
      specRaw: '', specRef: null, origSpecRef: null, specParts: pipe.specParts ? pipe.specParts.slice() : null,
      specL: pipe.specParts ? round2(bLen) : null, len: bLen, origLen: 0,
      type: pipe.type, dia: pipe.dia, diaPrefix: pipe.diaPrefix, origType: pipe.type, origDia: pipe.dia, origSpecL: null, origSpecRaw: '',
      deleted: null, removed: false, splitSide: 'B', flowReversed: false, changes: ['관로분할(B)'], flowSource: 'vertex', geoEngine: 'LWPOLYLINE'
    };
    bPipe.specRaw = buildPipeSpecText(bPipe);
    var midB = pipeMidInfo(B);
    var nref = pipe.numRef || {}, sref = pipe.specRef || {};
    bPipe.numRef = { handle: '', layer: state.pipeNet.noLayer || nref.layer || '', rawText: newNo, text: newNo, x: midB.x, y: midB.y + 0.4, ax: midB.x, ay: midB.y + 0.4, ha: 1, va: 1, rot: midB.rotDeg, height: nref.height || 1.0, wf: nref.wf || 0.75, style: nref.style || 'GHS', color: 0 };
    bPipe.specRef = { handle: '', layer: state.pipeNet.specLayer || sref.layer || '', rawText: bPipe.specRaw, text: bPipe.specRaw, x: midB.x, y: midB.y - 0.7, ax: midB.x, ay: midB.y - 0.7, ha: 1, va: 1, rot: midB.rotDeg, height: sref.height || 0.8, wf: sref.wf || 0.75, style: sref.style || 'GHS', color: 1 };
    state.pipes.push(bPipe);
    state.pipeById[bPipe.id] = bPipe;
    state.changeLog.push({ type: 'split', ts: Date.now(), manholeId: id, manholeNo: no, pipeId: pipe.id, pipeNo: pipe.number, newPipeNo: newNo,
      text: '관로분할 ' + (pipe.number || pipe.id) + ' → ' + (pipe.number || pipe.id) + '/' + newNo, hx: P.x + 0.9, hy: P.y + 0.9 });
    updateProgress(); scheduleDraw(); saveSessionSoon(true);
    openManholeSheet(id, true);
    guardGhostClick(500);
    toast('관로 분할: ' + (pipe.number || pipe.id) + ' / ' + newNo + ' — 새 맨홀 ' + no, 'good', 3200);
    return { manholeId: id, upstreamId: pipe.id, downstreamId: bPipe.id, newNo: newNo };
  }
  function applyManholeMove(m, oldPos, newPos) {
    var tol = state.settings.snapTol != null ? state.settings.snapTol : 1.0;
    var movedPipes = [];
    state.pipes.forEach(function (pipe) {
      if (pipe.removed || pipe.deleted || !pipe.pts || pipe.pts.length < 2) return;
      var n = pipe.pts.length;
      var d0 = Math.hypot(pipe.pts[0].x - oldPos.x, pipe.pts[0].y - oldPos.y);
      var d1 = Math.hypot(pipe.pts[n - 1].x - oldPos.x, pipe.pts[n - 1].y - oldPos.y);
      var changed = false;
      if (d0 <= tol && d0 <= d1) { pipe.pts[0] = { x: newPos.x, y: newPos.y, b: pipe.pts[0].b || 0 }; changed = true; }
      else if (d1 <= tol) { pipe.pts[n - 1] = { x: newPos.x, y: newPos.y, b: pipe.pts[n - 1].b || 0 }; changed = true; }
      if (changed) {
        var oldLen = pipe.len;
        pipe.len = polylineLen(pipe.pts);
        if (pipe.specParts) pipe.specL = round2(pipe.len);
        pipe.changes.push('맨홀위치변경 L' + fmtLen(oldLen) + '→' + fmtLen(pipe.len));
        movedPipes.push(pipe);
      }
    });
    return movedPipes;
  }
  function getManholeDeletePlan(m) {
    var conns = getPipeConnections(m.id);
    var ins = conns.filter(function (c) { return c.role === 'in'; });
    var outs = conns.filter(function (c) { return c.role === 'out'; });
    return { conns: conns, ins: ins, outs: outs, mergeable: conns.length === 2 && ins.length === 1 && outs.length === 1, inConn: ins[0], outConn: outs[0] };
  }
  function deleteManhole(mId, reason, merge) {
    var m = findManhole(mId);
    if (!m) return;
    var plan = getManholeDeletePlan(m);
    var pos = getPos(m);
    var no = getNo(m);
    state.deletedManholes[mId] = { reason: reason, at: Date.now(), merge: !!merge, pos: { x: pos.x, y: pos.y }, no: no };
    var merged = false;
    if (merge && plan.mergeable) {
      var up = plan.inConn.pipe, down = plan.outConn.pipe;
      var upPts = up.pts.map(clonePt);
      var downPts = down.pts.map(clonePt);
      var mergedPts = upPts.concat(downPts.slice(1));
      up.pts = mergedPts;
      up.len = polylineLen(mergedPts);
      if (up.specParts) up.specL = round2(up.len);
      up.changes.push('맨홀삭제 병합(제거:' + (down.number || down.id) + ')');
      updateRefToMid(up, true);
      down.removed = true;
      down.changes.push('맨홀삭제로 병합 제거');
      merged = true;
      state.changeLog.push({ type: 'merge', ts: Date.now(), manholeId: mId, manholeNo: no, pipeId: up.id, pipeNo: up.number, removedPipeNo: down.number,
        text: '맨홀삭제 병합 ' + no + ' (' + (up.number || '') + ' ← ' + (down.number || '') + ')', hx: pos.x + 0.9, hy: pos.y + 0.9 });
    }
    state.changeLog.push({ type: 'delmanhole', ts: Date.now(), manholeId: mId, manholeNo: no, reason: reason,
      text: '맨홀삭제(' + reason + ') ' + no, hx: pos.x, hy: pos.y - 1.7 });
    updateProgress(); scheduleDraw(); saveSessionSoon(true);
    return { merged: merged, conns: plan.conns.length };
  }
  function createNewPipe(aId, bId, opts) {
    opts = opts || {};
    var ma = findManhole(aId), mb = findManhole(bId);
    if (!ma || !mb) return null;
    var pa = getPos(ma), pb = getPos(mb);
    var dirAB = opts.dir !== 'ba';
    var pts = dirAB ? [{ x: pa.x, y: pa.y, b: 0 }, { x: pb.x, y: pb.y, b: 0 }] : [{ x: pb.x, y: pb.y, b: 0 }, { x: pa.x, y: pa.y, b: 0 }];
    var len = polylineLen(pts);
    var no = 'NEW-P' + String(state.nextNewPipeNum++).padStart(2, '0');
    var year = String(opts.year || new Date().getFullYear());
    var type = opts.type || 'HP';
    var dia = String(opts.dia || '300');
    var diaPrefix = opts.diaPrefix != null ? opts.diaPrefix : '%%c';
    var specParts = [year, type, diaPrefix + dia, 'L' + fmtLen(len)];
    var mid = pipeMidInfo(pts);
    var net = state.pipeNet || {};
    var st = net.stats || {};
    var pipe = {
      id: 'np' + Date.now().toString(36) + state.pipes.length, handle: '', kind: 'new',
      layer: net.pipeLayer || '', color: st.pipeColor || 1, constWidth: st.pipeConstWidth || 0.4, closed: false,
      pts: pts, origPts: null, number: no, numRef: null, origNumRef: null,
      specRaw: specParts.join('/'), specRef: null, origSpecRef: null, specParts: specParts, specL: round2(len),
      type: type, dia: dia, diaPrefix: diaPrefix, origType: type, origDia: dia, origSpecL: null, origSpecRaw: '',
      len: len, origLen: 0, deleted: null, removed: false, splitSide: null, flowReversed: false, changes: ['신규 관로 추가'], flowSource: 'vertex', geoEngine: 'LWPOLYLINE'
    };
    pipe.numRef = { handle: '', layer: net.noLayer || '', rawText: no, text: no, x: mid.x, y: mid.y + 0.5, ax: mid.x, ay: mid.y + 0.5, ha: 1, va: 1, rot: mid.rotDeg, height: 1.0, wf: 0.75, style: 'GHS', color: 0 };
    pipe.specRef = { handle: '', layer: net.specLayer || '', rawText: pipe.specRaw, text: pipe.specRaw, x: mid.x, y: mid.y - 0.6, ax: mid.x, ay: mid.y - 0.6, ha: 1, va: 1, rot: mid.rotDeg, height: 0.8, wf: 0.75, style: 'GHS', color: 1 };
    state.pipes.push(pipe);
    state.pipeById[pipe.id] = pipe;
    state.changeLog.push({ type: 'newpipe', ts: Date.now(), pipeId: pipe.id, pipeNo: no,
      text: '신규관로 ' + no + ' ' + type + ' Ø' + dia + ' L' + fmtLen(len), hx: mid.x, hy: mid.y + 1.0 });
    updateProgress(); scheduleDraw(); saveSessionSoon(true);
    return pipe;
  }
  function isPipeModified(p) {
    if (p.kind !== 'orig') return true;
    if (p.deleted || p.removed || p.flowReversed) return true;
    if (p.origPts && !ptsEqual(p.pts, p.origPts)) return true;
    if (p.changes && p.changes.length) return true;
    return false;
  }
  function serializePipesDelta() {
    var out = [];
    for (var i = 0; i < state.pipes.length; i++) {
      var p = state.pipes[i];
      if (!isPipeModified(p)) continue;
      out.push(JSON.parse(JSON.stringify({
        id: p.id, handle: p.handle, kind: p.kind, layer: p.layer, color: p.color, constWidth: p.constWidth, closed: p.closed,
        pts: p.pts, number: p.number, numRef: p.numRef, specRaw: p.specRaw, specRef: p.specRef, specParts: p.specParts,
        specL: p.specL, len: p.len, type: p.type, dia: p.dia, diaPrefix: p.diaPrefix,
        deleted: p.deleted, removed: p.removed, splitSide: p.splitSide, flowReversed: p.flowReversed, changes: p.changes,
        origNumber: p.origNumber, origSpecRaw: p.origSpecRaw
      })));
    }
    return out;
  }
  function applyPipesDelta(delta) {
    if (!delta || !delta.length) return;
    var byId = {};
    for (var i = 0; i < state.pipes.length; i++) byId[state.pipes[i].id] = state.pipes[i];
    delta.forEach(function (d) {
      var base = byId[d.id];
      if (base) {
        var keys = ['handle','kind','layer','color','constWidth','closed','pts','number','numRef','specRaw','specRef','specParts','specL','len','type','dia','diaPrefix','deleted','removed','splitSide','flowReversed','changes','origNumber','origSpecRaw'];
        for (var k = 0; k < keys.length; k++) if (d[keys[k]] !== undefined) base[keys[k]] = d[keys[k]];
        if (d.kind !== 'orig' && base.origPts == null) base.origPts = null;
      } else {
        d.origPts = d.origPts || null; d.origNumRef = d.origNumRef || null; d.origSpecRef = d.origSpecRef || null;
        d.origType = d.origType || d.type; d.origDia = d.origDia || d.dia; d.origSpecL = d.origSpecL != null ? d.origSpecL : null; d.origSpecRaw = d.origSpecRaw || '';
        state.pipes.push(d);
        state.pipeById[d.id] = d;
      }
    });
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
    var entries = null;
    try { entries = getSheetEntries(m, form); } catch (e) { entries = []; }
    var ins = entries.filter(function (e) { return e.role === 'in'; });
    var outs = entries.filter(function (e) { return e.role === 'out'; });
    var depths = {};
    for (var k in form.depths) if (Object.prototype.hasOwnProperty.call(form.depths, k)) depths[k] = form.depths[k];
    var manual = (form.manual || []).map(function (x) { return { key: x.key, role: x.role, depth: x.depth || '' }; });
    var rec = {
      mode: form.mode, no: form.no || '', material: form.material, materialCustom: form.materialCustom,
      lid: form.lid, lidCustom: form.lidCustom, innerType: form.innerType, innerLabel: form.innerLabel,
      specialD: form.specialD, actualW: form.actualW, actualH: form.actualH, otherLabel: form.otherLabel, note: form.note,
      ladder: form.ladder, invert: form.invert, fall: form.fall,
      in1: ins[0] ? ins[0].depth : '', in2: ins[1] ? ins[1].depth : '', in3: ins[2] ? ins[2].depth : '', out: outs[0] ? outs[0].depth : '',
      depths: depths, manual: manual,
      abnormal: form.abnormal.slice(), water: form.water, blockReason: form.blockReason,
      updatedAt: Date.now()
    };
    if (form.x != null && form.y != null) { rec.x = form.x; rec.y = form.y; }
    return rec;
  }
  function recordToForm(rec) {
    var hasV2 = !!(rec.depths || rec.manual);
    return {
      mode: rec.mode, no: rec.no || '', material: rec.material || '', materialCustom: rec.materialCustom || '',
      lid: rec.lid || '', lidCustom: rec.lidCustom || '', innerType: rec.innerType || '', innerLabel: rec.innerLabel || '',
      specialD: rec.specialD || '', actualW: rec.actualW || '', actualH: rec.actualH || '', otherLabel: rec.otherLabel || '',
      note: rec.note || '', ladder: rec.ladder || '', invert: rec.invert || '', fall: rec.fall || '',
      in1: rec.in1 || '', in2: rec.in2 || '', in3: rec.in3 || '', out: rec.out || '',
      depths: rec.depths ? Object.assign({}, rec.depths) : undefined,
      manual: rec.manual ? rec.manual.map(function (x) { return { key: x.key, role: x.role, depth: x.depth || '' }; }) : undefined,
      _hasV2Depths: hasV2,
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
  function buildRecordText(no, f, entries) {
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
      '사다리:' + (f.ladder || '-'), '인버트:' + (f.invert || '-'), '추락방지:' + (f.fall || '-')
    ];
    var toks;
    if (entries && entries.length) toks = getDepthTokens(entries);
    else if (entries) toks = ['유입1:-', '유출:-'];
    else toks = ['유입1:' + fmtDepth(f.in1), '유출:' + fmtDepth(f.out), '유입2:' + fmtDepth(f.in2), '유입3:' + fmtDepth(f.in3)];
    for (var i = 0; i < toks.length; i++) parts.push(toks[i]);
    parts.push(no);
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
    } else if (mode === 'newpipe-a') {
      banner.classList.remove('hidden'); banner.classList.remove('mode-move');
      $('modeBannerText').textContent = '신규 관로: 시작 맨홀 A를 탭하세요';
    } else if (mode === 'newpipe-b') {
      banner.classList.remove('hidden'); banner.classList.remove('mode-move');
      $('modeBannerText').textContent = '신규 관로: 끝 맨홀 B를 탭하세요 (A: ' + (state.newPipeA ? getNo(findManhole(state.newPipeA)) : '') + ')';
    } else {
      banner.classList.add('hidden');
      $('btnAdd').classList.remove('active');
      $('qaMove').classList.remove('activeMove');
    }
    scheduleDraw();
  }
  function askSplitPipe(snap) {
    var pipe = snap.pipe;
    var label = pipe.number || pipe.id;
    var nextNo = nextPipeNumber(label);
    showConfirm('관로 분할', '이 관로(' + label + ')를 2개로 분할할까요?\n스냅 거리 ' + snap.dist.toFixed(2) + 'm · 상류 ' + label + ' / 하류 ' + nextNo, function () {
      setMode('idle');
      splitPipeAt(snap);
    }, '관로 분할', function () {
      var id = 'n' + Date.now().toString(36) + (state.nextNewNum);
      var num = state.nextNewNum++;
      var no = 'NEW-' + String(num).padStart(3, '0');
      state.newManholes[id] = { id: id, no: no, x: snap.x, y: snap.y, origX: snap.x, origY: snap.y, isNew: true, dummy: false, gis: null, symName: pickAdjacentSymBlock(pipe) };
      setMode('idle');
      updateProgress();
      openManholeSheet(id, true);
      guardGhostClick(500);
      toast('새 맨홀 추가: ' + no + ' (관로 분할 안 함)', 'good');
    }, '그냥 맨홀 추가');
    guardGhostClick(450);
  }
  function handleTap(sx, sy) {
    if (!state.model) return;
    if (state.mode === 'add') {
      var w = s2w(sx, sy);
      var snap = findNearestPipeSnap(w[0], w[1]);
      if (snap) { askSplitPipe(snap); return; }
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
    if (state.mode === 'newpipe-a' || state.mode === 'newpipe-b') {
      var hitNp = findManholeAt(sx, sy);
      if (!hitNp) { toast('맨홀을 탭해 주세요', 'warn'); return; }
      if (state.mode === 'newpipe-a') {
        state.newPipeA = hitNp.id;
        setMode('newpipe-b');
        guardGhostClick(400);
      } else {
        if (hitNp.id === state.newPipeA) { toast('A와 다른 맨홀 B를 탭해 주세요', 'warn'); return; }
        var aId = state.newPipeA;
        setMode('idle');
        openNewPipeModal(aId, hitNp.id);
        guardGhostClick(450);
      }
      return;
    }
    if (state.mode === 'move') {
      var w2 = s2w(sx, sy);
      var m = findManhole(state.moveTargetId);
      if (m && state.sheet && state.sheet.id === m.id) {
        state.sheet.form.x = w2[0]; state.sheet.form.y = w2[1];
        setMode('idle');
        setSheetFull(false, { recenter: false });
        $('manholeSheet').classList.remove('hidden');
        refreshSheet();
        centerManholeInBand(m.id, true);
        guardGhostClick(500);
        toast('위치 변경됨 — 저장을 눌러 적용하세요');
      } else { setMode('idle'); }
      return;
    }
    var hit = findManholeAt(sx, sy);
    if (hit) {
      if (state.deletedManholes[hit.id]) { toast('삭제 표시된 맨홀입니다', 'warn'); return; }
      openManholeSheet(hit.id, false); guardGhostClick(500);
    }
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

  /* ============ v2.2: 반 높이 시트 + 맨홀 자동 이동 ============ */
  var SHEET_HALF_RATIO = 0.44; // styles.css .sheet.tall height: 44dvh
  var SHEET_FULL_RATIO = 0.92;
  var panAnim = null;
  function sheetEl() { return $('manholeSheet').querySelector('.sheet'); }
  function isSheetFull() { var sh = sheetEl(); return !!(sh && sh.classList.contains('full')); }
  function visibleMapBandCenter() {
    var H = window.innerHeight || 844;
    var sheetTopVp = H - H * (isSheetFull() ? SHEET_FULL_RATIO : SHEET_HALF_RATIO);
    var rect = canvas.getBoundingClientRect();
    var pad = 10;
    var bandTop = pad;
    var bandBottom = sheetTopVp - rect.top - pad;
    if (bandBottom < bandTop + 40) bandBottom = bandTop + 40;
    return { x: (R.W || 390) / 2, y: (bandTop + bandBottom) / 2, top: bandTop, bottom: bandBottom };
  }
  function cancelPanAnim() { if (panAnim) { cancelAnimationFrame(panAnim); panAnim = null; } }
  function centerManholeInBand(id, animate) {
    if (!state.model) return;
    var m = id ? findManhole(id) : null;
    if (!m) return;
    var pos = getPos(m);
    if (state.sheet && state.sheet.id === id && state.sheet.form && state.sheet.form.x != null && state.sheet.form.y != null) {
      pos = { x: state.sheet.form.x, y: state.sheet.form.y };
    }
    var band = visibleMapBandCenter();
    var fromScale = view.scale;
    // 너무 축소돼 있으면(< 2 px/m) 연결 관로가 보이도록 살짝만 확대, 그 외엔 현재 배율 유지
    var toScale = fromScale < 2 ? 2 : fromScale;
    var c = Math.cos(view.rot), s = Math.sin(view.rot);
    var rx = (band.x - R.W / 2) / toScale, ry = (band.y - R.H / 2) / toScale;
    var dx = rx * c + ry * s, dy = rx * s - ry * c;
    var tcx = (pos.x - R.ox) - dx, tcy = (pos.y - R.oy) - dy;
    cancelPanAnim();
    if (!animate) {
      view.cx = tcx; view.cy = tcy; view.scale = toScale;
      dirty = true; scheduleDraw(); return;
    }
    var fcx = view.cx, fcy = view.cy, t0 = performance.now(), dur = 300;
    function step(now) {
      var k = Math.min(1, Math.max(0, (now - t0) / dur));
      var e = 1 - Math.pow(1 - k, 3);
      view.cx = fcx + (tcx - fcx) * e;
      view.cy = fcy + (tcy - fcy) * e;
      view.scale = fromScale + (toScale - fromScale) * e;
      dirty = true; draw();
      if (k < 1) panAnim = requestAnimationFrame(step);
      else { panAnim = null; scheduleDraw(); saveSessionSoon(); }
    }
    panAnim = requestAnimationFrame(step);
  }
  function setSheetFull(full, opts) {
    opts = opts || {};
    var sh = sheetEl(); if (!sh) return;
    var ov = $('manholeSheet');
    sh.classList.toggle('full', !!full);
    if (ov) ov.classList.toggle('full', !!full);
    if (!full && opts.recenter !== false) {
      var id = opts.id || (state.sheet && state.sheet.id);
      setTimeout(function () { if (state.sheet && state.sheet.id === id) centerManholeInBand(id, true); }, 30);
    }
  }
  function ensureSheetHalf() {
    if (!state.sheet) return;
    if (isSheetFull()) setSheetFull(false, { recenter: true });
  }
  function hideManholeSheet() {
    cancelPanAnim();
    var sh = sheetEl(); if (sh) sh.classList.remove('full');
    var ov = $('manholeSheet');
    if (ov) { ov.classList.remove('full'); ov.classList.add('hidden'); }
  }
  function bindSheetGrab() {
    var grab = $('manholeSheet').querySelector('.sheet-grab');
    if (!grab) return;
    var g = null;
    grab.addEventListener('pointerdown', function (e) {
      if (!state.sheet) return;
      g = { id: e.pointerId, y: e.clientY, t: performance.now(), moved: false };
      try { grab.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    grab.addEventListener('pointermove', function (e) {
      if (!g || e.pointerId !== g.id) return;
      if (!g.moved && Math.abs(e.clientY - g.y) > 10) g.moved = true;
    });
    function grabEnd(e, cancelled) {
      if (!g || e.pointerId !== g.id) return;
      var dy = e.clientY - g.y, dt = Math.max(1, performance.now() - g.t), gg = g; g = null;
      if (cancelled) return;
      if (gg.moved) {
        var v = Math.abs(dy) / dt;
        if (dy < -24 || (dy < 0 && v > 0.3)) { if (!isSheetFull()) setSheetFull(true); }
        else if (dy > 24 || (dy > 0 && v > 0.3)) { if (isSheetFull()) setSheetFull(false, { recenter: true }); }
      } else if (dt < 700) {
        var toFull = !isSheetFull();
        setSheetFull(toFull, { recenter: !toFull });
      }
    }
    grab.addEventListener('pointerup', function (e) { grabEnd(e, false); });
    grab.addEventListener('pointercancel', function (e) { grabEnd(e, true); });
    grab.addEventListener('click', function (e) { e.preventDefault(); });
  }

  /* ============ Manhole sheet ============ */
  function openManholeSheet(id, isNew) {
    var m = findManhole(id); if (!m) return;
    state.activeId = id;
    state.focusPipeId = null;
    var rec = state.saved[id];
    var form = rec ? recordToForm(rec) : formFromManhole(m);
    if (rec && rec.no) form.no = rec.no;
    if (!form.no && (m.dummy || m.isNew)) form.no = '';
    form._hydrated = false;
    hydrateFormDepths(m, form);
    state.sheet = { id: id, form: form, dirty: false, openEditor: null, delRow: null, delReason: '폐관', customType: null, customDia: null };
    cancelPanAnim();
    var sh0 = sheetEl(); if (sh0) sh0.classList.remove('full');
    var ov0 = $('manholeSheet');
    ov0.classList.remove('full', 'peek', 'hidden');
    var body0 = $('mhBody'); if (body0) body0.scrollTop = 0;
    renderSheetStatic();
    refreshSheet();
    scheduleDraw();
    // v2.2: 시트는 반 높이(44dvh)로 열리고, 탭한 맨홀이 위쪽 가시 지도 영역 중앙에 오도록 자동 이동
    centerManholeInBand(id, true);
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
    $('mhNote').value = f.note;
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
  function refreshSheet(skipPipes) {
    if (!state.sheet) return;
    var m = findManhole(state.sheet.id);
    var f = state.sheet.form;
    hydrateFormDepths(m, f);
    var entries = getSheetEntries(m, f);
    var insE = entries.filter(function (e) { return e.role === 'in'; });
    var outsE = entries.filter(function (e) { return e.role === 'out'; });
    f.in1 = insE[0] ? insE[0].depth : ''; f.in2 = insE[1] ? insE[1].depth : ''; f.in3 = insE[2] ? insE[2].depth : ''; f.out = outsE[0] ? outsE[0].depth : '';
    if (!skipPipes || !$('pipeCards').firstChild) renderPipeCards();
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

    // depth warning (v2 pipe entries)
    var warns = [];
    var inNums = [], outNums = [];
    insE.forEach(function (e, i) { var v = parseFloat(String(e.depth).replace(',', '.')); if (isFinite(v)) { inNums.push(v); if (v > 10) warns.push('유입' + (i + 1) + ' 값 ' + v + 'm > 10m — 소수점 누락 확인 (예: 15.3 → 1.53)'); } });
    outsE.forEach(function (e, i) { var v = parseFloat(String(e.depth).replace(',', '.')); if (isFinite(v)) { outNums.push(v); if (v > 10) warns.push((outsE.length > 1 ? '유출' + (i + 1) : '유출') + ' 값 ' + v + 'm > 10m — 소수점 누락 확인 (예: 15.3 → 1.53)'); } });
    if (inNums.length && outNums.length) {
      var maxIn = Math.max.apply(null, inNums), minOut = Math.min.apply(null, outNums);
      if (minOut < maxIn) warns.push('유출 깊이(' + minOut + ')가 유입(' + maxIn + ')보다 작습니다 — 역경사 확인');
    }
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
    var pv = buildRecordText(no || '-', f, entries);
    $('pvText').textContent = pv;
    $('pvLayerName').textContent = state.settings.layerName;
    var meta = [];
    meta.push('레이어 ' + state.settings.layerName + ' · 높이 ' + state.settings.textHeight);
    if (f.mode === 'done' && state.settings.depthText) {
      var dmeta = [];
      entries.forEach(function (en) {
        var v = String(en.depth == null ? '' : en.depth).trim();
        if (!(parseFloat(v) > 0)) return;
        var lbl = en.badge + (en.role === 'in' ? '유입' : '유출') + (en.kind === 'pipe' ? '/' + en.pipeNo : '');
        dmeta.push(lbl + ' ' + (en.role === 'in' ? 'HT_종점깊이값' : 'HT_시점깊이값') + '(' + v + ')');
      });
      if (dmeta.length) meta.push('깊이 텍스트(관로방향 배치): ' + dmeta.join(' · '));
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
    qsa('#pipeCards .pipeCard.out .pDepth').forEach(function (inp) { inp.classList.toggle('changed', !!chKeys.depth); });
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
    $('waterVal').addEventListener('input', function () { form().water = this.value; state.sheet.dirty = true; refreshSheet(); });

    // v2 pipe cards (delegated)
    var pc = $('pipeCards');
    pc.addEventListener('click', onPipeCardsClick);
    pc.addEventListener('input', onPipeCardsInput);
    pc.addEventListener('change', onPipeCardsChange);
    pc.addEventListener('focusin', onPipeCardsFocusIn);
    $('btnAddManualPipe').addEventListener('click', function () {
      if (!state.sheet) return;
      var f = form(); ensureFormArrays(f);
      f.manual.push({ key: newManualKey(), role: 'in', depth: '' });
      state.sheet.dirty = true; refreshSheet();
    });
    $('btnNewPipe').addEventListener('click', startNewPipeMode);
    $('btnDeleteManhole').addEventListener('click', openDeleteManholeModal);
    $('btnConfirmDeleteManhole').addEventListener('click', confirmDeleteManhole);
    bindSheetGrab();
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
        var fname = sanitizeFileName(no || '맨홀') + '-' + slot + '.jpg';
        // v2.2: 촬영 직후 자동 다운로드 (설정에서 끌 수 있음, 기본 ON)
        if (state.settings.autoDownload !== false) {
          download(blob, fname);
          toast('사진 저장·다운로드: ' + fname, 'good', 2800);
        } else {
          toast('사진 ' + slot + ' 저장됨: ' + fname, 'good');
        }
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
      showConfirm('저장하지 않고 닫을까요?', '변경한 내용이 저장되지 않습니다.', function () {
        hideManholeSheet();
        state.sheet = null; state.activeId = null; state.focusPipeId = null; scheduleDraw();
      }, '저장 안 함', null, '계속 편집');
    } else {
      hideManholeSheet();
      state.sheet = null; state.activeId = null; state.focusPipeId = null; scheduleDraw();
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
    // v2: moving a manhole moves connected pipe endpoints & recalculates pipe L
    var oldPos = getPos(m);
    var newPos = (f.x != null && f.y != null) ? { x: f.x, y: f.y } : oldPos;
    if (dist(oldPos, newPos) > 0.01) applyManholeMove(m, oldPos, newPos);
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
    state.sheet = null; state.activeId = null; state.focusPipeId = null;
    hideManholeSheet();
    updateProgress(); scheduleDraw(); saveSessionSoon(true);
    toast('저장됨 — 맨홀 ' + getNo(m), 'good');
  }
  async function decodePhotoBitmap(file) {
    if (window.createImageBitmap) {
      // EXIF 방향(세로 촬영)을 반영해 디코딩
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e1) {}
      try { return await createImageBitmap(file); } catch (e2) {}
    }
    return await new Promise(function (res, rej) {
      var url = URL.createObjectURL(file); var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); res(img); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }
  async function processPhotoFile(file) {
    try {
      var bmp = await decodePhotoBitmap(file);
      var sw = bmp.width || bmp.naturalWidth || 0, sh = bmp.height || bmp.naturalHeight || 0;
      if (!sw || !sh) throw new Error('empty');
      // v2.2: 세로로 찍은 사진(h > w)은 '배수설비' 앱과 같은 4:3 가로 중앙 크롭으로 저장
      //       (90도 회전하면 위에서 내려다본 맨홀이 옆으로 누우므로 회전하지 않고 가로 4:3 중앙 크롭)
      var sx = 0, sy = 0, cw0 = sw, ch0 = sh;
      if (sh > sw) {
        cw0 = sw;
        ch0 = Math.max(1, Math.round(sw * 3 / 4));
        sy = Math.max(0, Math.round((sh - ch0) / 2));
      }
      var maxDim = 1600;
      var sc = Math.min(1, maxDim / Math.max(cw0, ch0));
      var cw = Math.max(1, Math.round(cw0 * sc)), ch = Math.max(1, Math.round(ch0 * sc));
      var c = document.createElement('canvas'); c.width = cw; c.height = ch;
      var cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cw, ch);
      cx.drawImage(bmp, sx, sy, cw0, ch0, 0, 0, cw, ch);
      if (bmp.close) bmp.close();
      var blob = await new Promise(function (res) { c.toBlob(function (b) { res(b); }, 'image/jpeg', 0.86); });
      if (blob) return blob;
    } catch (e) { /* fallback */ }
    return file;
  }

  /* ============ v2: dynamic pipe cards & modals ============ */
  var PIPE_TYPES = ['HP', 'CP', 'PE', 'PVC', 'DCIP', 'FRP', '직접입력'];
  var PIPE_DIAS = ['200', '250', '300', '400', '450', '500', '600', '700', '800', '900', '1000', '직접입력'];
  function applyFocusClass() {
    qsa('#pipeCards .pipeCard').forEach(function (c) { c.classList.toggle('focused', c.getAttribute('data-pipe') === state.focusPipeId); });
  }
  function roleLabel(en) {
    return (en.role === 'in' ? '유입' : '유출') + (en.side ? '(' + en.side + '쪽)' : '') + (en.clock ? ' · ' + en.clock : '');
  }
  function pipeEditorHtml(pipe) {
    var pid = escHtml(pipe.id);
    var showTypeCustom = state.sheet && state.sheet.customType === pipe.id;
    var curType = showTypeCustom ? '직접입력' : (PIPE_TYPES.indexOf(pipe.type) >= 0 ? pipe.type : '직접입력');
    var showDiaCustom = state.sheet && state.sheet.customDia === pipe.id;
    var curDia = showDiaCustom ? '직접입력' : (PIPE_DIAS.indexOf(String(pipe.dia)) >= 0 ? String(pipe.dia) : '직접입력');
    var html = '<div class="pipeEditor" data-editor="' + pid + '">';
    html += '<div class="peLabel">관종</div><div class="chipRow">' +
      PIPE_TYPES.map(function (v) { return '<button class="chip' + (v === curType ? ' on' : '') + '" data-ptype="' + v + '" data-pipeid="' + pid + '">' + v + '</button>'; }).join('') + '</div>';
    if (curType === '직접입력') html += '<input type="text" class="peTypeCustom" data-type-custom="' + pid + '" value="' + escHtml(PIPE_TYPES.indexOf(pipe.type) >= 0 ? '' : pipe.type) + '" placeholder="관종 직접입력 (예: DCIP)" autocomplete="off">';
    html += '<div class="peLabel">관경 (mm)</div><div class="chipRow">' +
      PIPE_DIAS.map(function (v) { return '<button class="chip' + (v === curDia ? ' on' : '') + '" data-pdia="' + v + '" data-pipeid="' + pid + '">' + v + '</button>'; }).join('') + '</div>';
    if (curDia === '직접입력') html += '<input type="text" inputmode="numeric" class="peDiaCustom" data-dia-custom="' + pid + '" value="' + escHtml(PIPE_DIAS.indexOf(String(pipe.dia)) >= 0 ? '' : pipe.dia) + '" placeholder="관경 직접입력 (예: 350)" autocomplete="off">';
    html += '<div class="setNote">바뀐 항목만 _수정본.dxf의 원본 제원 TEXT에서 치환되고 빨간색(ACI 1)으로 표시됩니다.</div>';
    html += '</div>';
    return html;
  }
  function pipeCardHtml(en, f) {
    var pipe = en.pipe;
    var pid = escHtml(pipe.id);
    var focused = state.focusPipeId === pipe.id;
    var openEd = state.sheet.openEditor === pipe.id;
    var delOpen = state.sheet.delRow === pipe.id;
    var newSpec = buildPipeSpecText(pipe);
    var specMod = !!(pipe.origSpecRaw && newSpec !== pipe.origSpecRaw);
    var depthVal = escHtml(en.depth == null ? '' : en.depth);
    var html = '<div class="pipeCard ' + en.role + (focused ? ' focused' : '') + '" data-pipe="' + pid + '">';
    html += '<div class="pipeTop" data-focus="' + pid + '">' +
      '<span class="pBadge ' + en.role + '">' + en.badge + '</span>' +
      '<span class="pRole">' + roleLabel(en) + '</span>' +
      '<span class="pNo">' + escHtml(pipe.number || '(번호없음)') + '</span>' +
      '<button class="pFlip" data-flip="' + pid + '">유입↔유출</button></div>';
    html += '<div class="pipeMid"><span class="pSpec' + (specMod ? ' modified' : '') + '">' + escHtml(pipeSpecSummary(pipe)) + '</span>' +
      (specMod ? '<span class="pFlag red">제원수정</span>' : '') +
      (pipe.flowReversed ? '<span class="pFlag">흐름반전</span>' : '') +
      (en.side ? '<span class="pFlag">분할 ' + en.side + '쪽</span>' : '') + '</div>';
    html += '<div class="pipeCtrl">' +
      '<label class="pDepthLbl">' + (en.role === 'in' ? '유입깊이 (종점·m)' : '유출깊이 (시점·m)') +
      '<input class="pDepth" type="text" inputmode="decimal" placeholder="-" data-depth="' + pid + '" value="' + depthVal + '"></label>' +
      '<div class="pipeBtnCol">' +
      '<button class="pBtn" data-edit="' + pid + '">' + (openEd ? '닫기' : '관종·관경') + '</button>' +
      '<button class="pBtn warn" data-reverse="' + pid + '">흐름 반전</button>' +
      '<button class="pBtn red" data-delete="' + pid + '">관로 삭제</button>' +
      '</div></div>';
    if (openEd) html += pipeEditorHtml(pipe);
    if (delOpen) {
      var curR = state.sheet.delReason || '폐관';
      html += '<div class="pDelRow"><div class="peLabel">삭제 사유 — 원본 관로는 지우지 않고 _HT_삭제표시 레이어에 빨간표시</div><div class="chipRow">' +
        ['폐관', '미존재', '기타'].map(function (r) { return '<button class="chip' + (r === curR ? ' on' : '') + '" data-delreason="' + r + '">' + r + '</button>'; }).join('') +
        '</div><div class="peActions"><button class="miniBtn" data-delcancel="1">취소</button><button class="pBtn red" data-delconfirm="' + pid + '">삭제 표시</button></div></div>';
    }
    html += '</div>';
    return html;
  }
  function manualCardHtml(en) {
    var id = escHtml(en.key);
    return '<div class="pipeCard manualCard ' + en.role + '" data-manual="' + id + '">' +
      '<div class="pipeTop"><span class="pBadge ' + en.role + '">' + en.badge + '</span>' +
      '<span class="pRole">' + (en.role === 'in' ? '유입' : '유출') + ' (수동)</span>' +
      '<span class="pNo">수동 입력</span>' +
      '<button class="pFlip" data-mflip="' + id + '">유입↔유출</button></div>' +
      '<div class="pipeCtrl"><label class="pDepthLbl">' + (en.role === 'in' ? '유입깊이 (m)' : '유출깊이 (m)') +
      '<input class="pDepth" type="text" inputmode="decimal" placeholder="-" data-mdepth="' + id + '" value="' + escHtml(en.depth == null ? '' : en.depth) + '"></label>' +
      '<div class="pipeBtnCol"><button class="pBtn red" data-mdel="' + id + '">빼기</button></div></div></div>';
  }
  function renderPipeCards() {
    if (!state.sheet) return;
    var m = findManhole(state.sheet.id), f = state.sheet.form;
    hydrateFormDepths(m, f);
    var entries = getSheetEntries(m, f);
    var inCount = 0, outCount = 0;
    entries.forEach(function (e) { if (e.role === 'in') inCount++; else outCount++; });
    $('pipeCountLbl').textContent = entries.length ? ('유입 ' + inCount + ' · 유출 ' + outCount) : '(연결 없음)';
    var html = '';
    if (!entries.length) html = '<div class="emptyPipes">연결된 관로가 없습니다. [+ 관로 추가]로 수동 입력하거나 [+ 신규 관로]로 관로를 그리세요.</div>';
    entries.forEach(function (en) { html += (en.kind === 'pipe') ? pipeCardHtml(en, f) : manualCardHtml(en); });
    $('pipeCards').innerHTML = html;
  }
  function toggleFocusPipe(id) {
    state.focusPipeId = state.focusPipeId === id ? null : id;
    applyFocusClass();
    // v2.2: 관로 카드 포커스 시 시트는 반 높이 유지(전체였다면 반 높이로 복귀 + 재중앙)
    if (state.focusPipeId) ensureSheetHalf();
    scheduleDraw();
    if (state.focusPipeId) startPulse();
  }
  function flipPipeFromCard(id) {
    var pipe = getPipeById(id);
    if (!pipe) return;
    reversePipeFlow(id, { note: '유입↔유출 전환' });
    if (state.sheet) { state.sheet.dirty = true; refreshSheet(); }
    toast('유입↔유출 전환 — ' + (pipe.number || pipe.id), 'good', 1800);
  }
  function flipManualEntry(key) {
    if (!state.sheet) return;
    var mans = state.sheet.form.manual || [];
    for (var i = 0; i < mans.length; i++) if (mans[i].key === key) { mans[i].role = mans[i].role === 'out' ? 'in' : 'out'; break; }
    state.sheet.dirty = true; refreshSheet();
  }
  function removeManualEntry(key) {
    if (!state.sheet) return;
    state.sheet.form.manual = (state.sheet.form.manual || []).filter(function (x) { return x.key !== key; });
    state.sheet.dirty = true; refreshSheet();
  }
  function applyPipeTypeChip(val) {
    if (!state.sheet || !state.sheet.openEditor) return;
    var pipe = getPipeById(state.sheet.openEditor);
    if (!pipe) return;
    if (val === '직접입력') { state.sheet.customType = pipe.id; renderPipeCards(); return; }
    state.sheet.customType = null;
    applyPipeSpec(pipe, 'type', val);
    state.sheet.dirty = true; refreshSheet();
  }
  function applyPipeDiaChip(val) {
    if (!state.sheet || !state.sheet.openEditor) return;
    var pipe = getPipeById(state.sheet.openEditor);
    if (!pipe) return;
    if (val === '직접입력') { state.sheet.customDia = pipe.id; renderPipeCards(); return; }
    state.sheet.customDia = null;
    applyPipeSpec(pipe, 'dia', val);
    state.sheet.dirty = true; refreshSheet();
  }
  function onPipeCardsClick(ev) {
    if (!state.sheet) return;
    ensureSheetHalf();
    var t = ev.target;
    var cl = function (sel) { return t && t.closest ? t.closest(sel) : null; };
    var el;
    if ((el = cl('[data-flip]'))) { ev.stopPropagation(); flipPipeFromCard(el.getAttribute('data-flip')); return; }
    if ((el = cl('[data-mflip]'))) { ev.stopPropagation(); flipManualEntry(el.getAttribute('data-mflip')); return; }
    if ((el = cl('[data-edit]'))) {
      ev.stopPropagation();
      var id = el.getAttribute('data-edit');
      state.sheet.openEditor = state.sheet.openEditor === id ? null : id;
      state.sheet.delRow = null; renderPipeCards(); return;
    }
    if ((el = cl('[data-reverse]'))) {
      ev.stopPropagation();
      var rid = el.getAttribute('data-reverse');
      var rp = getPipeById(rid);
      reversePipeFlow(rid, { note: '흐름 반전' });
      state.sheet.dirty = true; refreshSheet();
      toast('흐름 방향 반전 — ' + (rp ? (rp.number || rp.id) : ''), 'good', 1800); return;
    }
    if ((el = cl('[data-delete]'))) {
      ev.stopPropagation();
      var did = el.getAttribute('data-delete');
      state.sheet.delRow = state.sheet.delRow === did ? null : did;
      state.sheet.delReason = state.sheet.delReason || '폐관';
      renderPipeCards(); return;
    }
    if ((el = cl('[data-delreason]'))) { ev.stopPropagation(); state.sheet.delReason = el.getAttribute('data-delreason'); renderPipeCards(); return; }
    if ((el = cl('[data-delcancel]'))) { ev.stopPropagation(); state.sheet.delRow = null; renderPipeCards(); return; }
    if ((el = cl('[data-delconfirm]'))) {
      ev.stopPropagation();
      var pid = el.getAttribute('data-delconfirm');
      var pipe = getPipeById(pid);
      var reason = state.sheet.delReason || '폐관';
      markPipeDeleted(pid, reason);
      state.sheet.delRow = null; state.sheet.openEditor = null; state.sheet.dirty = true;
      refreshSheet();
      toast('관로 삭제 표시: ' + (pipe ? (pipe.number || pipe.id) : '') + ' (' + reason + ') — _HT_삭제표시 레이어', 'good', 3000);
      return;
    }
    if ((el = cl('[data-ptype]'))) { ev.stopPropagation(); applyPipeTypeChip(el.getAttribute('data-ptype')); return; }
    if ((el = cl('[data-pdia]'))) { ev.stopPropagation(); applyPipeDiaChip(el.getAttribute('data-pdia')); return; }
    if ((el = cl('[data-mdel]'))) { ev.stopPropagation(); removeManualEntry(el.getAttribute('data-mdel')); return; }
    if ((el = cl('[data-focus]'))) { ev.stopPropagation(); toggleFocusPipe(el.getAttribute('data-focus')); return; }
  }
  function onPipeCardsInput(ev) {
    if (!state.sheet) return;
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    var mkey = t.getAttribute('data-mdepth');
    if (mkey) {
      var mans = state.sheet.form.manual || [];
      for (var i = 0; i < mans.length; i++) if (mans[i].key === mkey) mans[i].depth = t.value;
      state.sheet.dirty = true; refreshSheet(true); return;
    }
    var pkey = t.getAttribute('data-depth');
    if (pkey) {
      state.sheet.form.depths[pkey] = t.value;
      state.sheet.dirty = true; refreshSheet(true); return;
    }
  }
  function onPipeCardsChange(ev) {
    if (!state.sheet) return;
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    var pid = t.getAttribute('data-type-custom');
    if (pid) {
      var p = getPipeById(pid);
      if (p) { var v = t.value.trim(); if (v) { applyPipeSpec(p, 'type', v); state.sheet.customType = null; state.sheet.dirty = true; refreshSheet(); } }
      return;
    }
    var pid2 = t.getAttribute('data-dia-custom');
    if (pid2) {
      var p2 = getPipeById(pid2);
      if (p2) { var v2 = t.value.trim(); if (v2) { applyPipeSpec(p2, 'dia', v2); state.sheet.customDia = null; state.sheet.dirty = true; refreshSheet(); } }
      return;
    }
  }
  function onPipeCardsFocusIn(ev) {
    if (!state.sheet) return;
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    var pid = t.getAttribute('data-depth');
    if (pid || t.closest && t.closest('.pipeCard')) {
      ensureSheetHalf();
    }
    if (pid) {
      state.focusPipeId = pid;
      applyFocusClass();
      startPulse();
      scheduleDraw();
    }
  }

  /* ---- new pipe flow ---- */
  function startNewPipeMode() {
    if (!state.sheet) return;
    state.newPipeOriginId = state.sheet.id;
    state.newPipeA = null;
    $('manholeSheet').classList.add('hidden');
    setMode('newpipe-a');
    toast('신규 관로: 도면에서 시작 맨홀 A를 탭하세요', '', 2600);
  }
  function reopenSheetAfterPipeMode() {
    if (state.sheet) {
      if (state.activeId) {
        setSheetFull(false, { recenter: false });
        $('manholeSheet').classList.remove('hidden');
        state.sheet.dirty = true; refreshSheet();
        centerManholeInBand(state.activeId, true);
      }
    } else if (state.newPipeOriginId && findManhole(state.newPipeOriginId)) {
      openManholeSheet(state.newPipeOriginId, false);
    }
  }
  function openNewPipeModal(aId, bId) {
    var ma = findManhole(aId), mb = findManhole(bId);
    if (!ma || !mb) return;
    state.np = { aId: aId, bId: bId, type: 'HP', dia: '300', dir: 'ab' };
    var pa = getPos(ma), pb = getPos(mb);
    $('newPipeEnds').textContent = 'A: 맨홀 ' + getNo(ma) + '  →  B: 맨홀 ' + getNo(mb) + ' · 길이 ' + fmtLen(Math.hypot(pb.x - pa.x, pb.y - pa.y)) + 'm';
    renderNewPipeModal();
    $('newPipeModal').classList.remove('hidden');
  }
  function renderNewPipeModal() {
    var np = state.np;
    if (!np) return;
    var typeSel = PIPE_TYPES.indexOf(np.type) >= 0 ? np.type : '직접입력';
    var diaSel = PIPE_DIAS.indexOf(String(np.dia)) >= 0 ? String(np.dia) : '직접입력';
    $('npTypeChips').innerHTML = PIPE_TYPES.map(function (v) { return '<button class="chip' + (v === typeSel ? ' on' : '') + '" data-np-type="' + v + '">' + v + '</button>'; }).join('');
    $('npDiaChips').innerHTML = PIPE_DIAS.map(function (v) { return '<button class="chip' + (v === diaSel ? ' on' : '') + '" data-np-dia="' + v + '">' + v + '</button>'; }).join('');
    $('npTypeCustomWrap').classList.toggle('hidden', typeSel !== '직접입력');
    $('npDiaCustomWrap').classList.toggle('hidden', diaSel !== '직접입력');
    $('npTypeCustom').value = typeSel === '직접입력' ? (np.type || '') : '';
    $('npDiaCustom').value = diaSel === '직접입력' ? (np.dia || '') : '';
    qsa('#npDirSeg button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-dir') === np.dir); });
    qsa('#npTypeChips .chip').forEach(function (b) { b.addEventListener('click', function () { var v = b.getAttribute('data-np-type'); state.np.type = (v === '직접입력') ? '' : v; renderNewPipeModal(); }); });
    qsa('#npDiaChips .chip').forEach(function (b) { b.addEventListener('click', function () { var v = b.getAttribute('data-np-dia'); state.np.dia = (v === '직접입력') ? '' : v; renderNewPipeModal(); }); });
    qsa('#npDirSeg button').forEach(function (b) { b.addEventListener('click', function () { state.np.dir = b.getAttribute('data-dir'); renderNewPipeModal(); }); });
    $('npPreview').textContent = '관로번호 NEW-P' + String(state.nextNewPipeNum).padStart(2, '0') + ' · 제원 ' + (np.type || '?') + ' · Ø' + (np.dia || '?') + ' · 길이 자동 계산';
  }
  function createNewPipeFromModal() {
    var np = state.np;
    if (!np) return;
    var type = String(np.type || '').trim(), dia = String(np.dia == null ? '' : np.dia).trim();
    if (!type) { toast('관종을 선택하거나 입력해 주세요', 'warn'); return; }
    if (!dia) { toast('관경을 선택하거나 입력해 주세요', 'warn'); return; }
    var pipe = createNewPipe(np.aId, np.bId, { type: type, dia: dia, dir: np.dir });
    $('newPipeModal').classList.add('hidden');
    state.np = null;
    if (pipe) {
      toast('신규 관로 추가: ' + pipe.number + ' (' + type + ' Ø' + dia + ' · L' + fmtLen(pipe.len) + 'm)', 'good', 3000);
      reopenSheetAfterPipeMode();
    }
  }

  /* ---- manhole delete flow ---- */
  function openDeleteManholeModal() {
    if (!state.sheet) return;
    var m = findManhole(state.sheet.id);
    if (!m) return;
    var dp = getManholeDeletePlan(m);
    state.delMh = { id: m.id, reason: '멸실' };
    var msg = '맨홀 ' + getNo(m) + '을(를) 삭제 표시합니다. (원본은 지우지 않고 _HT_삭제표시 레이어에 X·라벨 표시)';
    if (dp.mergeable) msg += '\n연결 관로 2개(유입 1 + 유출 1)를 하나로 합칠 수 있습니다.';
    else if (dp.conns.length) msg += '\n연결 관로 ' + dp.conns.length + '개 — 자동 병합하지 않습니다(수동 확인 필요).';
    $('delMhMsg').textContent = msg;
    renderDelMhReasons();
    $('deleteManholeModal').classList.remove('hidden');
  }
  function renderDelMhReasons() {
    var rs = ['멸실', '오도면', '폐쇄'];
    $('delMhReasonChips').innerHTML = rs.map(function (r) { return '<button class="chip' + (state.delMh.reason === r ? ' on' : '') + '" data-delres="' + r + '">' + r + '</button>'; }).join('');
    qsa('#delMhReasonChips .chip').forEach(function (b) { b.addEventListener('click', function () { state.delMh.reason = b.getAttribute('data-delres'); renderDelMhReasons(); }); });
  }
  function closeSheetForce() {
    $('manholeSheet').classList.add('hidden');
    state.sheet = null; state.activeId = null; state.focusPipeId = null;
    updateProgress(); scheduleDraw(); saveSessionSoon(true);
  }
  function confirmDeleteManhole() {
    if (!state.delMh) return;
    var m = findManhole(state.delMh.id);
    if (!m) return;
    var reason = state.delMh.reason || '멸실';
    $('deleteManholeModal').classList.add('hidden');
    var dp = getManholeDeletePlan(m);
    if (dp.mergeable) {
      var upNo = dp.inConn.pipe.number || '상류', downNo = dp.outConn.pipe.number || '하류';
      showConfirm('연결 관로 합치기', '맨홀 ' + getNo(m) + '에 연결된 관로 2개를 1개로 합칠까요?\n(' + upNo + ' + ' + downNo + ' → ' + upNo + ', L 자동 재계산)', function () {
        deleteManhole(m.id, reason, true);
        closeSheetForce();
        toast('맨홀 삭제 + 관로 병합 완료 — _HT_삭제표시·_HT_변경이력 기록', 'good', 3400);
      }, '합치고 삭제', function () {
        deleteManhole(m.id, reason, false);
        closeSheetForce();
        toast('맨홀 삭제 표시만 함 — 연결 관로 ' + dp.conns.length + '개는 그대로 둠(수동 확인)', 'warn', 3800);
      }, '병합 안 함');
    } else {
      deleteManhole(m.id, reason, false);
      closeSheetForce();
      if (dp.conns.length) toast('맨홀 삭제 표시 완료 — 연결 관로 ' + dp.conns.length + '개는 수정하지 않았습니다', 'warn', 3800);
      else toast('맨홀 삭제 표시 완료 (' + reason + ')', 'good');
    }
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

  /* ============ Export DXF / CSV (v2) ============ */
  function addTextRefPatch(plan, ref, origRef, newRaw, color) {
    if (!ref || !ref.handle || !origRef) return;
    var op = { handle: ref.handle };
    var changed = false;
    if (newRaw != null && newRaw !== origRef.rawText) { op.text = newRaw; changed = true; }
    var oax = (origRef.ha || origRef.va) ? origRef.ax : origRef.x, oay = (origRef.ha || origRef.va) ? origRef.ay : origRef.y;
    var nax = (ref.ha || ref.va) ? ref.ax : ref.x, nay = (ref.ha || ref.va) ? ref.ay : ref.y;
    if (Math.hypot(nax - oax, nay - oay) > 0.02) { op.ax = nax; op.ay = nay; changed = true; }
    if (Math.abs((ref.rot || 0) - (origRef.rot || 0)) > 0.05) { op.rot = ref.rot; changed = true; }
    if (changed || color) {
      if (color) op.color = color;
      plan.patches.push(op);
    }
  }
  function textRefToRecord(ref, text, color) {
    return { layer: ref.layer, x: ref.x, y: ref.y, ax: ref.ax, ay: ref.ay, ha: ref.ha || 0, va: ref.va || 0, rot: ref.rot || 0,
      text: text, height: ref.height || 1, color: color || 0, wf: ref.wf || 1, style: ref.style || 'Standard' };
  }
  function buildExportPlan() {
    var s = state.settings;
    var recs = [];
    var hist = s.histLayer || '_HT_변경이력';
    var del = s.delLayer || '_HT_삭제표시';
    var plan = { patches: [], deletes: [], newLines: [], newPolylines: [], newInserts: [], layerColors: {}, layerLinetypes: {} };
    plan.layerColors[hist] = 6;
    plan.layerColors[del] = 1;
    plan.layerColors[s.layerName || '_HT_맨홀조사'] = s.textColor || 84;
    var lts = (state.model && state.model.linetypes) || [];
    var dashLt = null;
    ['L_DIR', 'DASHED', 'HIDDEN', '5M5'].forEach(function (n) { if (!dashLt && lts.indexOf(n) >= 0) dashLt = n; });
    if (dashLt) plan.layerLinetypes[del] = dashLt;
    function addLine(layer, x1, y1, x2, y2, color) { plan.newLines.push({ layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, color: color }); }
    function addX(layer, x, y, size, color) {
      addLine(layer, x - size, y - size, x + size, y + size, color);
      addLine(layer, x - size, y + size, x + size, y - size, color);
    }
    function addRec(layer, x, y, text, height, color, rot, extra) {
      var r = { layer: layer, x: x, y: y, text: text, height: height, color: color, rot: rot || 0, wf: 1 };
      if (extra) for (var k in extra) r[k] = extra[k];
      recs.push(r);
    }
    var off = Math.max(0.5, (s.depthHeight || 1) * 1.6);

    /* ---- manholes: records, depth texts, move patches/history, new manhole symbols ---- */
    var ms = allManholes();
    ms.forEach(function (m) {
      if (state.deletedManholes[m.id]) return;
      var sv = state.saved[m.id];
      var pos = getPos(m), bp = basePos(m);
      var no = getNo(m);
      var moved = dist(pos, bp) > 0.01;
      if (moved) {
        var dx = pos.x - bp.x, dy = pos.y - bp.y;
        if (m.symHandle) plan.patches.push({ handle: m.symHandle, dx: dx, dy: dy });
        if (m.noHandle) plan.patches.push({ handle: m.noHandle, dx: dx, dy: dy });
        addLine(hist, bp.x, bp.y, pos.x, pos.y, 6);
        var dlen = dist(pos, bp) || 1, ux = (pos.x - bp.x) / dlen, uy = (pos.y - bp.y) / dlen;
        var ah = Math.min(0.8, dlen * 0.3);
        addLine(hist, pos.x, pos.y, pos.x - ux * ah - uy * ah * 0.5, pos.y - uy * ah + ux * ah * 0.5, 6);
        addLine(hist, pos.x, pos.y, pos.x - ux * ah + uy * ah * 0.5, pos.y - uy * ah - ux * ah * 0.5, 6);
        addRec(hist, (bp.x + pos.x) / 2 + 0.5, (bp.y + pos.y) / 2 + 0.5, '이동 ' + fmtM(dist(pos, bp)) + 'm (' + no + ')', 0.7, 6, 0);
      }
      if (m.isNew) {
        var sym = m.symName || 'RSB601';
        plan.newInserts.push({ layer: sym, name: sym, x: pos.x, y: pos.y, color: 6 });
        if (!m.noHandle) addRec('맨홀NO', pos.x, pos.y + 1.3, no, 1.0, 0, 0, { wf: 0.75, style: 'GHS' });
      }
      if (!sv) return;
      var f = recordToForm(sv);
      f._hydrated = false;
      hydrateFormDepths(m, f);
      var entries = getSheetEntries(m, f);
      addRec(s.layerName, pos.x, pos.y, buildRecordText(no, f, entries), s.textHeight, s.textColor, 0);
      if (s.depthText && f.mode === 'done') {
        entries.forEach(function (en) {
          var v = String(en.depth == null ? '' : en.depth).trim();
          if (!v || !isFinite(parseFloat(v))) return;
          var layer = en.role === 'in' ? 'HT_종점깊이값' : 'HT_시점깊이값';
          var col = en.role === 'in' ? 130 : 50;
          if (en.kind === 'pipe') {
            var pipe = en.pipe;
            var dd = Math.min(off, Math.max(0.3, pipe.len * 0.6));
            var pt = pointAlongPipe(pipe, en.end, dd);
            var ang = pipeSegmentAngleDeg(pipe, en.end);
            recs.push({ layer: layer, x: pt.x, y: pt.y, ax: pt.x, ay: pt.y, ha: 1, va: 2, rot: ang, text: '(' + v + ')', height: s.depthHeight, color: col, wf: 0.75 });
          } else {
            var yy = pos.y + (en.role === 'out' ? off : -off);
            recs.push({ layer: layer, x: pos.x, y: yy, text: '(' + v + ')', height: s.depthHeight, color: col, rot: 0, wf: 0.75 });
          }
        });
      }
    });

    /* ---- deleted manholes (_HT_삭제표시) ---- */
    Object.keys(state.deletedManholes).forEach(function (id) {
      var dm = state.deletedManholes[id];
      var m = findManhole(id);
      if (!m) return;
      var pos = dm.pos || getPos(m);
      var no = dm.no || getNo(m);
      addX(del, pos.x, pos.y, 0.9, 1);
      addRec(del, pos.x + 1.0, pos.y + 1.0, '맨홀삭제(' + (dm.reason || '') + ') ' + no, 0.8, 1, 0);
    });

    /* ---- pipes ---- */
    state.pipes.forEach(function (pipe) {
      if (pipe.removed) {
        if (pipe.handle) plan.patches.push({ handle: pipe.handle, layer: del, color: 1 });
        if (pipe.pts && pipe.pts.length >= 2) {
          var n0 = pipe.pts.length;
          plan.newPolylines.push({ layer: del, pts: pipe.pts, color: 1, constWidth: pipe.constWidth || 0, closed: false });
          var mid0 = pipeMidInfo(pipe.pts);
          addX(del, pipe.pts[0].x, pipe.pts[0].y, 0.6, 1);
          addX(del, pipe.pts[n0 - 1].x, pipe.pts[n0 - 1].y, 0.6, 1);
          addX(del, mid0.x, mid0.y, 0.6, 1);
          addRec(del, mid0.x, mid0.y + 0.75, '병합제거 ' + (pipe.number || pipe.id), 0.75, 1, 0);
        }
        if (pipe.numRef && pipe.numRef.handle) plan.patches.push({ handle: pipe.numRef.handle, layer: del, color: 1 });
        if (pipe.specRef && pipe.specRef.handle) plan.patches.push({ handle: pipe.specRef.handle, layer: del, color: 1 });
        return;
      }
      if (pipe.deleted) {
        var reason = pipe.deleted.reason || '폐관';
        if (pipe.pts && pipe.pts.length >= 2) {
          var n = pipe.pts.length, a = pipe.pts[0], b = pipe.pts[n - 1];
          var m1 = pipeMidInfo(pipe.pts);
          plan.newPolylines.push({ layer: del, pts: pipe.pts, color: 1, constWidth: pipe.constWidth || 0, closed: false });
          addX(del, a.x, a.y, 0.7, 1); addX(del, b.x, b.y, 0.7, 1); addX(del, m1.x, m1.y, 0.7, 1);
          addRec(del, m1.x, m1.y + 0.85, '삭제(' + reason + ') ' + (pipe.number || pipe.id), 0.8, 1, 0);
        }
        return;
      }
      if (pipe.handle) {
        var geomChanged = pipe.origPts && !ptsEqual(pipe.pts, pipe.origPts);
        if (geomChanged) plan.patches.push({ handle: pipe.handle, vertices: pipe.pts });
        if (pipe.numRef && pipe.numRef.handle && pipe.origNumRef) addTextRefPatch(plan, pipe.numRef, pipe.origNumRef, pipe.number, 0);
        if (pipe.specRef && pipe.specRef.handle && pipe.origSpecRef) {
          var newSpec = buildPipeSpecText(pipe);
          var specChanged = newSpec !== (pipe.origSpecRaw || pipe.origSpecRef.rawText);
          addTextRefPatch(plan, pipe.specRef, pipe.origSpecRef, newSpec, specChanged ? 1 : 0);
        }
      } else {
        plan.newPolylines.push({ layer: pipe.layer, pts: pipe.pts, color: pipe.color, constWidth: pipe.constWidth, closed: pipe.closed });
        if (pipe.numRef) recs.push(textRefToRecord(pipe.numRef, pipe.numRef.text, 0));
        if (pipe.specRef) recs.push(textRefToRecord(pipe.specRef, buildPipeSpecText(pipe), 1));
      }
    });

    /* ---- change history labels (split / new pipe / reverse / delete / merge / manhole delete) ---- */
    state.changeLog.forEach(function (lg) {
      if (lg.hx == null || lg.hy == null || !lg.text) return;
      addRec(hist, lg.hx, lg.hy, lg.text, 0.7, 6, 0);
    });

    return { records: recs, plan: plan };
  }
  function buildExportRecords() { return buildExportPlan().records; }
  function exportDXF() {
    if (!state.model) return;
    var built = buildExportPlan();
    var plan = built.plan;
    var hasAnything = built.records.length || plan.patches.length || plan.newLines.length || plan.newPolylines.length || plan.newInserts.length;
    if (!hasAnything) { toast('저장된 조사 기록이 없습니다. 맨홀을 탭해 조사 내용을 저장해 주세요.', 'warn'); return; }
    try {
      var res = DXFIO.buildDXFExport(state.bytes, state.model, built.records, {
        layerColor: state.settings.textColor,
        textStyle: state.settings.textStyle === 'auto' ? null : state.settings.textStyle,
        plan: plan
      });
      var blob = new Blob([res.bytes], { type: 'application/dxf' });
      download(blob, baseName() + '_수정본.dxf');
      state.lastExport = { patched: res.patchedCount, deleted: res.deletedCount, newCounts: res.newCounts, newLayers: res.newLayers, warnings: res.warnings, bytes: res.bytes.length, textCount: res.textCount, layerCount: res.layerCount, fileName: baseName() + '_수정본.dxf' };
      var msg = 'DXF 저장: ' + baseName() + '_수정본.dxf · TEXT ' + res.textCount + '개 추가 · 수정 ' + res.patchedCount + ' · 레이어 ' + res.layerCount + '개 (' + (res.bytes.length / 1048576).toFixed(1) + 'MB)';
      if (res.warnings && res.warnings.length) { toast(msg + ' · 경고 ' + res.warnings.length, 'warn', 4500); console.warn('DXF export warnings', res.warnings); }
      else toast(msg, 'good', 3600);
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
  function pipeStatusLabel(p) {
    if (p.removed) return '병합제거';
    if (p.deleted) return '삭제표시';
    if (p.kind === 'new') return '신규';
    if (p.kind === 'split') return '분할하류';
    if (p.splitSide === 'A') return '분할상류';
    return '정상';
  }
  function findManholeNearPoint(pt) {
    if (!pt) return null;
    var tol = state.settings.snapTol != null ? state.settings.snapTol : 1.0;
    var best = null, bd = tol + 0.01;
    var ms = allManholes();
    for (var i = 0; i < ms.length; i++) {
      if (state.deletedManholes[ms[i].id]) continue;
      var p = getPos(ms[i]);
      var d = Math.hypot(p.x - pt.x, p.y - pt.y);
      if (d <= bd) { bd = d; best = ms[i]; }
    }
    return best;
  }
  function buildPipeCsvText() {
    var header = ['구분', '관로ID', '관로번호', '상태', '레이어', 'X1', 'Y1', 'X2', 'Y2', '정점수', '길이_m',
      '원본_관종', '원본_관경', '원본_연장', '수정_관종', '수정_관경', '수정_연장',
      '흐름반전', '관로분할', '삭제사유', '변경이력', '원본_제원텍스트', '수정_제원텍스트', '시점_맨홀', '종점_맨홀'];
    var lines = [header.map(csvCell).join(',')];
    state.pipes.forEach(function (p) {
      var n = p.pts.length;
      var a = p.pts[0], b = p.pts[n - 1];
      var mA = findManholeNearPoint(a), mB = findManholeNearPoint(b);
      var row = [
        '관로', p.id, p.number || '', pipeStatusLabel(p), p.layer || '',
        a.x.toFixed(3), a.y.toFixed(3), b.x.toFixed(3), b.y.toFixed(3), n,
        p.len != null ? Number(p.len).toFixed(2) : '',
        p.origType || '', p.origDia || '', p.origSpecL != null ? p.origSpecL : '',
        p.type || '', p.dia || '', p.specL != null ? p.specL : '',
        p.flowReversed ? 'Y' : '', (p.kind === 'split' || p.splitSide) ? 'Y' : '',
        p.deleted ? (p.deleted.reason || '') : (p.removed ? '병합제거' : ''),
        (p.changes || []).join('; '),
        p.origSpecRaw || '', buildPipeSpecText(p),
        mA ? getNo(mA) : '', mB ? getNo(mB) : ''
      ];
      lines.push(row.map(csvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
  function exportCSV() {
    if (!state.model) return;
    var header = ['맨홀번호', '상태', '신규여부', '더미번호여부', 'X', 'Y', '원본X', '원본Y', '위치변경(m)',
      '기존_상태', '기존_재질', '기존_뚜껑', '기존_내부크기', '기존_사다리', '기존_인버트', '기존_유출깊이', '기존_이상항목', '기존_원문',
      '조사_재질', '조사_뚜껑', '조사_내부크기', '조사_실측메모', '조사_사다리', '조사_인버트', '조사_추락방지', '유입1', '유입2', '유입3', '유출',
      '이상항목', '개폐불가사유', '사진번호', '사진A파일', '사진B파일', '변경항목', '도면기록텍스트', '수정시각',
      'orig_X', 'orig_Y', 'new_X', 'new_Y', 'move_m', '연결관로', '관로변경', '관로분할', '맨홀삭제여부', '맨홀삭제사유'];
    var lines = [header.map(csvCell).join(',')];
    var ms = allManholes();
    ms.forEach(function (m) {
      var sv = state.saved[m.id];
      var g = m.gis;
      var f = sv ? recordToForm(sv) : formFromManhole(m);
      f._hydrated = false;
      hydrateFormDepths(m, f);
      var entries = getSheetEntries(m, f);
      var ins = entries.filter(function (e) { return e.role === 'in'; });
      var outs = entries.filter(function (e) { return e.role === 'out'; });
      var no = getNo(m);
      var pos = getPos(m), bp = basePos(m);
      var moved = dist(pos, bp);
      var dm = state.deletedManholes[m.id];
      var st = dm ? 'deleted' : getStatus(m);
      var abn = collectAbnormal(f).join(',');
      var changes = sv && g ? computeChanges(m, f) : [];
      var chgStr = changes.map(function (c) { return c.label + ': ' + c.old + ' → ' + c.new; }).join('; ');
      var ts = sv && sv.updatedAt ? new Date(sv.updatedAt).toISOString() : '';
      var hasA = !!state.photos[m.id + '|A'], hasB = !!state.photos[m.id + '|B'];
      var connStr = entries.map(function (e) {
        return e.badge + (e.role === 'in' ? '유입' : '유출') + (e.clock ? ' ' + e.clock : '') + ' ' +
          (e.kind === 'pipe' ? (e.pipeNo || '') + ' [' + pipeSpecSummary(e.pipe) + ']' : '수동') + ' D:' + (e.depth || '-');
      }).join(' | ');
      var pchg = [];
      entries.forEach(function (e) { if (e.kind === 'pipe' && e.pipe.changes && e.pipe.changes.length) pchg.push((e.pipeNo || e.pipeId) + ': ' + e.pipe.changes.join(',')); });
      var row = [
        no, dm ? '삭제표시' : (STATUS_LABEL[st] || st), m.isNew ? 'Y' : '', (m.dummy && !(sv && sv.no)) ? 'Y' : '',
        pos.x.toFixed(3), pos.y.toFixed(3), bp.x.toFixed(3), bp.y.toFixed(3), moved > 0.01 ? moved.toFixed(2) : '',
        g ? (STATUS_LABEL[g.status] || g.status) : '', g ? g.material : '', g ? g.lidSize : '', g ? g.innerRaw : '', g ? g.ladder : '', g ? g.invert : '',
        g ? g.depth : '', g ? (g.abnormal || []).join(',') : '', g ? g.raw : '',
        sv ? matText(f) : '', sv ? lidText(f) : '', sv ? innerText(f) : '', sv ? f.note : '', sv ? f.ladder : '', sv ? f.invert : '', sv ? f.fall : '',
        fmtDepth(ins[0] ? ins[0].depth : ''), fmtDepth(ins[1] ? ins[1].depth : ''), fmtDepth(ins[2] ? ins[2].depth : ''), fmtDepth(outs[0] ? outs[0].depth : ''),
        sv ? abn : '', sv ? f.blockReason : '', no,
        hasA ? sanitizeFileName(no) + '-A.jpg' : '', hasB ? sanitizeFileName(no) + '-B.jpg' : '',
        chgStr, sv ? buildRecordText(no, f, entries) : (g ? g.raw : ''), ts,
        bp.x.toFixed(3), bp.y.toFixed(3), pos.x.toFixed(3), pos.y.toFixed(3), moved > 0.01 ? moved.toFixed(2) : '',
        connStr, pchg.join('; '), m.splitFromPipeId ? 'Y' : '', dm ? 'Y' : '', dm ? (dm.reason || '') : ''
      ];
      lines.push(row.map(csvCell).join(','));
    });
    var csv = '\uFEFF' + lines.join('\r\n') + '\r\n';
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    download(blob, baseName() + '_맨홀조사_' + stampNow() + '.csv');
    var pipeCsv = buildPipeCsvText();
    setTimeout(function () {
      download(new Blob([pipeCsv], { type: 'text/csv;charset=utf-8' }), baseName() + '_관로변경_' + stampNow() + '.csv');
    }, 300);
    toast('CSV 저장됨 (맨홀 ' + ms.length + '행 · 관로 ' + state.pipes.length + '행, 2개 파일)', 'good', 3200);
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
    $('setTextScale').value = sanitizeTextScale(s.textScale);
    $('setStatusOverlay').checked = !!s.statusOverlay;
    $('setAutoDownload').checked = s.autoDownload !== false;
    $('setPipeLayer').value = s.pipeLayer || '';
    $('setPipeNoLayer').value = s.pipeNoLayer || '';
    $('setPipeSpecLayer').value = s.pipeSpecLayer || '';
    $('setArrowLayers').value = s.arrowLayers || '';
    $('setArrowBlocks').value = s.arrowBlocks || '';
    $('setSnapTol').value = s.snapTol != null ? s.snapTol : 1.0;
    $('setSplitSnap').value = s.splitSnap != null ? s.splitSnap : 2.0;
    $('setPipeNote').textContent = state.pipeNet ? ('자동 감지 — 관로: ' + (state.pipeNet.pipeLayer || '없음') + ' · 번호: ' + (state.pipeNet.noLayer || '없음') + ' · 제원: ' + (state.pipeNet.specLayer || '없음') + ' · 관로 ' + state.pipes.length + '개 (번호 ' + state.pipeNet.stats.numMatched + ' / 제원 ' + state.pipeNet.stats.specMatched + ' 매칭)') : '';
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
    s.textScale = sanitizeTextScale(parseFloat($('setTextScale').value));
    s.statusOverlay = $('setStatusOverlay').checked;
    $('chkStatusOverlay').checked = s.statusOverlay;
    s.autoDownload = $('setAutoDownload').checked;
    var oldPipeCfg = [s.pipeLayer, s.pipeNoLayer, s.pipeSpecLayer, s.arrowLayers, s.arrowBlocks].join('|');
    s.pipeLayer = ($('setPipeLayer').value || '').trim();
    s.pipeNoLayer = ($('setPipeNoLayer').value || '').trim();
    s.pipeSpecLayer = ($('setPipeSpecLayer').value || '').trim();
    s.arrowLayers = ($('setArrowLayers').value || '').trim();
    s.arrowBlocks = ($('setArrowBlocks').value || '').trim();
    s.snapTol = Math.max(0.1, parseFloat($('setSnapTol').value) || 1.0);
    s.splitSnap = Math.max(0.5, parseFloat($('setSplitSnap').value) || 2.0);
    var newPipeCfg = [s.pipeLayer, s.pipeNoLayer, s.pipeSpecLayer, s.arrowLayers, s.arrowBlocks].join('|');
    $('settingsModal').classList.add('hidden');
    if (oldCrs !== s.crs || oldOx !== s.offX || oldOy !== s.offY) updateGpsFix();
    if (oldPipeCfg !== newPipeCfg && state.model) {
      buildPipeState(state.model);
      state.deletedManholes = {}; state.changeLog = [];
      toast('관로 설정이 바뀌어 관로 상태를 다시 읽었습니다', '', 3000);
    }
    if (state.sheet) refreshSheet();
    dirty = true; scheduleDraw(); saveSessionSoon(true);
    toast('설정 저장됨', 'good');
  }
  function resetCurrentData() {
    showConfirm('이 도면의 조사자료 초기화', '저장한 조사 기록·신규 맨홀·사진을 모두 삭제합니다.\n(원본 DXF 파일은 그대로입니다)', async function () {
      state.saved = {}; state.newManholes = {}; state.lastSaved = null; state.nextNewNum = 1;
      state.deletedManholes = {}; state.changeLog = []; state.nextNewPipeNum = 1; state.manualSeq = 1;
      if (state.model) buildPipeState(state.model);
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
      nextNewNum: state.nextNewNum, deletedManholes: state.deletedManholes, changeLog: state.changeLog,
      manualSeq: state.manualSeq, nextNewPipeNum: state.nextNewPipeNum, pipesDelta: serializePipesDelta(),
      savedAt: Date.now()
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
    state.settings.textScale = sanitizeTextScale(state.settings.textScale); // v2.1: auto-repair corrupted saved value
    if (state.settings.pipeLayer || state.settings.pipeNoLayer || state.settings.pipeSpecLayer || state.settings.arrowLayers || state.settings.arrowBlocks) {
      buildPipeState(state.model);
    }
    state.layerVis = Object.assign(defaultLayerVis(state.model), sess.layerVis || {});
    state.lastSaved = sess.lastSaved || null;
    state.nextNewNum = sess.nextNewNum || 1;
    state.deletedManholes = sess.deletedManholes || {};
    state.changeLog = sess.changeLog || [];
    state.manualSeq = sess.manualSeq || 1;
    state.nextNewPipeNum = sess.nextNewPipeNum || 1;
    if (sess.pipesDelta && sess.pipesDelta.length) applyPipesDelta(sess.pipesDelta);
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
      // v2.1 self-heal: text height must be a finite positive number (older cached parser could leave a DXF handle string in h)
      var badTextH = 0;
      for (var tdi = 0; tdi < model.texts.length; tdi++) {
        var tdt = model.texts[tdi];
        if (typeof tdt.h !== 'number' || !isFinite(tdt.h) || tdt.h <= 0) { tdt.h = 1.0; badTextH++; }
      }
      state.bytes = bytes; state.model = model; state.fileName = name; state.hash = hash;
      buildRenderIndex(model);
      var base = DXFIO.buildManholeBase(model);
      state.manholes = base.manholes.map(function (m, i) { m.id = 'm' + i; return m; });
      state.saved = {}; state.newManholes = {}; state.photos = {}; state.photoUrls = {}; state.lastSaved = null; state.nextNewNum = 1;
      state.deletedManholes = {}; state.changeLog = []; state.manualSeq = 1; state.nextNewPipeNum = 1;
      state.focusPipeId = null; state.newPipeA = null; state.np = null; state.delMh = null; state.lastExport = null;
      state.settings = defaultSettings(); state.layerVis = defaultLayerVis(model);
      state.activeId = null; state.sheet = null; state.mode = 'idle'; setMode('idle');
      var pipeNet = buildPipeState(model);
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
      if (pipeNet && pipeNet.pipeLayer) msg += ' · 관로 ' + pipeNet.pipes.length + '개';
      toast(msg, 'good', 3500);
      if (pipeNet && !pipeNet.pipeLayer) toast('관로 레이어를 자동 감지하지 못했습니다 — 설정에서 관로 레이어를 지정하세요', 'warn', 4200);
      if (restored) toast('이전 작업 자동 복원됨 (맨홀 ' + Object.keys(state.saved).length + '건 저장)', 'good', 3000);
      var dummyCount = state.manholes.filter(function (m) { return m.dummy && !(state.saved[m.id] && state.saved[m.id].no); }).length;
      if (dummyCount) toast('⚠ 더미 번호(2147483647) ' + dummyCount + '건 감지 — 진한 회색 링으로 표시, 탭해서 번호 확인', 'warn', 4200);
      // diagnostics for verification
      state.diag = {
        encoding: model.encoding, parseMs: model.parseMs, entities: model.entityCount, layers: model.layers.length,
        prims: model.prims.length, texts: model.texts.length, inserts: model.inserts.length, badTextH: badTextH,
        manholes: state.manholes.length, htMatched: base.htMatched, htCount: base.htCount,
        statuses: st, restored: restored, bbox: model.bbox,
        pipes: pipeNet ? pipeNet.pipes.length : 0, pipeLayers: pipeNet ? [pipeNet.pipeLayer, pipeNet.noLayer, pipeNet.specLayer] : [],
        pipeStats: pipeNet ? pipeNet.stats : null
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
    $('confirmYes').addEventListener('click', function () { $('confirmDialog').classList.add('hidden'); var cb = confirmCb; confirmCb = null; confirmNoCb = null; if (cb) cb(); });
    $('confirmNo').addEventListener('click', function () { $('confirmDialog').classList.add('hidden'); var cb = confirmNoCb; confirmCb = null; confirmNoCb = null; $('confirmNo').textContent = '취소'; if (cb) cb(); });
    // v2 modals
    $('btnCreateNewPipe').addEventListener('click', createNewPipeFromModal);
    $('npTypeCustom').addEventListener('input', function () { if (state.np) state.np.type = this.value.trim(); });
    $('npDiaCustom').addEventListener('input', function () { if (state.np) state.np.dia = this.value.trim(); });
    qsa('[data-close="newPipeModal"]').forEach(function (b) { b.addEventListener('click', function () { state.np = null; reopenSheetAfterPipeMode(); }); });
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
      exportDXF: exportDXF, exportCSV: exportCSV, buildExportRecords: buildExportRecords, buildExportPlan: buildExportPlan,
      loadDXF: loadDXF, fitManholes: fitManholes, fitAll: fitAll, draw: draw, scheduleDraw: scheduleDraw,
      w2s: w2s, s2w: s2w, setMode: setMode, handleTap: handleTap, openStatsSheet: openStatsSheet,
      updateProgress: updateProgress, buildRecordText: buildRecordText, getPos: getPos, getNo: getNo, getStatus: getStatus,
      allManholes: allManholes, downloadPhotosZip: downloadPhotosZip, zoomBy: zoomBy,
      // v2
      getPipeById: getPipeById, getPipeConnections: getPipeConnections, getSheetEntries: getSheetEntries,
      hydrateFormDepths: hydrateFormDepths, buildPipeSpecText: buildPipeSpecText, applyPipeSpec: applyPipeSpec,
      reversePipeFlow: reversePipeFlow, markPipeDeleted: markPipeDeleted, findNearestPipeSnap: findNearestPipeSnap,
      splitPipeAt: splitPipeAt, applyManholeMove: applyManholeMove, getManholeDeletePlan: getManholeDeletePlan,
      deleteManhole: deleteManhole, createNewPipe: createNewPipe, renderPipeCards: renderPipeCards,
      toggleFocusPipe: toggleFocusPipe, openNewPipeModal: openNewPipeModal, createNewPipeFromModal: createNewPipeFromModal,
      openDeleteManholeModal: openDeleteManholeModal, confirmDeleteManhole: confirmDeleteManhole,
      startNewPipeMode: startNewPipeMode, pipeMidInfo: pipeMidInfo, pointAlongPipe: pointAlongPipe,
      serializePipesDelta: serializePipesDelta, applyPipesDelta: applyPipesDelta, buildPipeState: buildPipeState,
      // v2.2
      processPhotoFile: processPhotoFile, setSheetFull: setSheetFull, isSheetFull: isSheetFull,
      centerManholeInBand: centerManholeInBand, visibleMapBandCenter: visibleMapBandCenter, ensureSheetHalf: ensureSheetHalf
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
