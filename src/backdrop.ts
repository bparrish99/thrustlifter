import type { LevelData } from './level';
import { minimapBounds } from './minimap';

/**
 * Behind the front page, the picked level drifts slowly past: the camera wanders back and forth
 * across it, starting at the launch pad. The whole view stays inside the minimap's frame, which
 * never reaches above the level's map top (`mapTopY`: -1200 on HYPNOTIZE), so its secret clifftop (y < -3400) can never show.
 */
const SPEED = 40; // world units per second, at the fastest point of each sweep

export function backdropCamera(d: LevelData, t: number, halfW: number, halfH: number): { x: number; y: number } {
  const b = minimapBounds(d);
  const axis = (lo: number, hi: number, half: number, start: number, rate: number) => {
    const min = lo + half;
    const max = hi - half;
    if (max <= min) return (lo + hi) / 2; // the level fits on screen this way: hold it centred
    const mid = (min + max) / 2;
    const amp = (max - min) / 2;
    // begin where the pad is, then sweep smoothly between the two ends
    const phase0 = Math.asin(Math.max(-1, Math.min(1, (start - mid) / amp)));
    return mid + amp * Math.sin(phase0 + (t * SPEED * rate) / amp);
  };
  const pad = d.pads.find((p) => p.kind === 'start') ?? d.pads[0];
  const px = pad ? pad.x + pad.w / 2 : d.width / 2;
  const py = pad ? pad.y : (b.y0 + b.y1) / 2;
  // vertical drift slower than horizontal, so the path wanders instead of retracing a line
  return { x: axis(b.x0, b.x1, halfW, px, 1), y: axis(b.y0, b.y1, halfH, py, 0.45) };
}
