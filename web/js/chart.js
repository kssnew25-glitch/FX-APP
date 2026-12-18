/* Lightweight canvas candlestick chart. Drag to pan, buttons to zoom. Times shown in East Africa Time (UTC+3). */
(function (root) {
  'use strict';
  const EAT = 3 * 3600;

  function fmtTime(t, tf) {
    const d = new Date((t + EAT) * 1000), p = n => (n < 10 ? '0' : '') + n;
    if (tf === 'D1' || tf === 'W1') return p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1);
    return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }
  function decimals(price) { return price >= 1000 ? 2 : price >= 20 ? 3 : 5; }

  function Chart(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.candles = []; this.an = null; this.tf = 'M5'; this.plan = null; this.level = null;
    this.layers = { ema: true, fvg: true, ob: true, sr: true, fractal: true, plan: true };
    this.visible = 90; this.offset = 0; // offset = candles scrolled back from the newest
    this._bind();
  }

  Chart.prototype.set = function (candles, an, tf, plan, level) {
    this.candles = candles; this.an = an; this.tf = tf; this.plan = plan; this.level = level; this.draw();
  };
  Chart.prototype.zoom = function (f) { this.visible = Math.max(20, Math.min(300, Math.round(this.visible * f))); this.draw(); };
  Chart.prototype.reset = function () { this.offset = 0; this.draw(); };

  Chart.prototype._bind = function () {
    const cv = this.cv, self = this; let x0 = null, off0 = 0, pinch = null;
    const cw = function () { return cv.clientWidth / self.visible; };
    cv.addEventListener('pointerdown', function (e) { x0 = e.clientX; off0 = self.offset; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', function (e) {
      if (x0 === null) return;
      self.offset = Math.max(0, Math.min(Math.max(0, self.candles.length - 20), Math.round(off0 + (e.clientX - x0) / cw())));
      self.draw();
    });
    const up = function () { x0 = null; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', function (e) { e.preventDefault(); self.zoom(e.deltaY > 0 ? 1.15 : 0.87); }, { passive: false });
    cv.addEventListener('touchstart', function (e) { if (e.touches.length === 2) pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); }, { passive: true });
    cv.addEventListener('touchmove', function (e) {
      if (e.touches.length === 2 && pinch) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        self.zoom(pinch / d); pinch = d;
      }
    }, { passive: true });
    window.addEventListener('resize', function () { self.draw(); });
  };

  Chart.prototype.draw = function () {
    const cv = this.cv, ctx = this.ctx, dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d1117'; ctx.fillRect(0, 0, W, H);
    const c = this.candles; if (!c.length) { ctx.fillStyle = '#8b949e'; ctx.font = '14px sans-serif'; ctx.fillText('Loading candles...', 16, 28); return; }
    const axisW = 62, botH = 22, plotW = W - axisW, plotH = H - botH;
    const end = c.length - this.offset, start = Math.max(0, end - this.visible);
    const vis = c.slice(start, end), cw = plotW / this.visible;
    let hi = -Infinity, lo = Infinity;
    vis.forEach(k => { hi = Math.max(hi, k.h); lo = Math.min(lo, k.l); });
    const pad = (hi - lo) * 0.08 || 1e-5; hi += pad; lo -= pad;
    const Y = p => plotH - (p - lo) / (hi - lo) * plotH, X = i => (i - start + 0.5) * cw + (this.visible - vis.length) * 0 ;
    const dec = decimals(c[c.length - 1].c);

    // grid + price axis
    ctx.strokeStyle = '#1c2330'; ctx.fillStyle = '#8b949e'; ctx.font = '11px monospace'; ctx.lineWidth = 1;
    for (let g = 0; g <= 5; g++) {
      const p = lo + (hi - lo) * g / 5, y = Y(p);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(plotW, y); ctx.stroke(); ctx.fillText(p.toFixed(dec), plotW + 4, y + 4);
    }
    const stepT = Math.max(1, Math.round(this.visible / 5));
    for (let i = start; i < end; i += stepT) { ctx.fillText(fmtTime(c[i].t, this.tf), X(i) - 14, H - 6); }

    const clipTop = function (y) { return Math.max(0, Math.min(plotH, y)); };
    const box = (top, bottom, i0, fill, stroke, label) => {
      const x0 = Math.max(0, X(Math.max(i0, start)) - cw / 2), y0 = clipTop(Y(top)), y1 = clipTop(Y(bottom));
      if (y1 - y0 < 1 && (Y(top) < 0 || Y(bottom) > plotH)) return;
      ctx.fillStyle = fill; ctx.fillRect(x0, y0, plotW - x0, Math.max(1, y1 - y0));
      ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.strokeRect(x0, y0, plotW - x0, Math.max(1, y1 - y0));
      if (label) { ctx.fillStyle = stroke; ctx.font = '10px sans-serif'; ctx.fillText(label, plotW - 40, y0 + 10); }
    };
    const an = this.an;
    if (an && this.layers.sr) an.zones.slice(0, 6).forEach(z => box(z.top, z.bottom, start, 'rgba(139,148,158,0.14)', 'rgba(139,148,158,0.7)', z.kind === 'resistance' ? 'RES' : 'SUP'));
    if (an && this.layers.fvg) an.fvg.slice(0, 6).forEach(z => box(z.top, z.bottom, z.i, z.type === 'bull' ? 'rgba(46,160,67,0.22)' : 'rgba(218,54,51,0.22)', z.type === 'bull' ? '#2ea043' : '#da3633', 'FVG'));
    if (an && this.layers.ob) an.ob.slice(0, 5).forEach(z => box(z.top, z.bottom, z.i, z.type === 'bull' ? 'rgba(56,139,253,0.22)' : 'rgba(210,153,34,0.22)', z.type === 'bull' ? '#388bfd' : '#d29922', 'OB'));
    if (this.level && this.layers.plan) box(this.level.top, this.level.bottom, this.level.breakIndex, 'rgba(255,255,255,0.05)', '#ffffff', 'LEVEL');

    // candles
    vis.forEach((k, j) => {
      const i = start + j, x = X(i), up = k.c >= k.o, col = up ? '#26a69a' : '#ef5350';
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, Y(k.h)); ctx.lineTo(x, Y(k.l)); ctx.stroke();
      const top = Y(Math.max(k.o, k.c)), bh = Math.max(1, Math.abs(Y(k.o) - Y(k.c)));
      ctx.fillRect(x - cw * 0.35, top, cw * 0.7, bh);
    });

    // EMAs
    if (an && this.layers.ema) {
      [[an.e20, '#8a94a6'], [an.e50, '#388bfd'], [an.e100, '#f0883e']].forEach(pair => {
        ctx.strokeStyle = pair[1]; ctx.lineWidth = 1.6; ctx.beginPath(); let first = true;
        for (let i = start; i < Math.min(end, pair[0].length); i++) { const x = X(i), y = Y(pair[0][i]); if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y); }
        ctx.stroke();
      });
    }
    // fractals
    if (an && this.layers.fractal) an.fractals.forEach(f => {
      if (f.i < start || f.i >= end) return;
      const x = X(f.i), y = f.type === 'up' ? Y(f.price) - 8 : Y(f.price) + 8;
      ctx.fillStyle = f.type === 'up' ? '#da3633' : '#2ea043'; ctx.beginPath();
      if (f.type === 'up') { ctx.moveTo(x, y + 5); ctx.lineTo(x - 4, y - 3); ctx.lineTo(x + 4, y - 3); } else { ctx.moveTo(x, y - 5); ctx.lineTo(x - 4, y + 3); ctx.lineTo(x + 4, y + 3); }
      ctx.closePath(); ctx.fill();
    });
    // trade plan
    const pl = this.plan;
    if (pl && this.layers.plan) {
      [['TP', pl.tp, '#2ea043'], ['ENTRY', pl.entry, '#e6edf3'], ['BE +1R', pl.beAt, '#8b949e'], ['SL', pl.sl, '#da3633']].forEach(l => {
        const y = Y(l[1]); if (y < 0 || y > plotH) return;
        ctx.strokeStyle = l[2]; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(plotW, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = l[2]; ctx.font = 'bold 11px sans-serif'; ctx.fillText(l[0] + ' ' + l[1].toFixed(dec), 6, y - 3);
      });
    }
    // last price tag
    const lp = c[c.length - 1].c, ly = clipTop(Y(lp));
    ctx.fillStyle = '#1f6feb'; ctx.fillRect(plotW, ly - 9, axisW, 18); ctx.fillStyle = '#fff'; ctx.font = '11px monospace'; ctx.fillText(lp.toFixed(dec), plotW + 4, ly + 4);
  };

  root.KSSChart = Chart; root.KSSFmtTime = fmtTime;
})(window);
