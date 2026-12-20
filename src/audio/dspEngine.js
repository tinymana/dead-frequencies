// Procedural Web Audio: every sound in the game is synthesized here. No audio files.
// Render/audio-only code, so Math.random is fine here (never in src/sim/).

import { morseTimeline, RADIO_LOGS } from '../sim/radioLogs.js';
import { BULKHEAD, PASSIVE, CRABS } from '../sim/constants.js';

const LOG_BY_ID = Object.fromEntries(RADIO_LOGS.map((l) => [l.id, l]));
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeNoise(ctx, seconds) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function makeBrown(ctx, seconds) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    d[i] = last * 3.5;
  }
  return buf;
}

/** Long, dark, diffuse impulse response: the bell's steel shell plus open water. */
function makeImpulse(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp += 0.25 * (Math.random() * 2 - 1 - lp);
      d[i] = lp * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}

function makeDrive(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount);
  }
  return curve;
}

export class DspEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.lastCreak = 0;
    this.nextCrabClick = 0;
    this.nextMawClick = 0;
    this.nextCo2Beep = 0;
    this.morse = { id: null, until: 0 };
    this.lastDialLog = 0;
    this.lastDetent = 0;
    this.dialActivity = 0;
  }

  /** Must be called from a user gesture (the INITIALIZE HYDROPHONES button). */
  async init() {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    if (ctx.state === 'suspended') await ctx.resume();

    this.noiseBuf = makeNoise(ctx, 2);
    this.brownBuf = makeBrown(ctx, 6);

    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -18;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.25;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    this.master.connect(this.comp).connect(this.analyser).connect(ctx.destination);
    this.scopeData = new Float32Array(this.analyser.fftSize);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulse(ctx, 2.8, 2.4);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.4;
    this.reverbSend.connect(this.reverb).connect(this.master);

    // Everything outside the hull goes through the "water" bus: dark low-pass plus reverb send.
    this.water = ctx.createGain();
    const waterLp = ctx.createBiquadFilter();
    waterLp.type = 'lowpass';
    waterLp.frequency.value = 1900;
    waterLp.Q.value = 0.4;
    this.water.connect(waterLp);
    waterLp.connect(this.master);
    waterLp.connect(this.reverbSend);

    this._buildAmbient();
    this._buildFans();
    this._buildRadio();
    this._buildHum();
    this._buildMaw();
    this._buildDial();
    this._buildShimmer();
    this.ready = true;
  }

  get now() {
    return this.ctx.currentTime;
  }

  suspend() {
    if (this.ready && this.ctx.state === 'running') this.ctx.suspend();
  }

  resume() {
    if (this.ready && this.ctx.state === 'suspended') this.ctx.resume();
  }

  // ------------------------------------------------------------------ building blocks

  _osc(type, freq, start, stop) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, start ?? this.now);
    o.start(start ?? this.now);
    if (stop) o.stop(stop);
    return o;
  }

  _noise(start, stop, loop = true) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = loop;
    s.start(start ?? this.now, Math.random() * 1.5);
    if (stop) s.stop(stop);
    return s;
  }

  _filter(type, freq, q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  _gain(v = 0) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  _pan(p) {
    if (!this.ctx.createStereoPanner) return this._gain(1);
    const n = this.ctx.createStereoPanner();
    n.pan.value = clamp(p, -1, 1);
    return n;
  }

  /** Percussive envelope on a gain param. */
  _env(param, t, attack, peak, decay) {
    param.cancelScheduledValues(t);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  _setSmooth(param, value, tau = 0.08) {
    param.setTargetAtTime(value, this.now, tau);
  }

  // ------------------------------------------------------------------ continuous beds

  _buildAmbient() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.brownBuf;
    src.loop = true;
    src.start();
    const lp = this._filter('lowpass', 220, 0.7);
    this.ambientGain = this._gain(0.55);
    src.connect(lp).connect(this.ambientGain).connect(this.master);
    // Slow swell of the deep current.
    const lfo = this._osc('sine', 0.05);
    const depth = this._gain(70);
    lfo.connect(depth).connect(lp.frequency);
  }

  _buildFans() {
    this.fanGain = this._gain(0);
    this.fanMotor = this._osc('sawtooth', 28);
    const motorLp = this._filter('lowpass', 260, 0.8);
    const motorG = this._gain(0.05);
    this.fanMotor.connect(motorLp).connect(motorG).connect(this.fanGain);
    this.fanHarm = this._osc('sine', 56);
    const harmG = this._gain(0.03);
    this.fanHarm.connect(harmG).connect(this.fanGain);
    const air = this._noise();
    const airBp = this._filter('bandpass', 900, 0.6);
    const airG = this._gain(0.022);
    air.connect(airBp).connect(airG).connect(this.fanGain);
    const wob = this._osc('sine', 0.7);
    const wobG = this._gain(0.006);
    wob.connect(wobG).connect(airG.gain);
    this.fanGain.connect(this.master);
  }

  _buildRadio() {
    const stat = this._noise();
    this.staticBp = this._filter('bandpass', 1400, 0.9);
    this.staticGain = this._gain(0);
    stat.connect(this.staticBp).connect(this.staticGain).connect(this.master);
    // Crackle: sparse impulses riding on the static.
    this.crackleGain = this._gain(0);
    const crk = this._noise();
    const crkHp = this._filter('highpass', 3000, 0.7);
    crk.connect(crkHp).connect(this.crackleGain).connect(this.master);

    this.carrierGate = this._gain(0);
    this.carrierLevel = this._gain(0);
    const c1 = this._osc('sine', 620);
    const c2 = this._osc('sine', 623.5);
    const cBp = this._filter('bandpass', 700, 1.2);
    c1.connect(this.carrierGate);
    c2.connect(this.carrierGate);
    this.carrierGate.connect(cBp).connect(this.carrierLevel).connect(this.master);

    // Ghost murmur under a locked log: formant-filtered buzz with a slow random drift.
    this.murmurGain = this._gain(0);
    this.murmurSrc = this._osc('sawtooth', 96);
    const f1 = this._filter('bandpass', 650, 6);
    const f2 = this._filter('bandpass', 1150, 7);
    this.murmurF1 = f1;
    this.murmurF2 = f2;
    this.murmurSrc.connect(f1).connect(this.murmurGain);
    this.murmurSrc.connect(f2).connect(this.murmurGain);
    this.murmurGain.connect(this.reverbSend);
    this.murmurGain.connect(this.master);
  }

  _buildHum() {
    this.humGain = this._gain(0);
    this.humPan = this._pan(0);
    const h1 = this._osc('sine', BULKHEAD.freq);
    const h2 = this._osc('sine', BULKHEAD.freq * 2);
    const h2g = this._gain(0.35);
    const h3 = this._osc('triangle', BULKHEAD.freq * 3.01);
    const h3g = this._gain(0.08);
    h1.connect(this.humGain);
    h2.connect(h2g).connect(this.humGain);
    h3.connect(h3g).connect(this.humGain);
    this.humGain.connect(this.humPan).connect(this.water);

    // The bell's transducer when PING is held: drives the dial frequency into the water.
    this.emitGain = this._gain(0);
    this.emitOsc = this._osc('sine', 100);
    this.emitOsc2 = this._osc('triangle', 200);
    const e2g = this._gain(0.25);
    this.emitOsc.connect(this.emitGain);
    this.emitOsc2.connect(e2g).connect(this.emitGain);
    this.emitGain.connect(this.master);
    this.emitGain.connect(this.reverbSend);
  }

  _buildMaw() {
    this.mawGain = this._gain(0);
    this.mawPan = this._pan(0);
    const lp = this._filter('lowpass', 200, 1);
    const trem = this._gain(0.6);
    const o1 = this._osc('triangle', 31);
    const o2 = this._osc('sine', 62.5);
    const o2g = this._gain(0.5);
    o1.connect(lp);
    o2.connect(o2g).connect(lp);
    lp.connect(trem).connect(this.mawGain).connect(this.mawPan).connect(this.water);
    const lfo = this._osc('sine', 0.33);
    const lfoG = this._gain(0.4);
    lfo.connect(lfoG).connect(trem.gain);
  }

  _buildDial() {
    this.dialGain = this._gain(0);
    this.dialOsc = this._osc('sine', 60);
    this.dialOsc2 = this._osc('triangle', 120);
    const g2 = this._gain(0.3);
    this.dialOsc.connect(this.dialGain);
    this.dialOsc2.connect(g2).connect(this.dialGain);
    this.dialGain.connect(this.master);
  }

  _buildShimmer() {
    const n = this._noise();
    const bp = this._filter('bandpass', 5200, 4);
    this.shimmerGain = this._gain(0);
    n.connect(bp).connect(this.shimmerGain).connect(this.master);
    const lfo = this._osc('sine', 3.1);
    const lfoG = this._gain(0.01);
    lfo.connect(lfoG).connect(this.shimmerGain.gain);
  }

  // ------------------------------------------------------------------ one-shots

  /** Heavy mechanical switch: a click and a low thud. */
  uiClick(heavy = 0.5) {
    if (!this.ready) return;
    const t = this.now;
    const n = this._noise(t, t + 0.05, false);
    const hp = this._filter('highpass', 2200, 0.7);
    const g = this._gain(0);
    n.connect(hp).connect(g).connect(this.master);
    this._env(g.gain, t, 0.001, 0.25 + heavy * 0.15, 0.03);
    const o = this._osc('sine', 150, t, t + 0.25);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.12);
    const og = this._gain(0);
    o.connect(og).connect(this.master);
    this._env(og.gain, t, 0.002, 0.25 + heavy * 0.45, 0.14);
  }

  /** Detent tick as the dial turns. */
  dialTick() {
    const t = this.now;
    const n = this._noise(t, t + 0.02, false);
    const bp = this._filter('bandpass', 3800, 2);
    const g = this._gain(0);
    n.connect(bp).connect(g).connect(this.master);
    this._env(g.gain, t, 0.0005, 0.06, 0.012);
  }

  ping(freq, echoes) {
    if (!this.ready) return;
    const t = this.now + 0.01;
    const fc = 300 + freq * 1.8;
    this.uiClick(1);

    const out = this._gain(1);
    const lp = this._filter('lowpass', 3200, 0.5);
    out.connect(lp);
    lp.connect(this.master);
    lp.connect(this.reverbSend);

    const o = this._osc('sine', fc * 1.6, t, t + 1.4);
    o.frequency.exponentialRampToValueAtTime(fc, t + 0.07);
    const og = this._gain(0);
    o.connect(og).connect(out);
    this._env(og.gain, t, 0.004, 0.42, 1.1);

    const tri = this._osc('triangle', fc, t, t + 0.8);
    const tg = this._gain(0);
    tri.connect(tg).connect(out);
    this._env(tg.gain, t, 0.004, 0.12, 0.5);

    const sub = this._osc('sine', Math.max(freq, 24), t, t + 0.7);
    const sg = this._gain(0);
    sub.connect(sg).connect(out);
    this._env(sg.gain, t, 0.01, 0.35, 0.5);

    for (const e of echoes) this._echo(t + e.delay, fc, e);
  }

  _echo(t, fc, e) {
    const level = 0.04 + 0.55 * e.gain;
    const pan = this._pan(e.pan);
    pan.connect(this.water);
    const voice = (type, f, attack, decay, amp, start = t) => {
      const o = this._osc(type, f, start, start + attack + decay + 0.05);
      const g = this._gain(0);
      o.connect(g).connect(pan);
      this._env(g.gain, start, attack, level * amp, decay);
      return o;
    };
    switch (e.material) {
      case 'basalt': {
        voice('sine', fc, 0.003, 0.16, 0.9);
        break;
      }
      case 'silt': {
        const o = voice('sine', fc * 0.72, 0.03, 0.38, 0.5);
        o.frequency.exponentialRampToValueAtTime(fc * 0.6, t + 0.4);
        const n = this._noise(t, t + 0.5, false);
        const lp = this._filter('lowpass', 420, 0.7);
        const g = this._gain(0);
        n.connect(lp).connect(g).connect(pan);
        this._env(g.gain, t, 0.04, level * 0.35, 0.35);
        break;
      }
      case 'hull': {
        voice('sine', fc, 0.002, 1.3, 0.7);
        voice('sine', fc * 2.76, 0.002, 0.9, 0.32);
        voice('sine', fc * 5.4, 0.002, 0.55, 0.16);
        break;
      }
      default: {
        // organic: two detuned voices, the second phase-shifted, with a slow warble
        const a = voice('sine', fc * 0.98, 0.02, 0.5, 0.55);
        const b = voice('sine', fc * 1.035, 0.02, 0.5, 0.45, t + 0.012);
        const lfo = this._osc('sine', 6.5, t, t + 0.6);
        const lg = this._gain(fc * 0.012);
        lfo.connect(lg);
        lg.connect(a.frequency);
        lg.connect(b.frequency);
      }
    }
  }

  creak(intensity) {
    const t = this.now;
    const f = rand(48, 140);
    const dur = rand(1.2, 2.8);
    const o = this._osc('sawtooth', f, t, t + dur + 0.2);
    o.frequency.linearRampToValueAtTime(f * rand(0.82, 1.18), t + dur);
    const bp1 = this._filter('bandpass', f * 3, 14);
    const bp2 = this._filter('bandpass', f * 5.1, 18);
    const g = this._gain(0);
    const pan = this._pan(rand(-0.8, 0.8));
    o.connect(bp1).connect(g);
    o.connect(bp2).connect(g);
    g.connect(pan);
    pan.connect(this.master);
    pan.connect(this.reverbSend);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12 + 0.35 * intensity, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    // Rivets ticking under strain.
    for (let i = 0; i < 3 + Math.floor(intensity * 5); i++) this._tick(t + rand(0, dur), rand(2000, 5000), 0.05 + intensity * 0.05, this.master);
  }

  _tick(t, f, amp, dest, pan = 0) {
    const n = this._noise(t, t + 0.04, false);
    const bp = this._filter('bandpass', f, 3);
    const g = this._gain(0);
    const p = this._pan(pan);
    n.connect(bp).connect(g).connect(p).connect(dest);
    this._env(g.gain, t, 0.0008, amp, 0.025);
  }

  clang(strength) {
    if (!this.ready) return;
    const t = this.now;
    const out = this._gain(1);
    out.connect(this.master);
    out.connect(this.reverbSend);
    [182, 413, 787, 1331, 2210].forEach((f, i) => {
      const o = this._osc('sine', f * rand(0.98, 1.02), t, t + 2);
      const g = this._gain(0);
      o.connect(g).connect(out);
      this._env(g.gain, t, 0.002, (0.5 * strength) / (1 + i * 0.6), 1.6 - i * 0.2);
    });
    const n = this._noise(t, t + 0.3, false);
    const lp = this._filter('lowpass', 1600, 0.7);
    const g = this._gain(0);
    n.connect(lp).connect(g).connect(out);
    this._env(g.gain, t, 0.002, 0.7 * strength, 0.2);
  }

  scrape(strength) {
    if (!this.ready) return;
    const t = this.now;
    const n = this._noise(t, t + 0.5, false);
    const bp = this._filter('bandpass', rand(450, 800), 2.5);
    const g = this._gain(0);
    n.connect(bp).connect(g).connect(this.master);
    this._env(g.gain, t, 0.02, 0.12 + 0.15 * strength, 0.3);
  }

  crack() {
    if (!this.ready) return;
    const t = this.now;
    const boom = this._osc('sine', 72, t, t + 2);
    boom.frequency.exponentialRampToValueAtTime(26, t + 1.2);
    const bg = this._gain(0);
    boom.connect(bg).connect(this.master);
    this._env(bg.gain, t, 0.005, 0.95, 1.4);
    const n = this._noise(t, t + 2, false);
    const lp = this._filter('lowpass', 1400, 0.6);
    lp.frequency.exponentialRampToValueAtTime(200, t + 1.5);
    const ng = this._gain(0);
    n.connect(lp).connect(ng);
    ng.connect(this.master);
    ng.connect(this.reverbSend);
    this._env(ng.gain, t, 0.003, 0.8, 1.5);
    for (let i = 0; i < 9; i++) {
      const st = t + rand(0.05, 1.6);
      const o = this._osc('sine', rand(900, 3600), st, st + 1.4);
      const g = this._gain(0);
      const p = this._pan(rand(-0.9, 0.9));
      o.connect(g).connect(p).connect(this.water);
      this._env(g.gain, st, 0.001, rand(0.05, 0.16), rand(0.4, 1.2));
    }
  }

  mawWake() {
    if (!this.ready) return;
    const t = this.now + 0.6;
    const o = this._osc('sawtooth', 55, t, t + 5);
    o.frequency.exponentialRampToValueAtTime(22, t + 4);
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = makeDrive(3);
    const lp = this._filter('lowpass', 380, 1.2);
    const g = this._gain(0);
    o.connect(shaper).connect(lp).connect(g);
    g.connect(this.water);
    g.connect(this.reverbSend);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.75, t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4.6);
  }

  mawAlert(pan) {
    if (!this.ready) return;
    const t = this.now;
    // The lure: a sweet rising whistle that should not exist this deep.
    const o = this._osc('sine', 380, t, t + 1.6);
    o.frequency.exponentialRampToValueAtTime(980, t + 0.9);
    const vib = this._osc('sine', 7, t, t + 1.6);
    const vg = this._gain(22);
    vib.connect(vg).connect(o.frequency);
    const g = this._gain(0);
    const p = this._pan(pan);
    o.connect(g).connect(p);
    p.connect(this.water);
    p.connect(this.reverbSend);
    this._env(g.gain, t, 0.25, 0.2, 1.2);
  }

  chorus(pan, distance) {
    if (!this.ready) return;
    const t = this.now;
    const amp = clamp(1 - distance / 300, 0.05, 1) * 0.16;
    for (let i = 0; i < 70; i++) this._tick(t + rand(0, CRABS.chorusSeconds), rand(2200, 5200), amp * rand(0.5, 1), this.water, clamp(pan + rand(-0.3, 0.3), -1, 1));
  }

  contact() {
    if (!this.ready) return;
    const t = this.now;
    const n = this._noise(t, t + 3, false);
    const lp = this._filter('lowpass', 4000, 1);
    lp.frequency.exponentialRampToValueAtTime(90, t + 2.5);
    const g = this._gain(0);
    n.connect(lp).connect(g).connect(this.master);
    this._env(g.gain, t, 0.01, 1.0, 2.6);
    const o = this._osc('sawtooth', 90, t, t + 3);
    o.frequency.exponentialRampToValueAtTime(20, t + 2.5);
    const og = this._gain(0);
    o.connect(og).connect(this.master);
    this._env(og.gain, t, 0.02, 0.6, 2.4);
    this.silenceAll(2.5);
  }

  breach() {
    if (!this.ready) return;
    this.clang(1);
    const t = this.now;
    const n = this._noise(t, t + 4, false);
    const bp = this._filter('lowpass', 900, 0.5);
    const g = this._gain(0);
    n.connect(bp).connect(g).connect(this.master);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.8);
    this.silenceAll(3);
  }

  scrubberRestart() {
    if (!this.ready) return;
    this.uiClick(1);
    const t = this.now;
    for (let i = 0; i < 3; i++) {
      const o = this._osc('square', 880, t + i * 0.28, t + i * 0.28 + 0.16);
      const lp = this._filter('lowpass', 1800, 0.7);
      const g = this._gain(0);
      o.connect(lp).connect(g).connect(this.master);
      this._env(g.gain, t + i * 0.28, 0.005, 0.14, 0.14);
    }
    this.setPower(true);
  }

  co2Beep() {
    const t = this.now;
    const o = this._osc('square', 440, t, t + 0.2);
    const lp = this._filter('lowpass', 1100, 0.7);
    const g = this._gain(0);
    o.connect(lp).connect(g).connect(this.master);
    this._env(g.gain, t, 0.004, 0.06, 0.15);
  }

  win() {
    if (!this.ready) return;
    const t = this.now;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = this._osc('sine', f, t + i * 0.18, t + i * 0.18 + 2);
      const g = this._gain(0);
      o.connect(g);
      g.connect(this.master);
      g.connect(this.reverbSend);
      this._env(g.gain, t + i * 0.18, 0.01, 0.16, 1.6);
    });
  }

  // ------------------------------------------------------------------ state

  setPower(on) {
    if (!this.ready) return;
    const t = this.now;
    this.fanGain.gain.cancelScheduledValues(t);
    this.fanGain.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.5 : 0.6);
    this.fanMotor.frequency.setTargetAtTime(on ? 50 : 18, t, on ? 0.6 : 0.9);
    this.fanHarm.frequency.setTargetAtTime(on ? 100 : 36, t, on ? 0.6 : 0.9);
  }

  /** Fade every bed down (after death); `reset()` brings them back. */
  silenceAll(after = 0) {
    const t = this.now + after;
    for (const g of [this.fanGain, this.humGain, this.mawGain, this.staticGain, this.carrierLevel, this.murmurGain, this.emitGain, this.dialGain, this.shimmerGain]) {
      g.gain.cancelScheduledValues(this.now);
      g.gain.setTargetAtTime(0, t, 0.3);
    }
    this.ambientGain.gain.setTargetAtTime(0.15, t, 1);
  }

  reset() {
    if (!this.ready) return;
    this.morse = { id: null, until: 0 };
    this.carrierGate.gain.cancelScheduledValues(this.now);
    this.carrierGate.gain.setValueAtTime(0, this.now);
    this.ambientGain.gain.setTargetAtTime(0.55, this.now, 0.5);
    this.setPower(true);
  }

  /** Called once per rendered frame with the sim state; drives every continuous voice. */
  update(g, input, dt) {
    if (!this.ready) return;
    const now = this.now;
    const bell = g.bell;
    const playing = g.status === 'playing';

    // Hull creaks grow more frequent and louder as the pressure rises.
    const depthT = clamp((bell.y + 70) / 860, 0, 1);
    if (playing && Math.random() < (0.04 + 0.16 * depthT) * dt && now - this.lastCreak > 2.5) {
      this.lastCreak = now;
      this.creak(depthT);
    }

    // Dial: monitor tone while turning, with detents.
    const f = g.freq;
    this.dialOsc.frequency.setTargetAtTime(f, now, 0.02);
    this.dialOsc2.frequency.setTargetAtTime(f * 2, now, 0.02);
    const lf = Math.log(f);
    if (Math.abs(lf - this.lastDialLog) > 1e-4) {
      this.dialActivity = 1;
      if (Math.abs(lf - this.lastDetent) > 0.006 && now - (this._lastTickAt || 0) > 0.03) {
        this.lastDetent = lf;
        this._lastTickAt = now;
        this.dialTick();
      }
    }
    this.lastDialLog = lf;
    this.dialActivity = Math.max(0, this.dialActivity - dt * 1.6);
    this._setSmooth(this.dialGain.gain, playing ? 0.05 * this.dialActivity * (bell.silent ? 0.4 : 1) : 0, 0.05);

    // Transducer drive while PING is held.
    this.emitOsc.frequency.setTargetAtTime(f, now, 0.02);
    this.emitOsc2.frequency.setTargetAtTime(f * 2, now, 0.02);
    const driving = playing && input.pingHeld;
    this._setSmooth(this.emitGain.gain, driving ? 0.09 + 0.12 * g.bulkhead.resonance : 0, 0.06);

    // Bulkhead hum: audible within range, panned, swelling as it resonates.
    const w = g.world;
    const bdx = w.bulkhead.x - bell.x;
    const bd = Math.hypot(bdx, w.bulkhead.y - bell.y);
    const humT = g.bulkhead.open ? 0 : clamp(1 - bd / BULKHEAD.humRange, 0, 1);
    this._setSmooth(this.humGain.gain, playing ? humT * humT * 0.2 + g.bulkhead.resonance * 0.35 : 0, 0.15);
    if (this.humPan.pan) this._setSmooth(this.humPan.pan, clamp(bdx / 60, -1, 1), 0.1);

    // Lure-Maw signature: only audible once awake, panned by bearing.
    const m = g.maw;
    const mdx = m.x - bell.x;
    const md = Math.hypot(mdx, m.y - bell.y);
    const range = bell.silent ? PASSIVE.silent : PASSIVE.powered;
    const mawT = m.state === 'dormant' ? 0 : clamp(1 - md / (range + 60), 0, 1);
    this._setSmooth(this.mawGain.gain, playing ? Math.pow(mawT, 1.5) * (m.state === 'investigate' ? 0.7 : 0.45) : 0, 0.2);
    if (this.mawPan.pan) this._setSmooth(this.mawPan.pan, clamp(mdx / 80, -1, 1), 0.1);
    if (playing && mawT > 0 && now > this.nextMawClick) {
      const fast = m.state === 'investigate';
      this.nextMawClick = now + (fast ? rand(0.06, 0.16) : rand(0.4, 1.3));
      this._tick(now, rand(1400, 2600), 0.18 * mawT, this.water, clamp(mdx / 80, -1, 1));
    }

    // Chorus Crabs: idle clicking when you're near a cluster.
    if (playing && now > this.nextCrabClick) {
      this.nextCrabClick = now + rand(0.08, 0.5);
      for (const c of g.crabs) {
        const d = Math.hypot(c.x - bell.x, c.y - bell.y);
        if (d < CRABS.clickRange && Math.random() < 0.5) {
          this._tick(now + rand(0, 0.05), rand(3000, 6000), 0.06 * (1 - d / CRABS.clickRange), this.water, clamp((c.x - bell.x) / 70, -1, 1));
        }
      }
    }

    // Thermocline shimmer when inside or near a band.
    let shimmer = 0;
    for (const b of w.thermoclines) shimmer = Math.max(shimmer, clamp(1 - Math.abs(bell.y - b.y) / (b.half + 25), 0, 1));
    this._setSmooth(this.shimmerGain.gain, playing ? shimmer * 0.03 : 0, 0.3);

    // Radio: static clears as the dial closes on a log; the carrier keys Morse when it's audible.
    const r = g.radio;
    const staticLevel = playing ? (0.025 + 0.1 * r.near) * (1 - 0.9 * r.clarity) : 0;
    this._setSmooth(this.staticGain.gain, staticLevel, 0.05);
    this._setSmooth(this.crackleGain.gain, playing ? staticLevel * (Math.random() < 0.1 ? 1.4 : 0.15) : 0, 0.01);
    this._setSmooth(this.staticBp.frequency, 900 + 1200 * r.near, 0.1);
    const carrier = playing && r.clarity > 0.15 ? r.clarity : 0;
    this._setSmooth(this.carrierLevel.gain, carrier * 0.22, 0.08);
    this._setSmooth(this.murmurGain.gain, r.locked ? 0.035 : 0, 0.4);
    if (r.locked && Math.random() < dt * 2) {
      this.murmurF1.frequency.setTargetAtTime(rand(400, 900), now, 0.2);
      this.murmurF2.frequency.setTargetAtTime(rand(1000, 1700), now, 0.2);
      this.murmurSrc.frequency.setTargetAtTime(rand(80, 120), now, 0.3);
    }
    if (carrier > 0) {
      const id = r.best;
      if (this.morse.id !== id || now >= this.morse.until) {
        const tl = morseTimeline(LOG_BY_ID[id].morse);
        const t0 = Math.max(now + 0.05, this.morse.id === id ? this.morse.until : 0);
        const gate = this.carrierGate.gain;
        gate.cancelScheduledValues(now);
        gate.setValueAtTime(0, now);
        for (const b of tl.beeps) {
          gate.setValueAtTime(0, t0 + b.t);
          gate.linearRampToValueAtTime(1, t0 + b.t + 0.006);
          gate.setValueAtTime(1, t0 + b.t + b.dur - 0.006);
          gate.linearRampToValueAtTime(0, t0 + b.t + b.dur);
        }
        this.morse = { id, until: t0 + tl.total + 1.4 };
      }
    } else if (this.morse.id) {
      this.carrierGate.gain.cancelScheduledValues(now);
      this.carrierGate.gain.setTargetAtTime(0, now, 0.02);
      this.morse = { id: null, until: 0 };
    }

    // CO₂ alarm (inside the bell — the Lure-Maw can't hear it).
    if (playing && bell.silent && bell.co2 > 0.75 && now > this.nextCo2Beep) {
      this.nextCo2Beep = now + (bell.co2 > 0.9 ? 1 : 2.2);
      this.co2Beep();
    }

  }

  /** Fill and return the analyser's time-domain buffer (for the oscilloscope). */
  readScope() {
    if (!this.ready) return null;
    this.analyser.getFloatTimeDomainData(this.scopeData);
    return this.scopeData;
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }
}
