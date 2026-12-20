// Segment geometry shared by the sonar raycaster and physics: a uniform spatial grid, ray tests
// and circle-vs-wall collision.

const OFFSET = 4096;
const key = (i, j) => (i + OFFSET) * 8192 + (j + OFFSET);
const EMPTY = Object.freeze([]);

export function makeSegment(ax, ay, bx, by, material, tag = null) {
  const len = Math.hypot(bx - ax, by - ay) || 1e-6;
  return { ax, ay, bx, by, material, tag, removed: false, len, nx: -(by - ay) / len, ny: (bx - ax) / len };
}

/** Uniform grid. Each segment is filed in every cell its padded bounding box touches, so a point
 *  query returns every segment within one cell of the point (enough for radii ≤ cell). */
export function buildGrid(segments, cell = 16) {
  const map = new Map();
  segments.forEach((s, idx) => {
    const i0 = Math.floor(Math.min(s.ax, s.bx) / cell) - 1;
    const i1 = Math.floor(Math.max(s.ax, s.bx) / cell) + 1;
    const j0 = Math.floor(Math.min(s.ay, s.by) / cell) - 1;
    const j1 = Math.floor(Math.max(s.ay, s.by) / cell) + 1;
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = key(i, j);
        let list = map.get(k);
        if (!list) map.set(k, (list = []));
        list.push(idx);
      }
    }
  });
  return { cell, map };
}

export function gridQuery(grid, x, y) {
  return grid.map.get(key(Math.floor(x / grid.cell), Math.floor(y / grid.cell))) || EMPTY;
}

/** Distance along a unit ray (px,py)+(dx,dy)·t to segment s, or Infinity if no hit within maxT. */
export function raySegment(px, py, dx, dy, maxT, s) {
  const ex = s.bx - s.ax;
  const ey = s.by - s.ay;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const wx = s.ax - px;
  const wy = s.ay - py;
  const t = (wx * ey - wy * ex) / den;
  const u = (wx * dy - wy * dx) / den;
  return t >= 0 && t <= maxT && u >= 0 && u <= 1 ? t : Infinity;
}

/** Distance along a unit ray to a circle, or Infinity. Rays starting inside the circle miss. */
export function rayCircle(px, py, dx, dy, maxT, cx, cy, r) {
  const fx = px - cx;
  const fy = py - cy;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - c;
  if (disc < 0 || c < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t >= 0 && t <= maxT ? t : Infinity;
}

export function closestOnSegment(px, py, s) {
  const ex = s.bx - s.ax;
  const ey = s.by - s.ay;
  let t = ((px - s.ax) * ex + (py - s.ay) * ey) / (ex * ex + ey * ey || 1e-9);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return { x: s.ax + ex * t, y: s.ay + ey * t };
}

/** Push a circular body {x,y,vx,vy} out of every wall it overlaps and bounce its velocity.
 *  Returns the strongest normal impact speed (m/s) this step, 0 if it touched nothing. */
export function collideCircle(world, body, radius, restitution) {
  let impact = 0;
  const list = gridQuery(world.grid, body.x, body.y);
  for (let iter = 0; iter < 3; iter++) {
    let touched = false;
    for (let k = 0; k < list.length; k++) {
      const s = world.segments[list[k]];
      if (s.removed) continue;
      const cp = closestOnSegment(body.x, body.y, s);
      let dx = body.x - cp.x;
      let dy = body.y - cp.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= radius * radius) continue;
      let d = Math.sqrt(d2);
      if (d < 1e-6) {
        dx = s.nx;
        dy = s.ny;
        d = 1;
      } else {
        dx /= d;
        dy /= d;
      }
      const push = radius - Math.sqrt(d2);
      body.x += dx * push;
      body.y += dy * push;
      const vn = body.vx * dx + body.vy * dy;
      if (vn < 0) {
        impact = Math.max(impact, -vn);
        body.vx -= (1 + restitution) * vn * dx;
        body.vy -= (1 + restitution) * vn * dy;
      }
      touched = true;
    }
    if (!touched) break;
  }
  return impact;
}

export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
