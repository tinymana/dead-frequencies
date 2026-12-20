// The pure game simulation: one fixed-step `step(game, input, dt)` that the browser loop and the
// Node tests both drive. Side effects for audio/visuals are reported as `game.events`, which the
// caller drains after each step.

import {
  BELL, NOISE, CO2, BULKHEAD, PING, PASSIVE, RADIO, SOUND_SPEED, FREQ_MIN, FREQ_MAX, FREQ_START, BEACON_RADIUS, MAW,
} from './constants.js';
import { collideCircle, dist, clamp } from './geometry.js';
import {
  createWorld, createCrabClusters, createMaw, updateMaw, wakeMaw, openBulkhead, crabsHearPing, updateCrabs, bandAt,
} from './entities.js';
import { castPing, summarizeEchoes, countReturns } from './acousticPhysics.js';
import { evaluateRadio, RADIO_LOGS, logText } from './radioLogs.js';

export const OBJECTIVES = {
  descend: 'DESCEND THE TRENCH. PING TO MAP THE WALLS.',
  bulkhead: 'RUSTED BULKHEAD AHEAD. MATCH ITS HUM, THEN HOLD PING TO DRIVE IT.',
  silent: 'SOMETHING WOKE BELOW. GO SILENT. LISTEN. DRIFT PAST IT.',
  relay: 'REACH RELAY 7. TUNE 142.6 Hz FOR ITS BEARING.',
};

export const EMPTY_INPUT = Object.freeze({
  thrustX: 0, thrustY: 0, ping: false, pingHeld: false, toggleSilent: false, freq: FREQ_START,
});

export function createGame({ seed = 7 } = {}) {
  const world = createWorld(seed);
  const radioProgress = {};
  for (const log of RADIO_LOGS) radioProgress[log.id] = 0;
  return {
    seed,
    t: 0,
    tick: 0,
    world,
    status: 'playing',            // playing | won | lost
    loseReason: null,
    objective: 'descend',
    freq: FREQ_START,
    bell: {
      x: world.start.x, y: world.start.y, px: world.start.x, py: world.start.y, vx: 0, vy: 0,
      hull: 100, co2: 0, silent: false, thrusting: false, noiseRadius: NOISE.powered, scrapeCd: 0,
    },
    pings: [],
    pingCooldown: 0,
    bulkhead: { open: false, resonance: 0, driving: false, tuned: false, near: false },
    maw: createMaw(world),
    crabs: createCrabClusters(world),
    radio: { progress: radioProgress, locked: null, clarity: 0, near: 0, best: null, strength: 0 },
    stats: { pings: 0, impacts: 0 },
    events: [],
    noise: [],                    // noise events this tick (for the Lure-Maw)
  };
}

function lose(g, reason) {
  if (g.status !== 'playing') return;
  g.status = 'lost';
  g.loseReason = reason;
  g.events.push({ type: 'lose', reason });
}

function pingTargets(g) {
  const list = [];
  for (const c of g.crabs) {
    c.crabs.forEach((cr, i) => list.push({ x: cr.x, y: cr.y, radius: cr.radius, vx: 0, vy: 0, id: `${c.id}-${i}`, group: c.id }));
  }
  const m = g.maw;
  list.push({ x: m.x, y: m.y, radius: m.radius, vx: m.vx, vy: m.vy, id: 'maw', group: 'maw' });
  return list;
}

export function step(g, input, dt) {
  if (g.status !== 'playing') return g;
  g.t += dt;
  g.tick++;
  g.noise.length = 0;
  const bell = g.bell;
  const world = g.world;
  bell.px = bell.x;
  bell.py = bell.y;
  g.freq = clamp(input.freq ?? g.freq, FREQ_MIN, FREQ_MAX);

  // --- Power / silent mode and the CO₂ scrubbers it switches off.
  if (input.toggleSilent) {
    bell.silent = !bell.silent;
    g.events.push({ type: 'silent', on: bell.silent });
  }
  if (bell.silent) {
    bell.co2 += CO2.riseSilent * dt;
    if (bell.co2 >= 1) {
      bell.co2 = 1;
      bell.silent = false;
      g.noise.push({ x: bell.x, y: bell.y, radius: NOISE.restart, kind: 'restart' });
      g.events.push({ type: 'scrubberRestart' });
    }
  } else {
    bell.co2 = Math.max(0, bell.co2 - CO2.fallPowered * dt);
  }

  // --- Thrusters / ballast.
  const tx = clamp(input.thrustX || 0, -1, 1);
  const ty = clamp(input.thrustY || 0, -1, 1);
  bell.thrusting = tx !== 0 || ty !== 0;
  bell.vx += tx * BELL.accel * dt;
  bell.vy += ty * BELL.accel * dt;
  bell.vx -= bell.vx * BELL.drag * dt;
  bell.vy -= bell.vy * BELL.drag * dt;
  bell.x += bell.vx * dt;
  bell.y += bell.vy * dt;
  const impact = collideCircle(world, bell, BELL.radius, BELL.restitution);
  bell.scrapeCd = Math.max(0, bell.scrapeCd - dt);
  if (impact > BELL.impactSafe) {
    const damage = (impact - BELL.impactSafe) * BELL.damagePerMs;
    bell.hull = Math.max(0, bell.hull - damage);
    g.stats.impacts++;
    g.noise.push({ x: bell.x, y: bell.y, radius: NOISE.clang, kind: 'clang' });
    g.events.push({ type: 'clang', strength: clamp(impact / 5, 0.2, 1), damage });
    if (bell.hull <= 0) lose(g, 'HULL BREACH');
  } else if (impact > 0.6 && bell.scrapeCd === 0) {
    bell.scrapeCd = BELL.scrapeCooldown;
    g.noise.push({ x: bell.x, y: bell.y, radius: NOISE.scrape, kind: 'scrape' });
    g.events.push({ type: 'scrape', strength: clamp(impact / BELL.impactSafe, 0.2, 1) });
  }

  // --- Continuous self-noise the Lure-Maw can hear.
  let noiseRadius = bell.silent ? NOISE.silent : NOISE.powered;
  if (bell.thrusting) noiseRadius += bell.silent ? NOISE.thrustSilent : NOISE.thrustPowered;

  // --- Active ping.
  g.pingCooldown = Math.max(0, g.pingCooldown - dt);
  if (input.ping && g.pingCooldown === 0) {
    g.pingCooldown = PING.cooldown;
    const ping = castPing(world, pingTargets(g), bell.x, bell.y, g.freq);
    ping.t0 = g.t;
    ping.id = g.stats.pings++;
    g.pings.push(ping);
    if (g.pings.length > 5) g.pings.shift();
    g.noise.push({ x: bell.x, y: bell.y, radius: PING.noiseRadius, kind: 'ping' });
    const hitClusters = new Set();
    for (const h of ping.hits) if (h && h.group && h.group !== 'maw') hitClusters.add(h.group);
    crabsHearPing(g.crabs, ping, hitClusters, g.t, SOUND_SPEED);
    g.events.push({ type: 'ping', freq: g.freq, returns: countReturns(ping), echoes: summarizeEchoes(ping), sawMaw: ping.hits.some((h) => h && h.entity === 'maw') });
  }

  // --- Resonance lock: hold the transducer on the bulkhead's pitch.
  const bh = g.bulkhead;
  const dBulk = dist(bell.x, bell.y, world.bulkhead.x, world.bulkhead.y);
  bh.near = !bh.open && dBulk <= BULKHEAD.humRange;
  bh.tuned = Math.abs(g.freq - BULKHEAD.freq) <= BULKHEAD.tolerance;
  bh.driving = false;
  if (input.pingHeld) noiseRadius = Math.max(noiseRadius, NOISE.resonance);
  if (!bh.open) {
    if (input.pingHeld && bh.tuned && dBulk <= BULKHEAD.range) {
      bh.driving = true;
      bh.resonance += dt / BULKHEAD.holdSeconds;
      if (bh.resonance >= 1) {
        bh.resonance = 1;
        bh.open = true;
        openBulkhead(world);
        g.noise.push({ x: world.bulkhead.x, y: world.bulkhead.y, radius: NOISE.crack, kind: 'crack' });
        g.events.push({ type: 'crack', x: world.bulkhead.x, y: world.bulkhead.y });
        wakeMaw(g.maw, world.bulkhead.x, world.bulkhead.y + 40, g.events);
        g.objective = 'silent';
      }
    } else {
      bh.resonance = Math.max(0, bh.resonance - dt);
    }
  }
  bell.noiseRadius = noiseRadius;

  // --- Creatures.
  updateCrabs(g.crabs, g.t, g.noise, g.events);
  const contact = updateMaw(g.maw, world, bell, noiseRadius, g.noise, dt, g.events, MAW.radius + BELL.radius + 1);
  if (contact) lose(g, 'CONTACT LOST');

  // --- Radio.
  const r = evaluateRadio(g.freq, bell, world);
  const prevLocked = g.radio.locked;
  g.radio.best = r.best.log.id;
  g.radio.clarity = r.best.clarity;
  g.radio.strength = r.best.strength;
  g.radio.near = r.near;
  g.radio.locked = r.locked ? r.locked.id : null;
  if (r.locked) {
    const total = logText(r.locked).length;
    g.radio.progress[r.locked.id] = Math.min(total, g.radio.progress[r.locked.id] + RADIO.charsPerSecond * dt);
  }
  if (g.radio.locked !== prevLocked) g.events.push({ type: 'radioLock', id: g.radio.locked });

  // --- Objectives and the finish.
  if (g.objective === 'descend' && bh.near) g.objective = 'bulkhead';
  if (g.objective === 'silent' && (bell.y > 640 || g.radio.locked === 'relay')) g.objective = 'relay';
  if (dist(bell.x, bell.y, world.beacon.x, world.beacon.y) <= BEACON_RADIUS) {
    g.status = 'won';
    g.events.push({ type: 'win' });
  }
  return g;
}

/** Passive hydrophone range: silent running hears farther (less self-noise). */
export const passiveRange = (g) => (g.bell.silent ? PASSIVE.silent : PASSIVE.powered);

export const inThermocline = (g) => bandAt(g.world, g.bell.y);

/** A short stable fingerprint of the sim state, for determinism tests. */
export function fingerprint(g) {
  const r = (v) => Math.round(v * 1000);
  return [g.tick, r(g.bell.x), r(g.bell.y), r(g.bell.hull), r(g.bell.co2), r(g.maw.x), r(g.maw.y), g.maw.state, g.status, g.stats.pings].join('|');
}
