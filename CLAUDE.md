# THRUSTLIFTER

Browser game (TypeScript + Vite, Canvas2D). "Thrust, with a helicopter." Read `DESIGN.md`
first: it records decisions the owner has made. Don't silently change them; raise it if one seems wrong.

The owner directs design and playtests but does not read or edit code. Explain changes in
terms of how the game plays, not implementation.

## How we work (owner preferences)
- **I run the dev server**, in the background: `npx vite --port 5173 --strictPort`, then give the owner http://localhost:5173. Check first whether one is already running (`ps aux | grep "[v]ite --port 5173"`). Vite hot-reloads, so edits show up live.
- **Tuning:** the owner tunes with the in-game panel (T) and pastes the "copy settings JSON". Bake the values into `DEFAULTS` in `src/config.ts` and report what changed in a table. The browser saves *all* tuning values, so when you deliberately change a default the owner already has saved, add an entry to `MIGRATIONS` in `config.ts` or the change won't reach them.
- **Verify, don't guess:** run `npm test` and `npx tsc --noEmit` after changes, and look at screenshots (`npm run shots`, or a small playwright script in the scratchpad) for anything visual. You can't hear audio, so measure sound levels in the browser and say so.
- **Commit and push only when asked** (remote: github.com/bparrish99/thrustlifter, branch `main`; commits use the owner's GitHub no-reply email).
- **Show, don't tell:** no text on level elements; minimal centre messages (see DESIGN.md). The one exception is the tutorial hints (level 1, plus the holding-spot hint on the first level with a holding spot).
- Keep `DESIGN.md` current with every decision, including what was tried and rejected.

## Builds
- Dev server: everything, including the editor (E), tuning (T), level jumps (1-9), save states (F2 save, F4 load). `?play` skips the front page (screenshot scripts use it).
- `npm run build` → `dist/`: the public build, **no editor/tuning/jumps** (gated on `import.meta.env.DEV`). The owner deploys it to Netlify (`netlify.toml`).
- **Deploying:** Netlify (tl.booze-elroy.com) builds only the `release` branch, and each deploy costs the owner credits. Never push to `release` unless the owner says "deploy"; then `git push origin main:release`. Day-to-day pushes go to `main` only.

## Commands
- `npm run dev`: play at http://localhost:5173
- `npm test`: vitest (physics + game-rule tests)
- `npm run typecheck`
- `npm run shots`: headless screenshots of staged moments into `shots/` (gitignored). Use it to check visuals.
- `node scripts/shot-caverns.mjs`: overview and in-cave screenshots of Level 2

## Layout
- `src/config.ts`: every feel tunable (also editable live in-game with **T**, persisted to localStorage)
- `src/physics.ts`: heli geometry, controls, integration, rigid rod constraint (pure, tested)
- `src/game.ts`: game state and rules: collision, landing, pickup, delivery, weapons, particles. Fixed 240 Hz substeps.
- `src/render.ts`: all drawing (faux-vector glow). No game logic.
- `src/camera.ts`: the follow camera (framing, smoothing), kept pure so tests can fly it around
- `src/input.ts`: keyboard + gamepad → `FrameInput`, using the remappable `src/bindings.ts` (actions, defaults, saved bindings, key/button names, `controlLabel` for hints)
- `src/looks.ts`: the switchable looks (C): page-wide phosphor tint and CRT glass layers, plus flags render.ts reads (grain, retro/flat rock, vector, sunny)
- `src/logo.ts`: the front-page logo (inline SVG: the game heli over THRUSTLIFTER in Oxanium, with glints, sweep, flicker and blinking lights); `src/backdrop.ts`: the slow drift of the picked level behind the front page (kept inside the minimap frame, so HYPNOTIZE's secret never shows)
- `src/menu.ts`: front page (PLAY, starting-level picker, star total, CONTROLS), the Controls/remapping screen and the STARS screen, an HTML overlay
- `src/progress.ts`: star progress (which stars each level has earned), saved to localStorage
- `src/levels/*.json`: level data (polygons, pads, orb, bowl, holding spots (`cradles`), turrets, gates, tanks, balloons, survivors, checkpoints); play order in `src/levels/order.json` (index.ts globs the folder; files not in order.json are "shelved": kept and editable, not played). Tests check new levels are flyable by walking planned routes for clearance (see the Deep Caverns tests).
- `src/editor/`: in-game level editor (E). `tools.ts` = pure helpers (snapping, validation, JSON formatting, tight-spot analysis, tested); `editor.ts` = UI. `vite.config.ts` adds dev-only endpoints: `POST /__editor/save` writes level files, `POST /__editor/order` rewrites the play order.
- `src/minimap.ts`: which part of a level the minimap frames (drawn by `drawMinimap` in render.ts)
- `src/tutorial.ts`: first-level hints (which, when, where they point); drawn by `drawTip` in render.ts
- `src/audio.ts`: procedural rotor sound and event sound effects (game pushes `GameEvent`s; `main.ts` drains them each frame)

## Where things stand
- **Live** at tl.booze-elroy.com (Netlify, deploys from the `release` branch only; see Builds). Friends are playing it.
- Thirteen levels in play, all built by the owner in the editor: WELCOME TO THE JUGGLE (tutorial), GOING DOWN, UNWELCOME PARTY, LONG WAY DOWN (new 2026-11-28; first level with a holding spot, so it carries the holding-spot hint), DROP IN THE BUCKET (shipped 2026-11-29), LAYUP (big bowl, lob the orb in), MEZMERIZE (the old TECHNIQUE, renamed and moved 2026-11-29 to sit right before HYPNOTIZE: System of a Down's 2005 double album Mezmerize / Hypnotize, in release order; the Z spelling is the album's, keep it), HYPNOTIZE (shipped 2026-11-29: a spiral; you start at its centre beside the bowl, fly out to the orb and carry it back in; secret clifftop easter egg, see DESIGN.md. The owner has offered friends $50 to the first finder and told them a secret exists and that it is on HYPNOTIZE, but not how to reach it; its gate opens only on a no-death delivery. The owner reached it on their third try with one fuel notch left), THE COMPLEX (shipped 2026-12-02: a big 5000-wide level with a raised sky (Extra sky height), 27 turrets and rescue pads with 2 and 3 guards), PRICKLY, TIGHT FIT (extremely hard; the owner beat it before shipping), THREAD THE NEEDLE (extremely hard: hook the orb round the tip of a thin floating sliver of rock, then carry it along the curving slots with the heli above the rock and the orb below, the rod passing through), THREE POINTER (shipped 2026-11-28; a way-harder LAYUP: the giant bowl is the basket, sealed in its own room behind a narrow slot (~60 tall, the hoop), so you park the orb in the silver holding bowl outside and throw it through the slot; misses shatter and respawn in the holding bowl; a big rock basketball hangs mid-level). THREAD THE NEEDLE is the hardest level, but THREE POINTER stays last on purpose (owner, 2026-11-28): the novelty finale, "like the clown's mouth on the last hole of a putt-putt course"; don't reorder by difficulty. Proving Ground and Deep Caverns are shelved.
- Recently added (2026-12-02, deployed): THE COMPLEX; editor **Extra sky height** (raises a level's flight ceiling; minimap follows; HYPNOTIZE pinned by `mapTopY`); multi-guard pads launch the next guard 1-3 s after the last lifts off.
- Recently added (2026-12-01, deployed): **looks**, switched with C (`src/looks.ts`): GREEN MONITOR, AMBER MONITOR, VECTOR, SUNNY DAY, CLEAN NEON (default), COLOR CRT; see DESIGN.md. Level title card moved down to clear the top-centre minimap. Owner's editor tweaks: DROP IN THE BUCKET's shaft widened and its bowl size 3 → 4; HYPNOTIZE's three 60-fuel tanks raised to 75.
- Recently added (2026-11-30, deployed): stars (0-3 per level, saved in the browser, `src/progress.ts`; front-page total and STARS screen; stamped in on the results; see DESIGN.md); gamepad-PLAY camera fix; cursor hidden in flight; optional split tether/shield bindings; green-monochrome minimap (top-centre) and score/status boxes, Oxanium HUD and tally; tractor-beam tether; pulsing green-pink shield; sound pass (explosions, crash crackle, missile "pewww" with flange, dull rock hits, balloon blasts, shield swirl, full-thrust whine); loops as a dev-only toy (max tilt 180 in the tuning panel); unlimited lives (no game over); orb holding spots (silver bowls, editor H; parking moves the orb's respawn point); 2000 survival bonus; 100-per-death penalty charged at the end of the tally (score floors at 0); editor hold-V clean view; dev save states (F2/F4); controls locked during the mission-complete tally; fuel tank 150; front page + remappable controls; editor Join/Cut rock, Clear level, bowl size; overlapping rocks act as one; unbreakable-on-bowl orb; smoothed camera (`camera.ts`); no launch-pad respawn after delivery; solid stocky hostages; glass-break sound.
- Open ideas mentioned but not done: some easier levels "for the mortals" (the owner, 2026-11-28: the first three levels are "accessible", then from TECHNIQUE (then level 4, now MEZMERIZE) on the difficulty "ramps up like a gigacoaster"; the gap is medium levels between 3 and 4, plus breathers among the hard ones; no friend has got past level 2 yet (as of 2026-11-29 the owner says few get past the tutorial: they're not genre players and find the precision flying and controls hard): the owner expects Thrust/Asteroids fans to sail through 1-3. Level 2 was also where the frame-rate problem was worst (4-5 fps deep in caves on weak machines, fixed and deployed 2026-11-28), so see whether friends get further now before reading it as a difficulty problem); auto-return to the title after the last level (players get no hint after YOU IS WIN); making big bowls soak up bounce if long lobs bounce out too often; gamepad B on mission complete and gamepad menu navigation/rebinding untested with a real pad (the owner has flown with a controller, 2026-11-29, and finds precision play on it near-impossible; keyboard is the real way to play).
- Milestones and open questions: see `DESIGN.md`.

Conventions: y points down; tilt > 0 = rotor tilted right; `window.game` is exposed for console poking and the screenshot script.
