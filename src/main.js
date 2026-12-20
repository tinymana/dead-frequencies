// Entry point: fixed-step game loop, state machine (title → playing → won/lost), event routing to
// audio and HUD, and rendering.

import { createGame, step, OBJECTIVES } from './sim/game.js';
import { TICK, FREQ_START, BULKHEAD, CO2 } from './sim/constants.js';
import { RADIO_LOGS, logText } from './sim/radioLogs.js';
import { DspEngine } from './audio/dspEngine.js';
import { ScopeRenderer, OscRenderer, GaugeRenderer, DialRenderer } from './ui/crtRenderer.js';
import { Controls } from './ui/controls.js';

const $ = (id) => document.getElementById(id);
const LOGS = Object.fromEntries(RADIO_LOGS.map((l) => [l.id, l]));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const dsp = new DspEngine();
const scope = new ScopeRenderer($('scope'));
const osc = new OscRenderer($('osc'));
const gauges = new GaugeRenderer($('gauges'));
const dial = new DialRenderer($('dial'));
const controls = new Controls(
  { dial: $('dial'), ping: $('ping'), silent: $('silent'), pad: $('pad') },
  { onDialGrab: () => dsp.uiClick(0.15) },
);

let game = createGame();
let mode = 'title'; // title | playing | ended
let acc = 0;
let last = performance.now();
let shake = 0;
let lastLogShown = null;
let tickerTimer = 0;
let lastHud = {};

// ------------------------------------------------------------------ HUD helpers

function ticker(text, warn = false, hold = 3.5) {
  const el = $('ticker');
  el.textContent = text;
  el.classList.toggle('warn', warn);
  tickerTimer = hold;
}

function setText(id, text) {
  if (lastHud[id] === text) return;
  lastHud[id] = text;
  $(id).textContent = text;
}

function vibrate(pattern) {
  if (navigator.vibrate) navigator.vibrate(pattern);
}

function panTo(x) {
  return Math.max(-1, Math.min(1, (x - game.bell.x) / 80));
}

// ------------------------------------------------------------------ overlay / state machine

const overlay = $('overlay');

function showOverlay({ title, sub, body, button }) {
  $('ovTitle').textContent = title;
  $('ovTitle').dataset.text = title;
  $('ovSub').textContent = sub;
  $('ovBody').innerHTML = body;
  $('ovButton').textContent = button;
  overlay.hidden = false;
  $('ovButton').focus();
}

function startDive() {
  game = createGame();
  acc = 0;
  lastLogShown = null;
  lastHud = {};
  $('transcript').textContent = '';
  controls.reset();
  controls.setFreq(FREQ_START);
  controls.enabled = true;
  mode = 'playing';
  dsp.reset();
  overlay.hidden = true;
  document.body.classList.remove('silent', 'co2');
  ticker('HYDROPHONES ONLINE // BELL 03 DESCENDING');
}

$('ovButton').addEventListener('click', async () => {
  try {
    await dsp.init();
  } catch (err) {
    console.warn('Audio unavailable:', err);
  }
  dsp.uiClick(1);
  startDive();
});

function fmtTime(s) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

function endDive(won) {
  mode = 'ended';
  controls.enabled = false;
  controls.reset();
  const logs = RADIO_LOGS.filter((l) => game.radio.progress[l.id] >= logText(l).length).length;
  const stats = `<p class="stat">TIME ${fmtTime(game.t)} · PINGS ${game.stats.pings} · HULL ${game.bell.hull.toFixed(0)}% · LOGS ${logs}/${RADIO_LOGS.length}</p>`;
  setTimeout(
    () => {
      if (won) {
        showOverlay({
          title: 'UPLINK ESTABLISHED',
          sub: 'ACT I COMPLETE',
          body: `<p>Relay 7 answers. Something on the other end is using the fleet's call signs.</p>${stats}<p class="dim">END OF VERTICAL SLICE</p>`,
          button: '[ DIVE AGAIN ]',
        });
      } else {
        const contact = game.loseReason === 'CONTACT LOST';
        showOverlay({
          title: game.loseReason,
          sub: contact ? 'IT HEARD YOU' : 'THE TRENCH WON',
          body: `<p>${contact ? 'Silent mode shrinks your noise ring. The crabs will sing for you.' : 'Slow down near walls. Ping before you move.'}</p>${stats}`,
          button: '[ RE-DIVE ]',
        });
      }
    },
    won ? 1600 : 2200,
  );
}

// ------------------------------------------------------------------ sim events → audio / HUD

function handleEvent(e) {
  switch (e.type) {
    case 'ping':
      dsp.ping(e.freq, e.echoes);
      vibrate(12);
      ticker(e.sawMaw ? `PING ${e.freq.toFixed(1)} Hz // BIOLOGIC RETURN` : `PING ${e.freq.toFixed(1)} Hz // ${e.returns} RETURNS`, e.sawMaw, 2.5);
      break;
    case 'clang':
      dsp.clang(e.strength);
      shake = 7 * e.strength;
      vibrate(60);
      ticker(`HULL IMPACT −${e.damage.toFixed(0)}%`, true);
      break;
    case 'scrape':
      dsp.scrape(e.strength);
      break;
    case 'crack':
      dsp.crack();
      shake = 14;
      vibrate([90, 40, 140]);
      ticker('BULKHEAD FAILURE // CHUTE OPEN', true, 4);
      break;
    case 'mawWake':
      dsp.mawWake();
      setTimeout(() => mode === 'playing' && ticker('!! LOW-FREQUENCY MOVEMENT BELOW', true, 4), 1800);
      break;
    case 'mawAlert':
      dsp.mawAlert(panTo(e.x));
      ticker('!! BIOLOGIC CONTACT // IT IS HUNTING', true, 3);
      break;
    case 'chorus':
      dsp.chorus(panTo(e.x), Math.hypot(e.x - game.bell.x, e.y - game.bell.y));
      ticker('CHORUS CRABS SINGING', false, 2.5);
      break;
    case 'silent':
      dsp.uiClick(0.8);
      dsp.setPower(!e.on);
      ticker(e.on ? 'SILENT RUNNING // FANS & SCRUBBERS OFFLINE' : 'POWER RESTORED', false);
      break;
    case 'scrubberRestart':
      dsp.scrubberRestart();
      shake = 4;
      ticker('CO₂ CRITICAL // EMERGENCY SCRUBBER RESTART', true, 4);
      break;
    case 'radioLock':
      if (e.id) {
        dsp.uiClick(0.15);
        ticker(`CARRIER LOCK ${LOGS[e.id].freq} Hz`, false, 2.5);
      }
      break;
    case 'win':
      dsp.win();
      endDive(true);
      break;
    case 'lose':
      if (e.reason === 'CONTACT LOST') dsp.contact();
      else dsp.breach();
      shake = 18;
      vibrate([200, 60, 300]);
      ticker(`${e.reason}`, true, 99);
      endDive(false);
      break;
    default:
  }
}

// ------------------------------------------------------------------ per-frame HUD

function updateHud(dt) {
  const g = game;
  setText('freq', g.freq.toFixed(1));
  $('dial').setAttribute('aria-valuenow', g.freq.toFixed(1));
  setText('objective', mode === 'playing' ? OBJECTIVES[g.objective] : '');

  // Radio panel.
  const locked = g.radio.locked ? LOGS[g.radio.locked] : null;
  if (locked) lastLogShown = locked.id;
  setText('radioTitle', locked ? locked.title : g.radio.near > 0.25 ? 'CARRIER ?' : 'NO CARRIER');
  $('signalBar').style.width = `${Math.round((locked ? g.radio.clarity : g.radio.near * 0.5) * 100)}%`;
  if (lastLogShown) {
    const log = LOGS[lastLogShown];
    const text = logText(log).slice(0, Math.floor(g.radio.progress[log.id]));
    const full = text.length >= logText(log).length;
    const key = `${log.id}:${text.length}:${!!locked}`;
    if (lastHud.transcript !== key) {
      lastHud.transcript = key;
      const pre = $('transcript');
      pre.textContent = text;
      if (locked && !full) {
        const c = document.createElement('span');
        c.className = 'cursor';
        c.textContent = '█';
        pre.appendChild(c);
      }
      pre.scrollTop = pre.scrollHeight;
    }
  }

  // Switches and buttons.
  const silent = g.bell.silent;
  const sw = $('silent');
  if (sw.getAttribute('aria-pressed') !== String(silent)) {
    sw.setAttribute('aria-pressed', String(silent));
    document.body.classList.toggle('silent', silent);
  }
  setText('silentLbl', silent ? 'SILENT RUN' : 'POWER: ON');
  document.body.classList.toggle('co2', silent && g.bell.co2 > CO2.warn);
  const ping = $('ping');
  ping.style.setProperty('--res', g.bulkhead.open ? 0 : g.bulkhead.resonance.toFixed(3));
  ping.classList.toggle('pressed', controls.pingHeld && mode === 'playing');
  ping.classList.toggle('cooling', g.pingCooldown > 0);

  if (tickerTimer > 0) {
    tickerTimer -= dt;
    if (tickerTimer <= 0 && mode === 'playing') {
      const depthHint = g.bell.silent ? `SILENT // CO₂ ${(g.bell.co2 * 100).toFixed(0)}%` : 'PASSIVE LISTENING';
      ticker(depthHint, false, 0.0001);
      tickerTimer = 0;
    }
  }
}

// ------------------------------------------------------------------ loop

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  if (mode === 'playing') {
    controls.update(dt);
    acc += dt;
    while (acc >= TICK && mode === 'playing') {
      step(game, controls.sample(), TICK);
      controls.clearEdges();
      const evs = game.events.splice(0);
      for (const e of evs) handleEvent(e);
      acc -= TICK;
    }
  } else if (mode === 'title') {
    game.t += dt; // keep the sweep turning behind the title card
  }

  dsp.update(game, { pingHeld: controls.pingHeld && mode === 'playing' }, dt);

  shake = reducedMotion ? 0 : shake * Math.pow(0.002, dt);
  const sx = shake > 0.2 ? (Math.random() * 2 - 1) * shake : 0;
  const sy = shake > 0.2 ? (Math.random() * 2 - 1) * shake : 0;
  const alpha = mode === 'playing' ? acc / TICK : 1;
  scope.draw(game, alpha, { shakeX: sx, shakeY: sy, reducedMotion });

  const overlayInfo = (() => {
    if (game.bulkhead.near) return { target: BULKHEAD.freq, dial: game.freq, label: 'BULKHEAD', tolerance: BULKHEAD.tolerance };
    if (game.radio.locked) return { target: LOGS[game.radio.locked].freq, dial: game.freq, label: 'CARRIER', tolerance: 0.6 };
    return null;
  })();
  osc.draw(dsp.readScope(), dsp.sampleRate, overlayInfo, game.t, game.bell.silent ? 0.7 : 1);
  gauges.draw(game, dt, sx);
  dial.draw(controls.freq, controls.pingHeld && mode === 'playing');
  updateHud(dt);

  requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) dsp.suspend();
  else {
    dsp.resume();
    last = performance.now();
  }
});

// Test hook for scripted browser checks (only with ?debug in the URL).
if (new URLSearchParams(location.search).has('debug')) {
  window.__df = { get game() { return game; }, controls, get mode() { return mode; } };
}

$('ovButton').focus();
requestAnimationFrame(frame);
