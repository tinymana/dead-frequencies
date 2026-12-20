import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, openBulkhead, centerX, BULKHEAD_Y } from '../src/sim/entities.js';
import { castPing, summarizeEchoes, countReturns, rangeForFreq } from '../src/sim/acousticPhysics.js';
import { createGame, step, fingerprint, EMPTY_INPUT } from '../src/sim/game.js';
import { evaluateRadio, morseTimeline, RADIO_LOGS } from '../src/sim/radioLogs.js';
import { BELL, BULKHEAD, TICK, MAW, NOISE } from '../src/sim/constants.js';
import { collideCircle, dist } from '../src/sim/geometry.js';

const input = (over = {}) => ({ ...EMPTY_INPUT, ...over });

/** Flood-fill free space on a 2 m grid for a circle of the bell's radius. */
function reachable(world, from, to) {
  const cell = 2;
  const key = (i, j) => `${i},${j}`;
  const free = (x, y) => {
    const probe = { x, y, vx: 0, vy: 0 };
    collideCircle(world, probe, BELL.radius + 0.5, 0);
    return Math.abs(probe.x - x) < 1e-6 && Math.abs(probe.y - y) < 1e-6;
  };
  const start = [Math.round(from.x / cell), Math.round(from.y / cell)];
  const seen = new Set([key(...start)]);
  const queue = [start];
  while (queue.length) {
    const [i, j] = queue.shift();
    if (dist(i * cell, j * cell, to.x, to.y) < 10) return true;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di;
      const nj = j + dj;
      const k = key(ni, nj);
      if (seen.has(k)) continue;
      seen.add(k);
      if (nj * cell < -80 || nj * cell > 800) continue;
      if (free(ni * cell, nj * cell)) queue.push([ni, nj]);
    }
  }
  return false;
}

test('the bulkhead seals the trench, and opening it makes the relay reachable', () => {
  const world = createWorld(7);
  assert.equal(reachable(world, world.start, world.beacon), false, 'relay reachable with the bulkhead shut');
  openBulkhead(world);
  assert.equal(reachable(world, world.start, world.beacon), true, 'relay unreachable after opening');
});

test('a ping maps the walls with 180 rays and the right materials', () => {
  const world = createWorld(7);
  const ping = castPing(world, [], world.start.x, world.start.y + 120, 200);
  assert.equal(ping.hits.length, 180);
  assert.ok(countReturns(ping) > 120, `expected most rays to return, got ${countReturns(ping)}`);
  const mats = new Set(ping.hits.filter(Boolean).map((h) => h.material));
  assert.ok(mats.has('basalt'));
  assert.ok(mats.has('silt'), 'left silt bank should show up at this depth');
  for (const h of ping.hits.filter(Boolean)) assert.ok(h.dist <= ping.maxRange + 1e-6);
});

test('the wreck returns as hull and moving creatures return as organic', () => {
  const world = createWorld(7);
  const ping = castPing(world, [{ x: world.start.x + 20, y: 170, radius: 9, vx: 3, vy: 0, id: 'maw', group: 'maw' }], world.start.x, 150, 300);
  const mats = new Set(ping.hits.filter(Boolean).map((h) => h.material));
  assert.ok(mats.has('hull'), 'sunken tender should reflect as hull');
  const bio = ping.hits.filter((h) => h && h.material === 'organic');
  assert.ok(bio.length > 3);
  assert.equal(bio[0].vx, 3, 'organic returns carry velocity for the motion blur');
});

test('basalt reflects brighter than silt', () => {
  const world = createWorld(7);
  const ping = castPing(world, [], world.start.x, 140, 200);
  const avg = (m) => {
    const hs = ping.hits.filter((h) => h && h.material === m && h.dist < 80);
    return hs.reduce((s, h) => s + h.intensity, 0) / hs.length;
  };
  assert.ok(avg('basalt') > avg('silt') * 1.8);
});

test('thermocline: high frequencies bend into shadow zones; low frequencies duct farther', () => {
  const world = createWorld(7);
  const y = 235; // inside band 1
  // Close the walls far away so we can see raw travel: use a flat-angle ray count comparison.
  const hi = castPing(world, [], centerX(y), y, 400);
  const lo = castPing(world, [], centerX(y), y, 20);
  const bentHi = hi.hits.filter((h) => h && h.bent).length;
  assert.ok(bentHi > 0, 'some high-frequency rays should be refracted');
  assert.equal(lo.hits.filter((h) => h && h.bent).length, 0, 'low frequencies duct instead of bending');
  assert.ok(lo.maxRange > rangeForFreq(20), 'ducting extends the low-frequency range');
});

test('echo summary gives round-trip delays and a capped number of voices', () => {
  const world = createWorld(7);
  const ping = castPing(world, [], world.start.x, 60, 150);
  const echoes = summarizeEchoes(ping, 8);
  assert.ok(echoes.length > 0 && echoes.length <= 8);
  for (const e of echoes) {
    assert.ok(Math.abs(e.delay - (2 * e.distance) / 160) < 1e-9);
    assert.ok(e.pan >= -1 && e.pan <= 1);
  }
});

function placeAtBulkhead(g) {
  g.bell.x = g.world.bulkhead.x;
  g.bell.y = BULKHEAD_Y - 30;
}

test('holding a matched tone for two seconds shatters the bulkhead and wakes the Lure-Maw', () => {
  const g = createGame();
  placeAtBulkhead(g);
  for (let t = 0; t < 1.9; t += TICK) step(g, input({ pingHeld: true, freq: BULKHEAD.freq + 1.2 }), TICK);
  assert.equal(g.bulkhead.open, false);
  for (let t = 0; t < 0.3; t += TICK) step(g, input({ pingHeld: true, freq: BULKHEAD.freq + 1.2 }), TICK);
  assert.equal(g.bulkhead.open, true);
  assert.notEqual(g.maw.state, 'dormant');
  assert.equal(g.objective, 'silent');
});

test('an off-tune tone or letting go does nothing to the bulkhead', () => {
  const g = createGame();
  placeAtBulkhead(g);
  for (let t = 0; t < 4; t += TICK) step(g, input({ pingHeld: true, freq: BULKHEAD.freq + 4 }), TICK);
  assert.equal(g.bulkhead.open, false);
  for (let t = 0; t < 1.5; t += TICK) step(g, input({ pingHeld: true, freq: BULKHEAD.freq }), TICK);
  for (let t = 0; t < 1; t += TICK) step(g, input({ freq: BULKHEAD.freq }), TICK);
  assert.ok(g.bulkhead.resonance < 0.3, 'resonance should drain when released');
  assert.equal(g.bulkhead.open, false);
});

function openedGame() {
  const g = createGame();
  placeAtBulkhead(g);
  while (!g.bulkhead.open) step(g, input({ pingHeld: true, freq: BULKHEAD.freq }), TICK);
  return g;
}

test('the Lure-Maw hunts a ping, then gives up and patrols', () => {
  const g = openedGame();
  // Let it reach the crack, linger, and go back to patrolling while the bell idles out of earshot.
  g.bell.x = g.world.start.x;
  g.bell.y = 10;
  for (let t = 0; t < 30 && g.maw.state !== 'patrol'; t += TICK) step(g, input(), TICK);
  assert.equal(g.maw.state, 'patrol');
  // A ping from the cavern pulls it straight back.
  g.bell.x = centerX(470) - 40;
  g.bell.y = 470;
  step(g, input({ ping: true }), TICK);
  assert.equal(g.maw.state, 'investigate');
  assert.ok(Math.abs(g.maw.target.y - 470) < 1);
});

test('silent running lets the bell sit closer to the Lure-Maw than powered running', () => {
  const g = openedGame();
  g.maw.state = 'patrol';
  g.maw.x = g.world.mawWaypoints[0].x;
  g.maw.y = g.world.mawWaypoints[0].y;
  g.bell.x = g.maw.x - 40;
  g.bell.y = g.maw.y;
  step(g, input({ toggleSilent: true }), TICK);
  assert.equal(g.bell.silent, true);
  assert.notEqual(g.maw.state, 'investigate', 'silent bell at 40 m should go unheard');
  step(g, input({ toggleSilent: true }), TICK);
  assert.equal(g.maw.state, 'investigate', 'powered bell at 40 m should be heard');
  assert.ok(40 < NOISE.powered && 40 > NOISE.silent + NOISE.thrustSilent);
});

test('crab chorus pulls the Lure-Maw away from the bell (decoy)', () => {
  const g = openedGame();
  const crabs = g.crabs.find((c) => c.id === 'crabs-cavern-w');
  g.maw.state = 'patrol';
  g.bell.x = crabs.x + 70;
  g.bell.y = crabs.y + 10;
  step(g, input({ ping: true, toggleSilent: true }), TICK);
  for (let t = 0; t < 1.5; t += TICK) step(g, input(), TICK);
  assert.ok(crabs.chorusUntil > g.t, 'crabs should be singing');
  // The ping can reach more than one cluster; the Lure-Maw follows whichever chorus it heard last.
  const singing = g.crabs.filter((c) => c.chorusUntil > g.t);
  assert.ok(
    singing.some((c) => dist(g.maw.target.x, g.maw.target.y, c.x, Math.max(c.y, MAW.minY)) < 1),
    'maw should be heading for a singing cluster, not the bell',
  );
});

test('touching the Lure-Maw ends the run', () => {
  const g = openedGame();
  g.bell.silent = true;
  g.bell.x = g.maw.x;
  g.bell.y = g.maw.y - 10;
  for (let i = 0; i < 5; i++) step(g, input(), TICK);
  assert.equal(g.status, 'lost');
  assert.equal(g.loseReason, 'CONTACT LOST');
});

test('hard impacts damage the hull; gentle bumps only scrape', () => {
  const g = createGame();
  g.bell.vx = -8;
  g.bell.x = g.world.wallX('left', 0) + 6;
  const events = [];
  for (let i = 0; i < 30; i++) {
    step(g, input(), TICK);
    events.push(...g.events.splice(0));
  }
  assert.ok(g.bell.hull < 100);
  assert.ok(events.some((e) => e.type === 'clang'));
});

test('silent mode builds CO2 until the scrubbers force a noisy restart', () => {
  const g = createGame();
  step(g, input({ toggleSilent: true }), TICK);
  const events = [];
  for (let t = 0; t < 72; t += TICK) {
    step(g, input(), TICK);
    events.push(...g.events.splice(0));
  }
  assert.equal(g.bell.silent, false);
  assert.ok(events.some((e) => e.type === 'scrubberRestart'));
});

test('radio logs lock only when finely tuned; the relay needs depth', () => {
  const world = createWorld(7);
  const top = { x: world.start.x, y: 0 };
  assert.equal(evaluateRadio(37.4, top, world).locked?.id, 'calyx');
  assert.equal(evaluateRadio(88.6, top, world).locked?.id, 'surveyor');
  assert.equal(evaluateRadio(89.5, top, world).locked, null);
  assert.equal(evaluateRadio(142.6, top, world).locked, null, 'relay too faint from the top');
  assert.equal(evaluateRadio(142.6, { x: world.beacon.x, y: 500 }, world).locked?.id, 'relay');
  assert.ok(evaluateRadio(80, top, world).near > 0, 'static gets hotter near a log');
  assert.equal(RADIO_LOGS.length, 3);
});

test('morse timeline follows standard spacing', () => {
  const { beeps, total } = morseTimeline('SOS', 1);
  assert.equal(beeps.length, 9);
  assert.deepEqual(beeps.slice(0, 4).map((b) => b.dur), [1, 1, 1, 3]);
  assert.equal(beeps[3].t, 5 + 3); // "S" = 5 units, then a 3-unit letter gap
  assert.equal(total, 5 + 3 + 11 + 3 + 5);
});

test('reaching Relay 7 wins', () => {
  const g = openedGame();
  g.maw.state = 'patrol';
  g.bell.x = g.world.beacon.x;
  g.bell.y = g.world.beacon.y - 25;
  for (let t = 0; t < 10 && g.status === 'playing'; t += TICK) step(g, input({ thrustY: 1 }), TICK);
  assert.equal(g.status, 'won');
});

test('the simulation is deterministic', () => {
  const run = () => {
    const g = createGame({ seed: 7 });
    for (let i = 0; i < 1200; i++) {
      step(g, input({ thrustY: i % 200 < 120 ? 1 : 0, thrustX: i % 90 < 30 ? -1 : 0, ping: i % 60 === 0, freq: 60 + i * 0.05 }), TICK);
      g.events.length = 0;
    }
    return fingerprint(g);
  };
  assert.equal(run(), run());
});
