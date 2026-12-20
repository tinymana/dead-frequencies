// Pre-rendered console hardware (Blender, see tools/blender/build_console.py). Canvas renderers
// draw these underneath / around the live screens; CSS uses the rest directly. Everything still
// works (with the old code-drawn look) if an image hasn't loaded.

const BASE = new URL('../../assets/console/', import.meta.url);

function load(name) {
  const img = new Image();
  img.decoding = 'async';
  img.src = new URL(`${name}.webp`, BASE).href;
  return img;
}

export const ART = {
  scopeBezel: load('scope_bezel'),
  knob: load('knob'),
  gauge: load('gauge'),
};

export const ready = (img) => img && img.complete && img.naturalWidth > 0;

// Geometry ratios from the Blender scene (keep in sync with build_console.py).
export const SCOPE_HOLE = 2.08 / 2.56;   // bezel hole radius / half image size
export const SCOPE_OUTER = 2.52 / 2.56;  // bezel outer radius / half image size
export const GAUGE_FACE = 2.05 / 2.56;   // visible gauge face radius / half image size
export const KNOB_SKIRT = 2.38 / 2.56;   // knob skirt radius / half image size
export const KNOB_RIDGES = 60;           // knurl count: the image only needs rotating within one ridge period
