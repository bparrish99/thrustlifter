import { describe, expect, it } from 'vitest';
import { Game, STARS_TIME, type FrameInput } from './game';
import { levelFile } from './levels';
import { mergeStars, totalStars, type Progress } from './progress';

const idle: FrameInput = { tiltAxis: 0, rotor: 0, dive: 0, fire: false, firePressed: false, flip: false, pickup: false, pickupPressed: false, restart: false };
const PROVING_GROUND = levelFile('proving-ground.json')!;

describe('star progress', () => {
  it('each star sticks once earned, and only stars not had before count as new', () => {
    let p: Progress = {};
    let r = mergeStars(p, 'a.json', [false, true, false]);
    expect(r.fresh).toEqual([false, true, false]);
    p = r.progress;
    r = mergeStars(p, 'a.json', [true, true, false]); // a later run: no deaths, also fast
    expect(r.fresh).toEqual([true, false, false]);
    p = r.progress;
    r = mergeStars(p, 'a.json', [false, false, true]); // a sloppy run that rescues everyone
    expect(r.fresh).toEqual([false, false, true]);
    expect(r.progress['a.json']).toEqual([true, true, true]);
    p = mergeStars(r.progress, 'b.json', [true, false, false]).progress;
    expect(totalStars(p, ['a.json', 'b.json', 'c.json'])).toBe(4);
    expect(totalStars(p, ['b.json'])).toBe(1); // only played levels count
  });
});

describe('stars for a run', () => {
  /** Finish Proving Ground: deaths so far, how many hostages aboard, and seconds left on the clock. */
  const finish = (opts: { deaths?: number; aboard?: number; bonusTime?: number; hostages?: number }) => {
    const g = new Game(PROVING_GROUND, { hasNextLevel: true });
    g.balloons = [];
    g.turrets.forEach((t) => (t.alive = false));
    g.enemies = [];
    if (opts.hostages !== undefined) g.survivors = g.survivors.slice(0, opts.hostages);
    g.survivors.forEach((s, i) => (s.state = i < (opts.aboard ?? g.survivors.length) ? 'aboard' : 'waiting'));
    g.deaths = opts.deaths ?? 0;
    g.orb.delivered = true;
    g.heli.landed = false;
    g.onLaunchPad = false;
    g.launched = true;
    g.heli.pos = { x: 280, y: 790 };
    g.heli.vel = { x: 0, y: 40 };
    for (let i = 0; i < 60 && !g.heli.landed; i++) {
      g.bonusTime = opts.bonusTime ?? 30;
      g.update({ ...idle, rotor: 0.3 }, 1 / 60);
    }
    expect(g.phase).toBe('complete');
    return g;
  };

  it('no deaths, beat the clock, all rescued', () => {
    expect(finish({}).stars).toEqual([true, true, true]);
    expect(finish({ deaths: 1 }).stars).toEqual([false, true, true]);
    expect(finish({ bonusTime: 0 }).stars).toEqual([true, false, true]);
    expect(finish({ aboard: 1 }).stars).toEqual([true, true, false]);
  });

  it('a level with no hostages gives the rescue star free', () => {
    expect(finish({ hostages: 0 }).stars![2]).toBe(true);
  });

  it('after the tally, the earned stars stamp in one by one before the next level loads', () => {
    const g = finish({ deaths: 2 }); // two stars: time and rescue
    const stamps: number[] = [];
    let doneAt = -1;
    for (let i = 0; i < 30 * 60 && !g.readyForNext; i++) {
      g.events.length = 0;
      g.update(idle, 1 / 60);
      if (doneAt < 0 && g.tally?.stage === 'done') doneAt = i;
      for (const e of g.events) if (e.type === 'star') stamps.push(e.value!);
    }
    expect(stamps).toEqual([1, 2]); // only the earned ones make a sound, counting up
    expect(g.readyForNext).toBe(true);
    expect(doneAt).toBeGreaterThan(0);
  });

  it('a restart clears the run\'s stars', () => {
    const g = finish({});
    g.restart();
    expect(g.stars).toBeNull();
    expect(STARS_TIME).toBeGreaterThan(0);
  });
});
