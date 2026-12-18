/* KSS Ultimate Strategy - analysis engine (runs in the browser and in Node for tests).
   Candle = {t: unix seconds, o, h, l, c}. Rule-based: no prediction is guaranteed. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KSS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TF_ORDER = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];
  const BIAS_TFS = ['M15', 'M30', 'H1', 'H4', 'D1', 'W1'];
  const ENTRY_TFS = ['M1', 'M5'];
  const WEIGHTS = { W1: 3, D1: 3, H4: 2, H1: 2, M30: 1, M15: 1 };
  const BIAS_THRESHOLD = 0.35;
  const RR = 3;

  function ema(values, period) {
    const k = 2 / (period + 1), out = new Array(values.length);
    let prev = values[0];
    for (let i = 0; i < values.length; i++) { prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k); out[i] = prev; }
    return out;
  }

  function atr(c, n) {
    n = n || 14;
    const out = new Array(c.length); let prev = null;
    for (let i = 0; i < c.length; i++) {
      const tr = i === 0 ? c[i].h - c[i].l : Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
      prev = prev === null ? tr : (prev * (n - 1) + tr) / n;
      out[i] = prev;
    }
    return out;
  }

  // Williams fractal (5 candles). 'up' = swing high, 'down' = swing low. Confirmed 2 candles later.
  function fractals(c) {
    const out = [];
    for (let i = 2; i < c.length - 2; i++) {
      if (c[i].h > c[i - 1].h && c[i].h > c[i - 2].h && c[i].h > c[i + 1].h && c[i].h > c[i + 2].h) out.push({ i: i, type: 'up', price: c[i].h });
      if (c[i].l < c[i - 1].l && c[i].l < c[i - 2].l && c[i].l < c[i + 1].l && c[i].l < c[i + 2].l) out.push({ i: i, type: 'down', price: c[i].l });
    }
    return out;
  }

  function trendBias(c) {
    if (!c || c.length < 110) return { dir: 0, label: 'NO DATA', why: 'Need at least 110 candles', stack: 'mixed' };
    const closes = c.map(x => x.c), n = c.length - 1;
    const e20 = ema(closes, 20), e50 = ema(closes, 50), e100 = ema(closes, 100), a = atr(c, 14)[n];
    const close = closes[n];
    const stackBull = e20[n] > e50[n] && e50[n] > e100[n];
    const stackBear = e20[n] < e50[n] && e50[n] < e100[n];
    const slope = a > 0 ? (e50[n] - e50[n - 10]) / a : 0;
    let dir = 0, why;
    if (stackBull && close > e50[n] && slope > 0) { dir = 1; why = '20>50>100 EMA, price above, rising'; }
    else if (stackBear && close < e50[n] && slope < 0) { dir = -1; why = '20<50<100 EMA, price below, falling'; }
    else why = stackBull ? 'Bull stack but price or slope disagree' : stackBear ? 'Bear stack but price or slope disagree' : 'EMAs tangled';
    return { dir: dir, label: dir > 0 ? 'BULLISH' : dir < 0 ? 'BEARISH' : 'NEUTRAL', why: why,
      stack: stackBull ? 'bull' : stackBear ? 'bear' : 'mixed', close: close, e20: e20[n], e50: e50[n], e100: e100[n], slope: slope };
  }

  function overallBias(dirByTf) {
    let sum = 0, tot = 0, bull = 0, bear = 0, neu = 0, cov = 0;
    BIAS_TFS.forEach(tf => {
      const d = dirByTf[tf];
      if (d === undefined || d === null) return;
      cov++; tot += WEIGHTS[tf]; sum += WEIGHTS[tf] * d;
      if (d > 0) bull++; else if (d < 0) bear++; else neu++;
    });
    if (cov < 3) return { dir: 0, label: 'NO DATA', score: 0, bull: bull, bear: bear, neutral: neu, coverage: cov };
    const score = sum / tot;
    const dir = score >= BIAS_THRESHOLD ? 1 : score <= -BIAS_THRESHOLD ? -1 : 0;
    return { dir: dir, label: dir > 0 ? 'BULLISH' : dir < 0 ? 'BEARISH' : 'NEUTRAL', score: score, bull: bull, bear: bear, neutral: neu, coverage: cov };
  }

  // Fair value gaps: a 3-candle imbalance where candle 1 and candle 3 do not overlap.
  function fvgs(c, A) {
    const out = [];
    for (let i = 2; i < c.length; i++) {
      const a = A[i] || 0;
      if (c[i].l > c[i - 2].h) {
        const bottom = c[i - 2].h, top = c[i].l;
        if (top - bottom < 0.1 * a) continue;
        let filled = false, touched = false;
        for (let j = i + 1; j < c.length; j++) { if (c[j].l <= bottom) { filled = true; break; } if (c[j].l < top) touched = true; }
        out.push({ type: 'bull', top: top, bottom: bottom, i: i - 1, t: c[i - 1].t, filled: filled, touched: touched });
      } else if (c[i].h < c[i - 2].l) {
        const top = c[i - 2].l, bottom = c[i].h;
        if (top - bottom < 0.1 * a) continue;
        let filled = false, touched = false;
        for (let j = i + 1; j < c.length; j++) { if (c[j].h >= top) { filled = true; break; } if (c[j].h > bottom) touched = true; }
        out.push({ type: 'bear', top: top, bottom: bottom, i: i - 1, t: c[i - 1].t, filled: filled, touched: touched });
      }
    }
    return out;
  }

  function avgBody(c, end, n) {
    n = n || 20; let s = 0, k = 0;
    for (let i = Math.max(0, end - n); i < end; i++) { s += Math.abs(c[i].c - c[i].o); k++; }
    return k ? s / k : 0;
  }

  // Order block: last opposite candle before a big displacement candle that breaks recent structure.
  function orderBlocks(c) {
    const out = [];
    for (let k = 12; k < c.length; k++) {
      const body = Math.abs(c[k].c - c[k].o), avg = avgBody(c, k, 20);
      if (avg === 0 || body < 1.5 * avg) continue;
      let hi = -Infinity, lo = Infinity;
      for (let q = k - 11; q < k; q++) { hi = Math.max(hi, c[q].h); lo = Math.min(lo, c[q].l); }
      if (c[k].c > c[k].o && c[k].c > hi) {
        for (let j = k - 1; j >= Math.max(0, k - 3); j--) if (c[j].c < c[j].o) {
          let broken = false, touched = false;
          for (let m = k + 1; m < c.length; m++) { if (c[m].c < c[j].l) { broken = true; break; } if (c[m].l <= c[j].h) touched = true; }
          out.push({ type: 'bull', top: c[j].h, bottom: c[j].l, i: j, t: c[j].t, broken: broken, touched: touched }); break;
        }
      } else if (c[k].c < c[k].o && c[k].c < lo) {
        for (let j = k - 1; j >= Math.max(0, k - 3); j--) if (c[j].c > c[j].o) {
          let broken = false, touched = false;
          for (let m = k + 1; m < c.length; m++) { if (c[m].c > c[j].h) { broken = true; break; } if (c[m].h >= c[j].l) touched = true; }
          out.push({ type: 'bear', top: c[j].h, bottom: c[j].l, i: j, t: c[j].t, broken: broken, touched: touched }); break;
        }
      }
    }
    return out;
  }

  // Support/resistance zones: clusters of confirmed fractals (2+ touches).
  function srZones(c, A, fr) {
    const n = c.length; if (n < 30) return [];
    const a = A[n - 1], tol = 0.6 * a, pad = 0.1 * a;
    const pts = fr.filter(f => f.i >= n - 400).sort((x, y) => x.price - y.price);
    const groups = []; let g = [];
    pts.forEach(p => { if (g.length && p.price - g[g.length - 1].price > tol) { groups.push(g); g = []; } g.push(p); });
    if (g.length) groups.push(g);
    const last = c[n - 1].c;
    return groups.filter(x => x.length >= 2).map(x => {
      const lo = x[0].price, hi = x[x.length - 1].price;
      const top = hi + pad, bottom = lo - pad, mid = (top + bottom) / 2;
      return { top: top, bottom: bottom, mid: mid, touches: x.length, idx: x.map(p => p.i),
        kind: mid > last ? 'resistance' : 'support', lastI: Math.max.apply(null, x.map(p => p.i)) };
    });
  }

  function mirror(c) { return c.map(x => ({ t: x.t, o: -x.o, h: -x.l, l: -x.h, c: -x.c })); }

  // KSS buy logic. For sells the candles are mirrored, this runs, and the prices are mirrored back.
  function buyLogic(c) {
    const n = c.length, closes = c.map(x => x.c);
    const e50 = ema(closes, 50), e100 = ema(closes, 100), A = atr(c, 14), fr = fractals(c), zones = srZones(c, A, fr);
    const steps = [];
    const res = { steps: steps, status: 'NO SETUP', plan: null, level: null, fractalIndex: null, note: '', stage: 0, keys: null };
    const last = n - 1, a = A[last];

    // Steps 1-2: a key level broken by ONE BIG candlestick (not a small one).
    let best = null;
    zones.forEach(z => {
      for (let k = last; k >= Math.max(21, n - 80); k--) {
        const body = c[k].c - c[k].o, avg = avgBody(c, k, 20);
        if (body > 0 && avg > 0 && body >= 1.5 * avg && c[k].c > z.top && c[k - 1].c <= z.top) {
          const before = z.idx.filter(i => i < k - 2).length;
          if (before >= 2 && (!best || k > best.k)) best = { z: z, k: k };
          break;
        }
      }
    });
    if (!best) {
      steps.push({ name: 'Key level broken by a big candlestick', ok: false, detail: 'No level broken by a big candle in the last 80 candles' });
      res.note = 'Waiting for a big-candlestick breakout of a key level.';
      return res;
    }
    const z = best.z, k = best.k;
    steps.push({ name: 'Key level broken by a big candlestick', ok: true, detail: 'Level ' + z.bottom.toFixed(5) + ' to ' + z.top.toFixed(5) + ', break candle ' + (n - 1 - k) + ' candles ago' });
    res.level = { top: z.top, bottom: z.bottom, breakIndex: k };
    res.stage = 1; res.keys = { breakT: c[k].t, breakAge: last - k };

    // Step 3: retest of the level (and a failed-breakout check).
    let failed = false, m = -1;
    for (let j = k + 1; j <= last; j++) {
      if (c[j].c < z.bottom - 0.25 * A[j]) { failed = true; break; }
      if (m < 0 && c[j].l <= z.top + 0.25 * A[j]) m = j;
    }
    if (failed) {
      steps.push({ name: 'Retest of the level holds', ok: false, detail: 'Price closed back through the level: breakout failed' });
      res.note = 'Breakout failed. Wait for a new setup.'; return res;
    }
    if (m < 0) {
      steps.push({ name: 'Retest of the level', ok: false, detail: 'Price has not come back to the level yet' });
      res.status = 'WAITING'; res.note = 'Breakout done. Waiting for price to retrace to ' + z.top.toFixed(5) + '.'; return res;
    }
    steps.push({ name: 'Retest of the level', ok: true, detail: 'Price retraced to the level ' + (n - 1 - m) + ' candles ago' });
    res.level.retestIndex = m;
    res.stage = 2; res.keys.retestAge = last - m;

    // Step 4: fractal (swing low) forming at the 50 EMA.
    let f = -1;
    fr.forEach(p => {
      if (p.type !== 'down' || p.i < Math.max(k + 1, m - 1) || p.i > n - 3) return;
      if (Math.abs(c[p.i].l - e50[p.i]) <= 0.6 * A[p.i] && c[p.i].c >= e50[p.i] - 0.3 * A[p.i]) f = p.i;
    });
    if (f < 0) {
      steps.push({ name: 'Fractal low confirmed at the 50 EMA', ok: false, detail: 'No fractal low at the 50 EMA yet' });
      res.status = 'WAITING'; res.note = 'Retest in progress. Waiting for a fractal at the 50 EMA.'; return res;
    }
    res.fractalIndex = f;
    res.stage = 3; res.keys.fractalT = c[f].t;
    const age = last - f;
    steps.push({ name: 'Fractal low confirmed at the 50 EMA', ok: age <= 8, detail: 'Fractal ' + age + ' candles ago' + (age > 8 ? ' (too old, skip)' : '') });
    if (age > 8) { res.note = 'The fractal is too old. Wait for a new setup.'; return res; }

    // Step 5: SL on the 100 EMA, TP at 3R, 3R must fit before the next resistance.
    const entry = c[last].c, sl = e100[last] - 0.1 * a;
    if (sl >= entry) {
      steps.push({ name: 'SL on the 100 EMA below entry', ok: false, detail: 'Price is below the 100 EMA' });
      res.note = 'Price is below the 100 EMA, so there is no valid stop loss.'; return res;
    }
    const risk = entry - sl, tp = entry + RR * risk, beAt = entry + risk;
    steps.push({ name: 'SL on the 100 EMA below entry', ok: true, detail: 'Risk (1R) = ' + risk.toFixed(5) });
    const blocker = zones.filter(q => q.bottom > entry && q.bottom < tp).sort((x, y) => x.bottom - y.bottom)[0];
    const inRes = zones.some(q => q.mid > entry && entry >= q.bottom && entry <= q.top);
    steps.push({ name: '3R fits and not buying at the top', ok: !blocker && !inRes,
      detail: inRes ? 'Entry is inside a resistance zone' : blocker ? 'Resistance at ' + blocker.bottom.toFixed(5) + ' is inside 3R' : 'Clear to 3R' });
    res.plan = { entry: entry, sl: sl, tp: tp, beAt: beAt, risk: risk, rr: RR };
    if (blocker || inRes) { res.note = 'Skip: 3R does not fit before the next level.'; return res; }
    res.status = 'READY'; res.stage = 4; res.note = 'All KSS steps are met. Take the entry on the 1M or 5M chart.';
    return res;
  }

  function signal(candles, dir) {
    if (!dir) return { side: null, status: 'NO TRADE', steps: [], plan: null, level: null, fractalIndex: null, stage: 0, keys: null, note: 'Overall bias is neutral. No trade.' };
    const side = dir > 0 ? 'BUY' : 'SELL';
    if (candles.length < 130) return { side: side, status: 'NO DATA', steps: [], plan: null, level: null, fractalIndex: null, stage: 0, keys: null, note: 'Need at least 130 candles.' };
    let r;
    if (dir > 0) r = buyLogic(candles);
    else {
      r = buyLogic(mirror(candles));
      if (r.plan) r.plan = { entry: -r.plan.entry, sl: -r.plan.sl, tp: -r.plan.tp, beAt: -r.plan.beAt, risk: r.plan.risk, rr: r.plan.rr };
      if (r.level) r.level = { top: -r.level.bottom, bottom: -r.level.top, breakIndex: r.level.breakIndex, retestIndex: r.level.retestIndex };
      const flip = s => s.replace(/Level -(\d+\.\d+) to -(\d+\.\d+)/, function (m, a, b) { return 'Level ' + b + ' to ' + a; }).replace(/-(\d+\.\d+)/g, '$1').replace('broken by a big', 'broken below by a big').replace('Fractal low', 'Fractal high')
        .replace('below entry', 'above entry').replace('not buying at the top', 'not selling at the bottom')
        .replace('resistance', 'support').replace('Price is below the 100 EMA', 'Price is above the 100 EMA').replace('breakout', 'breakdown')
        .replace('a fractal at', 'a fractal high at').replace('Price closed back through', 'Price closed back through');
      r.steps = r.steps.map(s => ({ name: flip(s.name), ok: s.ok, detail: flip(s.detail) }));
      r.note = flip(r.note);
    }
    r.side = side;
    return r;
  }

  // Walk-forward test of the KSS signal. Bias proxy = EMA stack of the same chart (higher timeframes are not replayed).
  function backtest(candles, opts) {
    opts = opts || {};
    const maxBars = opts.maxBars || 1500;
    const c = candles.length > maxBars ? candles.slice(candles.length - maxBars) : candles;
    const trades = []; let openUntil = -1;
    for (let i = 130; i < c.length - 1; i++) {
      if (i <= openUntil) continue;
      const slice = c.slice(0, i + 1);
      const dir = trendBias(slice).dir; if (!dir) continue;
      const s = signal(slice, dir);
      if (s.status !== 'READY' || s.fractalIndex !== i - 2) continue;
      const p = s.plan; let sl = p.sl, r = null, exit = c.length - 1, beDone = false;
      for (let j = i + 1; j < c.length; j++) {
        const hit = dir > 0 ? c[j].l <= sl : c[j].h >= sl;
        const tp = dir > 0 ? c[j].h >= p.tp : c[j].l <= p.tp;
        if (hit) { r = beDone ? 0 : -1; exit = j; break; }   // SL is assumed first if both touch in one candle
        if (tp) { r = p.rr; exit = j; break; }
        if (!beDone && (dir > 0 ? c[j].h >= p.beAt : c[j].l <= p.beAt)) { beDone = true; sl = p.entry; }
      }
      openUntil = exit;
      if (r === null) continue; // still open at the end of the data
      trades.push({ i: i, t: c[i].t, side: dir > 0 ? 'BUY' : 'SELL', r: r });
    }
    const wins = trades.filter(t => t.r > 0).length, losses = trades.filter(t => t.r < 0).length, be = trades.filter(t => t.r === 0).length;
    const sum = trades.reduce((s, t) => s + t.r, 0);
    let peak = 0, run = 0, dd = 0; trades.forEach(t => { run += t.r; peak = Math.max(peak, run); dd = Math.max(dd, peak - run); });
    return { trades: trades, count: trades.length, wins: wins, losses: losses, breakeven: be,
      winRate: wins + losses ? wins / (wins + losses) : 0, avgR: trades.length ? sum / trades.length : 0,
      totalR: sum, maxDrawdownR: dd, bars: c.length };
  }


  // Kaufman efficiency ratio: 1 = straight line, 0 = pure chop.
  function efficiency(c, n) {
    n = n || 20; const L = c.length - 1; if (L < n) return 0;
    let path = 0; for (let i = L - n + 1; i <= L; i++) path += Math.abs(c[i].c - c[i - 1].c);
    return path ? Math.abs(c[L].c - c[L - n].c) / path : 0;
  }

  // Market phase of one chart: CONTINUATION, PULLBACK or RANGING.
  function phase(c) {
    if (!c || c.length < 110) return { phase: 'NO DATA', dir: 0, er: 0, detail: 'Need at least 110 candles' };
    const n = c.length - 1, closes = c.map(x => x.c);
    const e20 = ema(closes, 20), e50 = ema(closes, 50), e100 = ema(closes, 100), a = atr(c, 14)[n];
    const er = efficiency(c, 50), close = closes[n];
    const slope = a > 0 ? (e50[n] - e50[n - 10]) / a : 0;
    const stackBull = e20[n] > e50[n] && e50[n] > e100[n], stackBear = e20[n] < e50[n] && e50[n] < e100[n];
    const trend = stackBull && slope > 0 ? 1 : stackBear && slope < 0 ? -1 : 0;
    if (!trend) return { phase: 'RANGING', dir: 0, er: er, detail: 'No clean trend: the EMAs are tangled or flat' };
    if (er < 0.2) return { phase: 'RANGING', dir: 0, er: er, detail: 'Choppy: price is going nowhere over the last 50 candles (efficiency ' + er.toFixed(2) + ')' };
    const pullback = trend > 0 ? close < e20[n] : close > e20[n];
    if (!pullback) return { phase: 'CONTINUATION', dir: trend, er: er, detail: (trend > 0 ? 'Uptrend' : 'Downtrend') + ' continuing: price is on the trend side of the 20 EMA' };
    const deep = trend > 0 ? close < e100[n] : close > e100[n];
    const mid = trend > 0 ? close < e50[n] : close > e50[n];
    return { phase: 'PULLBACK', dir: trend, er: er, detail: (trend > 0 ? 'Pullback in an uptrend ' : 'Pullback in a downtrend ') + (deep ? 'beyond the 100 EMA: trend at risk' : mid ? 'into the 50 EMA zone' : 'shallow, between the 20 and 50 EMA') };
  }

  // Overall phase from the higher timeframes (same weights as the bias).
  function overallPhase(byTf) {
    const w = { CONTINUATION: 0, PULLBACK: 0, RANGING: 0 }; let tot = 0, cov = 0;
    BIAS_TFS.forEach(tf => { const p = byTf[tf]; if (!p || w[p] === undefined) return; w[p] += WEIGHTS[tf]; tot += WEIGHTS[tf]; cov++; });
    if (cov < 3) return { phase: 'NO DATA', share: 0, weights: w, coverage: cov, advice: 'Loading the timeframes...' };
    let best = 'RANGING';
    ['CONTINUATION', 'PULLBACK', 'RANGING'].forEach(k => { if (w[k] > w[best] || (w[k] === w[best] && k === 'PULLBACK')) best = k; });
    const advice = best === 'CONTINUATION' ? 'The higher timeframes are trending. Look for a big-candlestick break of a key level, then the retest.'
      : best === 'PULLBACK' ? 'The higher timeframes are pulling back inside the trend. Wait for the retest and a fractal at the 50 EMA.'
      : 'The higher timeframes are ranging. Trade only at key levels: do not buy at the top, do not sell at the bottom.';
    return { phase: best, share: w[best] / tot, weights: w, coverage: cov, advice: advice };
  }

  // Full analysis of one timeframe. Pass CLOSED candles only (drop the forming candle first).
  function analyze(candles) {
    const A = atr(candles, 14), closes = candles.map(x => x.c), fr = fractals(candles);
    const e20 = ema(closes, 20), e50 = ema(closes, 50), e100 = ema(closes, 100);
    const n = candles.length, from = Math.max(0, n - 400);
    const f = fvgs(candles, A).filter(x => x.i >= from && !x.filled);
    const ob = orderBlocks(candles).filter(x => x.i >= from && !x.broken);
    const zones = srZones(candles, A, fr);
    const price = n ? candles[n - 1].c : 0;
    const near = (a, b) => Math.abs((a.top + a.bottom) / 2 - price) - Math.abs((b.top + b.bottom) / 2 - price);
    return { bias: trendBias(candles), phase: phase(candles), e20: e20, e50: e50, e100: e100, atr: A, fractals: fr,
      fvg: f.sort(near), ob: ob.sort(near), zones: zones.sort(near), price: price };
  }

  return { TF_ORDER: TF_ORDER, BIAS_TFS: BIAS_TFS, ENTRY_TFS: ENTRY_TFS, WEIGHTS: WEIGHTS, BIAS_THRESHOLD: BIAS_THRESHOLD, RR: RR,
    ema: ema, atr: atr, fractals: fractals, trendBias: trendBias, overallBias: overallBias, fvgs: fvgs, orderBlocks: orderBlocks,
    srZones: srZones, phase: phase, overallPhase: overallPhase, efficiency: efficiency, signal: signal, backtest: backtest, analyze: analyze, mirror: mirror };
});
