// Canvas rendering: the sonar scope (sweep, wavefronts, phosphor returns, passive contacts, CRT
// glass), the oscilloscope, the gauge cluster with spring-damped needles, and the frequency dial.
// Render-only: may use Math.random for flicker.

import { SCOPE_RANGE, SOUND_SPEED, DEPTH_OFFSET, BULKHEAD, CO2, FREQ_MIN } from '../sim/constants.js';
import { MATERIALS } from '../sim/acousticPhysics.js';
import { passiveRange } from '../sim/game.js';
import { ART, ready, SCOPE_HOLE, GAUGE_FACE, KNOB_SKIRT, KNOB_RIDGES } from './consoleArt.js';

export const COLORS = {
  black: '#050a08',
  green: '#3dff8a',
  amber: '#ffae42',
  slate: '#111c18',
  red: '#ff5a3c',
};
const GREEN = [61, 255, 138];
const AMBER = [255, 174, 66];
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Keep a canvas's backing store matched to its CSS size × devicePixelRatio. */
export function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h, dpr };
}

const spriteCache = new Map();
function glowSprite(color, hard = 0.25) {
  const key = color.join(',') + hard;
  let c = spriteCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, rgba([255, 255, 255], 1));
  g.addColorStop(hard * 0.5, rgba(color, 1));
  g.addColorStop(hard, rgba(color, 0.5));
  g.addColorStop(1, rgba(color, 0));
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  spriteCache.set(key, c);
  return c;
}

function scanlinePattern(ctx, dpr) {
  const c = document.createElement('canvas');
  const step = Math.max(2, Math.round(3 * dpr));
  c.width = 4;
  c.height = step;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,0.28)';
  x.fillRect(0, 0, 4, Math.max(1, Math.round(dpr)));
  return ctx.createPattern(c, 'repeat');
}

/** Phosphor brightness for a return: quick strike, long decay. */
export function phosphor(age, life) {
  if (age < 0) return 0;
  if (age < 0.12) return age / 0.12;
  const k = 1 - (age - 0.12) / (life - 0.12);
  return k <= 0 ? 0 : Math.pow(k, 1.6);
}

// ------------------------------------------------------------------------------- sonar scope

export class ScopeRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.pattern = null;
    this.patternDpr = 0;
  }

  draw(g, alpha, view) {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const ctx = this.ctx;
    const t = g.t;
    const bell = g.bell;
    const bx = bell.px + (bell.x - bell.px) * alpha;
    const by = bell.py + (bell.y - bell.py) * alpha;
    const bezelArt = ready(ART.scopeBezel);
    const half = Math.min(w, h) / 2 - 2 * dpr;
    // With the rendered bezel, the screen sits just under its rubber gasket.
    const R = bezelArt ? SCOPE_HOLE * half + 2 * dpr : Math.min(w, h) / 2 - 10 * dpr;
    const cx = w / 2 + (view.shakeX || 0) * dpr;
    const cy = h / 2 + (view.shakeY || 0) * dpr;
    const s = R / SCOPE_RANGE;
    const dim = bell.silent ? 0.62 : 1;
    const toX = (x) => cx + (x - bx) * s;
    const toY = (y) => cy + (y - by) * s;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);

    if (!bezelArt) {
      ctx.beginPath();
      ctx.arc(cx, cy, R + 8 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#0b1311';
      ctx.fill();
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = '#1c2a25';
      ctx.stroke();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = COLORS.black;
    ctx.fillRect(0, 0, w, h);

    // Graticule: range rings, crosshair, range labels.
    ctx.lineWidth = 1 * dpr;
    ctx.strokeStyle = rgba(GREEN, 0.09 * dim);
    for (let k = 1; k <= 4; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (R * k) / 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R);
    ctx.lineTo(cx, cy + R);
    ctx.stroke();
    ctx.font = `${Math.round(9 * dpr)}px ui-monospace, "Courier New", monospace`;
    ctx.fillStyle = rgba(GREEN, 0.22 * dim);
    for (let k = 1; k <= 3; k++) ctx.fillText(`${Math.round((SCOPE_RANGE * k) / 4)}m`, cx + 3 * dpr, cy - (R * k) / 4 - 3 * dpr);

    ctx.globalCompositeOperation = 'lighter';

    // Thermocline shimmer (passive: you can always hear/see the band edge faintly).
    for (const band of g.world.thermoclines) {
      if (Math.abs(band.y - by) > SCOPE_RANGE + band.half) continue;
      const y0 = toY(band.y);
      ctx.beginPath();
      for (let x = cx - R; x <= cx + R; x += 4 * dpr) {
        const yy = y0 + Math.sin(x * 0.03 / dpr + t * 2.1) * 2 * dpr + Math.sin(x * 0.011 / dpr - t * 0.7) * 3 * dpr;
        if (x === cx - R) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.strokeStyle = rgba(GREEN, (0.06 + 0.03 * Math.sin(t * 3)) * dim);
      ctx.lineWidth = band.half * 2 * s;
      ctx.stroke();
      ctx.lineWidth = 1 * dpr;
      ctx.strokeStyle = rgba(GREEN, 0.14 * dim);
      ctx.stroke();
      ctx.fillStyle = rgba(GREEN, 0.3 * dim);
      ctx.fillText('THERMOCLINE', cx - R * 0.55, y0 - band.half * s - 3 * dpr);
    }

    // Rotating sweep with phosphor trail.
    const sweepA = t * 1.15;
    const slices = 26;
    for (let k = 0; k < slices; k++) {
      const a1 = sweepA - k * 0.045;
      const a0 = a1 - 0.047;
      const f = 1 - k / slices;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, a0, a1);
      ctx.closePath();
      ctx.fillStyle = rgba(GREEN, 0.13 * f * f * dim);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepA) * R, cy + Math.sin(sweepA) * R);
    ctx.strokeStyle = rgba(GREEN, 0.45 * dim);
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();

    // Pings: expanding wavefront, then the returns it reveals.
    for (const p of g.pings) {
      const el = t - p.t0;
      const front = el * SOUND_SPEED;
      const ox = toX(p.x);
      const oy = toY(p.y);
      if (front < p.maxRange) {
        const fa = 1 - front / p.maxRange;
        ctx.beginPath();
        ctx.arc(ox, oy, front * s, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(GREEN, 0.5 * fa * dim);
        ctx.lineWidth = 2 * dpr;
        ctx.stroke();
        ctx.strokeStyle = rgba(GREEN, 0.12 * fa * dim);
        ctx.lineWidth = 9 * dpr;
        ctx.stroke();
      }
      this._drawReturns(ctx, p, el, toX, toY, s, dpr, dim);
    }

    // Resonance rings around the bulkhead while you drive it.
    if (!g.bulkhead.open && g.bulkhead.resonance > 0) {
      const rx = toX(g.world.bulkhead.x);
      const ry = toY(g.world.bulkhead.y);
      for (let k = 0; k < 3; k++) {
        const ph = (t * 2.5 + k / 3) % 1;
        ctx.beginPath();
        ctx.ellipse(rx, ry, (25 + ph * 25) * s, (6 + ph * 8) * s, 0, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(AMBER, g.bulkhead.resonance * (1 - ph) * 0.7);
        ctx.lineWidth = 2 * dpr;
        ctx.stroke();
      }
    }

    // Your own noise radius (what the Lure-Maw can hear right now).
    const nr = Math.min(bell.noiseRadius, SCOPE_RANGE) * s;
    ctx.setLineDash([4 * dpr, 6 * dpr]);
    ctx.beginPath();
    ctx.arc(cx, cy, nr, 0, Math.PI * 2);
    ctx.strokeStyle = bell.silent ? rgba(GREEN, 0.25) : rgba(AMBER, 0.28);
    ctx.lineWidth = 1 * dpr;
    ctx.stroke();
    ctx.setLineDash([]);

    // The bell.
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = rgba(GREEN, 0.9 * dim);
    ctx.beginPath();
    ctx.arc(cx, cy, 3 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(GREEN, 0.6 * dim);
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx - 8 * dpr, cy);
    ctx.lineTo(cx - 4 * dpr, cy);
    ctx.moveTo(cx + 4 * dpr, cy);
    ctx.lineTo(cx + 8 * dpr, cy);
    ctx.moveTo(cx, cy + 4 * dpr);
    ctx.lineTo(cx, cy + 8 * dpr);
    ctx.stroke();

    ctx.globalCompositeOperation = 'lighter';
    this._drawPassive(ctx, g, bx, by, cx, cy, R, dpr, t, dim);
    ctx.globalCompositeOperation = 'source-over';

    // CRT glass: scanlines, vignette, curved highlight.
    if (!this.pattern || this.patternDpr !== dpr) {
      this.pattern = scanlinePattern(ctx, dpr);
      this.patternDpr = dpr;
    }
    ctx.fillStyle = this.pattern;
    ctx.fillRect(0, 0, w, h);
    const vg = ctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.72)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    const hl = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.5, 0, cx - R * 0.4, cy - R * 0.5, R * 0.9);
    hl.addColorStop(0, 'rgba(200,255,220,0.06)');
    hl.addColorStop(1, 'rgba(200,255,220,0)');
    ctx.fillStyle = hl;
    ctx.fillRect(0, 0, w, h);
    if (!view.reducedMotion) {
      ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    if (bezelArt) {
      // Rendered steel bezel over the screen edge, plus a faint curved-glass sheen inside it.
      ctx.drawImage(ART.scopeBezel, cx - half, cy - half, half * 2, half * 2);
    } else {
      ctx.strokeStyle = 'rgba(61,255,138,0.25)';
      ctx.lineWidth = 1 * dpr;
      for (let k = 0; k < 36; k++) {
        const a = (k / 36) * Math.PI * 2;
        const len = k % 9 === 0 ? 7 : 3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (R + 1 * dpr), cy + Math.sin(a) * (R + 1 * dpr));
        ctx.lineTo(cx + Math.cos(a) * (R + len * dpr), cy + Math.sin(a) * (R + len * dpr));
        ctx.stroke();
      }
    }
  }

  _drawReturns(ctx, p, el, toX, toY, s, dpr, dim) {
    const hits = p.hits;
    const n = hits.length;
    const front = el * SOUND_SPEED;
    const age = (h) => el - h.dist / SOUND_SPEED;

    // Walls: join neighbouring returns from the same surface into phosphor strokes.
    for (let i = 0; i < n; i++) {
      const a = hits[i];
      const b = hits[(i + 1) % n];
      if (!a || !b || a.material !== b.material || a.material === 'organic') continue;
      if (a.dist > front || b.dist > front) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) > 11) continue;
      const life = MATERIALS[a.material].life;
      const k = Math.min(phosphor(age(a), life), phosphor(age(b), life)) * Math.min(a.intensity, b.intensity) * dim;
      if (k < 0.01) continue;
      const ax = toX(a.x);
      const ay = toY(a.y);
      const bx2 = toX(b.x);
      const by2 = toY(b.y);
      const soft = a.material === 'silt';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx2, by2);
      ctx.strokeStyle = rgba(GREEN, k * (soft ? 0.12 : 0.18));
      ctx.lineWidth = (soft ? 10 : 6) * dpr;
      ctx.stroke();
      ctx.strokeStyle = rgba(a.material === 'hull' ? [180, 255, 210] : GREEN, k * (soft ? 0.35 : 0.85));
      ctx.lineWidth = (soft ? 2.5 : 1.4) * dpr;
      ctx.stroke();
    }

    // Blips.
    for (let i = 0; i < n; i++) {
      const h = hits[i];
      if (!h || h.dist > front) continue;
      const mat = MATERIALS[h.material];
      const k = phosphor(age(h), mat.life) * h.intensity * dim;
      if (k < 0.01) continue;
      let x = toX(h.x);
      let y = toY(h.y);
      if (h.material === 'organic') {
        // Phase-shifted: drawn slightly off true; smeared along its velocity if it was moving.
        const sprite = glowSprite(h.group === 'maw' ? AMBER : [150, 255, 120], 0.35);
        const size = (h.group === 'maw' ? 16 : 7) * dpr;
        x += Math.sin(i * 1.7) * 1.5 * dpr;
        y += Math.cos(i * 2.3) * 1.5 * dpr;
        const speed = Math.hypot(h.vx, h.vy);
        const copies = speed > 0.5 ? 4 : 1;
        for (let c = 0; c < copies; c++) {
          const back = c * 0.35;
          ctx.globalAlpha = clamp(k * (1 - c / (copies + 1)) * 1.4, 0, 1);
          ctx.drawImage(sprite, x - h.vx * back * s - size / 2, y - h.vy * back * s - size / 2, size, size);
        }
        ctx.globalAlpha = 1;
        continue;
      }
      const hard = h.material === 'basalt' ? 0.18 : h.material === 'hull' ? 0.3 : 0.6;
      const size = (h.material === 'basalt' ? 6 : h.material === 'hull' ? 9 : 16) * dpr;
      ctx.globalAlpha = clamp(k, 0, 1);
      ctx.drawImage(glowSprite(GREEN, hard), x - size / 2, y - size / 2, size, size);
      ctx.globalAlpha = 1;
    }

    // Hull returns ring: a faint harmonic halo around metal.
    for (let i = 0; i < n; i += 3) {
      const h = hits[i];
      if (!h || h.material !== 'hull' || h.dist > front) continue;
      const a = age(h);
      if (a < 0 || a > 1.2) continue;
      ctx.beginPath();
      ctx.arc(toX(h.x), toY(h.y), (2 + a * 10) * dpr, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(GREEN, 0.2 * (1 - a / 1.2) * h.intensity * dim);
      ctx.lineWidth = 1 * dpr;
      ctx.stroke();
    }
  }

  /** Passive hydrophone contacts drawn on the rim: what you can hear without pinging. */
  _drawPassive(ctx, g, bx, by, cx, cy, R, dpr, t, dim) {
    const rim = (x, y, color, size, label, pulse = 1) => {
      const a = Math.atan2(y - by, x - bx);
      const px = cx + Math.cos(a) * (R - 10 * dpr);
      const py = cy + Math.sin(a) * (R - 10 * dpr);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(6 * dpr * size, 0);
      ctx.lineTo(-4 * dpr * size, -5 * dpr * size);
      ctx.lineTo(-4 * dpr * size, 5 * dpr * size);
      ctx.closePath();
      ctx.fillStyle = rgba(color, 0.75 * pulse);
      ctx.fill();
      ctx.restore();
      if (label) {
        ctx.fillStyle = rgba(color, 0.8 * pulse);
        ctx.font = `${Math.round(9 * dpr)}px ui-monospace, "Courier New", monospace`;
        ctx.fillText(label, px - Math.cos(a) * 26 * dpr - 10 * dpr, py - Math.sin(a) * 26 * dpr + 3 * dpr);
      }
    };
    const pr = passiveRange(g);

    const m = g.maw;
    if (m.state !== 'dormant') {
      const d = Math.hypot(m.x - bx, m.y - by);
      if (d < pr) {
        const close = 1 - d / pr;
        const hunting = m.state === 'investigate';
        rim(m.x, m.y, hunting ? [255, 90, 60] : AMBER, 0.8 + close, hunting ? 'BIO!!' : 'BIO', 0.6 + 0.4 * Math.sin(t * (hunting ? 14 : 4)));
      }
    }
    for (const c of g.crabs) {
      const d = Math.hypot(c.x - bx, c.y - by);
      const singing = c.chorusUntil > g.t;
      if (d < (singing ? 400 : 140) && (singing || Math.random() < 0.15)) rim(c.x, c.y, GREEN, singing ? 0.9 : 0.5, singing ? 'CHORUS' : null, dim);
    }
    if (g.bulkhead.near) rim(g.world.bulkhead.x, g.world.bulkhead.y, AMBER, 0.7, `${BULKHEAD.freq}`, 0.7 + 0.3 * Math.sin(t * BULKHEAD.freq * 0.05));
    if (g.radio.locked === 'relay' || (g.radio.best === 'relay' && g.radio.clarity > 0.45)) {
      rim(g.world.beacon.x, g.world.beacon.y, [140, 220, 255], 0.9, 'R7', 0.7 + 0.3 * Math.sin(t * 3));
    }
  }
}

// ------------------------------------------------------------------------------- oscilloscope

export class OscRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  /**
   * @param data       Float32Array time-domain samples (or null before audio starts)
   * @param overlay    null or {target, dial, label} — reference sines for tuning
   */
  draw(data, sampleRate, overlay, t, dim) {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = COLORS.black;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = rgba(GREEN, 0.08);
    ctx.lineWidth = 1;
    for (let i = 1; i < 10; i++) {
      ctx.beginPath();
      ctx.moveTo((w * i) / 10, 0);
      ctx.lineTo((w * i) / 10, h);
      ctx.stroke();
    }
    for (let j = 1; j < 6; j++) {
      ctx.beginPath();
      ctx.moveTo(0, (h * j) / 6);
      ctx.lineTo(w, (h * j) / 6);
      ctx.stroke();
    }

    const mid = h / 2;
    const windowS = 0.04;
    ctx.globalCompositeOperation = 'lighter';

    if (overlay) {
      const sine = (f, color, alpha, amp) => {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 2) {
          const y = mid - Math.sin(2 * Math.PI * f * (x / w) * windowS) * h * amp;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = rgba(color, alpha);
        ctx.lineWidth = 1.5 * dpr;
        ctx.stroke();
      };
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      sine(overlay.target, AMBER, 0.7, 0.3);
      ctx.setLineDash([]);
      sine(overlay.dial, GREEN, 0.45, 0.3);
    }

    // Live trace, triggered on a rising zero crossing so it holds still like a real scope.
    ctx.beginPath();
    if (data) {
      const n = data.length;
      let trig = 0;
      for (let i = 1; i < n / 2; i++) {
        if (data[i - 1] < 0 && data[i] >= 0) {
          trig = i;
          break;
        }
      }
      const span = Math.min(n - trig, Math.floor(sampleRate * windowS));
      let peak = 0.02;
      for (let i = 0; i < span; i++) peak = Math.max(peak, Math.abs(data[trig + i]));
      const gain = Math.min(6, 0.42 / peak);
      for (let i = 0; i < span; i++) {
        const x = (i / (span - 1)) * w;
        const y = mid - data[trig + i] * gain * h;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    } else {
      for (let x = 0; x <= w; x += 3) {
        const y = mid + Math.sin(x * 0.05 + t * 9) * 1.5 * dpr;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.strokeStyle = rgba(GREEN, 0.16 * dim);
    ctx.lineWidth = 6 * dpr;
    ctx.stroke();
    ctx.strokeStyle = rgba(GREEN, 0.95 * dim);
    ctx.lineWidth = 1.4 * dpr;
    ctx.stroke();

    ctx.globalCompositeOperation = 'source-over';
    ctx.font = `${Math.round(10 * dpr)}px ui-monospace, "Courier New", monospace`;
    ctx.fillStyle = rgba(GREEN, 0.6);
    ctx.fillText('HYDROPHONE // 40 ms', 6 * dpr, 13 * dpr);
    if (overlay) {
      const delta = overlay.dial - overlay.target;
      const ok = Math.abs(delta) <= overlay.tolerance;
      ctx.fillStyle = ok ? rgba(GREEN, 0.95) : rgba(AMBER, 0.9);
      const txt = `${overlay.label} ${overlay.target.toFixed(1)} Hz  Δ ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`;
      ctx.fillText(txt, 6 * dpr, h - 7 * dpr);
    }
    // Glass.
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.7);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }
}

// ------------------------------------------------------------------------------- gauges

/** Spring-damped needle: slight overshoot so instruments feel heavy and physical. */
export class Needle {
  constructor(value = 0, stiffness = 55, damping = 9) {
    this.v = value;
    this.vel = 0;
    this.k = stiffness;
    this.c = damping;
  }

  update(target, dt) {
    const step = Math.min(dt, 1 / 30);
    const a = this.k * (target - this.v) - this.c * this.vel;
    this.vel += a * step;
    this.v += this.vel * step;
    return this.v;
  }
}

export class GaugeRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.depth = new Needle(0);
    this.hull = new Needle(1);
    this.co2 = new Needle(0);
    this.press = new Needle(0, 40, 8);
  }

  draw(g, dt, jitter) {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const depthM = DEPTH_OFFSET + g.bell.y;
    const dT = this.depth.update(clamp((depthM - 7500) / 1000, 0, 1) + jitter * 0.004, dt);
    const hT = this.hull.update(g.bell.hull / 100, dt);
    const cT = this.co2.update(g.bell.co2, dt);
    const atmN = depthM / 10.06 + 1;
    const pT = this.press.update(clamp((atmN - 750) / 100, 0, 1) + jitter * 0.003, dt);
    const art = ready(ART.gauge);
    const HOUSING = 2.5 / 2.56; // brass bezel outer radius / half image size
    const dial = (x, y, outer, v, label, value, warnFrom, warnDir) => {
      let r = outer;
      if (art) {
        // Rendered brass housing and enamel face; ticks and needle are drawn live on top.
        const size = (2 * outer) / HOUSING;
        ctx.drawImage(ART.gauge, x - size / 2, y - size / 2, size, size);
        r = outer * (GAUGE_FACE / HOUSING);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#d9d2b8';
        ctx.fill();
        ctx.lineWidth = 3 * dpr;
        ctx.strokeStyle = '#2b3631';
        ctx.stroke();
      }
      const a0 = Math.PI * 0.75;
      const a1 = Math.PI * 2.25;
      for (let k = 0; k <= 10; k++) {
        const a = a0 + ((a1 - a0) * k) / 10;
        const warn = warnDir > 0 ? k / 10 >= warnFrom : k / 10 <= warnFrom;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * r * 0.72, y + Math.sin(a) * r * 0.72);
        ctx.lineTo(x + Math.cos(a) * r * (k % 5 === 0 ? 0.55 : 0.64), y + Math.sin(a) * r * (k % 5 === 0 ? 0.55 : 0.64));
        ctx.strokeStyle = warn ? '#c0392b' : '#222';
        ctx.lineWidth = 1.5 * dpr;
        ctx.stroke();
      }
      const a = a0 + (a1 - a0) * clamp(v, -0.03, 1.03);
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(a) * r * 0.12, y - Math.sin(a) * r * 0.12);
      ctx.lineTo(x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8);
      ctx.strokeStyle = '#b8321f';
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 3 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#222';
      ctx.fill();
      ctx.fillStyle = '#222';
      ctx.font = `bold ${Math.round(Math.max(7, r / (4.2 * dpr)) * dpr)}px ui-monospace, "Courier New", monospace`;
      ctx.textAlign = 'center';
      const small = r < 34 * dpr;
      if (!small) ctx.fillText(label, x, y + r * 0.42);
      if (art) {
        // Curved glass: a soft highlight over the face and needle.
        const gl = ctx.createRadialGradient(x - r * 0.35, y - r * 0.45, 0, x - r * 0.35, y - r * 0.45, r * 1.1);
        gl.addColorStop(0, 'rgba(255,255,245,0.28)');
        gl.addColorStop(0.35, 'rgba(255,255,245,0.06)');
        gl.addColorStop(1, 'rgba(255,255,245,0)');
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = gl;
        ctx.fill();
      }
      ctx.fillStyle = '#ddd';
      ctx.font = `${Math.round(Math.max(8, outer / (3.6 * dpr)) * dpr)}px ui-monospace, "Courier New", monospace`;
      ctx.fillText(small ? `${label} ${value}` : value, x, y + outer + 12 * dpr);
      ctx.textAlign = 'left';
    };
    // Pick whichever arrangement (4×1 or 2×2) gives the biggest dials.
    const fit = (c) => Math.min(w / c, h / (4 / c) - 16 * dpr) * 0.38;
    const cols = fit(4) >= fit(2) ? 4 : 2;
    const cw = w / cols;
    const ch = h / (4 / cols);
    const r = fit(cols);
    const pos = (i) => [cw * ((i % cols) + 0.5), ch * (Math.floor(i / cols) + 0.5) - 6 * dpr];
    const atm = atmN.toFixed(0);
    dial(...pos(0), r, dT, 'DEPTH', `${depthM.toFixed(0)} m`, 0.8, 1);
    dial(...pos(1), r, pT, 'PRESS', `${atm} atm`, 0.8, 1);
    dial(...pos(2), r, hT, 'HULL', `${g.bell.hull.toFixed(0)}%`, 0.3, -1);
    dial(...pos(3), r, cT, 'CO₂', `${(g.bell.co2 * 100).toFixed(0)}%`, CO2.warn, 1);
  }
}

// ------------------------------------------------------------------------------- frequency dial

export const DIAL_TURN_LOG = 0.6; // one full knob turn multiplies the frequency by e^0.6 ≈ 1.82

export class DialRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  draw(freq, active) {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 4 * dpr;
    const angle = (Math.log(freq / FREQ_MIN) / DIAL_TURN_LOG) * Math.PI * 2;

    // Fixed scale ring.
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = '#0d1512';
    ctx.fill();
    ctx.strokeStyle = '#2a3a33';
    ctx.lineWidth = 2 * dpr;
    ctx.stroke();
    for (let k = 0; k < 60; k++) {
      const a = (k / 60) * Math.PI * 2 - Math.PI / 2;
      const big = k % 5 === 0;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R * 0.97, cy + Math.sin(a) * R * 0.97);
      ctx.lineTo(cx + Math.cos(a) * R * (big ? 0.84 : 0.9), cy + Math.sin(a) * R * (big ? 0.84 : 0.9));
      ctx.strokeStyle = big ? 'rgba(61,255,138,0.55)' : 'rgba(61,255,138,0.22)';
      ctx.lineWidth = (big ? 1.5 : 1) * dpr;
      ctx.stroke();
    }

    // Knurled knob that turns.
    const kr = R * 0.8;
    if (ready(ART.knob)) {
      // The render has 60 identical ridges, so turning it within one ridge period looks like a full
      // turn while the baked lighting stays put. The pointer is drawn live at the true angle.
      const period = (Math.PI * 2) / KNOB_RIDGES;
      const size = (2 * kr) / KNOB_SKIRT;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(((angle % period) + period) % period);
      ctx.drawImage(ART.knob, -size / 2, -size / 2, size, size);
      ctx.restore();
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, -kr * 0.6);
      ctx.lineTo(0, -kr * 0.8);
      ctx.strokeStyle = active ? COLORS.amber : '#e6dcb8';
      ctx.lineWidth = 3.5 * dpr;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
      return;
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.arc(0, 0, kr, 0, Math.PI * 2);
    ctx.fillStyle = '#3a3f3a';
    ctx.fill();
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * kr * 0.86, Math.sin(a) * kr * 0.86);
      ctx.lineTo(Math.cos(a) * kr, Math.sin(a) * kr);
      ctx.strokeStyle = k % 2 ? '#222622' : '#5b615a';
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, -kr * 0.15);
    ctx.lineTo(0, -kr * 0.92);
    ctx.strokeStyle = active ? COLORS.amber : '#d8d0b0';
    ctx.lineWidth = 3 * dpr;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }
}
