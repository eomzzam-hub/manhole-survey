/* dxf-io.js — Offline DXF parser / byte-preserving DXF exporter for PipeOne Manhole.
 * Parses ASCII DXF (R12~R2018, UTF-8 or CP949/EUC-KR auto-detect) into render primitives,
 * texts, layers, blocks; extracts manhole survey base data; appends TEXT entities to the
 * original DXF bytes without touching existing content.
 */
(function (global) {
  'use strict';

  /* AutoCAD ACI 1..255 palette (0xRRGGBB) from ezdxf DXF_DEFAULT_COLORS */
  var ACI = (function () {
    var raw = [0,16711680,16776960,65280,65535,255,16711935,16777215,8421504,12632256,16711680,16744319,16752762,16753486,16755422,16758605,16768100,16774200,16777158,16777199,15461355,15461459,15461617,15461838,15461978,15462111,15462278,15790320,0,16777215,255,65535,16776960,65280,16711680,16711935,16744448,16752762,16768100,16777158,15461355,15461617,15461978,15462278,0,16777215,0,16777215,0,16777215,16744319,16752762,16752762,16753486,16753486,16755422,16755422,16758605,16758605,16768100,16768100,16774200,16774200,16777158,16777158,16777199,16777199,15461355,15461355,15461459,15461459,15461617,15461617,15461838,15461838,15461978,15461978,15462111,15462111,15462278,15462278,16777215,16777215,16776960,16776960,65535,65535,65280,65280,16711680,16711680,16711935,16711935,0,0,16744319,16744319,16744319,16744319,16744319,16744319,16752762,16752762,16752762,16752762,16752762,16752762,16753486,16753486,16753486,16753486,16753486,16753486,16755422,16755422,16755422,16755422,16755422,16755422,16758605,16758605,16758605,16758605,16758605,16758605,16768100,16768100,16768100,16768100,16768100,16768100,16774200,16774200,16774200,16774200,16774200,16774200,16777158,16777158,16777158,16777158,16777158,16777158,16777199,16777199,16777199,16777199,16777199,16777199,15461355,15461355,15461355,15461355,15461355,15461355,15461459,15461459,15461459,15461459,15461459,15461459,15461617,15461617,15461617,15461617,15461617,15461617,15461838,15461838,15461838,15461838,15461838,15461838,15461978,15461978,15461978,15461978,15461978,15461978,15462111,15462111,15462111,15462111,15462111,15462111,15462278,15462278,15462278,15462278,15462278,15462278,16777215,16777215,16777215,16777215,16777215,16777215,11053395,11053395,11053395,11053395,11053395,11053395,11057975,11057975,11057975,11057975,11057975,11057975,11393254,11393254,11393254,11393254,11393254,11393254,11393814,11393814,11393814,11393814,11393814,11393814,11579568,11579568,11579568,11579568,11579568,11579568];
    return raw;
  })();

  /* CP949/KSC5601 Hangul syllable encode table (deltas from U+AC00, base64). */
  var CP949_B64 = 'AAACAgAAAAUAAAAAAAAAAQAAAAACAwcAAQAABgACAwoBBgMDEwACAgABBQABAAAAAgAAAAMDBwABAAAGAAABAgAHAAEAAAMCAwMIAQgAAgIAAQECAAABAQAFAAIDAQUAAQEGAwMIAgAGAAIDBwABAQYDAwgBCAACAgAAAAQAAAEBAAUAAgMLAAYSCAACAwcAAQgDAxMAAgIAAAYAAQEGGwACAgABBQABAQADAQAAAQMBBQABAAADAgACAwcAAQAABgAGLwAAAQMHAAEAAAYAAgsCAQYDAwoABAIbAAIBAQcAAQEAAAQABgsABgATBgMDBwADBhsAAgMGAAABAQAFBwsABgACAwcAAgcDAwcAChsAAgEBAQQAAAEBAx4AAgMHAAEBBgAAAQIAAAAFAAEAAAAAAQEAAAIDBwABAAAGAAIDBwQiAAEAAwEABAABAAAFAAACAwcAAQAABgACAwcAAgACAwMXAAIDAQUAAQEEAAADAwsjAwMHAAEIAAIDCAEBBgACAgAHAAEBBhMHGwMDBwAKAAYHAAMGAAIDAAAFAAEBAAMBAwMTAAIDAQUAAQEEAQAAAQIAAAAAAwAAAQAAAAADAAACAwcAAQAABjcAAAECAAEABAABAQECAQACAwcAAQAABgMDCwAGAxcAAgIAAQEDAAEBAQECAwMTEwcDAwcAAQgbAAIDBwABAQYTBxQGAwMIAQEGAwMHBAYAAgIAAQUAAQEGGwACAgAHAAEAAAAFAAIDBwABAAAFAAACAwcAAQAAPgACAwEABAABAAAFAAACAwcAAQAABhMjAAIDDAYHExsDMwACAwYABCIbAwMHAAMiAAICAAcAAQgDAwcACgMDBwABAQYAAgMHAAEAAAADAAAAAgMHAAEAAAYAAg4BIgACAwcAAQAABQAAAgMHAAEBBgACAwcAAQAABgMMAQgAAgMHAAEBBgMQGgcDAwcAAQEGAwMIAQEGAAIDBwABAQYTBxsAAgMHAgEGAAIDBwABAQYAAgMHAAEBAAIAHQACAwcAAQEGAAIBAAAAAAUAAQEAAgEAAAIDBwABAAAABQAGDCIAAgMBBQABAQAEAAACAwcAAQAABgACAwoAAAEEGwABAAMBBQABAQYDDwAiAwMIAQEGAwMIAQgAAAECAAAABQABAQMBAAMDCAEIGwMDEwMDBwIIAwMHAiQAAgIAAQUAAQAAAQECAAAAAAIAAAAABAABAQMCAAIDBwABAAADAgACDCYAAgIAAQUAAQEABQACAgAHAAEAAAYAAgMIAQAAAwIDFwAAAQMHAAEBBgMPBxMHAAIDBwAKAxcAAgIAAAAFAAEBAwABBwsHGwACAwwGAwMHAgEGAAIDBwABJAACAwEFAAEBAAAEAAIDAQUAAQAABQAAAgMHAAEAAAYADicAAgIABwIAAAYUBgAOAAEAACIAAgMHAAM+GxQGAAIDBwIBWhQGAwMHACYAAgMHAAEBBgABAAIAAAAFAAEAAAMCAAIDBwABAAAGAAIDBwABAQYDAwcEBgAAAAACAAEABAABAAAEAQACAwcAAQAABgACAwcAAQAABgMDDAYAAAEDAQUAAQEDAgACAwwGAwMHAgAHAwMHAAEIAAIDBwABAQYAAgIABwABAQEBAAETBwACAwcEBgACAwcAAQEGAAYHAgEGAAIDAAYAAQEiAAICAAYAAAEBBAEAAQADBwACAAUAAAIDBwACABsiAAIDAQUAAgAGAwMzFwACAgABBQADBgACDwcTBwMDBwAKGwACAwcAAwYTBxsDLAYAAgMBBAAACgMDBwsAAgMHAAEBBgACAAABAAAEAAABAAADAAEAAgMHAAEAAAYAAgMCBAABAQMBAAMDCAoAAgABAAAABQAAAAAAAAEBAQACAwcAAQEGAAABAwEABAAAAAAAAwAAAAMDBwABAAcAAgMAAAECAAABAQEEAAIDBwABAAAGAAILAgEGAAIDBwABAQYAAgMHAAEBBgACAwAABQABAQYAAgMHAAIABgACAwcAAwYAAgMHAAEBBgACAwcAAQEBBAACAwUBAAEBAAAAAAAAAAMDBwIIAAIDAAAEAAABAAAAAwEAAgEAAAEFAAEAAAAFAAIDBwABAAAGAAIBAQcEBgMDEwACAwEFAAEBAAUAAgMHAAEBBgMDBwACAAYbAAIDAQUAAQEAAAMAAAYIAQEGEwAGAwMHAAEBBgACEAYAAgMAAAUAAQEGEwcbAAIDBwABCAMDBwsAAgMHAAEBIgACAgABBQABAQACAAEAAgEBAgQAAQAABgACAwcAAQAABgMQIgACAwcAAQAABhQGEyMAAgMHAAEBAQQABgsHEwcDAwcAHwYAAgMHAAMGEwAiGxsPAgEiAAIDBwADAAQAAAIBAQcAAQAAAAUAAgMHAAEAAAYDAQEHBCIAAgMHAAEAAAYAAgMHAAEBBgMPBwMQBgACAwcAAQEGAwMMIgMDBwABAQYPCwACAwcAAQEGEwcDFwMDBwABAQYDAwcEBgACAwcAAQEiAAICAAAGAAEBBgACAwcAAQEGAAIDBwABAAAGABMiAAICAAcAAQAABgACAwcAAQEGAwMHAAEAAAYbAAIDBwABAQYAAgMHBAYUBgcTGwACAwcAAQEGAwMMBhQGAAIDBwABAQYDAwcLAAIDBwADIgACAwcAAQEGAAIDAAYAAQAABgACAwcAAQAABhQiAAIDAQUAAQAABgACAwcAAQEGAw8HAxcAAgMHAAEBBAEDFxsDDgEGGwACAwcAAQEGEwcbAAIDBwADBgMDBwQGAAICAAEFAAEIAwMHAAoAAgMHAAEBBgAAAQMBBQABAAADAgACAwcAAQAABgA2AAIDBwABAAAGAAIDBwABAQYDAwcAAgAGBwgBCAACAwcAAQEGFCIDFwMDCAEIAAICAAEFAAEBBhQiAwMHAggDAwcCAQYDAwcAASQAAgMHAAEBBgACAwQCAAEBBgACAwcAAQAABhQiAAIDAQUAAQEGAAIDBwABAQYAAgMHAAEAAAYDAwgKAAIDBAIAAQEDAgACAwoBBgACDgEGAAIDCAEBBgMDCAEIAAIDBAICAQYDAwcEBgACAwwGAAIDBwABAQYAAgMHAgEGAAIBAAAABgABAQMCAwMHAAMGAAIDBwABAQ==';
  var _hangulTable = null;
  var _symMap = { 0x00D7: 0xA1BF, 0x00B7: 0xA1A4, 0x00B0: 0xA1C6, 0x33A1: 0xA7B3, 0x33A5: 0xA7A9, 0x00D8: 0xA8AA, 0x321C: 0xA2DF, 0x2192: 0xA1E6, 0x2190: 0xA1E7, 0x2191: 0xA1E8, 0x2193: 0xA1E9, 0x2018: 0xA1AE, 0x2019: 0xA1AF, 0x201C: 0xA1B0, 0x201D: 0xA1B1, 0x2026: 0xA1A6, 0x203B: 0xA1D8, 0x2030: 0xA2B6, 0x339C: 0xA7AE, 0x339D: 0xA7AF, 0x339E: 0xA7B0, 0x338F: 0xA7B8 };
  function getHangulTable() {
    if (_hangulTable) return _hangulTable;
    var bin = atob(CP949_B64), out = new Uint16Array(bin.length), u = 0xABFF;
    for (var i = 0; i < bin.length; i++) { u += 1 + bin.charCodeAt(i); out[i] = u; }
    _hangulTable = out;
    return out;
  }
  /* Encode JS string to CP949 bytes (ASCII, Hangul syllables, common symbols). */
  function encodeCP949(str) {
    var tbl = getHangulTable();
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) { bytes.push(c); continue; }
      if (c >= 0xAC00 && c <= 0xD7A3) {
        // binary search in table
        var lo = 0, hi = tbl.length - 1, found = -1;
        while (lo <= hi) { var mid = (lo + hi) >> 1; var v = tbl[mid]; if (v === c) { found = mid; break; } if (v < c) lo = mid + 1; else hi = mid - 1; }
        if (found >= 0) { var row = (found / 94) | 0, col = found % 94; bytes.push(0xB0 + row, 0xA1 + col); continue; }
      }
      if (_symMap[c]) { bytes.push(_symMap[c] >> 8, _symMap[c] & 0xFF); continue; }
      bytes.push(0x3F);
    }
    return new Uint8Array(bytes);
  }

  function encodeText(str, encoding) {
    if (encoding === 'cp949') return encodeCP949(str);
    return new TextEncoder().encode(str);
  }

  function bytesToLatin1(u8) {
    try { return new TextDecoder('latin1').decode(u8); } catch (e) { /* fallthrough */ }
    var out = [], CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) out.push(String.fromCharCode.apply(null, u8.subarray(i, i + CH)));
    return out.join('');
  }

  function decodeBytes(bytes) {
    var text = null, encoding = 'utf-8';
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      encoding = 'utf-8';
    } catch (e) {
      try {
        text = new TextDecoder('euc-kr').decode(bytes);
        encoding = 'cp949';
      } catch (e2) {
        text = new TextDecoder('utf-8').decode(bytes);
        encoding = 'utf-8';
      }
    }
    // Strip UTF-8 BOM char if present
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { text: text, encoding: encoding };
  }

  function cleanText(s) {
    return s.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±');
  }
  function cleanMText(s) {
    return cleanText(s.replace(/\\P/g, ' ').replace(/\\~/g, ' ')
      .replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '')).trim();
  }

  /* ---------- primitive builders ---------- */
  function mkLine(l, c, x1, y1, x2, y2) {
    return { k: 0, l: l, c: c, x1: x1, y1: y1, x2: x2, y2: y2,
      minx: Math.min(x1, x2), miny: Math.min(y1, y2), maxx: Math.max(x1, x2), maxy: Math.max(y1, y2) };
  }
  function mkPoly(l, c, pts, closed) {
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (var i = 0; i < pts.length; i += 2) {
      var x = pts[i], y = pts[i + 1];
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
    }
    return { k: 1, l: l, c: c, pts: pts, closed: closed ? 1 : 0, minx: minx, miny: miny, maxx: maxx, maxy: maxy };
  }
  function mkCircle(l, c, cx, cy, r) {
    return { k: 2, l: l, c: c, cx: cx, cy: cy, r: r, minx: cx - r, miny: cy - r, maxx: cx + r, maxy: cy + r };
  }
  function mkArc(l, c, cx, cy, r, a0, a1) {
    // angle bbox: sample endpoints + cardinal angles inside sweep (CCW from a0 to a1)
    var pts = [cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
    var TWO = Math.PI * 2;
    var s = a0 % TWO; if (s < 0) s += TWO;
    var e = a1 % TWO; if (e < 0) e += TWO;
    if (e < s) e += TWO;
    for (var q = 0; q < 4; q++) {
      var ang = q * Math.PI / 2;
      if (ang < s) ang += TWO;
      if (ang <= e) pts.push(cx + r * Math.cos(ang), cy + r * Math.sin(ang));
    }
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (var i = 0; i < pts.length; i += 2) {
      if (pts[i] < minx) minx = pts[i]; if (pts[i] > maxx) maxx = pts[i];
      if (pts[i + 1] < miny) miny = pts[i + 1]; if (pts[i + 1] > maxy) maxy = pts[i + 1];
    }
    return { k: 3, l: l, c: c, cx: cx, cy: cy, r: r, a0: a0, a1: a1, minx: minx, miny: miny, maxx: maxx, maxy: maxy };
  }
  function mkPoint(l, c, x, y) {
    return { k: 4, l: l, c: c, x: x, y: y, minx: x, miny: y, maxx: x, maxy: y };
  }
  function textWidth(str, h, wf) {
    var w = 0;
    for (var i = 0; i < str.length; i++) w += str.charCodeAt(i) > 0xFF ? 0.92 : 0.56;
    return w * h * (wf || 1);
  }
  function mkText(l, c, x, y, h, text, rot, wf, ha, va, ax, ay, style) {
    var w = textWidth(text, h, wf), hh = h;
    var px = (ha || va) ? ax : x, py = (ha || va) ? ay : y;
    var dx = 0;
    if (ha === 1) dx = -w / 2; else if (ha === 2) dx = -w;
    var dy = 0;
    if (va === 1) dy = 0; else if (va === 2) dy = -h * 0.4; else if (va === 3) dy = -h * 0.8;
    var cs = Math.cos(rot || 0), sn = Math.sin(rot || 0);
    var corners = [[dx, dy], [dx + w, dy], [dx, dy + hh], [dx + w, dy + hh]];
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (var i = 0; i < 4; i++) {
      var cx = px + corners[i][0] * cs - corners[i][1] * sn;
      var cy = py + corners[i][0] * sn + corners[i][1] * cs;
      if (cx < minx) minx = cx; if (cx > maxx) maxx = cx;
      if (cy < miny) miny = cy; if (cy > maxy) maxy = cy;
    }
    return { x: x, y: y, h: h, rot: rot || 0, text: text, l: l, c: c, wf: wf || 1, ha: ha || 0, va: va || 0, ax: ax, ay: ay,
      w: w, style: style || 'Standard', minx: minx, miny: miny, maxx: maxx, maxy: maxy };
  }

  /* ---------- main parser ---------- */
  function parse(bytes) {
    var t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    var dec = decodeBytes(bytes);
    var text = dec.text, len = text.length, pos = 0;
    var gc = 0, gv = '', hasPending = false;

    function nextPair() {
      if (hasPending) { hasPending = false; return true; }
      if (pos >= len) return false;
      var nl = text.indexOf('\n', pos);
      var codeStr, valStr;
      if (nl < 0) { codeStr = text.slice(pos); pos = len; valStr = ''; }
      else {
        codeStr = text.slice(pos, nl); pos = nl + 1;
        var nl2 = text.indexOf('\n', pos);
        if (nl2 < 0) { valStr = text.slice(pos); pos = len; }
        else { valStr = text.slice(pos, nl2); pos = nl2 + 1; }
      }
      if (valStr.charCodeAt(valStr.length - 1) === 13) valStr = valStr.slice(0, -1);
      gc = parseInt(codeStr, 10);
      gv = valStr;
      return true;
    }

    var header = { acadVer: '', codepage: '', handseed: '', extmin: null, extmax: null, insunits: 0, ltscale: 1, textstyle: '' };
    var layers = [], layerIndex = {}, layerMap = {}, styles = [];
    var blocks = {};
    var prims = [], texts = [], inserts = [];
    var entityCount = 0;
    var meta = { layerTableOwner: '2', layerTableHandle: '', plotStyle: 'F', layerLineweight: '-3', layerLinetype: 'Continuous', modelOwner: '1F' };

    function getLayerIdx(name) {
      if (name === undefined || name === null || name === '') name = '0';
      var i = layerIndex[name];
      if (i !== undefined) return i;
      i = layers.length;
      layerIndex[name] = i;
      var L = { name: name, color: 7, flags: 0, off: false, linetype: 'Continuous', count: 0, unknown: true };
      layers.push(L); layerMap[name] = L;
      return i;
    }

    /* read pairs of current record until next 0 (left pending) */
    var recCodes = [], recVals = [];
    function readRecord() {
      var n = 0;
      while (nextPair()) {
        if (gc === 0) { hasPending = true; break; }
        recCodes[n] = gc; recVals[n] = gv; n++;
      }
      return n;
    }

    /* --- HEADER --- */
    function parseHeader() {
      var v = '';
      while (nextPair()) {
        if (gc === 0 && gv === 'ENDSEC') return;
        if (gc === 9) { v = gv; continue; }
        if (v === '$ACADVER' && gc === 1) header.acadVer = gv;
        else if (v === '$DWGCODEPAGE' && gc === 3) header.codepage = gv;
        else if (v === '$HANDSEED' && gc === 5) header.handseed = gv.trim();
        else if (v === '$EXTMIN') { if (gc === 10) { header.extmin = header.extmin || [0, 0]; header.extmin[0] = parseFloat(gv); } else if (gc === 20) { header.extmin = header.extmin || [0, 0]; header.extmin[1] = parseFloat(gv); } }
        else if (v === '$EXTMAX') { if (gc === 10) { header.extmax = header.extmax || [0, 0]; header.extmax[0] = parseFloat(gv); } else if (gc === 20) { header.extmax = header.extmax || [0, 0]; header.extmax[1] = parseFloat(gv); } }
        else if (v === '$INSUNITS' && gc === 70) header.insunits = parseInt(gv, 10) || 0;
        else if (v === '$LTSCALE' && gc === 40) header.ltscale = parseFloat(gv) || 1;
        else if (v === '$TEXTSTYLE' && gc === 7) header.textstyle = gv;
      }
    }

    /* --- TABLES --- */
    function parseTables() {
      var curTable = '', firstLayer = true;
      while (nextPair()) {
        if (gc === 0) {
          var t = gv.trim();
          if (t === 'ENDSEC') return;
          if (t === 'TABLE') {
            curTable = '__pending__';
            continue;
          }
          if (t === 'ENDTAB') { curTable = ''; continue; }
          if (curTable === 'LAYER' && t === 'LAYER') {
            var n = readRecord();
            var L = { name: '', color: 7, flags: 0, off: false, linetype: 'Continuous', count: 0 };
            var handle = '', owner = '';
            for (var i = 0; i < n; i++) {
              var c = recCodes[i], val = recVals[i];
              if (c === 2) L.name = val;
              else if (c === 62) { var col = parseInt(val, 10); L.off = col < 0; L.color = Math.abs(col) || 7; }
              else if (c === 70) L.flags = parseInt(val, 10) || 0;
              else if (c === 6) L.linetype = val;
              else if (c === 5) handle = val;
              else if (c === 330) owner = val;
              else if (c === 370) meta.layerLineweight = val.trim();
              else if (c === 390) meta.plotStyle = val.trim();
            }
            if (firstLayer && owner) { meta.layerTableOwner = owner; }
            if (firstLayer && L.linetype) meta.layerLinetype = L.linetype;
            firstLayer = false;
            if (L.name && layerIndex[L.name] === undefined) {
              layerIndex[L.name] = layers.length;
              L.handle = handle;
              layers.push(L); layerMap[L.name] = L;
            }
          } else if (curTable === 'STYLE' && t === 'STYLE') {
            var n2 = readRecord();
            var S = { name: '', font: '', bigfont: '' };
            for (var j = 0; j < n2; j++) {
              if (recCodes[j] === 2) S.name = recVals[j];
              else if (recCodes[j] === 3) S.font = recVals[j];
              else if (recCodes[j] === 4) S.bigfont = recVals[j];
            }
            if (S.name) styles.push(S);
          } else {
            readRecord();
          }
        } else if (curTable === '__pending__') {
          if (gc === 2) curTable = gv.trim();
          else if (gc === 5) meta.layerTableHandle = gv.trim();
        }
      }
    }

    /* --- BLOCKS --- */
    function parseBlocks() {
      var curBlock = null;
      while (nextPair()) {
        if (gc !== 0) continue;
        var t = gv.trim();
        if (t === 'ENDSEC') return;
        if (t === 'BLOCK') {
          var n = readRecord();
          var B = { name: '', bx: 0, by: 0, owner: '', entities: [] };
          for (var i = 0; i < n; i++) {
            if (recCodes[i] === 2) B.name = recVals[i];
            else if (recCodes[i] === 10) B.bx = parseFloat(recVals[i]) || 0;
            else if (recCodes[i] === 20) B.by = parseFloat(recVals[i]) || 0;
            else if (recCodes[i] === 330) B.owner = recVals[i];
          }
          if (B.name === '*Model_Space' && B.owner) meta.modelOwner = B.owner;
          curBlock = B;
          blocks[B.name] = B;
          continue;
        }
        if (t === 'ENDBLK') { readRecord(); curBlock = null; continue; }
        var n2 = readRecord();
        if (curBlock) readEntityInto(t, curBlock.entities);
        // ignore stray entities outside block
      }
    }

    /* Parse current record (already in recCodes/recVals) as entity of type `type` into list. */
    function readEntityInto(type, list) {
      var i, c, val;
      var layerName = '0', color = 0;
      for (i = 0; i < recN; i++) { c = recCodes[i]; if (c === 8) layerName = recVals[i]; else if (c === 62) color = Math.abs(parseInt(recVals[i], 10)) || 0; }
      if (type === 'LINE') {
        var x1 = 0, y1 = 0, x2 = 0, y2 = 0;
        for (i = 0; i < recN; i++) { c = recCodes[i]; val = recVals[i]; if (c === 10) x1 = +val; else if (c === 20) y1 = +val; else if (c === 11) x2 = +val; else if (c === 21) y2 = +val; }
        list.push({ t: 'LINE', layer: layerName, color: color, x1: x1, y1: y1, x2: x2, y2: y2 });
      } else if (type === 'LWPOLYLINE') {
        var xs = [], ys = [], bul = [], flags = 0;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 70) flags = parseInt(val, 10) || 0;
          else if (c === 10) { xs.push(+val); ys.push(0); bul.push(0); }
          else if (c === 20) { if (xs.length) ys[ys.length - 1] = +val; }
          else if (c === 42) { if (bul.length) bul[bul.length - 1] = +val; }
        }
        list.push({ t: 'POLY', layer: layerName, color: color, xs: xs, ys: ys, bul: bul, closed: !!(flags & 1) });
      } else if (type === 'CIRCLE') {
        var cx = 0, cy = 0, r = 0;
        for (i = 0; i < recN; i++) { c = recCodes[i]; val = recVals[i]; if (c === 10) cx = +val; else if (c === 20) cy = +val; else if (c === 40) r = +val; }
        list.push({ t: 'CIRCLE', layer: layerName, color: color, cx: cx, cy: cy, r: r });
      } else if (type === 'ARC') {
        var ax = 0, ay = 0, ar = 0, a0 = 0, a1 = 90;
        for (i = 0; i < recN; i++) { c = recCodes[i]; val = recVals[i]; if (c === 10) ax = +val; else if (c === 20) ay = +val; else if (c === 40) ar = +val; else if (c === 50) a0 = +val; else if (c === 51) a1 = +val; }
        list.push({ t: 'ARC', layer: layerName, color: color, cx: ax, cy: ay, r: ar, a0: a0 * Math.PI / 180, a1: a1 * Math.PI / 180 });
      } else if (type === 'POINT') {
        var px = 0, py = 0;
        for (i = 0; i < recN; i++) { c = recCodes[i]; if (c === 10) px = +recVals[i]; else if (c === 20) py = +recVals[i]; }
        list.push({ t: 'POINT', layer: layerName, color: color, x: px, y: py });
      } else if (type === 'TEXT') {
        var tx = 0, ty = 0, th = 1, tstr = '', trot = 0, twf = 1, tha = 0, tva = 0, tax = 0, tay = 0, tstyle = 'Standard', hasAlign = false;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 10) tx = +val; else if (c === 20) ty = +val;
          else if (c === 40) th = +val || 1;
          else if (c === 1) tstr = val;
          else if (c === 50) trot = +val || 0;
          else if (c === 41) twf = +val || 1;
          else if (c === 72) { tha = parseInt(val, 10) || 0; hasAlign = true; }
          else if (c === 73) { tva = parseInt(val, 10) || 0; hasAlign = true; }
          else if (c === 11) tax = +val; else if (c === 21) tay = +val;
          else if (c === 7) tstyle = val;
        }
        if (hasAlign && (tha || tva)) { if (tax === 0 && tay === 0) { tax = tx; tay = ty; } }
        list.push({ t: 'TEXT', layer: layerName, color: color, x: tx, y: ty, h: th, text: cleanText(tstr), rot: trot * Math.PI / 180, wf: twf, ha: tha, va: tva, ax: tax, ay: tay, style: tstyle });
      } else if (type === 'MTEXT') {
        var mx = 0, my = 0, mh = 1, mstr = '', mchunks = [], mrot = 0, mdx = null, mdy = null, mattach = 1;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 10) mx = +val; else if (c === 20) my = +val;
          else if (c === 40) mh = +val || 1;
          else if (c === 1) mstr = val;
          else if (c === 3) mchunks.push(val);
          else if (c === 50) mrot = +val || 0;
          else if (c === 11) mdx = +val; else if (c === 21) mdy = +val;
          else if (c === 71) mattach = parseInt(val, 10) || 1;
        }
        if (mchunks.length) mstr = mchunks.join('') + mstr;
        var mtext = cleanMText(mstr);
        if (mdx !== null && mdy !== null && (mdx || mdy)) mrot = Math.atan2(mdy, mdx) * 180 / Math.PI;
        var mha = ((mattach - 1) % 3) === 1 ? 1 : ((mattach - 1) % 3) === 2 ? 2 : 0;
        var mva = mattach <= 3 ? 3 : mattach <= 6 ? 2 : 1;
        list.push({ t: 'TEXT', layer: layerName, color: color, x: mx, y: my, h: mh, text: mtext, rot: mrot * Math.PI / 180, wf: 1, ha: mha, va: mva, ax: mx, ay: my, style: 'Standard' });
      } else if (type === 'INSERT') {
        var bx = 0, by = 0, bname = '', sx = 1, sy = 1, rot = 0, attribs = 0, cols = 1, rows = 1;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 2) bname = val;
          else if (c === 10) bx = +val; else if (c === 20) by = +val;
          else if (c === 41) sx = +val; else if (c === 42) sy = +val;
          else if (c === 50) rot = +val || 0;
          else if (c === 66) attribs = parseInt(val, 10) || 0;
          else if (c === 70) cols = parseInt(val, 10) || 1;
          else if (c === 71) rows = parseInt(val, 10) || 1;
        }
        if (sx === 0) sx = 1; if (sy === 0) sy = 1;
        list.push({ t: 'INSERT', layer: layerName, color: color, name: bname, x: bx, y: by, sx: sx, sy: sy, rot: rot * Math.PI / 180, attribs: attribs, cols: cols, rows: rows });
      } else if (type === 'ELLIPSE') {
        var ex = 0, ey = 0, evx = 1, evy = 0, eratio = 1, ep0 = 0, ep1 = Math.PI * 2;
        for (i = 0; i < recN; i++) {
          c = recCodes[i]; val = recVals[i];
          if (c === 10) ex = +val; else if (c === 20) ey = +val;
          else if (c === 11) evx = +val; else if (c === 21) evy = +val;
          else if (c === 40) eratio = +val || 1;
          else if (c === 41) ep0 = +val; else if (c === 42) ep1 = +val;
        }
        var ep = [], N = 24;
        for (var k = 0; k <= N; k++) {
          var ang = ep0 + (ep1 - ep0) * k / N;
          ep.push(ex + evx * Math.cos(ang) - evy * eratio * Math.sin(ang), ey + evy * Math.cos(ang) + evx * eratio * Math.sin(ang));
        }
        list.push({ t: 'POLY', layer: layerName, color: color, xs: ep.filter(function (_, idx) { return idx % 2 === 0; }), ys: ep.filter(function (_, idx) { return idx % 2 === 1; }), bul: [], closed: false });
      }
      // other types (HATCH, SPLINE, DIMENSION, ...) are skipped
      return layerName;
    }

    var recN = 0;
    function readEntity(type) {
      recN = readRecord();
      readEntityInto(type, topEntities);
    }
    var topEntities = []; // block-local temp; model space handled separately

    /* --- geometry emit helpers --- */
    function emitPoly(layerIdx, color, xs, ys, bul, closed) {
      var n = xs.length;
      if (n < 2) return;
      var hasBulge = false;
      for (var i = 0; i < n; i++) if (bul[i]) { hasBulge = true; break; }
      if (!hasBulge) {
        var pts = new Float64Array(n * 2);
        for (var j = 0; j < n; j++) { pts[j * 2] = xs[j]; pts[j * 2 + 1] = ys[j]; }
        prims.push(mkPoly(layerIdx, color, pts, closed));
        return;
      }
      var out = [];
      var segs = closed ? n : n - 1;
      for (var s = 0; s < segs; s++) {
        var i0 = s, i1 = (s + 1) % n;
        var x0 = xs[i0], y0 = ys[i0], x1 = xs[i1], y1 = ys[i1], b = bul[i0];
        if (s === 0) out.push(x0, y0);
        if (!b) { out.push(x1, y1); continue; }
        var dx = x1 - x0, dy = y1 - y0, c2 = Math.sqrt(dx * dx + dy * dy);
        if (c2 < 1e-9) { out.push(x1, y1); continue; }
        var theta = 4 * Math.atan(b);
        var mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        var lx = -dy / c2, ly = dx / c2;
        var off = c2 / (2 * Math.tan(theta / 2));
        var ccx = mx - lx * off, ccy = my - ly * off;
        var rr = c2 / (2 * Math.sin(Math.abs(theta) / 2));
        var a0 = Math.atan2(y0 - ccy, x0 - ccx);
        var steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(theta) / (Math.PI / 12))));
        for (var q = 1; q < steps; q++) {
          var aa = a0 + theta * q / steps;
          out.push(ccx + rr * Math.cos(aa), ccy + rr * Math.sin(aa));
        }
        out.push(x1, y1);
      }
      prims.push(mkPoly(layerIdx, color, new Float64Array(out), closed));
    }

    function flattenInsert(e, batch) {
      var B = blocks[e.name];
      if (!B) return;
      var insX = e.x, insY = e.y, sx = e.sx, sy = e.sy, rot = e.rot;
      var cs = Math.cos(rot), sn = Math.sin(rot), bx = B.bx, by = B.by;
      var uniform = Math.abs(Math.abs(sx) - Math.abs(sy)) < 1e-6 && sx > 0 && sy > 0;
      var insertLayerIdx = getLayerIdx(e.layer);
      function tp(x, y) {
        var lx = (x - bx) * sx, ly = (y - by) * sy;
        return [insX + lx * cs - ly * sn, insY + lx * sn + ly * cs];
      }
      for (var i = 0; i < B.entities.length; i++) {
        var be = B.entities[i];
        var li = (be.layer === '0' && e.layer !== '0') ? insertLayerIdx : getLayerIdx(be.layer);
        var col = e.color || be.color || 0;
        // copy to top-level prims
        if (be.t === 'LINE') {
          var a = tp(be.x1, be.y1), b = tp(be.x2, be.y2);
          batch.push(mkLine(li, col, a[0], a[1], b[0], b[1]));
        } else if (be.t === 'POLY') {
          var n = be.xs.length;
          if (!n) continue;
          var hasB = false;
          for (var q = 0; q < n; q++) if (be.bul[q]) { hasB = true; break; }
          if (!hasB) {
            var pts = new Float64Array(n * 2);
            for (var j = 0; j < n; j++) { var p = tp(be.xs[j], be.ys[j]); pts[j * 2] = p[0]; pts[j * 2 + 1] = p[1]; }
            batch.push(mkPoly(li, col, pts, be.closed));
          } else {
            // approximate bulged polyline by sampling locally
            var out = [];
            var segs = be.closed ? n : n - 1;
            for (var s = 0; s < segs; s++) {
              var i0 = s, i1 = (s + 1) % n;
              var x0 = be.xs[i0], y0 = be.ys[i0], x1 = be.xs[i1], y1 = be.ys[i1], bg = be.bul[i0];
              if (s === 0) { var pp = tp(x0, y0); out.push(pp[0], pp[1]); }
              if (!bg) { var pe = tp(x1, y1); out.push(pe[0], pe[1]); continue; }
              var theta = 4 * Math.atan(bg), ddx = x1 - x0, ddy = y1 - y0, c2 = Math.hypot(ddx, ddy);
              var mx = (x0 + x1) / 2, my = (y0 + y1) / 2, off = c2 / (2 * Math.tan(theta / 2));
              var ccx = mx + ddy / c2 * off, ccy = my - ddx / c2 * off, rr = c2 / (2 * Math.sin(Math.abs(theta) / 2));
              var a0 = Math.atan2(y0 - ccy, x0 - ccx), steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(theta) / (Math.PI / 12))));
              for (var w = 1; w < steps; w++) { var aa = a0 + theta * w / steps; var pq = tp(ccx + rr * Math.cos(aa), ccy + rr * Math.sin(aa)); out.push(pq[0], pq[1]); }
              var pe2 = tp(x1, y1); out.push(pe2[0], pe2[1]);
            }
            batch.push(mkPoly(li, col, new Float64Array(out), be.closed));
          }
        } else if (be.t === 'CIRCLE') {
          if (uniform) {
            var c0 = tp(be.cx, be.cy);
            batch.push(mkCircle(li, col, c0[0], c0[1], be.r * sx));
          } else {
            var pts2 = [], NN = 20;
            for (var t2 = 0; t2 < NN; t2++) { var an = t2 / NN * Math.PI * 2; var p2 = tp(be.cx + be.r * Math.cos(an), be.cy + be.r * Math.sin(an)); pts2.push(p2[0], p2[1]); }
            batch.push(mkPoly(li, col, new Float64Array(pts2), true));
          }
        } else if (be.t === 'ARC') {
          if (uniform) {
            var c1 = tp(be.cx, be.cy);
            batch.push(mkArc(li, col, c1[0], c1[1], be.r * sx, be.a0 + rot, be.a1 + rot));
          } else {
            var outA = [], M = 16, sweep = be.a1 - be.a0; if (sweep <= 0) sweep += Math.PI * 2;
            for (var t3 = 0; t3 <= M; t3++) { var an2 = be.a0 + sweep * t3 / M; var p3 = tp(be.cx + be.r * Math.cos(an2), be.cy + be.r * Math.sin(an2)); outA.push(p3[0], p3[1]); }
            batch.push(mkPoly(li, col, new Float64Array(outA), false));
          }
        } else if (be.t === 'POINT') {
          var p4 = tp(be.x, be.y);
          batch.push(mkPoint(li, col, p4[0], p4[1]));
        } else if (be.t === 'TEXT') {
          var p5 = tp(be.x, be.y);
          batch.push('TEXT', mkText(li, col, p5[0], p5[1], be.h * Math.abs(sx), be.text, (be.rot || 0) + rot, be.wf, be.ha, be.va, p5[0], p5[1], be.style));
        }
      }
    }

    /* --- ENTITIES --- */
    function parseEntities() {
      var curPoly = null, skipAttrib = false;
      while (nextPair()) {
        if (gc !== 0) continue;
        var type = gv.trim();
        if (type === 'ENDSEC' || type === 'EOF') {
          if (curPoly) { emitPoly(curPoly.li, curPoly.col, curPoly.xs, curPoly.ys, curPoly.bul, curPoly.closed); curPoly = null; }
          return;
        }
        if (skipAttrib) {
          readRecord();
          if (type === 'SEQEND') skipAttrib = false;
          continue;
        }
        if (curPoly) {
          if (type === 'VERTEX') {
            recN = readRecord();
            var vx = 0, vy = 0, vb = 0;
            for (var v = 0; v < recN; v++) {
              var vc = recCodes[v];
              if (vc === 10) vx = +recVals[v]; else if (vc === 20) vy = +recVals[v]; else if (vc === 42) vb = +recVals[v];
            }
            curPoly.xs.push(vx); curPoly.ys.push(vy); curPoly.bul.push(vb);
            continue;
          }
          if (type === 'SEQEND') {
            readRecord();
            emitPoly(curPoly.li, curPoly.col, curPoly.xs, curPoly.ys, curPoly.bul, curPoly.closed);
            curPoly = null;
            continue;
          }
          emitPoly(curPoly.li, curPoly.col, curPoly.xs, curPoly.ys, curPoly.bul, curPoly.closed);
          curPoly = null;
        }
        entityCount++;
        recN = readRecord();
        var layerName = '0', color = 0;
        for (var ci = 0; ci < recN; ci++) {
          var cc = recCodes[ci];
          if (cc === 8) layerName = recVals[ci]; else if (cc === 62) color = Math.abs(parseInt(recVals[ci], 10)) || 0;
        }
        var li = getLayerIdx(layerName);
        if (layers[li]) layers[li].count = (layers[li].count || 0) + 1;
        if (type === 'POLYLINE') {
          var pflags = 0;
          for (var pj = 0; pj < recN; pj++) if (recCodes[pj] === 70) pflags = parseInt(recVals[pj], 10) || 0;
          curPoly = { li: li, col: color, closed: !!(pflags & 1), xs: [], ys: [], bul: [] };
          continue;
        }
        if (type === 'LINE' || type === 'LWPOLYLINE' || type === 'CIRCLE' || type === 'ARC' || type === 'POINT' || type === 'TEXT' || type === 'MTEXT' || type === 'ELLIPSE') {
          var batch = [];
          readEntityInto(type, batch);
          for (var bi = 0; bi < batch.length; bi++) {
            var e = batch[bi];
            if (e.t === 'LINE') prims.push(mkLine(li, e.color, e.x1, e.y1, e.x2, e.y2));
            else if (e.t === 'POLY') emitPoly(li, e.color, e.xs, e.ys, e.bul, e.closed);
            else if (e.t === 'CIRCLE') prims.push(mkCircle(li, e.color, e.cx, e.cy, e.r));
            else if (e.t === 'ARC') prims.push(mkArc(li, e.color, e.cx, e.cy, e.r, e.a0, e.a1));
            else if (e.t === 'POINT') prims.push(mkPoint(li, e.color, e.x, e.y));
            else if (e.t === 'TEXT') texts.push(mkText(li, e.color, e.x, e.y, e.h, e.text, e.rot, e.wf, e.ha, e.va, e.ax, e.ay, e.style));
          }
        } else if (type === 'INSERT') {
          var bs = [];
          readEntityInto(type, bs);
          if (bs.length) {
            var ins = bs[0];
            inserts.push({ name: ins.name, x: ins.x, y: ins.y, layer: layerName, layerIdx: li, rotation: ins.rot * 180 / Math.PI, sx: ins.sx, sy: ins.sy });
            if (ins.attribs === 1) skipAttrib = true;
            if (blocks[ins.name]) {
              var fb = [];
              flattenInsert(ins, fb);
              for (var fi = 0; fi < fb.length; fi++) {
                if (fb[fi] === 'TEXT') { texts.push(fb[fi + 1]); fi++; }
                else prims.push(fb[fi]);
              }
            }
          }
        }
      }
    }

    // ---- section walking ----
    while (nextPair()) {
      if (gc === 0 && gv === 'SECTION') {
        if (!nextPair()) break;
        var sec = gv.trim();
        if (sec === 'HEADER') parseHeader();
        else if (sec === 'TABLES') parseTables();
        else if (sec === 'BLOCKS') parseBlocks();
        else if (sec === 'ENTITIES') parseEntities();
        else { while (nextPair()) { if (gc === 0 && gv === 'ENDSEC') break; } }
      } else if (gc === 0 && gv === 'EOF') break;
    }

    // compute overall bbox
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    function acc(b) {
      if (b.minx < minx) minx = b.minx; if (b.miny < miny) miny = b.miny;
      if (b.maxx > maxx) maxx = b.maxx; if (b.maxy > maxy) maxy = b.maxy;
    }
    for (var pi = 0; pi < prims.length; pi++) acc(prims[pi]);
    for (var ti = 0; ti < texts.length; ti++) acc(texts[ti]);
    if (!isFinite(minx)) {
      if (header.extmin && header.extmax) { minx = header.extmin[0]; miny = header.extmin[1]; maxx = header.extmax[0]; maxy = header.extmax[1]; }
      else { minx = 0; miny = 0; maxx = 100; maxy = 100; }
    }
    var parseMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return {
      encoding: dec.encoding, acadVer: header.acadVer, codepage: header.codepage,
      acadVerNum: parseInt((header.acadVer || 'AC1009').slice(2), 10) || 1009,
      header: header, layers: layers, layerIndex: layerIndex, styles: styles,
      blocks: blocks, prims: prims, texts: texts, inserts: inserts, meta: meta,
      bbox: { minx: minx, miny: miny, maxx: maxx, maxy: maxy },
      entityCount: entityCount, parseMs: parseMs,
      byteLength: bytes.length
    };
  }

  /* ---------- HT_맨홀제원 legacy record parser ---------- */
  function parseHTRecord(raw) {
    var parts = String(raw || '').split('/');
    var g = { raw: raw, material: '', lidSize: '', innerRaw: '', innerType: '', innerLabel: '', ladder: '', invert: '', fall: '', depth: '', photoNo: '', abnormal: [], status: 'done', blockReason: '', legacyFields: parts.length };
    if (parts[0] && parts[0] !== '-') {
      var m = /^([가-힣]+)\s*(.*)$/.exec(parts[0]);
      if (m) { g.material = m[1]; g.lidSize = (m[2] || '').trim(); }
      else { g.material = parts[0].trim(); g.lidSize = ''; }
    }
    if (parts[1] && parts[1] !== '-') {
      g.innerRaw = parts[1].trim();
      if (/^특\d호/.test(g.innerRaw)) { g.innerType = '사각'; g.innerLabel = g.innerRaw.match(/^특\d호/)[0]; }
      else if (/^\d호/.test(g.innerRaw)) { g.innerType = '원형'; g.innerLabel = g.innerRaw; }
      else { g.innerType = '기타'; g.innerLabel = g.innerRaw; }
    }
    if (parts[2] && parts[2] !== '-') g.ladder = parts[2].trim();
    if (parts[3] && parts[3] !== '-') g.invert = parts[3].trim();
    if (parts[4] && parts[4] !== '-') g.depth = parts[4].trim();
    if (parts[5] && parts[5] !== '-') g.photoNo = parts[5].trim();
    if (parts[6]) g.abnormal = parts[6].split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
    var ab = g.abnormal;
    var blockTok = null;
    for (var i = 0; i < ab.length; i++) if (ab[i].indexOf('개폐불가') === 0) blockTok = ab[i];
    if (blockTok) { g.status = 'blocked'; g.blockReason = blockTok; }
    else if (ab.indexOf('맨홀확인불가') >= 0 || ab.indexOf('매몰') >= 0 || (parts[0] === '-' && parts[1] === '-' && parts[4] === '-')) { g.status = 'unconfirmed'; g.blockReason = ab.indexOf('매몰') >= 0 ? '매몰' : '맨홀확인불가'; }
    else g.status = 'done';
    return g;
  }

  var DUMMY_NO = '2147483647';

  /* Extract manhole base list from parsed model */
  function buildManholeBase(model) {
    var noIdx = model.layerIndex['맨홀NO'];
    var htIdx = model.layerIndex['HT_맨홀제원'];
    var nos = [], hts = [], syms = [];
    var T = model.texts;
    for (var i = 0; i < T.length; i++) {
      var t = T[i];
      if (t.l === noIdx) nos.push({ text: t.text.trim(), x: t.ax !== undefined && (t.ha || t.va) ? t.ax : t.x, y: t.ay !== undefined && (t.ha || t.va) ? t.ay : t.y, ti: i });
      else if (t.l === htIdx) hts.push(t);
    }
    var I = model.inserts;
    for (var j = 0; j < I.length; j++) if (I[j].name === 'RSB601' || I[j].name === 'SSB601') syms.push(I[j]);

    var manholes = [];
    for (var k = 0; k < nos.length; k++) {
      var ne = nos[k];
      var best = null, bestD = 1e9;
      for (var s = 0; s < syms.length; s++) {
        var sy = syms[s];
        var dd = (sy.x - ne.x) * (sy.x - ne.x) + (sy.y - ne.y) * (sy.y - ne.y);
        if (dd < bestD) { bestD = dd; best = sy; }
      }
      var symX = null, symY = null, symName = '';
      if (best && bestD <= 64) { symX = best.x; symY = best.y; symName = best.name; }
      manholes.push({
        idx: k, no: ne.text, dummy: ne.text === DUMMY_NO || ne.text === '' || ne.text === '-',
        x: symX !== null ? symX : ne.x, y: symY !== null ? symY : ne.y,
        noX: ne.x, noY: ne.y, symName: symName, gis: null
      });
    }
    // match HT records
    var matched = 0;
    for (var h = 0; h < hts.length; h++) {
      var hx = hts[h].x, hy = hts[h].y, bi = -1, bd = 1e9;
      for (var m = 0; m < manholes.length; m++) {
        var dm = (manholes[m].x - hx) * (manholes[m].x - hx) + (manholes[m].y - hy) * (manholes[m].y - hy);
        if (dm < bd) { bd = dm; bi = m; }
      }
      if (bi >= 0 && bd <= 25) {
        var rec = parseHTRecord(hts[h].text);
        if (!manholes[bi].gis) { manholes[bi].gis = rec; matched++; }
      }
    }
    return { manholes: manholes, htCount: hts.length, htMatched: matched, symCount: syms.length };
  }

  /* ---------- DXF export (byte-preserving append) ---------- */
  function fmtN(n) {
    if (!isFinite(n)) return '0.0';
    var r = Math.round(n * 1e6) / 1e6;
    return String(r);
  }
  function buildDXFExport(bytes, model, records, opts) {
    opts = opts || {};
    var nl = '\r\n';
    var modern = (model.acadVerNum || 1009) >= 1015;
    var bin = bytesToLatin1(bytes);
    // insertion point: before the "  0" line preceding ENTITIES section ENDSEC
    var iEnt = -1, search = 0;
    while (true) {
      var q = bin.indexOf('ENTITIES', search);
      if (q < 0) break;
      var prev = bin.charAt(q - 1), next = bin.charAt(q + 8);
      if ((prev === '\n' || prev === '\r') && (next === '\r' || next === '\n')) { iEnt = q; break; }
      search = q + 8;
    }
    if (iEnt < 0) throw new Error('ENTITIES section not found');
    var iEnd = bin.indexOf('ENDSEC', iEnt);
    if (iEnd < 0) throw new Error('ENTITIES ENDSEC not found');
    var entPos = bin.lastIndexOf('\n', iEnd - 2) + 1;

    var handseed = parseInt(model.header.handseed || '', 16);
    if (!isFinite(handseed) || handseed <= 0) handseed = 0x2000000;
    // find the highest existing handle in the file so new handles never collide
    var maxH = 0, reH = /\n *5\r?\n([0-9A-Fa-f]{1,16})\r?(?=\n)/g, mh;
    while ((mh = reH.exec(bin)) !== null) { var hv = parseInt(mh[1], 16); if (isFinite(hv) && hv > maxH) maxH = hv; }
    // Some drawing files contain entities without handles (e.g. SEQEND); CAD readers
    // auto-assign handles upward from $HANDSEED, so keep a generous gap above it.
    var nextHandle = Math.max(handseed, maxH + 1) + 0x100000;
    function allocHandle() { return (nextHandle++).toString(16).toUpperCase(); }

    var owner = model.meta.modelOwner || '1F';
    var style = opts.textStyle || (model.styles.some(function (s) { return s.name === 'GHS'; }) ? 'GHS' : 'Standard');
    var out = '';

    // Layer records for new layers
    var existingLayerNames = {};
    model.layers.forEach(function (L) { existingLayerNames[L.name] = true; });
    var newLayers = [];
    records.forEach(function (r) { if (!existingLayerNames[r.layer] && newLayers.indexOf(r.layer) < 0) newLayers.push(r.layer); });
    var layerOut = '';
    if (newLayers.length) {
      var layerOwner = model.meta.layerTableOwner || '2';
      var plotStyle = model.meta.plotStyle || 'F';
      var lw = model.meta.layerLineweight || '-3';
      var lt = model.meta.layerLinetype || 'Continuous';
      newLayers.forEach(function (ln) {
        var lc = opts.layerColor || 84;
        if (modern) {
          layerOut += '  0' + nl + 'LAYER' + nl + '  5' + nl + allocHandle() + nl + '330' + nl + layerOwner + nl +
            '100' + nl + 'AcDbSymbolTableRecord' + nl + '100' + nl + 'AcDbLayerTableRecord' + nl +
            '  2' + nl + ln + nl + ' 70' + nl + '     0' + nl + ' 62' + nl + '    ' + lc + nl +
            '  6' + nl + lt + nl + '370' + nl + '    ' + lw + nl + '390' + nl + plotStyle + nl;
        } else {
          layerOut += '  0' + nl + 'LAYER' + nl + '  2' + nl + ln + nl + ' 70' + nl + '0' + nl + ' 62' + nl + lc + nl + '  6' + nl + lt + nl;
        }
      });
    }

    // TEXT records
    var textOut = '';
    records.forEach(function (r) {
      var wf = r.wf || 1;
      if (modern) {
        textOut += '  0' + nl + 'TEXT' + nl + '  5' + nl + allocHandle() + nl + '330' + nl + owner + nl +
          '100' + nl + 'AcDbEntity' + nl + '  8' + nl + r.layer + nl +
          (r.color ? ' 62' + nl + '    ' + r.color + nl : '') +
          '100' + nl + 'AcDbText' + nl +
          ' 10' + nl + fmtN(r.x) + nl + ' 20' + nl + fmtN(r.y) + nl + ' 30' + nl + '0.0' + nl +
          ' 40' + nl + fmtN(r.height) + nl + '  1' + nl + r.text + nl +
          ' 50' + nl + fmtN(r.rot || 0) + nl +
          (wf !== 1 ? ' 41' + nl + fmtN(wf) + nl : '') +
          '  7' + nl + (r.style || style) + nl +
          '100' + nl + 'AcDbText' + nl;
      } else {
        textOut += '  0' + nl + 'TEXT' + nl + '  8' + nl + r.layer + nl +
          (r.color ? ' 62' + nl + r.color + nl : '') +
          ' 10' + nl + fmtN(r.x) + nl + ' 20' + nl + fmtN(r.y) + nl + ' 30' + nl + '0.0' + nl +
          ' 40' + nl + fmtN(r.height) + nl + '  1' + nl + r.text + nl +
          ' 50' + nl + fmtN(r.rot || 0) + nl + '  7' + nl + (r.style || style) + nl;
      }
    });

    // layer insertion point: before the "  0" line preceding LAYER table ENDTAB
    var layerPos = -1;
    if (layerOut) {
      var iTables = bin.indexOf('\nTABLES');
      if (iTables < 0) iTables = bin.indexOf('TABLES');
      var lp = bin.indexOf('\nLAYER', iTables);
      while (lp >= 0 && !/[\r\n]/.test(bin.charAt(lp + 6))) lp = bin.indexOf('\nLAYER', lp + 6);
      if (lp >= 0) {
        var eTab = bin.indexOf('ENDTAB', lp);
        if (eTab >= 0) layerPos = bin.lastIndexOf('\n', eTab - 2) + 1;
      }
      if (layerPos < 0) { layerOut = ''; }
    }

    var enc = model.encoding;
    var layerBytes = layerOut ? encodeText(layerOut, enc) : null;
    var textBytes = encodeText(textOut, enc);
    var parts = [], pos = 0, total = bytes.length + textBytes.length + (layerBytes ? layerBytes.length : 0);
    var inserts = [];
    if (layerBytes && layerPos >= 0) inserts.push({ pos: layerPos, data: layerBytes });
    inserts.push({ pos: entPos, data: textBytes });
    inserts.sort(function (a, b) { return a.pos - b.pos; });
    var result = new Uint8Array(total), rp = 0;
    inserts.forEach(function (ins) {
      if (ins.pos > pos) { result.set(bytes.subarray(pos, ins.pos), rp); rp += ins.pos - pos; }
      result.set(ins.data, rp); rp += ins.data.length;
      pos = ins.pos;
    });
    if (pos < bytes.length) { result.set(bytes.subarray(pos), rp); rp += bytes.length - pos; }
    return { bytes: result.subarray(0, rp), textCount: records.length, layerCount: newLayers.length };
  }

  global.DXFIO = {
    ACI: ACI, decodeBytes: decodeBytes, encodeText: encodeText, encodeCP949: encodeCP949,
    parse: parse, parseHTRecord: parseHTRecord, buildManholeBase: buildManholeBase,
    buildDXFExport: buildDXFExport, textWidth: textWidth, DUMMY_NO: DUMMY_NO, cleanText: cleanText
  };
})(window);
