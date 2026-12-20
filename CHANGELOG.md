# Changelog

## 0.2.0 — 2026-12-20 — Rendered console hardware
- Console hardware rendered in Blender (`tools/blender/build_console.py`, Cycles, procedural
  enamel/rust/brass/bakelite materials): panel plates, scope bezel, CRT frames, ping button,
  toggle switch, knob, key caps and gauge housings, exported as WebP (~150 KB total).
- Scope, gauges and dial draw the rendered parts with the live screen, needles and pointer on top;
  CSS uses the panel/frames/buttons. Falls back to the old code-drawn look if an image fails.
- Better label contrast on the plates; small gauges show their label beside the reading.

## 0.1.0 — 2026-12-20 — Act I vertical slice
- Pure deterministic simulation (`src/sim/`): trench geometry, bell physics and hull damage, 180-ray
  sonar with basalt/silt/hull/organic materials, thermocline refraction and low-frequency ducting.
- Resonance-lock bulkhead (118.4 Hz, hold 2 s), Lure-Maw hearing AI, Chorus Crab decoys, silent
  mode with CO₂ scrubbers, three frequency-tuned radio logs with Morse carriers, Relay 7 finish.
- Procedural Web Audio engine: pings with distance-timed material echoes, ocean bed, fans, hull
  creaks, bulkhead hum, creature signatures, radio static/Morse, switch clicks.
- CRT console UI: phosphor scope with sweep and wavefronts, live oscilloscope with tuning overlay,
  spring-needle gauges, knurled dial, heavy ping button, silent switch, thruster pad.
- Layouts for desktop, phone portrait and phone landscape; keyboard, touch and gamepad input.
- 18 Node tests (`npm test`) and a scripted Playwright run (`scripts/e2e.cjs`).
