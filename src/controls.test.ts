import { describe, expect, it } from 'vitest';
import { Game, type FrameInput } from './game';
import provingGround from './levels/proving-ground.json';
import type { LevelData } from './level';
import { DEFAULT_BINDINGS } from './bindings';

/*
 * Optional split controls (owner, 2026-11-30): the one button (tether · refuel · shield) stays the
 * default; players can also bind a separate "tether · refuel only" and "shield only". Only one
 * thing at a time: whichever was pressed last wins.
 */

const idle: FrameInput = { tiltAxis: 0, rotor: 0, dive: 0, fire: false, firePressed: false, flip: false, pickup: false, pickupPressed: false, restart: false };

/** Hovering over the orb, close enough for the beam. */
const overOrb = () => {
  const g = new Game(provingGround as LevelData);
  g.turrets.forEach((t) => (t.alive = false));
  g.heli.landed = false;
  g.onLaunchPad = false;
  g.heli.pos = { x: g.orb.pos.x, y: g.orb.pos.y - 19 - 80 };
  g.heli.vel = { x: 0, y: 0 };
  return g;
};
/** Up in open air, nothing in reach. */
const inOpenAir = () => {
  const g = new Game(provingGround as LevelData);
  g.turrets.forEach((t) => (t.alive = false));
  g.heli.landed = false;
  g.onLaunchPad = false;
  g.heli.pos = { x: 1300, y: 200 };
  g.heli.vel = { x: 0, y: 0 };
  return g;
};

describe('split tether / shield controls', () => {
  it('are unbound by default: the one button is the way to play', () => {
    expect(DEFAULT_BINDINGS.tether).toEqual({ keys: ['', ''], pad: -1 });
    expect(DEFAULT_BINDINGS.shield).toEqual({ keys: ['', ''], pad: -1 });
    expect(DEFAULT_BINDINGS.beam.keys[0]).toBe('Space');
  });

  it('shield-only shields even with the orb right there', () => {
    const g = overOrb();
    g.update({ ...idle, rotor: 0.5, shield: true, shieldPressed: true }, 1 / 60);
    expect(g.shield).toBe(true);
    expect(g.beam).toBe(false);
  });

  it('tether-only never shields, even with nothing in reach', () => {
    const g = inOpenAir();
    g.update({ ...idle, rotor: 0.5, tether: true, tetherPressed: true }, 1 / 60);
    for (let i = 0; i < 10; i++) g.update({ ...idle, rotor: 0.5, tether: true }, 1 / 60);
    expect(g.shield).toBe(false);
  });

  it('last pressed wins: shield cuts in on a tether beam, and letting go of it hands back to the tether', () => {
    const g = overOrb();
    const hold = (o: Partial<FrameInput>) => g.update({ ...idle, rotor: 0.5, tether: true, ...o }, 1 / 60);
    hold({ tetherPressed: true });
    hold({});
    expect(g.beam).toBe(true);
    hold({ shield: true, shieldPressed: true });
    expect(g.shield).toBe(true);
    expect(g.beam).toBe(false);
    hold({}); // let go of shield, tether still held
    expect(g.shield).toBe(false);
    expect(g.beam).toBe(true);
  });

  it('and the other way: tether cuts in on a shield', () => {
    const g = overOrb();
    g.update({ ...idle, rotor: 0.5, shield: true, shieldPressed: true }, 1 / 60);
    expect(g.shield).toBe(true);
    g.update({ ...idle, rotor: 0.5, shield: true, tether: true, tetherPressed: true }, 1 / 60);
    expect(g.shield).toBe(false);
    expect(g.beam).toBe(true);
  });

  it('a tap of tether-only drops the orb you carry; shield-only does nothing while carrying', () => {
    const g = inOpenAir();
    g.orb.attached = true;
    g.orb.pos = { x: 1300, y: 200 + 16 + g.cfg.rodLength };
    g.update({ ...idle, shield: true, shieldPressed: true }, 1 / 60);
    expect(g.orb.attached).toBe(true);
    expect(g.shield).toBe(false);
    g.update(idle, 1 / 60);
    g.update({ ...idle, tether: true, tetherPressed: true }, 1 / 60);
    expect(g.orb.attached).toBe(false);
  });
});
