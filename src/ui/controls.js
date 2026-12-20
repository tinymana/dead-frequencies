// Input: keyboard, pointer/touch (dial, ping button, silent switch, thruster pad) and gamepad.
// Produces one sim input per fixed tick; edge-triggered actions (ping press, silent toggle) are
// held until a tick consumes them, so a quick tap is never lost between frames.

import { FREQ_MIN, FREQ_MAX, FREQ_START } from '../sim/constants.js';
import { DIAL_TURN_LOG } from './crtRenderer.js';

const KEYMAP = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  KeyQ: 'tuneDown', BracketLeft: 'tuneDown', Comma: 'tuneDown',
  KeyE: 'tuneUp', BracketRight: 'tuneUp', Period: 'tuneUp',
};

const COARSE_RATE = 0.35;   // ln(freq) per second when holding Q/E
const FINE_RATE = 0.02;     // ...with Shift held (≈ 2.4 Hz/s at 118 Hz)
const WHEEL_STEP = 0.004;   // ln(freq) per wheel notch

export class Controls {
  constructor(els, hooks = {}) {
    this.els = els;
    this.hooks = hooks;
    this.enabled = false;
    this.held = new Set();       // keyboard directions/tuning
    this.pad = new Set();        // on-screen thruster buttons
    this.fine = false;
    this.pingKey = false;
    this.pingPointer = false;
    this.pingEdge = false;
    this.silentEdge = false;
    this.freq = FREQ_START;
    this.gpPrev = { ping: false, silent: false };
    this.gpPing = false;
    this.gpThrust = { x: 0, y: 0 };
    this._bind();
  }

  setFreq(f) {
    this.freq = Math.min(FREQ_MAX, Math.max(FREQ_MIN, f));
  }

  reset() {
    this.held.clear();
    this.pad.clear();
    this.pingKey = this.pingPointer = this.pingEdge = this.silentEdge = false;
  }

  get pingHeld() {
    return this.pingKey || this.pingPointer || this.gpPing;
  }

  _press() {
    this.pingEdge = true;
    this.hooks.onPingPress?.();
  }

  _bind() {
    const { dial, ping, silent, pad } = this.els;

    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target === dial && (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        // Focused dial: arrows fine-tune instead of thrusting.
        const dir = e.code === 'ArrowUp' || e.code === 'ArrowRight' ? 1 : -1;
        this.setFreq(this.freq * Math.exp(dir * (e.shiftKey ? 0.0015 : 0.008)));
        e.preventDefault();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          this.pingKey = true;
          this._press();
        }
        return;
      }
      if (e.code === 'KeyF' && !e.repeat) {
        this.silentEdge = true;
        this.hooks.onSilent?.();
        e.preventDefault();
        return;
      }
      if (e.key === 'Shift') this.fine = true;
      const a = KEYMAP[e.code];
      if (a) {
        this.held.add(a);
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.pingKey = false;
      if (e.key === 'Shift') this.fine = false;
      const a = KEYMAP[e.code];
      if (a) this.held.delete(a);
    });
    window.addEventListener('blur', () => this.reset());

    // Dial: drag around its centre (one turn ≈ ×1.82), mouse wheel, or focused arrow keys.
    let lastA = null;
    const angleOf = (e) => {
      const r = dial.getBoundingClientRect();
      return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
    };
    dial.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      dial.setPointerCapture(e.pointerId);
      lastA = angleOf(e);
      this.hooks.onDialGrab?.();
      e.preventDefault();
    });
    dial.addEventListener('pointermove', (e) => {
      if (lastA === null) return;
      const a = angleOf(e);
      let d = a - lastA;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      lastA = a;
      const scale = e.shiftKey ? 0.2 : 1;
      this.setFreq(this.freq * Math.exp((d / (Math.PI * 2)) * DIAL_TURN_LOG * scale));
    });
    const endDial = () => (lastA = null);
    dial.addEventListener('pointerup', endDial);
    dial.addEventListener('pointercancel', endDial);
    dial.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        this.setFreq(this.freq * Math.exp(dir * WHEEL_STEP * (e.shiftKey ? 0.25 : 1)));
      },
      { passive: false },
    );

    // Heavy ping button: press = ping, hold = drive the transducer.
    ping.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      ping.setPointerCapture(e.pointerId);
      this.pingPointer = true;
      this._press();
      e.preventDefault();
    });
    const endPing = () => (this.pingPointer = false);
    ping.addEventListener('pointerup', endPing);
    ping.addEventListener('pointercancel', endPing);
    ping.addEventListener('lostpointercapture', endPing);
    ping.addEventListener('keydown', (e) => {
      if (e.code === 'Enter') e.preventDefault();
    });
    ping.addEventListener('click', (e) => {
      // Keyboard activation (Enter) on the focused button. Pointer clicks were handled on pointerdown.
      if (e.detail === 0 && this.enabled) this._press();
    });

    silent.addEventListener('click', () => {
      if (!this.enabled) return;
      this.silentEdge = true;
      this.hooks.onSilent?.();
    });

    for (const b of pad.querySelectorAll('[data-dir]')) {
      const dir = b.dataset.dir;
      b.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        b.setPointerCapture(e.pointerId);
        this.pad.add(dir);
        b.classList.add('down');
        e.preventDefault();
      });
      const up = () => {
        this.pad.delete(dir);
        b.classList.remove('down');
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
    }
    for (const el of [dial, ping, pad]) el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = [...pads].find(Boolean);
    this.gpThrust = { x: 0, y: 0 };
    this.gpPing = false;
    if (!gp) return 0;
    const dead = (v) => (Math.abs(v) < 0.18 ? 0 : v);
    const btn = (i) => !!gp.buttons[i]?.pressed;
    this.gpThrust.x = dead(gp.axes[0] || 0) || (btn(15) ? 1 : btn(14) ? -1 : 0);
    this.gpThrust.y = dead(gp.axes[1] || 0) || (btn(13) ? 1 : btn(12) ? -1 : 0);
    const ping = btn(0);
    const silent = btn(1) || btn(3);
    if (ping && !this.gpPrev.ping) this._press();
    if (silent && !this.gpPrev.silent) {
      this.silentEdge = true;
      this.hooks.onSilent?.();
    }
    this.gpPrev = { ping, silent };
    this.gpPing = ping;
    // Triggers tune (LT down, RT up); right stick X tunes too. Bumper = fine.
    const lt = gp.buttons[6]?.value || 0;
    const rt = gp.buttons[7]?.value || 0;
    const rx = dead(gp.axes[2] || 0);
    const fine = btn(4) || btn(5);
    return (rt - lt + rx) * (fine ? FINE_RATE : COARSE_RATE);
  }

  /** Per rendered frame: continuous tuning from held keys / gamepad. */
  update(dt) {
    if (!this.enabled) return;
    let rate = this._pollGamepad();
    if (this.held.has('tuneUp')) rate += this.fine ? FINE_RATE : COARSE_RATE;
    if (this.held.has('tuneDown')) rate -= this.fine ? FINE_RATE : COARSE_RATE;
    if (rate) this.setFreq(this.freq * Math.exp(rate * dt));
  }

  /** One sim input. Call clearEdges() after the tick consumes it. */
  sample() {
    const has = (d) => this.held.has(d) || this.pad.has(d);
    let x = (has('right') ? 1 : 0) - (has('left') ? 1 : 0) + this.gpThrust.x;
    let y = (has('down') ? 1 : 0) - (has('up') ? 1 : 0) + this.gpThrust.y;
    x = Math.max(-1, Math.min(1, x));
    y = Math.max(-1, Math.min(1, y));
    return { thrustX: x, thrustY: y, ping: this.pingEdge, pingHeld: this.pingHeld, toggleSilent: this.silentEdge, freq: this.freq };
  }

  clearEdges() {
    this.pingEdge = false;
    this.silentEdge = false;
  }
}
