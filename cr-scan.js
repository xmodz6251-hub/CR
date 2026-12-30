// ==UserScript==
// @name         CR Candle Scan
// @namespace    local.zenith
// @version      1.0
// @description  Reads the chart canvas, grades the setup, shows the next-candle UP/DOWN box. Optional DEMO-only tap. No network calls.
// @match        *://*.qxbroker.com/*
// @match        *://*.quotex.io/*
// @match        *://*.quotex.com/*
// @match        *://*.market-qx.pro/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
/*
  Zenith Candle Scan
  - Reads candles from the chart canvas (so nothing on top of the chart can hide them).
  - Gives UP or DOWN with a grade A/B/C. The grade is how strongly the rules agree. It is NOT a win chance.
  - Taps Buy/Sell ONLY when the page clearly shows a DEMO account and AUTO is on. It never taps on LIVE or when unsure.
  - No network calls, nothing is sent anywhere. Only localStorage keeps your WIN/LOSS count.
  - No profit is guaranteed. Test 100+ signals on DEMO first.
  If your Quotex address is different, add another  // @match  line for it above.
*/
(function () {
  'use strict';
  if (window.top !== window.self || window.__zenithScan) return;
  window.__zenithScan = true;

  /* ------------------------------------------------------------ settings */
  var SCAN_MS = 7000;            // 1% -> 100%
  var AUTO_AT = 52;              // AUTO starts a scan at this second of each minute (ends at :59)
  var LS = 'zenith_scan_v1';
  var save = { w: 0, l: 0, grade: 2, x: null, y: null };
  try { Object.assign(save, JSON.parse(localStorage.getItem(LS) || '{}')); } catch (e) {}
  function persist() { try { localStorage.setItem(LS, JSON.stringify(save)); } catch (e) {} }

  /* ------------------------------------------------------------ chart reader */
  function isGreen(r, g, b) { return g > 130 && g > r + 60 && g > b + 25; }
  function isRed(r, g, b) { return r > 190 && r > g + 90 && r > b + 80; }

  function findCanvas() {
    var list = Array.prototype.slice.call(document.querySelectorAll('canvas'))
      .filter(function (c) { return c.width > 300 && c.height > 200 && c.offsetParent !== null; })
      .sort(function (a, b) { return b.width * b.height - a.width * a.height; });
    for (var i = 0; i < list.length; i++) {
      try {
        var ctx = list[i].getContext('2d');
        if (!ctx) continue;
        ctx.getImageData(0, 0, 1, 1);
        return { cv: list[i], ctx: ctx };
      } catch (e) { /* tainted or webgl: try the next canvas */ }
    }
    return null;
  }

  function median(a) {
    if (!a.length) return 0;
    var s = a.slice().sort(function (x, y) { return x - y; });
    return s[s.length >> 1];
  }

  /** Returns {candles:[{x0,x1,cx,w,color,top,bot,wTop,wBot}], W, H, cv} or an error string. */
  function readChart() {
    var f = findCanvas();
    if (!f) return 'no-canvas';
    var cv = f.cv, W = cv.width, H = cv.height;
    var xMax = Math.floor(W * 0.88), yMin = Math.floor(H * 0.06), yMax = Math.floor(H * 0.94);
    var data;
    try { data = f.ctx.getImageData(0, 0, W, H).data; } catch (e) { return 'no-canvas'; }
    var gCnt = new Int32Array(xMax), rCnt = new Int32Array(xMax);
    var gTop = new Int32Array(xMax).fill(1e9), gBot = new Int32Array(xMax).fill(-1);
    var rTop = new Int32Array(xMax).fill(1e9), rBot = new Int32Array(xMax).fill(-1);
    for (var y = yMin; y < yMax; y++) {
      var row = y * W * 4;
      for (var x = 0; x < xMax; x++) {
        var i = row + x * 4;
        var r = data[i], g = data[i + 1], b = data[i + 2];
        if (isGreen(r, g, b)) { gCnt[x]++; if (y < gTop[x]) gTop[x] = y; gBot[x] = y; }
        else if (isRed(r, g, b)) { rCnt[x]++; if (y < rTop[x]) rTop[x] = y; rBot[x] = y; }
      }
    }
    // group neighbouring columns of one colour into candles
    var runs = [], cur = null;
    for (var x2 = 0; x2 < xMax; x2++) {
      var gc = gCnt[x2], rc = rCnt[x2];
      var col = gc >= 3 && gc >= rc ? 'g' : (rc >= 3 ? 'r' : null);
      if (col && cur && cur.color === col && x2 - cur.x1 <= 1) { cur.x1 = x2; }
      else {
        if (cur) runs.push(cur);
        cur = col ? { color: col, x0: x2, x1: x2 } : null;
      }
    }
    if (cur) runs.push(cur);

    var candles = [];
    runs.forEach(function (rn) {
      var cnt = rn.color === 'g' ? gCnt : rCnt, tp = rn.color === 'g' ? gTop : rTop, bt = rn.color === 'g' ? gBot : rBot;
      var mx = 0, x;
      for (x = rn.x0; x <= rn.x1; x++) mx = Math.max(mx, cnt[x]);
      if (mx < 4) return;
      var bx0 = rn.x0, bx1 = rn.x1;   // the run width is the body width (wick is inside it)
      var bw = bx1 - bx0 + 1;
      if (bw < 2) return;
      // body rows: rows where most of the body columns are coloured
      var bodyTop = 1e9, bodyBot = -1, wTop = 1e9, wBot = -1, yy;
      for (x = rn.x0; x <= rn.x1; x++) { if (tp[x] < wTop) wTop = tp[x]; if (bt[x] > wBot) wBot = bt[x]; }
      var need = Math.max(2, Math.round(bw * 0.6));
      for (yy = wTop; yy <= wBot; yy++) {
        var c = 0, ri = yy * W * 4;
        for (x = bx0; x <= bx1; x++) {
          var k = ri + x * 4, rr = data[k], gg = data[k + 1], bb = data[k + 2];
          if (rn.color === 'g' ? isGreen(rr, gg, bb) : isRed(rr, gg, bb)) c++;
        }
        if (c >= need) { if (yy < bodyTop) bodyTop = yy; if (yy > bodyBot) bodyBot = yy; }
      }
      if (bodyBot < 0) return;
      candles.push({ color: rn.color, x0: bx0, x1: bx1, cx: (bx0 + bx1) / 2, w: bw, top: bodyTop, bot: bodyBot, wTop: wTop, wBot: wBot });
    });
    if (candles.length < 5) return 'few';
    // drop shapes that are not candles (price tags, trade pills): the width must match the others
    var mw = median(candles.map(function (c) { return c.w; }));
    candles = candles.filter(function (c) { return c.w >= mw * 0.5 && c.w <= mw * 1.8; });
    candles.sort(function (a, b) { return a.cx - b.cx; });
    if (candles.length < 5) return 'few';
    return { candles: candles, W: W, H: H, cv: cv };
  }

  /* ------------------------------------------------------------ decision */
  function decide(ch) {
    var cs = ch.candles, n = cs.length;
    var closed = cs.slice(0, n - 1), run = cs[n - 1];
    var last = closed.slice(-12);
    var votes = [];                       // {name, v}  v>0 = UP
    function sgn(c) { return c.color === 'g' ? 1 : -1; }
    function body(c) { return Math.max(1, c.bot - c.top); }
    var avgBody = median(last.map(body)) || 1;

    // 1 momentum of the last three closed candles
    var m = 0; last.slice(-3).forEach(function (c) { m += sgn(c); });
    votes.push({ n: 'momentum', v: m / 3 * 1.0 });
    // 2 streak exhaustion
    var streak = 0, sd = sgn(last[last.length - 1]);
    for (var i = last.length - 1; i >= 0 && sgn(last[i]) === sd; i--) streak++;
    if (streak >= 4) votes.push({ n: 'streak', v: -sd * 1.4 });
    // 3 engulfing
    var a = last[last.length - 2], b = last[last.length - 1];
    if (a && b && sgn(a) !== sgn(b) && body(b) > body(a) * 1.15) votes.push({ n: 'engulf', v: sgn(b) * 1.3 });
    // 4 doji after a streak
    if (b && body(b) < avgBody * 0.3 && streak >= 2) votes.push({ n: 'doji', v: -sd * 0.8 });
    // 5 slope of the closes (lower y = higher price)
    var closes = last.slice(-8).map(function (c) { return c.color === 'g' ? c.top : c.bot; });
    var k = closes.length, sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (var j = 0; j < k; j++) { sx += j; sy += closes[j]; sxy += j * closes[j]; sxx += j * j; }
    var slope = (k * sxy - sx * sy) / Math.max(1, (k * sxx - sx * sx));      // pixels per candle, negative = rising
    var slopeNorm = -slope / avgBody;
    votes.push({ n: 'slope', v: Math.max(-1.2, Math.min(1.2, slopeNorm)) });
    // 6 position in the range (support / resistance)
    var hi = Math.min.apply(null, closed.map(function (c) { return c.wTop; }));
    var lo = Math.max.apply(null, closed.map(function (c) { return c.wBot; }));
    var cl = b.color === 'g' ? b.top : b.bot;
    var pos = (lo - cl) / Math.max(1, lo - hi);                               // 0 = bottom, 1 = top
    if (pos > 0.85) votes.push({ n: 'resistance', v: -1.0 });
    else if (pos < 0.15) votes.push({ n: 'support', v: 1.0 });
    // 7 alternating colours
    var alt = last.length >= 4 && last.slice(-4).every(function (c, ix, arr) { return ix === 0 || sgn(c) !== sgn(arr[ix - 1]); });
    if (alt) votes.push({ n: 'alternate', v: -sgn(b) * 0.8 });
    // 8 the candle that is forming now (weak)
    votes.push({ n: 'running', v: sgn(run) * 0.4 });
    // 9 three soldiers / crows
    var l3 = last.slice(-3);
    if (l3.length === 3 && l3.every(function (c) { return sgn(c) === sgn(l3[0]); }) && l3.every(function (c) { return body(c) > avgBody * 0.8; }))
      votes.push({ n: 'three', v: sgn(l3[0]) * 0.7 });

    var sum = 0, pos2 = 0, neg2 = 0, tot = 0;
    votes.forEach(function (x) { sum += x.v; tot += Math.abs(x.v); if (x.v > 0) pos2 += x.v; else neg2 -= x.v; });
    var dir = sum >= 0 ? 1 : -1;
    var agree = tot ? Math.max(pos2, neg2) / tot : 0.5;                       // 0.5 .. 1
    var pct = Math.max(10, Math.min(90, Math.round(Math.abs(sum) / Math.max(1, votes.length) * 120 + agree * 30)));
    var grade = (pct >= 60 && agree >= 0.75) ? 1 : ((pct >= 40 && agree >= 0.6) ? 2 : 3);
    // geometry for the ghost candle
    var pitch = median(cs.slice(1).map(function (c, ix) { return c.cx - cs[ix].cx; })) || (median(cs.map(function (c) { return c.w; })) * 1.8);
    var mw = median(cs.map(function (c) { return c.w; }));
    var mb = Math.max(median(last.map(body)), mw * 1.2);
    var openY = run.color === 'g' ? run.top : run.bot;                         // the running candle's close
    return {
      dir: dir, pct: pct, grade: grade, agree: agree, votes: votes, n: n,
      cx: run.cx + pitch, w: mw, h: mb, openY: openY, pitch: pitch,
      hi: hi, lo: lo, ohlc: { o: (lo - (run.color === 'g' ? run.bot : run.top)) / Math.max(1, lo - hi),
                             h: (lo - run.wTop) / Math.max(1, lo - hi), l: (lo - run.wBot) / Math.max(1, lo - hi),
                             c: (lo - openY) / Math.max(1, lo - hi) }
    };
  }

  /* ------------------------------------------------------------ account check + tap */
  function visible(el) {
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== 'hidden';
  }
  function accountState() {
    var demo = false, live = false;
    var els = document.querySelectorAll('div,span,a,button,p,li,b,strong');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.children.length > 2) continue;
      var t = (el.textContent || '').trim().toLowerCase();
      if (!t || t.length > 24) continue;
      if (!visible(el)) continue;
      if (t === 'live' || t === 'real' || t.indexOf('live ') === 0 || t.indexOf('real ') === 0 || t === 'live account' || t === 'real account') live = true;
      if (t === 'demo' || t === 'demo account' || t.indexOf('demo ') === 0) demo = true;
    }
    return demo && !live ? 'demo' : (live ? 'live' : 'unknown');
  }
  function findTradeButton(up) {
    var words = up ? ['buy', 'up', 'higher', 'call'] : ['sell', 'down', 'lower', 'put'];
    var els = document.querySelectorAll('button,[role="button"],div,a');
    var best = null, bestY = -1;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.children.length > 3) continue;
      var t = (el.textContent || '').trim().toLowerCase();
      if (words.indexOf(t) < 0) continue;
      if (!visible(el)) continue;
      var r = el.getBoundingClientRect();
      if (r.top < innerHeight * 0.45) continue;                // trade buttons sit in the lower part
      if (r.top > bestY) { best = el; bestY = r.top; }
    }
    if (!best) return null;
    return best.closest('button,[role="button"]') || best;
  }
  function tap(el) {
    var r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (type) {
      var Ev = type.indexOf('pointer') === 0 ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 }));
    });
  }

  /* ------------------------------------------------------------ UI */
  var host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  var root = host.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<style>' +
    ':host{all:initial}*{box-sizing:border-box;font-family:ui-monospace,Menlo,Consolas,monospace}' +
    '.logo{position:fixed;width:64px;height:64px;pointer-events:auto;touch-action:none;cursor:pointer;filter:drop-shadow(0 0 8px #19ff7a88);user-select:none}' +
    '.logo svg{width:100%;height:100%;overflow:visible}' +
    '.arcs{transform-origin:50% 50%;animation:spin 6s linear infinite}.hexr{transform-origin:50% 50%;animation:spin 9s linear infinite reverse}' +
    '.halo{transform-origin:50% 50%;animation:halo 2s ease-out infinite}@keyframes halo{0%{transform:scale(1);opacity:.9}100%{transform:scale(1.35);opacity:0}}.br{animation:pulse 1.6s ease-in-out infinite}.logo.auto .arcs{animation-duration:2.2s}.logo.busy .arcs{animation-duration:.8s}' +
    '@keyframes spin{to{transform:rotate(360deg)}}@keyframes pulse{50%{transform:translateY(0);opacity:.35}}' +
    '.panel{position:fixed;overflow:visible;left:50%;top:50%;width:min(92vw,360px);max-height:92vh;transform:translate(-50%,-50%) scale(.96);opacity:0;pointer-events:none;' +
    'background:linear-gradient(#06130c,#030a06);border:1px solid #1cff7e66;border-radius:16px;padding:12px;color:#c8ffe0;transition:.25s;' +
    'box-shadow:0 0 0 1px #0a2a18,0 0 34px #19ff7acc,0 0 110px #19ff7a88}' +
    '.panel.on{opacity:1;transform:translate(-50%,-50%) scale(1);pointer-events:auto}' +
    '.badge2{position:absolute;right:-16px;top:-20px;width:46px;height:46px;border-radius:50%;filter:drop-shadow(0 0 10px #19ff7a);animation:pulse2 2s ease-in-out infinite}.badge2 svg{width:100%;height:100%}@keyframes pulse2{50%{transform:scale(1.08)}}' +
    '.mini{width:34px;height:34px;flex:none}.mini svg{width:100%;height:100%}.lk{position:absolute;right:14px;top:56px;font-size:8px;letter-spacing:.12em;color:#8fe9b6;display:flex;align-items:center;gap:4px}.lk span{width:7px;height:7px;border-radius:50%;background:#19ff7a;box-shadow:0 0 8px #19ff7a}' +
    '.sl{font-size:8px;letter-spacing:.14em;color:#8fe9b6;margin-bottom:5px}.buf{font-size:8px;color:#4f8f6c;margin-top:4px;text-align:right}' +
    '.hd{display:flex;align-items:center;gap:8px}.hd .t{flex:1}.hd b{display:block;font-size:14px;letter-spacing:.12em;color:#e8fff2;text-shadow:0 0 8px #19ff7a}' +
    '.hd small{display:block;font-size:9px;color:#6fbf8e;letter-spacing:.08em}' +
    '.ring{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font-size:10px;color:#e8fff2;background:conic-gradient(#19ff7a var(--p,0%),#0d2a1b 0)}' +
    '.ring i{width:28px;height:28px;border-radius:50%;background:#030a06;display:grid;place-items:center;font-style:normal}' +
    '.stream{margin-top:10px;border:1px solid #14502f;border-radius:10px;padding:8px;background:#04100a}' +
    '.stream .row{display:flex;gap:10px;align-items:stretch}' +
    '.cbox{width:44px;height:64px;border:1px solid #1cff7e88;border-radius:6px;position:relative;flex:none;background:#020905}' +
    '.cbox .c{position:absolute;left:50%;width:12px;transform:translateX(-50%);border-radius:2px;transition:background .12s}' +
    '.cbox .w{position:absolute;left:50%;width:2px;transform:translateX(-50%)}' +
    '.bars{flex:1;display:flex;align-items:flex-end;gap:2px;height:64px}.bars i{flex:1;background:#19ff7a;opacity:.85;min-height:3px;border-radius:1px}' +
    '.ohlc{width:84px;font-size:8px;color:#6fbf8e;line-height:1.5}.ohlc div{display:flex;justify-content:space-between;border-bottom:1px solid #14502f;padding:1px 0}.ohlc b{color:#c8ffe0}' +
    '.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:8px}' +
    '.tile{border:1px solid #14502f;border-radius:8px;padding:5px 6px;text-align:center;background:#04100a}' +
    '.tile b{display:block;font-size:13px;color:#e8fff2;text-shadow:0 0 6px #19ff7a}.tile span{font-size:8px;color:#6fbf8e;letter-spacing:.1em}' +
    '.log{margin-top:8px;height:92px;overflow:hidden;border:1px solid #14502f;border-radius:8px;padding:6px;font-size:9px;line-height:1.5;color:#2dd37c;background:#030b07}' +
    '.steps{margin-top:8px;font-size:11px;line-height:1.75}.steps div{color:#1d3d2b;transition:color .3s}' +
    '.steps div.now{color:#fff;font-weight:700;text-shadow:0 0 6px #fff}.steps div.done{color:#8fe9b6}.steps div.done:before{content:"\\2713  ";color:#19ff7a}' +
    '.steps div.now:before{content:"\\25CF  ";color:#19ff7a}.steps div:not(.done):not(.now):before{content:"\\25CB  "}' +
    '.pb{height:4px;border-radius:2px;background:#0d2a1b;margin-top:6px;overflow:hidden}.pb i{display:block;height:100%;width:0;background:linear-gradient(90deg,#19ff7a,#e8fff2)}' +
    '.btns{display:flex;gap:6px;margin-top:10px}.btns button{flex:1;height:34px;border-radius:9px;border:1px solid #1cff7e88;background:#072514;color:#e8fff2;font-size:11px;letter-spacing:.06em}' +
    '.btns button.on{background:#0f7a43;box-shadow:0 0 12px #19ff7a88}' +
    '.foot{margin-top:8px;font-size:9px;color:#5f9c79;text-align:center}.st{margin-top:6px;font-size:11px;text-align:center;color:#e8fff2;min-height:16px}' +
    '.ghost{position:fixed;border:2px dashed;border-radius:2px;pointer-events:none;display:none}' +
    '.next{position:fixed;width:98px;padding:8px 8px 9px;border-radius:16px;background:linear-gradient(#071a10,#030c07);border:1.5px solid #19ff7a;pointer-events:none;display:none;text-align:center;box-shadow:0 0 22px #19ff7acc,0 0 60px #19ff7a66,inset 0 0 12px #19ff7a33}' +
    '.next small{display:block;font-size:10px;font-weight:700;letter-spacing:.16em;color:#e8fff2;text-shadow:0 0 6px #19ff7a}.next small s{display:inline-block;width:6px;height:6px;border-radius:50%;background:#19ff7a;margin-right:5px;vertical-align:middle;box-shadow:0 0 6px #19ff7a}.next small.s2{font-size:7px;color:#8fe9b6;font-weight:400;margin-top:1px}' +
    '.next .cv{height:78px;position:relative;margin:7px 4px 6px;border-radius:6px}.next .cv b{position:absolute;width:11px;height:11px;border:2px solid #8fe9b6}' +
    '.next .k1{left:0;top:0;border-right:0!important;border-bottom:0!important}.next .k2{right:0;top:0;border-left:0!important;border-bottom:0!important}.next .k3{left:0;bottom:0;border-right:0!important;border-top:0!important}.next .k4{right:0;bottom:0;border-left:0!important;border-top:0!important}' +
    '.next .cv i{position:absolute;left:50%;width:16px;transform:translateX(-50%);border:2px solid;border-radius:2px;background:transparent}.next .cv u{position:absolute;left:50%;width:2px;transform:translateX(-50%)}' +
    '.next .dr{font-size:10px;font-weight:700;letter-spacing:.1em;margin-bottom:5px}' +
    '.next em{font-style:normal;display:block;font-size:9px;font-weight:700;border-radius:9px;padding:3px 0;background:linear-gradient(#1fbf6a,#0f7a43);color:#06210f;letter-spacing:.18em;box-shadow:0 0 10px #19ff7a88}' +
    '</style>' +
    '<div class="ghost"></div>' +
    '<div class="next"><small><s></s>NEXT</small><small class="s2">SIGNAL</small><div class="cv"><b class="k1"></b><b class="k2"></b><b class="k3"></b><b class="k4"></b><u></u><i></i></div><div class="dr" id="nd">—</div><em>LOCKED</em></div>' +
    '<div class="panel">' +
    '<div class="hd"><div class="mini"><svg viewBox="0 0 64 64"><polygon points="32,4 56,18 56,46 32,60 8,46 8,18" fill="#063d22" stroke="#7dffb5" stroke-width="3"/><text x="32" y="39" text-anchor="middle" font-family="Arial Black,Impact,sans-serif" font-weight="900" font-style="italic" font-size="20" fill="#fff">CR</text></svg></div>' +
    '<div class="t"><b>CR CANDLE SCAN</b><small id="sub">CHART READER · 1M</small><small>SESSION <span id="sid">----</span> · NODE 0x1</small></div><div class="ring" id="ring"><i id="pc">0%</i></div></div>' +
    '<div class="lk"><span></span>READING</div>' +
    '<div class="stream"><div class="sl">CHART STREAM</div><div class="row"><div class="cbox"><div class="w" id="cw"></div><div class="c" id="cc"></div></div><div class="bars" id="bars"></div>' +
    '<div class="ohlc" id="ohlc"></div></div><div class="buf">BUF 0x1A8</div></div>' +
    '<div class="tiles"><div class="tile"><b id="t1">—</b><span>FEED</span></div><div class="tile"><b id="t2">—</b><span>CANDLES</span></div><div class="tile"><b id="t3">—</b><span>WIDTH</span></div>' +
    '<div class="tile"><b id="t4">—</b><span>GRADE</span></div><div class="tile"><b id="t5">—</b><span>LATENCY</span></div><div class="tile"><b id="t6">0/0</b><span>WIN/LOSS</span></div></div>' +
    '<div class="log" id="log"></div>' +
    '<div class="steps" id="steps"></div><div class="pb"><i id="pb"></i></div><div class="st" id="st"></div>' +
    '<div class="btns"><button id="bScan">SCAN</button><button id="bAuto">AUTO OFF</button><button id="bGrade">গ্রেড A+B</button><button id="bX">✕</button></div>' +
    '<div class="foot" id="ft" style="letter-spacing:.2em;color:#8fe9b6;margin-bottom:2px">STANDBY</div><div class="foot">লাভের কোনো নিশ্চয়তা নেই · গ্রেড = নিয়মগুলো কতটা একমত · ট্যাপ শুধু DEMO-তে</div></div>' +
    '<div class="logo" id="logo"><svg viewBox="0 0 64 64">' +
    '<defs><radialGradient id="zg" cx="50%" cy="45%" r="60%"><stop offset="0" stop-color="#2fe08a"/><stop offset=".6" stop-color="#0c6b3c"/><stop offset="1" stop-color="#04301a"/></radialGradient></defs>' +
    '<circle class="halo" cx="32" cy="32" r="30" fill="none" stroke="#19ff7a" stroke-width="1.2"/>' +
    '<circle cx="32" cy="32" r="29" fill="url(#zg)" stroke="#0a4a2a" stroke-width="2"/>' +
    '<g class="arcs" fill="none" stroke="#a6ffcf" stroke-width="2" stroke-dasharray="7 4"><circle cx="32" cy="32" r="26.5"/></g>' +
    '<g class="hexr"><polygon points="32,10 51,21 51,43 32,54 13,43 13,21" fill="#052a17" stroke="#7dffb5" stroke-width="2.2" stroke-linejoin="round"/></g>' +
    '<g class="br" stroke="#e8fff2" stroke-width="2" fill="none"><path d="M26 2h12"/><path d="M26 62h12"/><path d="M2 26v12"/><path d="M62 26v12"/></g>' +
    '<text x="32" y="38.5" text-anchor="middle" font-family="Arial Black,Impact,sans-serif" font-weight="900" font-style="italic" font-size="17" letter-spacing="-.5" fill="#fff" stroke="#19ff7a" stroke-width=".6" style="paint-order:stroke">CR</text>' +
    '<path d="M22 43h20" stroke="#19ff7a" stroke-width="1.4" stroke-linecap="round"/>' +
    '</svg></div>';
  function q(id) { return root.getElementById(id); }
  var logo = root.querySelector('.logo'), panel = root.querySelector('.panel'), ghost = root.querySelector('.ghost'), nextBox = root.querySelector('.next');

  function place() {
    var x = save.x == null ? innerWidth - 80 : save.x, y = save.y == null ? Math.round(innerHeight * 0.42) : save.y;
    x = Math.max(4, Math.min(innerWidth - 68, x)); y = Math.max(4, Math.min(innerHeight - 68, y));
    logo.style.left = x + 'px'; logo.style.top = y + 'px';
  }

  var STEPS = ['Locating chart canvas', 'Reading candles', 'Measuring width and gap', 'Matching rules', 'Grading the setup', 'Building signal', 'Signal locked'];
  var stepsEl = q('steps'), logEl = q('log'), barsEl = q('bars');
  STEPS.forEach(function (s) { var d = document.createElement('div'); d.textContent = s; stepsEl.appendChild(d); });
  for (var bi = 0; bi < 26; bi++) barsEl.appendChild(document.createElement('i'));
  var logLines = []; q('ohlc').innerHTML = '<div><span>OPEN</span><b>—</b></div><div><span>HIGH</span><b>—</b></div><div><span>LOW</span><b>—</b></div><div><span>CLOSE</span><b>—</b></div>';
  function log(s) { logLines.push('› ' + s); if (logLines.length > 7) logLines.shift(); logEl.textContent = ''; logLines.forEach(function (l) { var d = document.createElement('div'); d.textContent = l; logEl.appendChild(d); }); }
  function setStatus(s) { q('st').textContent = s; }
  function setGradeText() { q('bGrade').textContent = save.grade === 1 ? 'গ্রেড A' : (save.grade === 2 ? 'গ্রেড A+B' : 'গ্রেড সব'); }
  function setScore() { q('t6').textContent = save.w + '/' + save.l; }
  setGradeText(); setScore(); place(); q('sid').textContent = Math.random().toString(16).slice(2, 6).toUpperCase() + '-' + Math.random().toString(16).slice(2, 6).toUpperCase();
  window.addEventListener('resize', place);

  /* ------------------------------------------------------------ scan */
  var scanning = false, auto = false, pred = null, lastTradeMin = -1, panelPinned = false, flipT = null, anim = null;

  function colorFor(d) { return d > 0 ? '#19ff7a' : '#ff4d4d'; }
  function drawMiniCandle(el, w, dir, big) {
    var c = el.querySelector('.c') || el.querySelector('i'), wk = el.querySelector('.w') || el.querySelector('u');
    var col = colorFor(dir);
    if (big) { c.style.borderColor = col; c.style.background = col + '22'; c.style.boxShadow = '0 0 8px ' + col; c.style.top = '18px'; c.style.height = '40px'; if (wk) { wk.style.background = col; wk.style.top = '8px'; wk.style.height = '62px'; } return; }
    c.style.background = col; if (wk) wk.style.background = col;
    c.style.top = '12px'; c.style.height = '28px';
    if (wk) { wk.style.top = '4px'; wk.style.height = '46px'; }
  }
  function showPanel(on) { panel.classList.toggle('on', on); }

  function updateSteps(p) {
    var idx = Math.min(STEPS.length - 1, Math.floor(p * STEPS.length));
    var kids = stepsEl.children;
    for (var i = 0; i < kids.length; i++) kids[i].className = i < idx ? 'done' : (i === idx ? (p >= 1 ? 'done' : 'now') : '');
    if (p >= 1) kids[STEPS.length - 1].className = 'done';
  }
  function setProgress(p) {
    var pc = Math.max(1, Math.min(100, Math.round(p * 100)));
    q('pc').textContent = pc + '%'; q('ring').style.setProperty('--p', pc + '%'); q('pb').style.width = pc + '%';
    updateSteps(p);
  }
  function animateBars(on) {
    var kids = barsEl.children;
    for (var i = 0; i < kids.length; i++) kids[i].style.height = (on ? (10 + Math.random() * 90) : 20) + '%';
  }

  function scan(trade) {
    if (scanning) return;
    scanning = true; clearPrediction();
    logo.classList.add('busy');
    logLines = []; logEl.textContent = '';
    showPanel(true);
    var t0 = performance.now(), res = null, dec = null, read = false, decided = false, tRead = 0, flip = 1;
    setStatus('');
    q('t1').textContent = '…';
    animateBars(true);
    var barT = setInterval(function () { animateBars(true); }, 260);
    flipT = setInterval(function () { flip = -flip; drawMiniCandle(root.querySelector('.cbox'), 0, flip); }, 200);
    q('ft').textContent = 'SCANNING ...';
    log('scan start · ' + new Date().toLocaleTimeString());
    function finish() {
      clearInterval(barT); clearInterval(flipT); flipT = null; clearInterval(tick);
      scanning = false; logo.classList.remove('busy');
      animateBars(false);
      if (!dec) { setProgress(1); setStatus(typeof res === 'string' ? errText(res) : 'পড়া যায়নি'); showPanelLater(); return; }
      setProgress(1); q('ft').textContent = 'SIGNAL LOCKED // READY';
      drawMiniCandle(root.querySelector('.cbox'), 0, dec.dir);
      showPrediction(dec, res);
      setStatus((dec.dir > 0 ? '▲ UP ' : '▼ DOWN ') + dec.pct + '%  গ্রেড ' + 'ABC'[dec.grade - 1]);
      if (trade) doTrade(dec);
      showPanelLater();
    }
    var tick = setInterval(function () {
      var p = Math.min(1, (performance.now() - t0) / SCAN_MS);
      var shown = p < 0.95 ? p : (p >= 1 ? 1 : 0.95 + (p - 0.95));        // frozen look at 95%
      setProgress(Math.max(0.01, shown));
      if (p >= 0.1 && !read) {
        read = true; var a = performance.now();
        res = readChart(); tRead = Math.round(performance.now() - a);
        q('t5').textContent = tRead + 'ms';
        if (typeof res === 'string') { q('t1').textContent = 'NO'; log(errText(res)); }
        else {
          q('t1').textContent = 'LIVE'; q('t2').textContent = res.candles.length;
          log('canvas ' + res.W + 'x' + res.H + ' found');
          var shownC = res.candles.slice(-6);
          shownC.forEach(function (c, i) { setTimeout(function () { if (scanning) log('candle ' + (res.candles.length - shownC.length + i + 1) + ': ' + (c.color === 'g' ? 'green' : 'red') + ' w=' + c.w + ' h=' + (c.bot - c.top)); }, 180 * i); });
        }
      }
      if (p >= 0.6 && read && !decided) {
        decided = true;
        if (typeof res !== 'string') {
          try { dec = decide(res); } catch (e) { dec = null; log('বিশ্লেষণ ব্যর্থ'); }
          if (dec) {
            q('t3').textContent = dec.w + 'px'; q('t4').textContent = 'ABC'[dec.grade - 1];
            var o = dec.ohlc; function pc(v) { return Math.max(0, Math.min(100, Math.round(v * 100))) + '%'; }
            q('ohlc').innerHTML = '<div><span>OPEN</span><b>' + pc(o.o) + '</b></div><div><span>HIGH</span><b>' + pc(o.h) + '</b></div><div><span>LOW</span><b>' + pc(o.l) + '</b></div><div><span>CLOSE</span><b>' + pc(o.c) + '</b></div>';
            dec.votes.forEach(function (v, i) { setTimeout(function () { if (scanning) log('rule ' + v.n + ' → ' + (v.v >= 0 ? 'UP' : 'DOWN') + ' ' + Math.abs(v.v).toFixed(1)); }, 140 * i); });
          }
        }
      }
      if (p >= 0.95 && flipT) { clearInterval(flipT); flipT = null; if (dec) drawMiniCandle(root.querySelector('.cbox'), 0, dec.dir); }
      if (p >= 1) finish();
    }, 80);
  }
  function errText(e) { return e === 'no-canvas' ? 'চার্ট ক্যানভাস পড়া যাচ্ছে না (পেজ আলাদা ভাবে আঁকছে)' : 'যথেষ্ট ক্যান্ডেল দেখা যাচ্ছে না, জুম ঠিক করো'; }
  function showPanelLater() { setTimeout(function () { if (!panelPinned) showPanel(false); }, 1100); }

  /* ------------------------------------------------------------ prediction on the chart */
  function clearPrediction() { pred = null; ghost.style.display = 'none'; nextBox.style.display = 'none'; }
  function showPrediction(dec, ch) {
    var rect = ch.cv.getBoundingClientRect(), sx = rect.width / ch.cv.width, sy = rect.height / ch.cv.height;
    var h = dec.h, top = dec.dir > 0 ? dec.openY - h : dec.openY, left = dec.cx - dec.w / 2;
    ghost.style.display = 'block';
    ghost.style.borderColor = colorFor(dec.dir);
    ghost.style.left = (rect.left + left * sx) + 'px'; ghost.style.top = (rect.top + top * sy) + 'px';
    ghost.style.width = Math.max(4, dec.w * sx) + 'px'; ghost.style.height = Math.max(8, h * sy) + 'px';
    // NEXT box beside it
    nextBox.style.display = 'block';
    var bx = rect.left + (left + dec.w) * sx + 12, by = rect.top + top * sy - 20;
    if (bx > innerWidth - 108) bx = rect.left + left * sx - 98 - 12;   // no room on the right: put it left of the ghost
    bx = Math.max(4, Math.min(bx, innerWidth - 104)); by = Math.max(8, Math.min(innerHeight - 120, by));
    var lr = logo.getBoundingClientRect();                       // keep clear of the logo
    if (bx < lr.right + 6 && bx + 98 > lr.left - 6 && by < lr.bottom + 6 && by + 150 > lr.top - 6) by = lr.top - 6 - 150 >= 8 ? lr.top - 6 - 150 : lr.bottom + 6;
    nextBox.style.left = bx + 'px'; nextBox.style.top = by + 'px';
    drawMiniCandle(nextBox.querySelector('.cv'), 0, dec.dir, true);
    var nd = nextBox.querySelector('#nd'); nd.textContent = (dec.dir > 0 ? '▲ UP' : '▼ DOWN') + ' · ' + 'ABC'[dec.grade - 1]; nd.style.color = colorFor(dec.dir);
    nextBox.style.borderColor = nextBox.style.color = colorFor(dec.dir);
    var now = new Date();
    var boundary = new Date(now.getTime()); boundary.setSeconds(0, 0); boundary = new Date(boundary.getTime() + 60000);   // next candle starts
    pred = { dir: dec.dir, grade: dec.grade, expire: boundary.getTime() + 59000 };
    pend.push(pred);
  }

  /* the box leaves at second :59 of the predicted candle, and we count WIN or LOSS from that candle */
  var pend = [];   // predictions waiting to be scored (a new scan may already have hidden the box)
  function scorePred(pr) {
    var ch = readChart();
    if (typeof ch === 'string') return;
    var run = ch.candles[ch.candles.length - 1], mb = median(ch.candles.map(function (c) { return c.bot - c.top; })) || 1;
    if (run.bot - run.top > mb * 0.12) {
      var up = run.color === 'g';
      if (up === (pr.dir > 0)) save.w++; else save.l++;
      persist(); setScore();
    }
  }
  setInterval(function () {
    var t = Date.now();
    if (pred && t >= pred.expire) clearPrediction();
    for (var i = pend.length - 1; i >= 0; i--) if (t >= pend[i].expire) { var pr = pend.splice(i, 1)[0]; scorePred(pr); }
  }, 250);

  /* ------------------------------------------------------------ trade */
  function doTrade(dec) {
    var min = Math.floor(Date.now() / 60000);
    if (min === lastTradeMin) { setStatus('এই মিনিটে আগেই ট্রেড হয়েছে'); return; }
    if (dec.grade > save.grade) { setStatus('সেটআপ দুর্বল (গ্রেড ' + 'ABC'[dec.grade - 1] + '), ট্রেড নিইনি'); return; }
    var acc = accountState();
    if (acc !== 'demo') { setStatus('DEMO নিশ্চিত নই, তাই ট্যাপ করিনি। নিজে ' + (dec.dir > 0 ? 'UP' : 'DOWN') + ' চাপো'); return; }
    var btn = findTradeButton(dec.dir > 0);
    if (!btn) { setStatus('Buy/Sell বোতাম পাইনি, ট্যাপ করিনি'); return; }
    lastTradeMin = min;
    tap(btn);
    setStatus((dec.dir > 0 ? 'UP' : 'DOWN') + ' চাপলাম (DEMO)');
  }

  /* ------------------------------------------------------------ controls */
  var down = null, moved = false, pressT = null;
  logo.addEventListener('pointerdown', function (e) {
    down = { x: e.clientX, y: e.clientY, lx: parseFloat(logo.style.left), ly: parseFloat(logo.style.top) }; moved = false;
    logo.setPointerCapture(e.pointerId);
    pressT = setTimeout(function () { if (!moved) { pressT = null; panelPinned = true; showPanel(true); } }, 550);
  });
  logo.addEventListener('pointermove', function (e) {
    if (!down) return;
    var dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > 8) { moved = true; if (pressT) { clearTimeout(pressT); pressT = null; } }
    if (moved) { save.x = down.lx + dx; save.y = down.ly + dy; place(); }
  });
  logo.addEventListener('pointerup', function () {
    if (!down) return;
    if (pressT) { clearTimeout(pressT); pressT = null; if (!moved) { panelPinned = false; scan(false); } }
    if (moved) persist();
    down = null;
  });
  q('bScan').onclick = function () { scan(false); };
  q('bAuto').onclick = function () {
    auto = !auto; q('bAuto').classList.toggle('on', auto); q('bAuto').textContent = auto ? 'AUTO ON' : 'AUTO OFF';
    logo.classList.toggle('auto', auto);
    setStatus(auto ? 'প্রতি মিনিটের :' + AUTO_AT + ' সেকেন্ডে স্ক্যান হবে (শেষ :59-এ)' : 'অটো বন্ধ');
  };
  q('bGrade').onclick = function () { save.grade = save.grade === 1 ? 2 : (save.grade === 2 ? 3 : 1); persist(); setGradeText(); };
  q('bX').onclick = function () { panelPinned = false; showPanel(false); };

  // AUTO: begin a scan so that it ends at the very end of the minute
  var lastAutoMin = -1;
  setInterval(function () {
    if (!auto || scanning) return;
    var d = new Date(), s = d.getSeconds(), m = Math.floor(d.getTime() / 60000);
    if (s >= AUTO_AT && s < AUTO_AT + 2 && m !== lastAutoMin) { lastAutoMin = m; panelPinned = false; scan(true); }
  }, 300);

  document.documentElement.appendChild(host);
  host.style.pointerEvents = 'none';
})();
