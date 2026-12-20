# DEAD FREQUENCY — Asset Manifest

The game ships **no asset files**. Everything is generated at runtime by original code.

| Asset | Source | Notes |
| --- | --- | --- |
| All sound (pings, echoes, ambience, creatures, radio, UI) | `src/audio/dspEngine.js` | Synthesized with Web Audio; impulse response generated from noise |
| Scope, oscilloscope, gauges, dial | `src/ui/crtRenderer.js` | Canvas 2D |
| Console hardware (buttons, switch, panels) | `style.css` | CSS only |
| Trench layout | `src/sim/entities.js` | Seeded procedural walls + hand-placed features |
| Radio log text | `src/sim/radioLogs.js` | Placeholder writing, to be replaced by the CD |
| Font | system monospace | No web font |

Reference only, not in the repo: the CD's four promo/concept images (Promo 01–03 and the poster).
