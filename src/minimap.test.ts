import { describe, expect, it } from 'vitest';
import { ALL_LEVEL_FILES, levelFile } from './levels';
import type { LevelData } from './level';
import { mapTop, minimapBounds } from './minimap';

describe('minimap', () => {
  it('frames every level: full width, everything you fly near, not the far-off border rock', () => {
    for (const f of ALL_LEVEL_FILES) {
      const d = levelFile(f)!;
      const b = minimapBounds(d);
      expect(b.x1 - b.x0, f).toBe(d.width);
      for (const p of [...d.pads, d.orb, d.bowl, ...(d.fuelTanks ?? []), ...(d.balloons ?? []), ...d.turrets]) {
        // anything above the top border (HYPNOTIZE's secret clifftop) is deliberately off the map
        if (p.y > mapTop(d)) expect(p.y, f).toBeGreaterThan(b.y0);
        expect(p.y, f).toBeLessThan(b.y1);
      }
      expect(b.y0, f).toBeGreaterThanOrEqual(mapTop(d)); // never above the level's top border (a level may use its full height)
    }
  });

  it('reaches higher when a level raises its ceiling, unless a secret holds it down', () => {
    const d = levelFile(ALL_LEVEL_FILES[0])!;
    const plain = { ...d, ceilingY: undefined, mapTopY: undefined } as LevelData;
    expect(mapTop(plain)).toBe(-1200);
    const tall = { ...plain, ceilingY: -2500 } as LevelData;
    expect(mapTop(tall)).toBe(-2200);
    const tank = { x: 500, y: -2000, fuel: 50 };
    const withTank = { ...tall, terrain: [...d.terrain, [0, 0, 0, -2600, 100, -2600, 100, 0]], fuelTanks: [...(d.fuelTanks ?? []), tank] } as LevelData;
    expect(minimapBounds(withTank).y0).toBeLessThan(-2000); // the high tank is on the map
    expect(mapTop({ ...tall, mapTopY: -1200 } as LevelData)).toBe(-1200);
    expect(mapTop(levelFile('hypnotize.json')!)).toBe(-1200); // its secret clifftop stays hidden
  });
});
