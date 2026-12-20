// Real-time 2D sonar: 180 radial rays marched through the trench, reflecting off four materials
// and bending through thermocline bands. Pure and deterministic (no DOM, no Math.random).

import { gridQuery, raySegment, rayCircle } from './geometry.js';
import { bandAt } from './entities.js';
import { PING, SOUND_SPEED, FREQ_MIN, FREQ_MAX, LOW_FREQ_MAX } from './constants.js';

export const MATERIALS = {
  basalt: { reflectivity: 0.9, life: 3.5, label: 'BASALT' },   // crisp bright blip, sharp echo
  silt: { reflectivity: 0.3, life: 3.0, label: 'SILT' },       // fuzzy smear, muffled echo
  hull: { reflectivity: 0.85, life: 4.6, label: 'HULL' },      // lingering glow, harmonic ring
  organic: { reflectivity: 0.45, life: 3.0, label: 'BIO' },    // phase-shifted, blurs if moving
};

const SHALLOW_SIN = 0.42;       // rays flatter than ~25° are bent by a thermocline
const BEND_PER_M = 0.012;       // how fast a shallow ray is turned downward inside a band
const DUCT_RANGE_BOOST = 1.5;   // low frequencies trapped in a band carry this much farther
const DUCT_LOSS = 0.35;         // ...and lose energy this much more slowly

/** 0 at FREQ_MIN … 1 at FREQ_MAX, on a log scale. */
export function freqT(freq) {
  return Math.log(freq / FREQ_MIN) / Math.log(FREQ_MAX / FREQ_MIN);
}

/** Low frequencies reach farther; high frequencies give crisper returns but die out sooner. */
export function rangeForFreq(freq) {
  return 380 - 170 * freqT(freq);
}

export function attenuationForFreq(freq) {
  return 0.0035 + 0.0045 * freqT(freq);
}

export const isLowFrequency = (freq) => freq <= LOW_FREQ_MAX;

/**
 * Fire a ping from (ox, oy).
 * @param world    trench from createWorld
 * @param targets  moving reflectors: [{x, y, radius, vx, vy, id, group}] (crabs, Lure-Maw)
 * @returns {{x, y, freq, maxRange, hits: Array<null | Hit>}} one slot per ray, null when it returned nothing
 */
export function castPing(world, targets, ox, oy, freq) {
  const rays = PING.rays;
  const baseRange = rangeForFreq(freq);
  const alpha = attenuationForFreq(freq);
  const low = isLowFrequency(freq);
  const hits = new Array(rays).fill(null);

  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2;
    let dx = Math.cos(angle);
    let dy = Math.sin(angle);
    let x = ox;
    let y = oy;
    let traveled = 0;
    let energy = 1;
    let range = baseRange;
    let boosted = false;
    let bent = false;

    while (traveled < range) {
      const step = Math.min(PING.step, range - traveled);
      let best = step;
      let hitSeg = null;
      let hitTarget = null;

      const list = gridQuery(world.grid, x + dx * step, y + dy * step);
      for (let k = 0; k < list.length; k++) {
        const s = world.segments[list[k]];
        if (s.removed) continue;
        const t = raySegment(x, y, dx, dy, best, s);
        if (t < best) {
          best = t;
          hitSeg = s;
        }
      }
      for (let k = 0; k < targets.length; k++) {
        const tg = targets[k];
        const t = rayCircle(x, y, dx, dy, best, tg.x, tg.y, tg.radius);
        if (t < best) {
          best = t;
          hitTarget = tg;
          hitSeg = null;
        }
      }

      if (hitSeg || hitTarget) {
        const hx = x + dx * best;
        const hy = y + dy * best;
        let nx;
        let ny;
        let material;
        if (hitSeg) {
          nx = hitSeg.nx;
          ny = hitSeg.ny;
          material = hitSeg.material;
        } else {
          nx = (hx - hitTarget.x) / hitTarget.radius;
          ny = (hy - hitTarget.y) / hitTarget.radius;
          material = 'organic';
        }
        const incidence = Math.abs(dx * nx + dy * ny);
        const travelE = energy * Math.exp(-alpha * best);
        hits[i] = {
          x: hx,
          y: hy,
          dist: traveled + best,
          material,
          intensity: MATERIALS[material].reflectivity * travelE * (0.35 + 0.65 * incidence),
          tag: hitSeg ? hitSeg.tag : hitTarget.group,
          entity: hitTarget ? hitTarget.id : null,
          group: hitTarget ? hitTarget.group : null,
          vx: hitTarget ? hitTarget.vx || 0 : 0,
          vy: hitTarget ? hitTarget.vy || 0 : 0,
          bent,
        };
        break;
      }

      x += dx * step;
      y += dy * step;
      traveled += step;

      const band = bandAt(world, y);
      let ducted = false;
      if (band && Math.abs(dy) < SHALLOW_SIN) {
        if (low) {
          // Duct: the ray bounces between the band's edges and carries farther along it.
          ducted = true;
          const top = band.y - band.half;
          const bottom = band.y + band.half;
          const ny2 = y + dy * PING.step;
          if ((ny2 < top && dy < 0) || (ny2 > bottom && dy > 0)) dy = -dy;
          if (!boosted) {
            range *= DUCT_RANGE_BOOST;
            boosted = true;
          }
        } else {
          // Refraction: shallow rays are bent downward, leaving acoustic shadow zones beyond.
          dy += BEND_PER_M * step;
          const n = Math.hypot(dx, dy);
          dx /= n;
          dy /= n;
          bent = true;
        }
      }
      energy *= Math.exp(-alpha * step * (ducted ? DUCT_LOSS : 1));
      if (energy < 0.03) break;
    }
  }

  return { x: ox, y: oy, freq, maxRange: baseRange * (low ? DUCT_RANGE_BOOST : 1), hits };
}

/**
 * Group ray returns into a handful of echo voices for the audio engine: by material and 20 m range
 * bins, loudest first. delay is round-trip time: 2 · distance / speed of sound.
 */
export function summarizeEchoes(ping, maxVoices = 10) {
  const bins = new Map();
  for (const h of ping.hits) {
    if (!h) continue;
    const key = `${h.material}|${Math.floor(h.dist / 20)}`;
    let b = bins.get(key);
    if (!b) bins.set(key, (b = { material: h.material, sum: 0, dist: Infinity, panSum: 0 }));
    const bearingX = (h.x - ping.x) / (h.dist || 1);
    b.sum += h.intensity;
    b.dist = Math.min(b.dist, h.dist);
    b.panSum += bearingX * h.intensity;
  }
  return [...bins.values()]
    .sort((a, b) => b.sum - a.sum)
    .slice(0, maxVoices)
    .map((b) => ({
      material: b.material,
      delay: (2 * b.dist) / SOUND_SPEED,
      distance: b.dist,
      gain: Math.min(1, b.sum / 8) / (1 + b.dist / 150),
      pan: Math.max(-1, Math.min(1, b.panSum / (b.sum || 1))),
    }));
}

export function countReturns(ping) {
  let n = 0;
  for (const h of ping.hits) if (h) n++;
  return n;
}
