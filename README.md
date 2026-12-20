# DEAD FREQUENCY

*An acoustic submarine thriller — Tiny Mana Studios.* **Act I vertical slice.**

You're trapped in a windowless diving bell 7,600 m down. Your only view of the world is a sonar
scope, an oscilloscope and a radio. Ping to see the trench, but remember: everything down there
can hear you.

Sound, screens and physics are generated in code (HTML5 Canvas + Web Audio API, plain ES modules,
**zero runtime dependencies, no audio files**). The console hardware is rendered in Blender from a
script in this repo (`tools/blender/build_console.py`) and shipped as ~150 KB of WebP.

## Run it

```bash
npm start            # zero-dependency static server → http://localhost:5173
# or: npx serve .    # any static server works; open index.html through it (ES modules need http)
```

Click **[ INITIALIZE HYDROPHONES ]** (browsers only allow audio after a click). Headphones strongly recommended.

## Controls

| Action | Keyboard | Touch / mouse | Gamepad |
| --- | --- | --- | --- |
| Ballast / thrust | `W A S D` or arrows | ▲ ◀ ▶ ▼ pad | left stick / d-pad |
| Active ping | `Space` (tap) | PING button | A |
| Drive a tone (resonance) | hold `Space` | hold PING | hold A |
| Tune frequency (10–800 Hz) | `Q` / `E` (hold `Shift` = fine), or focus the dial + arrows | drag the dial in a circle, scroll wheel (`Shift` = fine) | LT / RT, right stick (bumper = fine) |
| Silent mode | `F` | POWER switch | B |

## How to play Act I

1. **Descend.** Ping to light the walls for ~3.5 s, then you're blind again. Low frequencies reach
   farther; high frequencies are crisper but die sooner. Hitting walls fast damages the hull.
2. **Listen to the radio.** Static gets "hotter" as the dial nears a hidden signal. Three logs are
   hidden on the band (one of them is at 37.4 Hz, as the note in the concept art says).
3. **The rusted bulkhead** blocks the chute. Its hum shows on the scope rim and the oscilloscope
   overlays its pitch. Match it (±2 Hz) and **hold PING for 2 seconds** to shatter it.
4. **Something wakes below.** The Lure-Maw hunts by ear: it goes to the last thing it heard. The
   dashed ring around your bell is how far your own noise carries. **Silent mode** shrinks it (and
   lets you hear farther), but the CO₂ scrubbers are off: stay silent too long and they restart, loudly.
   Pinging near the **Chorus Crabs** makes them sing, which is loud enough to pull the Lure-Maw away.
5. **Reach Relay 7** at the bottom. Tune 142.6 Hz once you're deep enough to get its bearing.

## Development

```bash
npm test                    # Node's built-in test runner: sim, sonar, puzzle, AI, radio, determinism
node scripts/e2e.cjs        # optional: scripted Playwright run on desktop + phone viewports → screenshots/
                            # (needs `npm start` running and Playwright available)
```

Rebuild the console art (optional; the WebP files are committed):

```bash
pip install bpy pillow
python tools/blender/build_console.py            # all parts, ~2 min on 4 CPU cores
python tools/blender/build_console.py knob gauge # just some
```

Add `?debug` to the URL to expose `window.__df` (game state + controls) for scripted tests.

| File | What it does |
| --- | --- |
| `src/main.js` | fixed-step loop (60 Hz), state machine (title → playing → won/lost), event routing, HUD |
| `src/sim/game.js` | pure simulation `step(game, input, dt)` |
| `src/sim/acousticPhysics.js` | 180-ray sonar, four materials, thermocline refraction/ducting, echo summary |
| `src/sim/entities.js` | trench geometry, wrecks, bulkhead, thermoclines, Lure-Maw + Chorus Crab AI |
| `src/sim/radioLogs.js` | frequency-tuned logs, signal strength, Morse timing |
| `src/sim/geometry.js`, `rng.js`, `constants.js` | spatial grid, ray/collision math, seeded RNG, tunables |
| `src/audio/dspEngine.js` | all procedural Web Audio synthesis and mixing |
| `src/ui/crtRenderer.js` | scope, oscilloscope, gauges, dial (Canvas) |
| `src/ui/controls.js` | keyboard, touch/pointer and gamepad input |

See `DECISIONS.md` for design choices awaiting approval and `ROADMAP.md` for what's next.
