/**
 * Every tunable that defines how the game *feels*. The in-game tuning panel (T)
 * edits this object live; changes persist in localStorage. When a set of values
 * feels right, use "Copy settings" in the panel and bake them in here.
 *
 * Units: world units (~1 px at default zoom), seconds, y points DOWN.
 */
export const DEFAULTS = {
  // World
  gravity: 230,

  // Helicopter body
  heliMass: 1,
  heliDrag: 0.11, // linear air drag, 1/s

  // Rotor: thrust acts along the rotor normal, scaled by throttle (0..1), instantly
  maxThrust: 645, // force at full throttle (heli-only thrust/weight = maxThrust / (heliMass*gravity))
  diveAccel: 170, // extra straight-down acceleration while holding dive (↓); arcade, not realistic
  maxHorizSpeed: 335, // rotor can't push you sideways faster than this (momentum from the orb/dives can briefly exceed it)

  // Tilt: input moves a target angle; actual tilt eases toward it. No auto-level.
  maxTiltDeg: 50,
  tiltRateDeg: 101, // how fast the target angle moves while a tilt key is held
  tiltEase: 8, // how quickly actual tilt catches up to the target (higher = snappier)

  // Orb + rigid rod
  orbMass: 1.05,
  orbRadius: 16,
  orbDrag: 0.04,
  rodLength: 110,
  orbBounce: 0.45, // how bouncy a released orb is (0 = dead, 1 = superball)

  // Fuel & shield. Thrust (and dive) and the shield burn fuel. Refuel by hovering over fuel
  // tanks holding Space; each survivor picked up adds a little. No refuel on death.
  fuelMax: 150,
  fuelBurn: 3.1, // per second at full throttle (dive burns the same)
  shieldBurn: 12, // per second while the shield is up
  tankRate: 30, // fuel sucked per second from a tank
  tankAmount: 45, // fuel in a tank (levels can override per tank)
  tankReach: 170, // how far above a tank you can hover and still suck from it
  rescueFuelBoost: 10, // fuel added for each survivor who climbs aboard
  fuelRespawnMin: 12, // safety net: if you respawn with less than this, you get topped up to it

  // Landing (skids on a pad only)
  landMaxSpeed: 130,
  landMaxTiltDeg: 15,

  // Weapons
  missileLaunchSpeed: 115, // leaves the tube slow...
  missileAccel: 2100, // ...then the motor kicks in (speed gained per second)
  missileSpeed: 750, // top speed
  missileCooldown: 0.26,
  missileLife: 1.6,

  // Enemies: turrets
  turretRange: 800,
  turretInterval: 1.4, // seconds between shots (±20%)
  turretCharge: 0.6, // telegraph glow before each shot
  turretShotSpeed: 300,
  turretLead: 0.5, // 0 = aims where you are, 1 = aims where you'll be
  turretArcDeg: 80, // how far from straight-out they can aim

  // Enemies: guard helicopters (launch from rescue pads)
  enemyHeliSpeed: 275,
  enemyHeliAccel: 420,
  enemyDetect: 1130, // how close you must come (with line of sight) before a guard launches
  enemyStandoff: 500, // preferred distance to hover from you while attacking
  enemyLeash: 1350, // won't stray further than this from its pad
  enemyChase: 5, // seconds it keeps hunting you out of sight, tracking you through the caves
  enemyBurst: 2, // shots per volley
  enemyLead: 0.65, // 0 = aims where you are, 1 = where you'll be
  enemyFireRange: 560,
  enemyFireInterval: 0.9,
  enemyCharge: 0.7, // telegraph glow before each shot
  enemyRespawn: 3, // seconds before the next guard appears after one is downed before taking off
  enemyLaunchGapMin: 1, // the next guard on a pad appears this many seconds after the last one lifts off, at random
  enemyLaunchGapMax: 3, // between min and max (they can be in the air together)
  enemySpawnClear: 400, // the next guard won't appear on its pad while you're closer than this

  // Enemies: balloons
  balloonPatrol: 140, // how far a balloon drifts from its spot
  balloonFireRange: 800,
  balloonFireInterval: 1.4,
  balloonCharge: 0.8,

  // Camera / look
  viewHeight: 1030, // world units visible vertically
  camLookahead: 0.35, // seconds of velocity lead
  camFollow: 4,
  camGround: 0.78, // where the ground below you is framed on screen (0.5 = middle, 0.9 = near the bottom); heli stays between 22% and 60% from the top
  glow: 1,
  volume: 0.5,
  sfxVolume: 0.45, // effects level relative to the rotor (multiplies volume)
};

export type Config = typeof DEFAULTS;

/** [version, keys reset to their new defaults]. Append when a default change must override saved tuning. */
const MIGRATIONS: [number, (keyof Config)[]][] = [
  [1, ['enemyHeliSpeed', 'enemyHeliAccel', 'enemyStandoff', 'enemyLeash']],
  [2, ['enemyLaunchGapMin', 'enemyLaunchGapMax']], // 2-5 s → 1-3 s (owner, 2026-12-02)
];

const STORAGE_KEY = 'thrustlifter.config.v2'; // bump when defaults change meaningfully

function load(): Config {
  const cfg: Config = { ...DEFAULTS };
  try {
    if (typeof localStorage === 'undefined') return cfg;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // fresh start: nothing to migrate, now or for these versions later
      localStorage.setItem(STORAGE_KEY + '.migration', String(MIGRATIONS[MIGRATIONS.length - 1][0]));
      return cfg;
    }
    const saved = JSON.parse(raw) as Partial<Config>;
    for (const k of Object.keys(DEFAULTS) as (keyof Config)[]) {
      if (typeof saved[k] === 'number' && Number.isFinite(saved[k])) cfg[k] = saved[k] as number;
    }
    // one-time migrations: when defaults are deliberately changed, push those keys past saved values
    const done = Number(localStorage.getItem(STORAGE_KEY + '.migration') ?? 0);
    for (const [version, keys] of MIGRATIONS) {
      if (version <= done) continue;
      for (const k of keys) cfg[k] = DEFAULTS[k];
    }
    localStorage.setItem(STORAGE_KEY + '.migration', String(MIGRATIONS[MIGRATIONS.length - 1][0]));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore corrupt storage */
  }
  return cfg;
}

/** The live, shared config object. Mutated in place by the tuning panel. */
export const config: Config = load();

export function saveConfig(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    /* storage unavailable */
  }
}

export function resetConfig(): void {
  Object.assign(config, DEFAULTS);
  saveConfig();
}
