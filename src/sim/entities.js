// The Act I trench: canyon walls, rock outcrops, the sunken tender, the rusted bulkhead, the
// thermocline bands, the relay beacon — plus the creatures that live there (Lure-Maw and
// Chorus Crabs) and their AI.

import { createRng } from './rng.js';
import { makeSegment, buildGrid, collideCircle, dist, clamp } from './geometry.js';
import { MAW, CRABS, BULKHEAD, NOISE } from './constants.js';

export const WORLD_TOP = -70;
export const WORLD_BOTTOM = 790;
export const BULKHEAD_Y = 380;

// Canyon half-width keyframes [y, halfWidth]: wide upper canyon → narrow chute (bulkhead) →
// cavern (Lure-Maw) → narrow pocket at the bottom (Relay 7).
const HALF_WIDTH = [
  [-70, 55], [0, 58], [100, 72], [180, 70], [240, 52], [300, 38], [345, 24], [405, 24],
  [450, 55], [500, 92], [640, 92], [690, 62], [740, 46], [790, 46],
];

export function halfWidth(y) {
  if (y <= HALF_WIDTH[0][0]) return HALF_WIDTH[0][1];
  for (let i = 1; i < HALF_WIDTH.length; i++) {
    const [y1, w1] = HALF_WIDTH[i];
    if (y <= y1) {
      const [y0, w0] = HALF_WIDTH[i - 1];
      const t = (y - y0) / (y1 - y0);
      const s = t * t * (3 - 2 * t);
      return w0 + (w1 - w0) * s;
    }
  }
  return HALF_WIDTH[HALF_WIDTH.length - 1][1];
}

export function centerX(y) {
  return 14 * Math.sin(y / 95) + 7 * Math.sin(y / 41 + 1.3);
}

function wallMaterial(side, y) {
  if (y >= 720) return 'silt';
  if (side === 'left' && y >= 100 && y <= 175) return 'silt';
  if (side === 'right' && y >= 590 && y <= 690) return 'silt';
  return 'basalt';
}

export function createWorld(seed = 7) {
  const rng = createRng(seed);
  const segments = [];
  const add = (ax, ay, bx, by, material, tag) => segments.push(makeSegment(ax, ay, bx, by, material, tag));
  const poly = (pts, material, tag) => {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      add(a[0], a[1], b[0], b[1], material, tag);
    }
  };

  // Canyon walls, sampled every 10 m with a little seeded jitter (none in the chute).
  const left = [];
  const right = [];
  for (let y = WORLD_TOP; y <= WORLD_BOTTOM; y += 10) {
    const calm = y > 335 && y < 415;
    const jl = calm ? 0 : (rng() * 2 - 1) * 3.5;
    const jr = calm ? 0 : (rng() * 2 - 1) * 3.5;
    left.push([centerX(y) - halfWidth(y) + jl, y]);
    right.push([centerX(y) + halfWidth(y) + jr, y]);
  }
  for (let i = 0; i < left.length - 1; i++) {
    const my = (left[i][1] + left[i + 1][1]) / 2;
    add(left[i][0], left[i][1], left[i + 1][0], left[i + 1][1], wallMaterial('left', my), 'wall');
    add(right[i][0], right[i][1], right[i + 1][0], right[i + 1][1], wallMaterial('right', my), 'wall');
  }
  add(left[0][0], left[0][1], right[0][0], right[0][1], 'basalt', 'ceiling');
  const lastL = left[left.length - 1];
  const lastR = right[right.length - 1];
  add(lastL[0], lastL[1], lastR[0], lastR[1], 'silt', 'floor');

  const wallX = (side, y) => {
    const pts = side === 'left' ? left : right;
    const i = clamp(Math.floor((y - WORLD_TOP) / 10), 0, pts.length - 2);
    const t = clamp((y - pts[i][1]) / 10, 0, 1);
    return pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t;
  };
  const L = (y) => wallX('left', y);
  const R = (y) => wallX('right', y);
  const C = centerX;

  // Basalt spur jutting from the right wall.
  poly([[R(122) + 3, 122], [C(140) + 18, 141], [R(160) + 3, 160]], 'basalt', 'outcrop');
  // The sunken tender's hull, lying across the left half of the upper canyon.
  poly(
    [[L(186) - 3, 186], [C(190) - 20, 190], [C(201) + 8, 201], [C(211) + 4, 211], [C(209) - 25, 209], [L(207) - 3, 207]],
    'hull',
    'wreck',
  );
  // Basalt pillar just below the first thermocline.
  poly([[C(268) - 14, 268], [C(270) - 4, 270], [C(292) - 2, 292], [C(294) - 12, 294]], 'basalt', 'pillar');
  // A second piece of wreckage (the stern) in the cavern.
  poly([[R(648) + 3, 646], [C(652) + 30, 652], [C(664) + 34, 664], [R(670) + 3, 670]], 'hull', 'wreck');

  // The rusted bulkhead spans the chute and overlaps both walls so nothing squeezes past.
  const bx0 = L(BULKHEAD_Y) - 4;
  const bx1 = R(BULKHEAD_Y) + 4;
  const bulkheadSegs = [];
  for (let k = 0; k < 4; k++) {
    // Four panels, so pings draw a riveted door rather than one flat line.
    const a = bx0 + ((bx1 - bx0) * k) / 4;
    const b = bx0 + ((bx1 - bx0) * (k + 1)) / 4;
    bulkheadSegs.push(segments.length);
    add(a, BULKHEAD_Y + (k % 2 ? 0.6 : 0), b, BULKHEAD_Y + (k % 2 ? 0 : 0.6), 'hull', 'bulkhead');
  }

  const grid = buildGrid(segments, 16);

  return {
    seed,
    segments,
    grid,
    wallX,
    start: { x: C(0), y: 0 },
    bulkhead: { x: C(BULKHEAD_Y), y: BULKHEAD_Y, freq: BULKHEAD.freq, segs: bulkheadSegs },
    thermoclines: [
      { y: 235, half: 11 },
      { y: 560, half: 13 },
    ],
    beacon: { x: C(760), y: 760 },
    mawSpawn: { x: C(600), y: 600 },
    mawWaypoints: [0, 1, 2, 3, 4, 5].map((k) => {
      const a = (k / 6) * Math.PI * 2;
      return { x: C(570) + Math.cos(a) * 45, y: 570 + Math.sin(a) * 48 };
    }),
    crabSites: [
      { id: 'crabs-upper', x: L(130) + 3, y: 130, side: 1 },
      { id: 'crabs-cavern-w', x: L(525) + 3, y: 525, side: 1 },
      { id: 'crabs-cavern-e', x: R(610) - 3, y: 610, side: -1 },
    ],
  };
}

/** Lowers a door. The bulkhead's segments stop blocking movement and stop reflecting pings. */
export function openBulkhead(world) {
  for (const idx of world.bulkhead.segs) world.segments[idx].removed = true;
}

export function bandAt(world, y) {
  for (const b of world.thermoclines) if (Math.abs(y - b.y) <= b.half) return b;
  return null;
}

// ---------------------------------------------------------------- Chorus Crabs

export function createCrabClusters(world, seed = 11) {
  const rng = createRng(seed);
  return world.crabSites.map((site) => ({
    id: site.id,
    x: site.x,
    y: site.y,
    chorusUntil: -1,
    pendingAt: -1,
    crabs: Array.from({ length: 7 }, () => ({
      x: site.x + site.side * (1 + rng() * 3),
      y: site.y + (rng() * 2 - 1) * 7,
      radius: 1.5,
    })),
  }));
}

/** A ping that reaches a cluster (or passes close by) makes it panic a moment later: the chorus is
 *  loud enough to pull the Lure-Maw — which makes the crabs a decoy. */
export function crabsHearPing(clusters, ping, hitClusterIds, now, soundSpeed) {
  for (const c of clusters) {
    if (c.pendingAt > now || c.chorusUntil > now) continue;
    const d = dist(c.x, c.y, ping.x, ping.y);
    if (d <= CRABS.triggerRadius || hitClusterIds.has(c.id)) c.pendingAt = now + d / soundSpeed;
  }
}

export function updateCrabs(clusters, now, noiseEvents, events) {
  for (const c of clusters) {
    if (c.pendingAt > 0 && now >= c.pendingAt) {
      c.pendingAt = -1;
      c.chorusUntil = now + CRABS.chorusSeconds;
      noiseEvents.push({ x: c.x, y: c.y, radius: NOISE.chorus, kind: 'chorus' });
      events.push({ type: 'chorus', x: c.x, y: c.y, id: c.id });
    }
  }
}

// ---------------------------------------------------------------- Lure-Maw

export function createMaw(world) {
  const { x, y } = world.mawSpawn;
  return { x, y, px: x, py: y, vx: 0, vy: 0, state: 'dormant', target: null, timer: 0, wp: 0, radius: MAW.radius };
}

export function wakeMaw(maw, x, y, events) {
  maw.state = 'investigate';
  maw.target = { x, y: Math.max(y, MAW.minY) };
  events.push({ type: 'mawWake' });
}

function hear(maw, x, y, events) {
  const fresh = maw.state !== 'investigate';
  maw.state = 'investigate';
  maw.target = { x, y: Math.max(y, MAW.minY) };
  if (fresh) events.push({ type: 'mawAlert', x: maw.x, y: maw.y });
}

/** One tick of the Lure-Maw. It hears every noise event whose radius reaches it (the last one in
 *  a tick wins, so a crab chorus arriving after a ping steals its attention), and it hears the bell's
 *  continuous self-noise when close enough. Returns true if it touched the bell. */
export function updateMaw(maw, world, bell, bellNoiseRadius, noiseEvents, dt, events, contactRadius) {
  maw.px = maw.x;
  maw.py = maw.y;
  if (maw.state === 'dormant') return false;

  for (const ev of noiseEvents) {
    if (dist(maw.x, maw.y, ev.x, ev.y) <= ev.radius) hear(maw, ev.x, ev.y, events);
  }
  if (dist(maw.x, maw.y, bell.x, bell.y) <= bellNoiseRadius) hear(maw, bell.x, bell.y, events);

  let tx;
  let ty;
  let speed;
  if (maw.state === 'investigate') {
    tx = maw.target.x;
    ty = maw.target.y;
    speed = MAW.huntSpeed;
    if (dist(maw.x, maw.y, tx, ty) < 6) {
      maw.state = 'linger';
      maw.timer = MAW.linger;
    }
  } else if (maw.state === 'linger') {
    maw.timer -= dt;
    const a = maw.timer * 1.3;
    tx = maw.target.x + Math.cos(a) * 9;
    ty = maw.target.y + Math.sin(a) * 6;
    speed = MAW.patrolSpeed * 0.6;
    if (maw.timer <= 0) {
      maw.state = 'patrol';
      maw.target = null;
      let best = 0;
      let bestD = Infinity;
      world.mawWaypoints.forEach((w, i) => {
        const d = dist(maw.x, maw.y, w.x, w.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      maw.wp = best;
    }
  } else {
    const w = world.mawWaypoints[maw.wp];
    tx = w.x;
    ty = w.y;
    speed = MAW.patrolSpeed;
    if (dist(maw.x, maw.y, tx, ty) < 8) maw.wp = (maw.wp + 1) % world.mawWaypoints.length;
  }

  const dx = tx - maw.x;
  const dy = ty - maw.y;
  const d = Math.hypot(dx, dy) || 1;
  const want = Math.min(speed, d * 2);
  const k = Math.min(1, MAW.steer * dt);
  maw.vx += ((dx / d) * want - maw.vx) * k;
  maw.vy += ((dy / d) * want - maw.vy) * k;
  maw.x += maw.vx * dt;
  maw.y += maw.vy * dt;
  collideCircle(world, maw, maw.radius, 0.1);
  if (maw.y < MAW.minY) {
    maw.y = MAW.minY;
    if (maw.vy < 0) maw.vy = 0;
  }
  return dist(maw.x, maw.y, bell.x, bell.y) <= contactRadius;
}
