# CLAUDE.md — working rules for DEAD FREQUENCY

You are the lead developer for Tiny Mana Studios. The user is the creative director (CD) and
approves major design decisions. The CD also owns audio direction, story and puzzle design.

## Non-negotiables
- **Never silently change approved mechanics or art direction.** Propose in DECISIONS.md and ask.
- Everything is procedural: Canvas + Web Audio, no audio files, no third-party runtime dependencies.
  **Exception (approved 2026-12-20, D-015):** console *hardware* (panels, bezels, frames, buttons,
  switches, knobs, gauge housings) may be pre-rendered images, but only from the Blender script
  `tools/blender/build_console.py` (procedural materials, reproducible). Screens, needles and
  readouts stay live code. Original assets only; log them in ASSET_MANIFEST.md.
- Look: pitch-black analog diving-bell console. Palette: abyssal black `#050a08`, phosphor green
  `#3dff8a`, CRT amber `#ffae42` (warnings), rusted slate `#111c18`.
- Every important sound must also have a visual cue (scope rim contact, oscilloscope, ticker) so
  the game is playable without hearing.
- No paid services or recurring costs without approval. Don't build ahead of the approved phase (ROADMAP.md).
- **Mobile-first (studio rule):** fit and be fully playable on phones in 9:16 portrait and in
  landscape (touch controls, tappable menus), while keeping keyboard/gamepad play great. Check
  390×844 and 844×390 for every UI change.

## Glossary
- **prod gen** = procedurally generated (the CD's term).

## Engineering rules
- `src/sim/` is pure and deterministic: no DOM, no Web Audio, no `Math.random` (use `rng.js`),
  fixed tick from `constants.js`. Render/audio code may use `Math.random`.
- Tunable numbers live in `src/sim/constants.js`.
- The sim reports side effects as `game.events`; audio and HUD react to them and never mutate sim state.
- Test every change: `npm test`; for UI changes also run `node scripts/e2e.cjs` with `npm start`
  running, and look at the screenshots.
- Update CHANGELOG.md, ROADMAP.md and relevant docs with each change. Notable milestones get a
  `devlog/YYYY-MM-DD-title.md` entry.

## Commands
`npm start` · `npm test` · `node scripts/e2e.cjs`
Console art: `pip install bpy pillow` then `python tools/blender/build_console.py [part ...]`
(renders to `tools/blender/out/`, exports WebP to `assets/console/`). Geometry ratios the web code
depends on are mirrored in `src/ui/consoleArt.js`.
