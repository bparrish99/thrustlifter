import { describe, expect, it } from 'vitest';
import { backdropCamera } from './backdrop';
import { mapTop, minimapBounds } from './minimap';
import { LEVELS } from './levels';
import hypnotize from './levels/hypnotize.json';
import type { LevelData } from './level';

describe('front-page backdrop drift', () => {
  // a few screen shapes: wide, square-ish, tall phone
  const views = [
    { halfW: (1030 * 16) / 9 / 2, halfH: 515 },
    { halfW: 1030 * 0.6, halfH: 515 },
    { halfW: 1030 * 0.25, halfH: 515 },
  ];

  it('keeps the whole view inside the minimap frame on every level, for ten minutes', () => {
    for (const d of LEVELS) {
      const b = minimapBounds(d);
      for (const v of views) {
        for (let t = 0; t < 600; t += 0.5) {
          const c = backdropCamera(d, t, v.halfW, v.halfH);
          const fitsW = b.x1 - b.x0 >= v.halfW * 2;
          const fitsH = b.y1 - b.y0 >= v.halfH * 2;
          if (fitsW) {
            expect(c.x - v.halfW).toBeGreaterThanOrEqual(b.x0 - 0.01);
            expect(c.x + v.halfW).toBeLessThanOrEqual(b.x1 + 0.01);
          }
          if (fitsH) {
            expect(c.y - v.halfH).toBeGreaterThanOrEqual(b.y0 - 0.01);
            expect(c.y + v.halfH).toBeLessThanOrEqual(b.y1 + 0.01);
          }
          expect(c.y - v.halfH).toBeGreaterThanOrEqual(mapTop(d) - 0.01);
        }
      }
    }
  });

  it("never shows HYPNOTIZE's secret clifftop (its tanks and the note)", () => {
    const d = hypnotize as LevelData;
    const secretY = Math.max(...(d.notes ?? []).map((n) => n.y + 200), ...(d.fuelTanks ?? []).filter((t) => t.y < -1500).map((t) => t.y + 100));
    expect(secretY).toBeLessThan(-3000);
    for (const v of views) for (let t = 0; t < 600; t += 0.25) expect(backdropCamera(d, t, v.halfW, v.halfH).y - v.halfH).toBeGreaterThan(secretY);
  });

  it('starts at the launch pad and moves slowly', () => {
    const d = LEVELS[0];
    const pad = d.pads.find((p) => p.kind === 'start')!;
    const v = views[0];
    const c0 = backdropCamera(d, 0, v.halfW, v.halfH);
    const b = minimapBounds(d);
    const clampX = Math.min(Math.max(pad.x + pad.w / 2, b.x0 + v.halfW), b.x1 - v.halfW);
    expect(Math.abs(c0.x - clampX)).toBeLessThan(1);
    const c1 = backdropCamera(d, 1, v.halfW, v.halfH);
    expect(Math.hypot(c1.x - c0.x, c1.y - c0.y)).toBeLessThan(50);
  });
});
