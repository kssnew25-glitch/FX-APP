const assert = require('assert');
const K = require('../web/js/engine.js');

function rng(seed) { let a = seed >>> 0; return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function series(n, seed, drift, vol, start) {
  const r = rng(seed), out = []; let p = start || 1.1, t = 1700000000;
  let regime = drift;
  for (let i = 0; i < n; i++) {
    if (i % 90 === 0) regime = drift * (r() < 0.5 ? 1 : -1) * (r() < 0.3 ? 0 : 1);
    const o = p, mv = regime + (r() - 0.5) * vol * 2 + (r() < 0.04 ? (r() - 0.5) * vol * 8 : 0);
    const c = o + mv, h = Math.max(o, c) + r() * vol, l = Math.min(o, c) - r() * vol;
    out.push({ t: t + i * 300, o: o, h: h, l: l, c: c }); p = c;
  }
  return out;
}

// ema / atr / fractals
assert.deepStrictEqual(K.ema([1, 1, 1], 3), [1, 1, 1]);
const fr = K.fractals([1, 2, 5, 2, 1, 2, 1].map((v, i) => ({ t: i, o: v, h: v, l: v - 0.5, c: v })));
assert.ok(fr.some(f => f.type === 'up' && f.i === 2), 'up fractal at the peak');

// trend bias
const up = series(300, 1, 0.0004, 0.0003); for (let i = 1; i < up.length; i++) { up[i].o = up[i-1].c; }
const upT = []; let p = 1; for (let i = 0; i < 300; i++) { const o = p, c = p + 0.001; upT.push({ t: i, o: o, h: c + 0.0004, l: o - 0.0004, c: c }); p = c; }
assert.strictEqual(K.trendBias(upT).dir, 1, 'steady uptrend is bullish');
assert.strictEqual(K.trendBias(K.mirror(upT)).dir, -1, 'mirrored is bearish');
assert.strictEqual(K.trendBias(upT.slice(0, 50)).label, 'NO DATA');

// overall bias weights: 1W+1D bull (6) vs rest bear (6) => 0 neutral
let ob = K.overallBias({ W1: 1, D1: 1, H4: -1, H1: -1, M30: -1, M15: -1 });
assert.strictEqual(ob.dir, 0); assert.ok(Math.abs(ob.score) < 1e-9);
ob = K.overallBias({ W1: 1, D1: 1, H4: 1, H1: 1, M30: 0, M15: -1 });
assert.strictEqual(ob.dir, 1);
assert.strictEqual(K.overallBias({ W1: 1, D1: 1 }).label, 'NO DATA');

// fair value gap: candle1 high < candle3 low
const g = [{ t: 0, o: 1, h: 1.01, l: 0.99, c: 1.005 }, { t: 1, o: 1.005, h: 1.03, l: 1.004, c: 1.028 }, { t: 2, o: 1.028, h: 1.04, l: 1.02, c: 1.035 }, { t: 3, o: 1.035, h: 1.045, l: 1.03, c: 1.04 }];
const gf = K.fvgs(g, [0.01, 0.01, 0.01, 0.01]);
assert.strictEqual(gf.length, 1); assert.strictEqual(gf[0].type, 'bull'); assert.ok(Math.abs(gf[0].bottom - 1.01) < 1e-9 && Math.abs(gf[0].top - 1.02) < 1e-9 && !gf[0].filled);
const gf2 = K.fvgs(K.mirror(g), [0.01, 0.01, 0.01, 0.01]); assert.strictEqual(gf2[0].type, 'bear');

// order block: bearish candle then big bullish break of structure
const base = []; for (let i = 0; i < 20; i++) base.push({ t: i, o: 1, h: 1.002, l: 0.998, c: 1.0005 + (i % 2) * 0.0002 });
base.push({ t: 20, o: 1.001, h: 1.0012, l: 0.997, c: 0.9975 });
base.push({ t: 21, o: 0.9976, h: 1.012, l: 0.9975, c: 1.011 });
const obs = K.orderBlocks(base).filter(x => x.type === 'bull' && x.i === 20);
assert.strictEqual(obs.length, 1, 'bullish order block found');

// signal integrity + mirror symmetry on many random series
let ready = 0, waiting = 0, total = 0;
for (let s = 1; s <= 120; s++) {
  const c = series(420, s, 0.0003, 0.0004);
  for (const dir of [1, -1]) {
    for (const cut of [300, 360, 420]) {
      const sl = c.slice(0, cut), r = K.signal(sl, dir); total++;
      assert.ok(['READY', 'WAITING', 'NO SETUP'].includes(r.status), r.status);
      if (r.status === 'READY') ready++; if (r.status === 'WAITING') waiting++;
      if (r.plan) {
        const sgn = dir; const risk = Math.abs(r.plan.entry - r.plan.sl);
        assert.ok(sgn * (r.plan.entry - r.plan.sl) > 0, 'SL on the correct side');
        assert.ok(Math.abs(Math.abs(r.plan.tp - r.plan.entry) - 3 * risk) < 1e-9, 'TP = 3R');
        assert.ok(sgn * (r.plan.tp - r.plan.entry) > 0, 'TP on the correct side');
        assert.ok(Math.abs(Math.abs(r.plan.beAt - r.plan.entry) - risk) < 1e-9, 'BE trigger at +1R');
      }
    }
  }
  // mirror symmetry: a SELL on prices equals a BUY on mirrored prices
  const a = K.signal(c, -1), b = K.signal(K.mirror(c), 1);
  assert.strictEqual(a.status, b.status, 'mirror symmetry of status');
}
console.log('signals checked:', total, 'READY:', ready, 'WAITING:', waiting);

// backtest: runs, internally consistent
let trades = 0, wins = 0, losses = 0, be = 0, totalR = 0;
for (let s = 1; s <= 12; s++) {
  const c = series(1500, 100 + s, 0.0003, 0.0004), r = K.backtest(c);
  trades += r.count; wins += r.wins; losses += r.losses; be += r.breakeven; totalR += r.totalR;
  assert.strictEqual(r.wins + r.losses + r.breakeven, r.count);
}
console.log('backtest on random data: trades', trades, 'wins', wins, 'losses', losses, 'BE', be, 'totalR', totalR.toFixed(1));

// analyze returns zones without throwing
const an = K.analyze(series(500, 7, 0.0003, 0.0004));
assert.ok(an.zones.length >= 0 && Array.isArray(an.fvg) && Array.isArray(an.ob));
console.log('analyze OK: fvg', an.fvg.length, 'ob', an.ob.length, 'zones', an.zones.length, 'bias', an.bias.label);
// known real signals in the simulated data (found by search): both sides must reach READY with a valid plan
const rb = K.signal(series(1500, 8, 0.0003, 0.0004).slice(0, 982), 1);
assert.strictEqual(rb.status, 'READY'); assert.strictEqual(rb.side, 'BUY'); assert.ok(rb.steps.every(x => x.ok));
const rs = K.signal(series(1500, 1, 0.0003, 0.0004).slice(0, 877), -1);
assert.strictEqual(rs.status, 'READY'); assert.strictEqual(rs.side, 'SELL'); assert.ok(rs.steps.every(x => x.ok));
assert.ok(rs.plan.sl > rs.plan.entry && rs.plan.tp < rs.plan.entry, 'sell plan: SL above, TP below');
assert.ok(/Level 1\.03\d+ to 1\.03\d+/.test(rs.steps[0].detail) && parseFloat(rs.steps[0].detail.split(' ')[1]) < parseFloat(rs.steps[0].detail.split(' ')[3]), 'sell level shown low to high');
assert.ok(trades > 0, 'backtest found trades');
// phase detection
const trendUp = []; { let q = 1; for (let i = 0; i < 300; i++) { const o = q, c = q + 0.001; trendUp.push({ t: i, o: o, h: c + 0.0004, l: o - 0.0004, c: c }); q = c; } }
assert.strictEqual(K.phase(trendUp).phase, 'CONTINUATION', 'clean uptrend continues');
assert.strictEqual(K.phase(K.mirror(trendUp)).phase, 'CONTINUATION');
const pb = trendUp.slice(); { let q = pb[pb.length - 1].c; for (let i = 0; i < 6; i++) { const o = q, c = q - 0.0022; pb.push({ t: 400 + i, o: o, h: o + 0.0003, l: c - 0.0003, c: c }); q = c; } }
const ph = K.phase(pb); assert.strictEqual(ph.phase, 'PULLBACK', ph.detail); assert.strictEqual(ph.dir, 1);
const chop = []; { let q = 1; for (let i = 0; i < 300; i++) { const o = q, c = 1 + (i % 2 ? 0.0006 : -0.0006); chop.push({ t: i, o: o, h: Math.max(o, c) + 0.0003, l: Math.min(o, c) - 0.0003, c: c }); q = c; } }
assert.strictEqual(K.phase(chop).phase, 'RANGING', 'chop is ranging');
assert.strictEqual(K.phase(trendUp.slice(0, 50)).phase, 'NO DATA');
let op = K.overallPhase({ W1: 'CONTINUATION', D1: 'CONTINUATION', H4: 'PULLBACK', H1: 'PULLBACK', M30: 'RANGING', M15: 'RANGING' });
assert.strictEqual(op.phase, 'CONTINUATION');
op = K.overallPhase({ W1: 'RANGING', D1: 'PULLBACK', H4: 'PULLBACK', H1: 'PULLBACK', M30: 'CONTINUATION', M15: 'CONTINUATION' });
assert.strictEqual(op.phase, 'PULLBACK');
assert.strictEqual(K.overallPhase({ W1: 'RANGING' }).phase, 'NO DATA');
// signal stages and keys
assert.strictEqual(rb.stage, 4); assert.ok(rb.keys && rb.keys.fractalT && rb.keys.breakT);
console.log('ALL ENGINE TESTS PASSED');
