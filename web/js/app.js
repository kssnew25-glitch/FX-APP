/* KSS Ultimate Strategy - app logic v1.2. Times are shown in East Africa Time (UTC+3). */
(function () {
  'use strict';
  const K = window.KSS;
  const $ = (s, r) => (r || document).querySelector(s);
  const SYMBOLS = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'EURJPY', 'GBPJPY', 'XAUUSD', 'BTCUSD'];
  const TF_LABEL = { M1: '1M', M5: '5M', M15: '15M', M30: '30M', H1: '1H', H4: '4H', D1: '1D', W1: '1W' };
  const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };
  const TTL = { M1: 20, M5: 40, M15: 60, M30: 60, H1: 120, H4: 300, D1: 600, W1: 900 };
  const TD_INT = { M1: '1min', M5: '5min', M15: '15min', M30: '30min', H1: '1h', H4: '4h', D1: '1day', W1: '1week' };
  const TV_INT = { M1: '1', M5: '5', M15: '15', M30: '30', H1: '60', H4: '240', D1: 'D', W1: 'W' };
  const TV_SYM = { XAUUSD: 'OANDA:XAUUSD', BTCUSD: 'BITSTAMP:BTCUSD' };
  const PH_LABEL = { CONTINUATION: 'Continuation', PULLBACK: 'Pullback', RANGING: 'Ranging', 'NO DATA': 'No data' };

  const isApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const LN = isApp ? (function () { try { const C = window.Capacitor; if (C.registerPlugin) return C.registerPlugin('LocalNotifications'); if (C.Plugins && C.Plugins.LocalNotifications) return C.Plugins.LocalNotifications; } catch (e) { /* ignore */ } return null; })() : null;
  const deviceId = localStorage.getItem('kss.device') || (function () { const d = Math.random().toString(36).slice(2, 10); localStorage.setItem('kss.device', d); return d; })();

  // ---------------------------------------------------------------- settings
  const defaults = {
    mode: isApp ? 'direct' : (location.protocol.indexOf('http') === 0 ? 'bridge' : 'demo'), server: '', key: '', tdKey: '', symbol: 'EURUSD', chartTf: 'M5', tvTf: 'M5',
    alerts: { sound: true, vibrate: true, notify: false, telegram: false, awake: false, tfs: { M5: true, M1: true }, watch: ['EURUSD'] }
  };
  const saved = JSON.parse(localStorage.getItem('kss.settings') || '{}');
  let S = Object.assign({}, defaults, saved);
  S.alerts = Object.assign({}, defaults.alerts, saved.alerts || {});
  S.alerts.tfs = Object.assign({}, defaults.alerts.tfs, (saved.alerts || {}).tfs || {});
  if (isApp && S.mode === 'bridge' && !(S.server || '').trim()) S.mode = 'direct';   // the phone app works on its own unless a PC address is entered
  const save = () => localStorage.setItem('kss.settings', JSON.stringify(S));
  let history = JSON.parse(localStorage.getItem('kss.history') || '[]');
  let fired = JSON.parse(localStorage.getItem('kss.fired') || '{}');
  { const cut = Date.now() - 3 * 86400000; Object.keys(fired).forEach(k => { if (fired[k] < cut) delete fired[k]; }); }
  let unread = 0;

  // ---------------------------------------------------------------- state
  const store = {};           // store[sym][tf] = {candles, closed, source, fetched, an}
  const ticks = {};           // ticks[sym] = {bid, ask, t, at, source}
  let syncOk = false, syncRev = 0, lastEvent = 0, prefTimer = null, serverInfo = null; const seen = new Set();
  let lastError = '', sourceSeen = '', busy = false, backtestBox = null, health = null, healthAt = 0, streamOn = false, es = null, demoTimer = null;
  const layers = { ema: true, fvg: true, ob: true, sr: true, fractal: true, plan: true };
  let chart = null, deferredInstall = null;

  const eat = (t, withDate) => {
    const d = new Date((t + 3 * 3600) * 1000), p = n => (n < 10 ? '0' : '') + n;
    return (withDate ? p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1) + ' ' : '') + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
  };
  const dec = p => (p >= 1000 ? 2 : p >= 20 ? 3 : 5);
  const isFx = s => !/^(XAU|BTC)/.test(s);
  const pipSize = s => (/JPY$/.test(s) ? 0.01 : 0.0001);
  const dist = (s, x) => (isFx(s) ? (x / pipSize(s)).toFixed(1) + ' pips' : x.toFixed(2));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cls = d => (d > 0 ? 'bull' : d < 0 ? 'bear' : 'neu');
  const arrow = d => (d > 0 ? '&#9650;' : d < 0 ? '&#9660;' : '&#9644;');
  const nowSec = () => Math.floor(Date.now() / 1000);

  // Forex trades 24h from Sunday ~22:00 UTC to Friday ~22:00 UTC. Crypto is always open. (Approximate: brokers differ a little.)
  function marketOpen(sym) {
    if (/^BTC/.test(sym)) return true;
    const d = new Date(), day = d.getUTCDay(), h = d.getUTCHours();
    if (day === 6) return false;
    if (day === 5 && h >= 22) return false;
    if (day === 0 && h < 22) return false;
    return true;
  }

  // The installed Android app shows a hint until a PC address is entered.
  const watched = () => { const s = [S.symbol]; if (S.mode !== 'twelve') S.alerts.watch.forEach(x => { if (s.indexOf(x) < 0) s.push(x); }); return s; };

  // ---------------------------------------------------------------- data feeds
  function baseUrl() {
    let b = (S.server || '').trim().replace(/\/+$/, '');
    if (b && !/^https?:\/\//.test(b)) b = 'http://' + b;
    return b;
  }
  const authHeaders = () => (S.key ? { 'X-KSS-Key': S.key } : {});
  const needServer = () => isApp && S.mode === 'bridge' && !(S.server || '').trim();          // the installed Android app has no PC server of its own
  const hasServer = () => !!(S.server || '').trim() || !isApp;
  const syncOn = () => S.mode !== 'demo' && hasServer();   // sync with the Windows app is optional and separate from where the prices come from
  const pcData = () => S.mode === 'bridge' && !needServer();  // only this mode takes prices from the PC
  const post = (path, obj) => fetch(baseUrl() + path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()), body: JSON.stringify(obj) }).then(r => r.json());

  async function feedBridge(sym, tf) {
    if (needServer()) throw new Error('Enter your PC address in Settings, for example http://192.168.1.20:8000');
    const r = await fetch(baseUrl() + '/api/candles?symbol=' + sym + '&tf=' + tf + '&n=600', { headers: authHeaders(), cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || ('Server error ' + r.status));
    return { source: j.source, candles: j.candles.map(a => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4] })) };
  }
  async function feedTwelve(sym, tf) {
    if (!S.tdKey) throw new Error('Add your Twelve Data API key in Settings.');
    const pair = sym.slice(0, 3) + '/' + sym.slice(3);
    const url = 'https://api.twelvedata.com/time_series?symbol=' + encodeURIComponent(pair) + '&interval=' + TD_INT[tf] + '&outputsize=500&timezone=UTC&apikey=' + encodeURIComponent(S.tdKey);
    const j = await (await fetch(url)).json();
    if (j.status === 'error' || !j.values) throw new Error('Twelve Data: ' + (j.message || 'no data'));
    const c = j.values.map(v => ({ t: Date.parse(v.datetime.replace(' ', 'T') + 'Z') / 1000, o: +v.open, h: +v.high, l: +v.low, c: +v.close })).sort((a, b) => a.t - b.t);
    return { source: 'TWELVEDATA', candles: c };
  }

  // Phone-only feed: free Yahoo Finance candles, read directly by the app (no PC, no key). Prices are close to broker prices but not identical to MT5/Exness.
  const YH_SYM = { XAUUSD: ['XAUUSD=X', 'GC=F'], BTCUSD: ['BTC-USD'] };
  const YH = { M1: ['1m', '5d'], M5: ['5m', '15d'], M15: ['15m', '30d'], M30: ['30m', '55d'], H1: ['60m', '120d'], H4: ['60m', '300d'], D1: ['1d', '2y'], W1: ['1wk', '10y'] };
  async function feedDirect(sym, tf) {
    const names = YH_SYM[sym] || [sym + '=X'], cfg = YH[tf]; let lastErr = 'no data';
    for (const name of names) {
      for (const host of ['query1', 'query2']) {
        try {
          const url = 'https://' + host + '.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(name) + '?interval=' + cfg[0] + '&range=' + cfg[1] + '&includePrePost=false';
          const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36', Accept: 'application/json' }, cache: 'no-store' });
          const j = await r.json();
          const res = j && j.chart && j.chart.result && j.chart.result[0];
          if (!res || !res.timestamp || !res.indicators || !res.indicators.quote[0]) { lastErr = (j && j.chart && j.chart.error && j.chart.error.description) || 'no data'; continue; }
          const q = res.indicators.quote[0]; let c = [];
          res.timestamp.forEach((t, i) => { if (q.close[i] != null && q.open[i] != null && q.high[i] != null && q.low[i] != null) c.push({ t: t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] }); });
          if (tf === 'H4') {
            const g = [];
            c.forEach(x => { const t0 = x.t - (x.t % 14400), l = g[g.length - 1]; if (l && l.t === t0) { if (x.h > l.h) l.h = x.h; if (x.l < l.l) l.l = x.l; l.c = x.c; } else g.push({ t: t0, o: x.o, h: x.h, l: x.l, c: x.c }); });
            c = g;
          }
          if (c.length < 30) { lastErr = 'not enough candles'; continue; }
          return { source: 'YAHOO', candles: c.slice(-600) };
        } catch (e) { lastErr = e.message || String(e); }
      }
    }
    throw new Error('Could not load prices (' + lastErr + '). Check the phone internet connection.');
  }
  const feedFor = m => (m === 'twelve' ? feedTwelve : m === 'demo' ? feedDemo : m === 'direct' ? feedDirect : feedBridge);
  function rnd(seed) { let a = seed >>> 0; return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const BASE = { EURUSD: 1.08, GBPUSD: 1.27, USDJPY: 150, AUDUSD: 0.65, USDCAD: 1.36, USDCHF: 0.89, NZDUSD: 0.6, EURJPY: 162, GBPJPY: 190, XAUUSD: 2000, BTCUSD: 60000 };
  const VOL = { M1: 0.00012, M5: 0.00025, M15: 0.0004, M30: 0.0006, H1: 0.0009, H4: 0.0018, D1: 0.0045, W1: 0.01 };
  async function feedDemo(sym, tf) {
    const n = 500, step = TF_SEC[tf], now = nowSec(), end = now - (now % step);
    const r = rnd(sym.split('').reduce((a, ch) => a + ch.charCodeAt(0), 0) * 31 + K.TF_ORDER.indexOf(tf)), price = BASE[sym] || 1, vol = price * VOL[tf];
    const g = () => (r() + r() + r() + r() - 2) * 1.7;
    const out = []; let p = price, regime = 0;
    for (let i = 0; i < n; i++) {
      if (i % 70 === 0) regime = vol * 0.25 * [-1, 0, 1, 1, -1][Math.floor(r() * 5)];
      const o = p, c = o + regime + g() * vol, h = Math.max(o, c) + Math.abs(g()) * vol * 0.5, l = Math.min(o, c) - Math.abs(g()) * vol * 0.5;
      out.push({ t: end - (n - 1 - i) * step, o: o, h: h, l: l, c: c }); p = c;
    }
    return { source: 'DEMO', candles: out };
  }

  async function fetchTf(sym, tf) {
    const f = feedFor(S.mode);
    const res = await f(sym, tf);
    const e = store[sym] = store[sym] || {};
    const closed = res.candles.slice(0, -1);   // the last candle is still forming: analysis uses closed candles only
    e[tf] = { candles: res.candles, closed: closed, source: res.source, fetched: Date.now(), an: K.analyze(closed) };
    sourceSeen = res.source;
  }

  async function refresh(force) {
    if (busy) return; busy = true;
    const mult = (S.mode === 'twelve' ? 4 : 1) * (streamOn ? 3 : 1);
    try {
      for (const sym of watched()) {
        for (const tf of ['M5', 'M1', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1']) {
          const e = store[sym] && store[sym][tf];
          if (!force && e && Date.now() - e.fetched < TTL[tf] * 1000 * mult) continue;
          try { await fetchTf(sym, tf); lastError = ''; if (sym === S.symbol) renderAll(); }
          catch (err) { lastError = err.message || String(err); renderHeader(); if (S.mode === 'twelve') break; }
        }
        checkAlerts(sym);
      }
    } finally { busy = false; renderAll(); }
  }

  // ---------------------------------------------------------------- live ticks (MT5 stream or demo)
  function applyTick(sym, tk) {
    ticks[sym] = { bid: tk.bid, ask: tk.ask, t: tk.t, at: Date.now(), source: tk.source };
    const price = tk.bid, e = store[sym]; let newCandle = {};
    if (e) K.TF_ORDER.forEach(tf => {
      const x = e[tf]; if (!x || !x.candles.length) return;
      const last = x.candles[x.candles.length - 1], step = TF_SEC[tf];
      if (tk.t >= last.t + step) {
        const t0 = last.t + Math.floor((tk.t - last.t) / step) * step;
        x.candles.push({ t: t0, o: price, h: price, l: price, c: price });
        x.closed = x.candles.slice(0, -1); x.an = K.analyze(x.closed); newCandle[tf] = true;
      } else if (tk.t >= last.t) {
        last.c = price; if (price > last.h) last.h = price; if (price < last.l) last.l = price;
      }
    });
    if (newCandle.M1 || newCandle.M5) checkAlerts(sym);
    if (sym === S.symbol) {
      renderTicker();
      if (document.querySelector('#tab-chart.active') && chart) chart.draw();
      if (Object.keys(newCandle).length) renderAll();
    }
  }

  function stopStream() { if (es) { es.close(); es = null; } if (demoTimer) { clearInterval(demoTimer); demoTimer = null; } streamOn = false; }
  function startStream() {
    stopStream();
    if (syncOn() && 'EventSource' in window) {
      const url = baseUrl() + '/api/stream?symbols=' + watched().join(',') + (lastEvent ? '&since=' + lastEvent : '') + (S.key ? '&key=' + encodeURIComponent(S.key) : '');
      es = new EventSource(url);
      es.onmessage = function (m) {
        let d; try { d = JSON.parse(m.data); } catch (x) { return; }
        if (pcData()) { streamOn = Object.keys(d.ticks || {}).length > 0; Object.keys(d.ticks || {}).forEach(s => applyTick(s, d.ticks[s])); }
        (d.events || []).forEach(ev => {
          lastEvent = Math.max(lastEvent, ev.id); if (seen.has(ev.id)) return; seen.add(ev.id);
          if (ev.type === 'alert') present(Object.assign({ key: '' }, ev.data));
          else if (ev.type === 'tv') onTv(ev);
          else if (ev.type === 'prefs') { if (ev.data.device !== deviceId) { applyPrefs(ev.data.prefs); refresh(false); if (document.querySelector('#tab-alerts.active')) renderAlerts(); } }
          else if (ev.type === 'clear') { history = []; localStorage.setItem('kss.history', '[]'); if (document.querySelector('#tab-alerts.active')) renderAlerts(); }
        });
      };
      es.onerror = function () { streamOn = false; renderTicker(); };
    } else if (S.mode === 'demo') {
      demoTimer = setInterval(function () {
        watched().forEach(sym => {
          const e = store[sym] && store[sym].M1; if (!e) return;
          const last = e.candles[e.candles.length - 1], px = ticks[sym] ? ticks[sym].bid : last.c;
          const np = px + (Math.random() - 0.5) * 2 * (BASE[sym] || 1) * 0.00008;
          applyTick(sym, { bid: np, ask: np + (BASE[sym] || 1) * 0.00001, t: nowSec(), source: 'DEMO' });
        });
      }, 1000);
      streamOn = true;
    }
  }

  // ---------------------------------------------------------------- analysis helpers
  const get = (tf, sym) => (store[sym || S.symbol] && store[sym || S.symbol][tf]) || null;
  function biasTable(sym) {
    const dirByTf = {}, phByTf = {}, rows = [];
    K.TF_ORDER.slice().reverse().forEach(tf => {
      const e = get(tf, sym), b = e ? e.an.bias : null;
      if (e && K.BIAS_TFS.indexOf(tf) >= 0) { dirByTf[tf] = b.dir; phByTf[tf] = e.an.phase.phase; }
      rows.push({ tf: tf, b: b, ph: e ? e.an.phase : null, entry: K.ENTRY_TFS.indexOf(tf) >= 0 });
    });
    return { rows: rows, overall: K.overallBias(dirByTf), phase: K.overallPhase(phByTf) };
  }
  function signalFor(tf, overall, sym) { const e = get(tf, sym); return e ? K.signal(e.closed, overall.dir) : null; }

  // ---------------------------------------------------------------- alerts: sound, vibration, notification, Telegram
  let ac = null;
  function audio() { if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (C) ac = new C(); } if (ac && ac.state === 'suspended') ac.resume(); return ac; }
  function tone(f, start, dur, vol, type) {
    const c = audio(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + start;
    o.type = type || 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  function playSound(kind) {
    if (kind === 'ORDER') { [0, 0.9].forEach(b => { tone(880, b, 0.16, 0.5, 'triangle'); tone(1109, b + 0.18, 0.16, 0.5, 'triangle'); tone(1319, b + 0.36, 0.16, 0.5, 'triangle'); tone(1760, b + 0.54, 0.3, 0.55, 'triangle'); }); }
    else if (kind === 'SETUP') { tone(660, 0, 0.18, 0.4); tone(880, 0.24, 0.3, 0.4); }
    else if (kind === 'MT5') { tone(330, 0, 0.25, 0.4, 'square'); tone(262, 0.3, 0.4, 0.4, 'square'); }
    else tone(740, 0, 0.3, 0.4, 'triangle');
  }
  document.addEventListener('pointerdown', function () { audio(); }, { once: true });

  async function nativeNote(ev) {
    try { await LN.schedule({ notifications: [{ id: Math.floor(Math.random() * 2147483000), title: ev.title, body: ev.body, channelId: 'kss-alerts', schedule: { at: new Date(Date.now() + 300) } }] }); } catch (e) { /* ignore */ }
  }
  async function askNotify() {
    if (isApp) { try { const r = await LN.requestPermissions(); return r.display === 'granted'; } catch (e) { return false; } }
    if ('Notification' in window) { if (Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) { /* ignore */ } } return Notification.permission === 'granted'; }
    return false;
  }
  async function showNote(ev) {
    if (isApp) return nativeNote(ev);
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = { body: ev.body, tag: ev.key || ev.kind, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', vibrate: [200, 100, 200], requireInteraction: ev.kind === 'ORDER' };
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) reg.showNotification(ev.title, opts); else new Notification(ev.title, opts);
    } catch (e) { /* some browsers only allow notifications from a service worker */ }
  }
  function toast(ev) {
    const t = $('#toast'); t.className = 'toast ' + ev.kind; t.hidden = false;
    t.innerHTML = esc(ev.title) + '<small>' + esc(ev.body) + '</small>'; t.onclick = () => { t.hidden = true; showTab(ev.kind === 'MT5' ? 'settings' : 'dash'); };
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, ev.kind === 'ORDER' ? 20000 : 10000);
  }
  // fire = report an alert. With the PC server the first device to report wins and every device is told (no duplicates).
  function fire(ev) {
    ev.t = ev.t || nowSec();
    if (syncOn() && syncOk) {
      post('/api/sync/alert', { key: ev.key || '', kind: ev.kind, title: ev.title, body: ev.body, sym: ev.sym || '', tf: ev.tf || '', t: ev.t, device: deviceId })
        .then(r => { if (r.new && !(es && es.readyState === 1)) { seen.add(r.id); present(ev); } })
        .catch(() => present(ev));
      return;
    }
    present(ev);
  }
  // present = what this device does about an alert: list, banner, sound, vibration, notification.
  function present(ev) {
    ev.t = ev.t || nowSec();
    history.unshift({ t: ev.t, kind: ev.kind, title: ev.title, body: ev.body, sym: ev.sym, tf: ev.tf }); history = history.slice(0, 100);
    localStorage.setItem('kss.history', JSON.stringify(history));
    if (!document.querySelector('#tab-alerts.active')) unread++;
    updateBadge(); toast(ev);
    const a = S.alerts;
    if (a.sound) playSound(ev.kind);
    if (a.vibrate && navigator.vibrate) navigator.vibrate(ev.kind === 'ORDER' ? [300, 120, 300, 120, 600] : [200, 100, 200]);
    if (a.notify) showNote(ev);
    if (document.visibilityState === 'hidden') document.title = '(' + unread + ') KSS';
    if (document.querySelector('#tab-alerts.active')) renderAlerts();
  }
  function updateBadge() { const b = $('#nbadge'); b.hidden = unread === 0; b.textContent = unread > 99 ? '99+' : unread; }

  // Setup ready = key level broken by a big candle AND retest done (waiting for the fractal at the 50 EMA).
  // Order confirmed = every KSS step met (fractal confirmed, SL/TP valid, 3R fits).
  function checkAlerts(sym) {
    if (!marketOpen(sym)) return;
    const o = biasTable(sym).overall; if (!o.dir) return;
    ['M5', 'M1'].forEach(tf => {
      if (!S.alerts.tfs[tf]) return;
      const e = get(tf, sym); if (!e) return;
      const sg = K.signal(e.closed, o.dir); if (!sg.side || !sg.keys) return;
      const d = dec(e.closed[e.closed.length - 1].c), name = sg.side + ' ' + sym + ' ' + TF_LABEL[tf];
      if (sg.status === 'READY') {
        const key = [sym, tf, sg.side, 'ORDER', sg.keys.fractalT].join('|');
        if (!fired[key]) { fired[key] = Date.now(); persistFired();
          fire({ kind: 'ORDER', key: key, sym: sym, tf: tf, title: 'ORDER CONFIRMED: ' + name,
            body: 'Entry ' + sg.plan.entry.toFixed(d) + '  SL ' + sg.plan.sl.toFixed(d) + '  TP ' + sg.plan.tp.toFixed(d) + ' (3R). Move SL to break even at ' + sg.plan.beAt.toFixed(d) + '.' }); }
      } else if (sg.stage >= 2 && sg.stage < 4 && sg.keys.retestAge <= 12) {
        const key = [sym, tf, sg.side, 'SETUP', sg.keys.breakT].join('|');
        if (!fired[key]) { fired[key] = Date.now(); persistFired();
          fire({ kind: 'SETUP', key: key, sym: sym, tf: tf, title: 'SETUP READY: ' + name,
            body: 'Level broken and retested. Waiting for a fractal at the 50 EMA. Overall bias ' + o.label + '.' }); }
      }
    });
  }
  const persistFired = () => localStorage.setItem('kss.fired', JSON.stringify(fired));

  function onTv(ev) {
    const d = ev.data || {};
    const title = 'TradingView: ' + (d.event || d.text || 'alert') + (d.side ? ' ' + d.side : '') + (d.symbol ? ' ' + d.symbol : '');
    present({ kind: 'TV', title: title, body: JSON.stringify(d).slice(0, 220), t: ev.t });
  }

  let wl = null;
  async function applyWake() {
    try {
      if (S.alerts.awake && 'wakeLock' in navigator && document.visibilityState === 'visible') wl = await navigator.wakeLock.request('screen');
      else if (wl) { await wl.release(); wl = null; }
    } catch (e) { /* not supported */ }
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { unread = 0; updateBadge(); document.title = 'KSS Ultimate Strategy'; applyWake(); } });

  // ---------------------------------------------------------------- sync with the PC (watch list, timeframes, Telegram, alert history)
  const prefsOut = () => ({ watch: S.alerts.watch, tfs: S.alerts.tfs, telegram: S.alerts.telegram });
  function applyPrefs(p) {
    if (!p) return;
    if (Array.isArray(p.watch)) S.alerts.watch = p.watch;
    if (p.tfs) S.alerts.tfs = Object.assign({}, S.alerts.tfs, p.tfs);
    if (typeof p.telegram === 'boolean') S.alerts.telegram = p.telegram;
    save();
  }
  function pushPrefs() { if (!syncOn()) return; clearTimeout(pushPrefs.h); pushPrefs.h = setTimeout(() => post('/api/sync/prefs', { prefs: prefsOut(), device: deviceId }).catch(() => {}), 600); }
  async function pullSync() {
    if (!syncOn()) { syncOk = false; return; }
    try {
      const r = await fetch(baseUrl() + '/api/sync', { headers: authHeaders(), cache: 'no-store' }), j = await r.json();
      if (!r.ok) throw new Error(j.error || 'sync');
      syncOk = true; syncRev = j.rev; lastEvent = j.last_event || 0;
      if (j.rev > 0) applyPrefs(j.prefs); else post('/api/sync/prefs', { prefs: prefsOut(), device: deviceId }).catch(() => {});
      history = j.history || []; localStorage.setItem('kss.history', JSON.stringify(history));
      const st = await fetch(baseUrl() + '/api/status', { headers: authHeaders(), cache: 'no-store' }); serverInfo = await st.json();
    } catch (e) { syncOk = false; }
  }

  // ---------------------------------------------------------------- MetaTrader 5 health
  async function loadHealth() {
    if (!syncOn()) { health = null; return; }
    try {
      const r = await fetch(baseUrl() + '/api/mt5/health', { headers: authHeaders(), cache: 'no-store' });
      health = await r.json(); healthAt = nowSec();
      if (/UPDATE/.test(health.verdict)) {
        const key = 'MT5|' + new Date().toISOString().slice(0, 10);
        if (!fired[key]) { fired[key] = Date.now(); persistFired(); fire({ kind: 'MT5', key: key, title: 'MetaTrader 5 may need an update', body: (health.notes || []).join(' ') }); }
      }
    } catch (e) { health = null; }
    renderTicker(); if (document.querySelector('#tab-settings.active')) renderSettings();
  }
  function mt5PhoneCard() {
    return '<div class="card"><h3>MetaTrader 5 on this phone</h3><p class="muted" style="margin-top:0">The MT5 phone app keeps its charts to itself: Android does not let another app read them, and MetaQuotes offers no phone API. So KSS draws its own chart from free live prices, close to what Exness shows, and you place the trade in MT5. Tap the button to jump straight to MT5.</p><button class="btn" id="openmt5">Open MetaTrader 5</button> <button class="btn alt" id="openex">Open Exness Trade</button><p class="muted" id="openout"></p></div>';
  }
  function plugin(name) { try { const C = window.Capacitor; return (C && C.Plugins && C.Plugins[name]) || (C && typeof C.registerPlugin === 'function' && C.registerPlugin(name)) || null; } catch (e) { return null; } }
  async function openApp(pkg, name) {
    const out = $('#openout'), AL = plugin('AppLauncher');
    try {
      if (AL) { const r = await AL.canOpenUrl({ url: pkg }); if (r && r.value) { await AL.openUrl({ url: pkg }); return; } }
      out.textContent = name + ' was not found on this phone. Install it from the Play Store.';
    } catch (e) { out.textContent = 'Could not open ' + name + '. Open it yourself from the home screen.'; }
  }
  function mt5Card() {
    if (!syncOn()) return mt5PhoneCard();
    if (!health) return mt5PhoneCard() + '<div class="card"><h3>MetaTrader 5 status</h3><p class="muted">Checking...</p><button class="btn alt" id="mt5check">Check now</button></div>';
    const h = health, c = h.verdict === 'OK' ? 'ok' : /UPDATE/.test(h.verdict) ? 'warn' : 'bad';
    let rows = '<tr><td>Status</td><td><span class="chip ' + c + '">' + esc(h.verdict) + '</span></td></tr>';
    if (h.build) rows += '<tr><td>Terminal build</td><td class="num">' + h.build + ' (' + esc(h.build_date) + ', ' + h.build_age_days + ' days old)</td></tr>';
    if (h.ping_ms !== null) rows += '<tr><td>Ping to Exness</td><td class="num">' + h.ping_ms + ' ms</td></tr>';
    if (h.trade_allowed !== null) rows += '<tr><td>Trading allowed in terminal</td><td class="num">' + (h.trade_allowed ? 'yes' : 'no') + '</td></tr>';
    if (h.package) rows += '<tr><td>MetaTrader5 Python package</td><td class="num">' + esc(h.package) + (h.package_latest ? ' (latest ' + esc(h.package_latest) + ')' : '') + '</td></tr>';
    return '<div class="card"><h3>MetaTrader 5 status</h3><table>' + rows + '</table>' + (h.notes || []).map(n => '<p class="muted">' + esc(n) + '</p>').join('') +
      '<p class="muted">MetaQuotes does not publish an official "latest build" feed, so the update warning is based on how old your installed build is (limit ' + h.max_age_days + ' days). To update: restart MT5, or Help &gt; About. Exness serves updates automatically.</p>' +
      '<button class="btn alt" id="mt5check">Check now</button></div>';
  }

  // ---------------------------------------------------------------- rendering
  function renderTicker() {
    const el = $('#ticker'), sym = S.symbol, tk = ticks[sym], open = marketOpen(sym);
    let h = '<b>' + sym + '</b>';
    if (tk) {
      const d = dec(tk.bid), age = Math.round((Date.now() - tk.at) / 1000);
      h += '<span class="px">' + tk.bid.toFixed(d) + '</span><span class="sm">spread ' + dist(sym, tk.ask - tk.bid) + '</span>' +
        '<span class="chip ' + (age < 5 ? 'ok' : 'warn') + '">' + (age < 5 ? 'LIVE' : 'tick ' + age + 's ago') + '</span>';
    } else {
      const e = get('M1') || get('M5');
      if (e) h += '<span class="px">' + e.candles[e.candles.length - 1].c.toFixed(dec(e.candles[e.candles.length - 1].c)) + '</span>';
      h += '<span class="chip warn">' + (S.mode === 'twelve' ? 'delayed ~1 min' : S.mode === 'direct' ? 'auto-updating' : 'no live ticks') + '</span>';
    }
    h += '<span class="chip ' + (open ? 'ok' : 'bad') + '">' + (open ? 'MARKET OPEN' : 'MARKET CLOSED') + '</span>';
    if (health && (/UPDATE/.test(health.verdict) || health.verdict === 'NOT CONNECTED')) h += '<span class="chip ' + (/UPDATE/.test(health.verdict) ? 'warn' : 'bad') + '">MT5: ' + esc(health.verdict) + '</span>';
    h += '<span class="sm clk">' + eat(nowSec()) + ' EAT</span>';
    el.innerHTML = h;
  }

  function renderHeader() {
    const b = $('#badge'), w = $('#warn');
    let txt = '--', c = '';
    if (sourceSeen === 'DEMO') { txt = 'DEMO DATA'; c = 'demo'; }
    else if (sourceSeen) { txt = sourceSeen === 'MT5' ? 'MT5 LIVE' : sourceSeen === 'YAHOO' ? 'YAHOO' : 'LIVE'; c = 'live'; }
    if (lastError && !sourceSeen) { txt = 'NO DATA'; c = 'err'; }
    b.textContent = txt; b.className = 'badge ' + c;
    let msg = '';
    if (lastError) msg = lastError;
    else if (sourceSeen === 'DEMO') msg = 'Simulated prices for practice. Not real market data.';
    else if (!marketOpen(S.symbol)) msg = 'The forex market is closed (weekend). Charts update again when it opens.';
    w.hidden = !msg; w.textContent = msg;
    renderTicker();
  }

  function renderDash() {
    const t = biasTable(), o = t.overall, el = $('#tab-dash'), st0 = el.scrollTop, ph = t.phase;
    const pos = ((o.score + 1) / 2 * 100).toFixed(0);
    let h = '<div class="card"><h3>Overall trend bias (15M to 1W)</h3><div class="big ' + cls(o.dir) + '">' + arrow(o.dir) + ' ' + o.label + '</div>';
    h += '<div class="gauge"><i style="left:' + pos + '%"></i></div><div class="muted">Score ' + (o.score >= 0 ? '+' : '') + o.score.toFixed(2) + ' (bullish at +0.35 or more, bearish at -0.35 or less). ' +
      o.bull + ' bullish, ' + o.bear + ' bearish, ' + o.neutral + ' neutral of ' + o.coverage + ' timeframes.</div>';
    const act = o.dir > 0 ? 'Look for BUY orders only, on the 1M and 5M charts.' : o.dir < 0 ? 'Look for SELL orders only, on the 1M and 5M charts.' : o.label === 'NO DATA' ? 'Loading the timeframes...' : 'No overall bias. No trade.';
    h += '<p style="margin:8px 0 0"><b>' + act + '</b></p></div>';

    h += '<div class="card"><h3>Price action phase (higher timeframes)</h3><div class="big"><span class="ph ph-' + ph.phase.replace(' ', '') + '" style="font-size:20px;margin:0;padding:4px 10px">' + (PH_LABEL[ph.phase] || ph.phase).toUpperCase() + '</span></div>' +
      '<div class="muted" style="margin-top:6px">' + (ph.coverage >= 3 ? Math.round(ph.share * 100) + '% of the weighted vote. ' : '') + esc(ph.advice) + '</div>' +
      (ph.coverage >= 3 ? '<div class="muted" style="margin-top:4px">Continuation ' + ph.weights.CONTINUATION + ' · Pullback ' + ph.weights.PULLBACK + ' · Ranging ' + ph.weights.RANGING + ' (weighted votes of 12)</div>' : '') + '</div>';

    h += '<div class="card"><h3>Trend bias and phase by timeframe</h3>';
    t.rows.forEach(r => {
      const b = r.b, w = K.WEIGHTS[r.tf];
      h += '<div class="row"><div><span class="tfname">' + TF_LABEL[r.tf] + '</span> <span class="tag">' + (r.entry ? 'entry' : 'weight ' + w) + '</span>' +
        (r.ph ? '<span class="ph ph-' + r.ph.phase.replace(' ', '') + '">' + (PH_LABEL[r.ph.phase] || r.ph.phase) + '</span>' : '') +
        (b ? '<div class="muted">' + esc(r.ph ? r.ph.detail : b.why) + '</div>' : '') + '</div>' +
        (b ? '<span class="pill ' + (b.label === 'NO DATA' ? 'none' : cls(b.dir)) + '">' + arrow(b.dir) + ' ' + b.label + '</span>' : '<span class="pill none">loading</span>') + '</div>';
    });
    h += '</div>';

    ['M5', 'M1'].forEach(tf => {
      const sg = signalFor(tf, o), e = get(tf); if (!sg || !e) return;
      const sc = 's-' + sg.status.replace(' ', '');
      h += '<div class="card"><h3>' + TF_LABEL[tf] + ' entry signal</h3><div class="row" style="border:0;padding-top:0"><span class="status ' + sc + '">' + (sg.side ? sg.side + ' ' : '') + sg.status + '</span>' +
        '<button class="btn alt" data-bt="' + tf + '">Back-test</button></div><div class="muted">' + esc(sg.note) + '</div>';
      if (sg.steps.length) h += '<ul class="steps">' + sg.steps.map(s => '<li><span class="' + (s.ok ? 'ok' : 'no') + '">' + (s.ok ? '&#10003;' : '&#10007;') + '</span><div>' + esc(s.name) + '<small>' + esc(s.detail) + '</small></div></li>').join('') + '</ul>';
      if (sg.plan) {
        const d = dec(sg.plan.entry), p = sg.plan;
        h += '<div class="plan"><div><b>ENTRY</b><span>' + p.entry.toFixed(d) + '</span></div><div><b>SL (100 EMA)</b><span>' + p.sl.toFixed(d) + '</span></div><div><b>TP (3R)</b><span>' + p.tp.toFixed(d) + '</span></div><div><b>BE AT +1R</b><span>' + p.beAt.toFixed(d) + '</span></div></div>' +
          '<div class="muted" style="margin-top:6px">Risk 1R = ' + dist(S.symbol, p.risk) + '. At +1R move the SL to break even.' + (sg.status === 'READY' ? '' : ' (Plan shown for reference. Not all steps are met.)') + '</div>';
      }
      if (backtestBox && backtestBox.tf === tf) h += backtestBox.html;
      h += '</div>';
    });
    h += '<p class="disc">Rule-based signals from the KSS Ultimate Strategy. No strategy wins every trade and nothing here is financial advice. Test on a demo account first. This app never places orders.</p>';
    el.innerHTML = h;
    el.querySelectorAll('[data-bt]').forEach(btn => btn.onclick = () => runBacktest(btn.dataset.bt));
    el.scrollTop = st0;
  }

  function runBacktest(tf) {
    const e = get(tf); if (!e) return;
    backtestBox = { tf: tf, html: '<div class="muted" style="margin-top:8px">Running back-test...</div>' }; renderDash();
    setTimeout(function () {
      const r = K.backtest(e.closed, { maxBars: 1200 });
      backtestBox = { tf: tf, html: '<div class="card" style="margin:10px 0 0;background:#0d1117"><h3>Back-test (last ' + r.bars + ' candles)</h3>' +
        (r.count ? '<table><tr><td>Trades</td><td class="num">' + r.count + ' (' + r.wins + ' wins, ' + r.losses + ' losses, ' + r.breakeven + ' break-even)</td></tr>' +
          '<tr><td>Win rate</td><td class="num">' + (r.winRate * 100).toFixed(0) + '%</td></tr><tr><td>Average per trade</td><td class="num">' + r.avgR.toFixed(2) + 'R</td></tr>' +
          '<tr><td>Total</td><td class="num">' + r.totalR.toFixed(1) + 'R</td></tr><tr><td>Max drawdown</td><td class="num">' + r.maxDrawdownR.toFixed(1) + 'R</td></tr></table>'
          : '<div class="muted">No completed trades in this data. The strategy is selective, so a short history may give none.</div>') +
        '<div class="muted" style="margin-top:6px">Trend bias is replayed from this chart only (higher timeframes are not replayed). Spread, slippage and commission are not included. Past results do not guarantee future results.</div></div>' };
      renderDash();
    }, 30);
  }

  function tfButtons(el, current, onPick) {
    el.innerHTML = K.TF_ORDER.map(tf => '<button data-tf="' + tf + '" class="' + (tf === current ? 'on' : '') + '">' + TF_LABEL[tf] + '</button>').join('');
    el.querySelectorAll('button').forEach(b => b.onclick = () => onPick(b.dataset.tf));
  }

  function renderChart() {
    if (!chart) return;
    tfButtons($('#chart-tfs'), S.chartTf, tf => { S.chartTf = tf; save(); chart.offset = 0; renderChart(); });
    const lay = $('#chart-layers');
    lay.innerHTML = [['ema', 'EMAs'], ['fvg', 'FVG'], ['ob', 'Order blocks'], ['sr', 'S/R'], ['fractal', 'Fractals'], ['plan', 'Plan']].map(a => '<button data-l="' + a[0] + '" class="' + (layers[a[0]] ? 'on' : '') + '">' + a[1] + '</button>').join('');
    lay.querySelectorAll('button').forEach(b => b.onclick = () => { layers[b.dataset.l] = !layers[b.dataset.l]; chart.layers = layers; renderChart(); });
    const e = get(S.chartTf); chart.layers = layers;
    if (!e) { chart.set([], null, S.chartTf); return; }
    const o = biasTable().overall, sg = K.ENTRY_TFS.indexOf(S.chartTf) >= 0 ? K.signal(e.closed, o.dir) : null;
    chart.set(e.candles, e.an, S.chartTf, sg && sg.plan, sg && sg.level);
  }

  function renderZones() {
    const el = $('#tab-zones'), tf = S.chartTf, st0 = el.scrollTop;
    let h = '<div class="tfbar" id="z-tfs" style="padding:0 0 8px"></div>';
    const e = get(tf);
    const pick = x => { S.chartTf = x; save(); renderAll(); };
    if (!e) { el.innerHTML = h + '<p class="muted">Loading ' + TF_LABEL[tf] + '...</p>'; tfButtons($('#z-tfs'), tf, pick); return; }
    const a = e.an, d = dec(a.price), pr = a.price;
    const row = (type, z, name) => '<tr><td class="' + (type === 'bull' ? 'zbull' : 'zbear') + '">' + name + '</td><td class="num">' + z.bottom.toFixed(d) + ' - ' + z.top.toFixed(d) + '</td><td class="num">' + dist(S.symbol, Math.abs((z.top + z.bottom) / 2 - pr)) + (((z.top + z.bottom) / 2 > pr) ? ' above' : ' below') + '</td></tr>';
    const tbl = (list, f) => list.length ? '<table><tr><th>Type</th><th>Zone</th><th>From price</th></tr>' + list.slice(0, 8).map(f).join('') + '</table>' : '<p class="muted">None found.</p>';
    h += '<div class="card"><h3>Fair value gaps (unfilled)</h3>' + tbl(a.fvg, z => row(z.type, z, z.type === 'bull' ? 'Bullish' : 'Bearish')) + '</div>';
    h += '<div class="card"><h3>Order blocks (unbroken)</h3>' + tbl(a.ob, z => row(z.type, z, z.type === 'bull' ? 'Bullish' : 'Bearish')) + '</div>';
    h += '<div class="card"><h3>Support and resistance zones</h3>' + tbl(a.zones, z => '<tr><td class="' + (z.kind === 'support' ? 'zbull' : 'zbear') + '">' + (z.kind === 'support' ? 'Support' : 'Resistance') + ' (' + z.touches + ' touches)</td><td class="num">' + z.bottom.toFixed(d) + ' - ' + z.top.toFixed(d) + '</td><td class="num">' + dist(S.symbol, Math.abs(z.mid - pr)) + '</td></tr>') + '</div>';
    h += '<p class="disc">Last closed price ' + pr.toFixed(d) + ' on the ' + TF_LABEL[tf] + ' chart. Zones are drawn on the Chart tab.</p>';
    el.innerHTML = h; tfButtons($('#z-tfs'), tf, pick); el.scrollTop = st0;
  }

  let tvKey = '';
  function renderTV(force) {
    tfButtons($('#tv-tfs'), S.tvTf, tf => { S.tvTf = tf; save(); renderTV(true); });
    const key = S.symbol + '|' + S.tvTf; if (!force && key === tvKey) return; tvKey = key;
    const box = $('#tvbox'); box.innerHTML = '';
    const wrap = document.createElement('div'); wrap.className = 'tradingview-widget-container'; wrap.style.height = '100%';
    const inner = document.createElement('div'); inner.className = 'tradingview-widget-container__widget'; inner.style.height = '100%'; wrap.appendChild(inner);
    const s = document.createElement('script'); s.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js'; s.async = true;
    s.text = JSON.stringify({ autosize: true, symbol: TV_SYM[S.symbol] || ('FX:' + S.symbol), interval: TV_INT[S.tvTf], timezone: 'Africa/Nairobi', theme: 'dark', style: '1', locale: 'en', allow_symbol_change: true, hide_side_toolbar: false, calendar: false, support_host: 'https://www.tradingview.com' });
    wrap.appendChild(s); box.appendChild(wrap);
    setTimeout(function () { if (!box.querySelector('iframe')) box.insertAdjacentHTML('beforeend', '<p class="muted pad">TradingView did not load. Check your internet connection.</p>'); }, 9000);
  }

  function renderAlerts() {
    const el = $('#tab-alerts'), a = S.alerts, st0 = el.scrollTop;
    const sw = (id, label, sub, on) => '<div class="sw"><div>' + label + '<div class="muted">' + sub + '</div></div><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '></div>';
    const perm = isApp ? 'Android notifications' : ('Notification' in window ? Notification.permission : 'unsupported');
    const syncLine = syncOn() ? (syncOk ? 'Synced with your PC: the watch list, timeframes, Telegram switch and alert history are shared by all your devices, and every device gets each alert once. Sound, vibration and notification switches stay on each device.' : 'Sync is offline: this device cannot reach the PC server.') : !hasServer() ? 'Optional: enter your Windows app address in Settings to sync with your PC.' : 'Sync is off in demo mode.';
    let h = '<div class="card"><h3>Alerts</h3><p class="muted" style="margin-top:0"><span class="chip ' + (syncOn() && syncOk ? 'ok' : 'warn') + '">' + (syncOn() && syncOk ? 'SYNCED' : 'NOT SYNCED') + '</span> ' + esc(syncLine) + '</p><p class="muted" style="margin-top:0"><b>Setup ready</b>: a key level was broken by a big candle and retested. <b>Order confirmed</b>: every KSS step is met (fractal at the 50 EMA, SL, 3R). Alerts follow the overall bias and fire once per setup.</p>' +
      sw('a-sound', 'Sound', 'Two beeps for setup ready, a rising melody for order confirmed', a.sound) +
      sw('a-vib', 'Vibration', 'Phones only', a.vibrate) +
      sw('a-note', 'Notifications', 'Permission: ' + perm + (!isApp && location.protocol === 'http:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1' ? '. Needs https or localhost: see the README' : ''), a.notify) +
      sw('a-tg', 'Telegram message', 'Sent by the PC server so your phone buzzes even when this app is closed (set up in config.json)', a.telegram) +
      sw('a-awake', 'Keep screen on', 'Stops the phone sleeping so alerts keep working', a.awake) +
      sw('a-m5', 'Watch the 5M chart', '', a.tfs.M5) + sw('a-m1', 'Watch the 1M chart', '', a.tfs.M1) +
      '</div><div class="card"><h3>Pairs to watch</h3><div class="syms">' + SYMBOLS.map(s => '<label><input type="checkbox" data-w="' + s + '"' + (a.watch.indexOf(s) >= 0 ? ' checked' : '') + '>' + s + '</label>').join('') + '</div>' +
      '<p class="muted">The pair selected at the top is always watched. Each extra pair adds data traffic.' + (S.mode === 'twelve' ? ' With Twelve Data only the selected pair is watched (free plan limits).' : '') + '</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="a-enable">Enable and test</button><button class="btn alt" id="a-t1">Test: setup ready</button><button class="btn alt" id="a-t2">Test: order confirmed</button></div>' +
      '<p class="muted">Alerts only work while this app is open (PC window or phone with the screen on). Use Telegram for alerts while it is closed.</p></div>';
    h += '<div class="card"><h3>Alert history</h3>' + (history.length ? history.slice(0, 40).map(x => '<div class="hist"><b class="' + x.kind + '">' + esc(x.title) + '</b><div class="muted">' + eat(x.t, true) + ' EAT · ' + esc(x.body) + '</div></div>').join('') : '<p class="muted">No alerts yet.</p>') +
      (history.length ? '<button class="btn alt" id="a-clear" style="margin-top:8px">Clear history</button>' : '') + '</div>';
    el.innerHTML = h; el.scrollTop = st0;
    const bind = (id, fn, sync) => { const x = $('#' + id, el); if (x) x.onchange = () => { fn(x.checked); save(); applyWake(); if (sync) pushPrefs(); }; };
    bind('a-sound', v => a.sound = v); bind('a-vib', v => a.vibrate = v); bind('a-tg', v => a.telegram = v, true); bind('a-awake', v => a.awake = v);
    bind('a-m5', v => a.tfs.M5 = v, true); bind('a-m1', v => a.tfs.M1 = v, true);
    $('#a-note', el).onchange = async function () { a.notify = this.checked ? await askNotify() : false; save(); renderAlerts(); };
    el.querySelectorAll('[data-w]').forEach(c => c.onchange = () => { const s = c.dataset.w; a.watch = a.watch.filter(x => x !== s); if (c.checked) a.watch.push(s); save(); pushPrefs(); startStream(); refresh(false); });
    $('#a-enable', el).onclick = async function () {
      audio(); a.notify = await askNotify(); save();
      fire({ kind: 'SETUP', title: 'Test alert', body: 'If you can hear this, sound alerts work.', key: 'test' }); renderAlerts();
    };
    $('#a-t1', el).onclick = () => fire({ kind: 'SETUP', title: 'SETUP READY: BUY ' + S.symbol + ' 5M (test)', body: 'Level broken and retested. Waiting for a fractal at the 50 EMA.', key: 'test1' });
    $('#a-t2', el).onclick = () => fire({ kind: 'ORDER', title: 'ORDER CONFIRMED: BUY ' + S.symbol + ' 5M (test)', body: 'Entry, SL on the 100 EMA, TP at 3R. Move SL to break even at +1R.', key: 'test2' });
    const cl = $('#a-clear', el); if (cl) cl.onclick = () => { history = []; localStorage.setItem('kss.history', '[]'); if (syncOn() && syncOk) post('/api/sync/clear', {}).catch(() => {}); renderAlerts(); };
  }

  function renderSettings() {
    const el = $('#tab-settings'), m = S.mode, st0 = el.scrollTop;
    const hook = (baseUrl() || location.origin) + '/api/tv-webhook?key=YOUR_ACCESS_KEY';
    el.innerHTML = '<div class="card"><h3>Data source</h3><div class="radio">' +
      [['direct', 'Phone only (free, no PC needed)'], ['bridge', 'MT5 / Exness (PC server)'], ['twelve', 'Twelve Data (phone only)'], ['demo', 'Demo (simulated)']].map(a => '<label><input type="radio" name="mode" value="' + a[0] + '"' + (m === a[0] ? ' checked' : '') + '>' + a[1] + '</label>').join('') + '</div>' +
      '<div class="field" id="f-server"><label>Windows app address (optional: only to sync with your PC. Leave blank to run on this phone alone)</label><input type="text" id="server" placeholder="http://192.168.1.20:8000" value="' + esc(S.server) + '"></div>' +
      '<div class="field" id="f-key"><label>Access key (only if you set one in config.json)</label><input type="password" id="key" value="' + esc(S.key) + '"></div>' +
      '<div class="field" id="f-td"><label>Twelve Data API key (free key from twelvedata.com)</label><input type="password" id="tdkey" value="' + esc(S.tdKey) + '"></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="apply">Save and reload data</button><button class="btn alt" id="test">Test connection</button></div><p class="muted" id="testout"></p></div>' +
      '<div class="card"><h3>Sync and phone setup</h3><p class="muted" style="margin-top:0">' +
        (isApp ? 'This Android app works fully on its own. To keep it in step with the Windows app, type the Windows app address above: alerts, watch list and history then sync, and each app still runs without the other. ' : '') +
        (syncOn() ? (syncOk ? '<span class="chip ok">SYNCED</span> Your devices share the alert history, watch list and alerts. ' : '<span class="chip warn">NOT SYNCED</span> Cannot reach the PC server. ') : 'Not synced: no Windows app address entered (the app still works on its own). ') + '</p>' +
        (serverInfo && serverInfo.lan_url ? '<p class="muted">Address of your PC on this Wi-Fi (type it into your phone app or browser):</p><pre class="code">' + esc(serverInfo.lan_url) + '</pre>' : '') +
        '<p class="muted">Away from home, or for notifications without the Chrome setting: install the free Tailscale app on the PC and the phone, then run <b>tailscale serve --bg 8000</b> on the PC. Use the https address it prints.</p></div>' +
      mt5Card() +
      '<div class="card"><h3>TradingView</h3><p class="muted" style="margin-top:0">The TV tab shows a live TradingView chart. TradingView does not let apps read its chart data, so MT5 supplies the numbers. You can also send TradingView alerts into this app: create an alert, tick Webhook URL and paste this address (needs a TradingView plan with webhooks and a public https address to your PC, and an access key in config.json). The file tradingview/KSS_Ultimate.pine is an indicator that raises those alerts.</p><pre class="code">' + esc(hook) + '</pre></div>' +
      '<div class="card"><h3>Install this app</h3><p class="muted" id="installnote">Windows: open this page in Edge or Chrome and use the install icon in the address bar. Android: Chrome menu, then Install app (or Add to Home screen).</p><button class="btn" id="install" hidden>Install app</button></div>' +
      '<div class="card"><h3>About</h3><p class="muted">KSS Ultimate Strategy v1.2. Bias: 15M, 30M, 1H, 4H, 1D, 1W (weights 1, 1, 2, 2, 3, 3). Entries: 1M and 5M. EMAs 20/50/100, fractals, SL on the 100 EMA, TP at 3R, break even at +1R. Times are East Africa Time (UTC+3).</p></div>';
    const toggle = () => {
      const v = el.querySelector('input[name=mode]:checked').value;
      $('#f-server').style.display = $('#f-key').style.display = (v === 'bridge' || v === 'direct') ? '' : 'none'; $('#f-td').style.display = v === 'twelve' ? '' : 'none';
    };
    el.querySelectorAll('input[name=mode]').forEach(r => r.onchange = toggle); toggle();
    const apply = () => { S.mode = el.querySelector('input[name=mode]:checked').value; S.server = $('#server').value; S.key = $('#key').value; S.tdKey = $('#tdkey').value; save(); };
    $('#apply').onclick = async () => { apply(); sourceSeen = ''; lastError = ''; health = null; Object.keys(store).forEach(k => delete store[k]); Object.keys(ticks).forEach(k => delete ticks[k]); await pullSync(); startStream(); loadHealth(); refresh(true); renderSettings(); };
    $('#test').onclick = async () => {
      apply(); const out = $('#testout'); out.textContent = 'Testing...';
      try { const r = await feedFor(S.mode)(S.symbol, 'M5');
        out.textContent = 'OK: ' + r.candles.length + ' candles from ' + r.source + '. Last candle ' + eat(r.candles[r.candles.length - 1].t, true) + ' EAT.'; }
      catch (e) { out.textContent = 'Failed: ' + (e.message || e) + (S.mode === 'bridge' ? ' (Is the PC server running and on the same Wi-Fi?)' : ''); }
    };
    const om = $('#openmt5'); if (om) om.onclick = () => openApp('com.metaquotes.metatrader5', 'MetaTrader 5');
    const oe = $('#openex'); if (oe) oe.onclick = () => openApp('com.exness.android.pa', 'Exness Trade');
    const mc = $('#mt5check'); if (mc) mc.onclick = () => { health = null; renderSettings(); loadHealth(); };
    if (deferredInstall) $('#install').hidden = false;
    $('#install').onclick = async () => { if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; $('#install').hidden = true; } };
    el.scrollTop = st0;
  }

  function renderAll() {
    renderHeader();
    const tab = document.querySelector('.tab.active').id;
    if (tab === 'tab-dash') renderDash(); else if (tab === 'tab-chart') renderChart(); else if (tab === 'tab-zones') renderZones();
  }

  // ---------------------------------------------------------------- boot
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; const b = $('#install'); if (b) b.hidden = false; });

  function showTab(name) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    if (name === 'chart') { renderChart(); setTimeout(() => chart.draw(), 30); }
    else if (name === 'tv') renderTV(false);
    else if (name === 'settings') { renderSettings(); if (S.mode === 'bridge' && (!health || nowSec() - healthAt > 120)) loadHealth(); }
    else if (name === 'zones') renderZones();
    else if (name === 'alerts') { unread = 0; updateBadge(); renderAlerts(); }
    else renderDash();
  }

  function boot() {
    const sel = $('#symbol'); sel.innerHTML = SYMBOLS.map(s => '<option>' + s + '</option>').join(''); sel.value = S.symbol;
    sel.onchange = () => { S.symbol = sel.value; save(); tvKey = ''; renderAll(); startStream(); if ($('#tab-tv').classList.contains('active')) renderTV(true); refresh(false); };
    chart = new window.KSSChart($('#cv'));
    $('#zin').onclick = () => chart.zoom(0.8); $('#zout').onclick = () => chart.zoom(1.25); $('#zreset').onclick = () => chart.reset();
    document.querySelectorAll('nav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
    renderDash(); renderSettings(); renderTicker(); updateBadge();
    if (isApp) { try { LN.createChannel({ id: 'kss-alerts', name: 'KSS alerts', description: 'Setup ready and order confirmed', importance: 5, visibility: 1, vibration: true }); } catch (e) { /* ignore */ } }
    pullSync().then(() => { renderAll(); return refresh(true); }).then(startStream); setInterval(() => refresh(false), 5000);
    setInterval(renderTicker, 1000);
    loadHealth(); setInterval(loadHealth, 5 * 60 * 1000);
    applyWake();
    if (!isApp && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.KSSApp = { fire: fire, present: present, pullSync: pullSync, applyTick: applyTick, store: store, state: () => ({ S: S, ticks: ticks, health: health, history: history }), checkAlerts: checkAlerts };
  boot();
})();
