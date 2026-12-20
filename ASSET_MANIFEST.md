# DEAD FREQUENCY — Asset Manifest

Sound and screens are generated at runtime by original code. Since D-015 the console hardware is
pre-rendered in Blender from `tools/blender/build_console.py` (all materials procedural, no
textures or third-party models). Rebuild with `python tools/blender/build_console.py`.

| Rendered part | File | Used by |
| --- | --- | --- |
| Enamelled steel panel plate (9-slice, 48 px) | `assets/console/panel.webp` | `.panel`, `.plate` border-image |
| Scope bezel with 12 screws and gasket | `assets/console/scope_bezel.webp` | `ScopeRenderer` |
| CRT frame (9-slice, 66 px) | `assets/console/crt_frame.webp` | `.crt` (oscilloscope, radio) |
| Red ping button, up / pressed | `assets/console/ping_up.webp`, `ping_down.webp` | `.ping-btn` |
| Toggle switch, up / down | `assets/console/toggle_up.webp`, `toggle_down.webp` | `.toggle` |
| Knurled bakelite knob (60 ridges) | `assets/console/knob.webp` | `DialRenderer` |
| Thruster key cap, up / pressed | `assets/console/key_up.webp`, `key_down.webp` | `.pad button` |
| Brass gauge housing with enamel face | `assets/console/gauge.webp` | `GaugeRenderer` |

Code-generated:

| Asset | Source | Notes |
| --- | --- | --- |
| All sound (pings, echoes, ambience, creatures, radio, UI) | `src/audio/dspEngine.js` | Synthesized with Web Audio; impulse response generated from noise |
| Scope, oscilloscope, gauges, dial | `src/ui/crtRenderer.js` | Canvas 2D |
| Fallback hardware look if images fail to load | `style.css`, `src/ui/crtRenderer.js` | CSS / Canvas |
| Trench layout | `src/sim/entities.js` | Seeded procedural walls + hand-placed features |
| Radio log text | `src/sim/radioLogs.js` | Placeholder writing, to be replaced by the CD |
| Font | system monospace | No web font |

Total rendered art ≈ 150 KB. Reference only, not in the repo: the CD's four promo/concept images (Promo 01–03 and the poster).
