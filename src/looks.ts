/*
 * Looks, switched with C (owner, 2026-11-30, like their other game Boozel Elroy). The owner first
 * asked for the whole game as a green monochrome monitor ("I had originally envisioned the thing as
 * completely green monochrome monitor"), then for an 80s grain on the rock, CRT grain and
 * scanlines, then for all of it to be a choice.
 *
 * Monitor looks are layers over the whole page rather than recolouring every drawing call:
 *  - a phosphor layer with mix-blend-mode "color": every pixel keeps its brightness but takes the
 *    phosphor's hue, so game, HUD, results and front page all go one colour, and the brightest glow
 *    cores still burn near-white like real phosphor;
 *  - "glass" on top: scanlines, a faint refresh band rolling down every 9 s, a vignette and a slow
 *    brightness breathe.
 * Both are static CSS layers composited on the GPU. The renderer adds the rest per look: live CRT
 * grain over the world view, and a dithered 80s rock texture (see render.ts).
 * Everything is hidden in the editor, where the real colours matter. The choice is saved.
 */

export interface Look {
  name: string;
  /** phosphor colour for the monochrome layer, or null for full colour */
  phosphor: string | null;
  /** scanlines, refresh band, vignette */
  glass: boolean;
  /** live CRT static over the world view (render.ts) */
  grain: boolean;
  /** the chunky, dithered 80s rock texture instead of the smooth one (render.ts) */
  retroRock: boolean;
  /** a flat, untextured rock fill instead of any texture (bright outline kept), or null */
  rockFill?: string;
  /** black-and-white vector display: black sky, no nebula, stars or fills behind the lines (render.ts) */
  vector?: boolean;
  /** bright daytime pixel look: blue sky and clouds, dirt bordered by grass, chunky pixels (render.ts) */
  sunny?: boolean;
}

export const LOOKS: Look[] = [
  // monitor rock is smooth and faded under its bright outline (owner, 2026-11-30); the tint turns the fill amber in amber
  { name: 'GREEN MONITOR', phosphor: 'rgb(70, 255, 120)', glass: true, grain: true, retroRock: true, rockFill: 'rgb(22, 62, 34)' },
  { name: 'AMBER MONITOR', phosphor: 'rgb(255, 170, 30)', glass: true, grain: true, retroRock: true, rockFill: 'rgb(22, 62, 34)' },
  // pure black-and-white vector display, like the original Lunar Lander or Asteroids: just for fun
  // (owner, 2026-11-30). White "phosphor" with the color blend strips all colour; real vector
  // monitors had no scanlines or grain.
  { name: 'VECTOR', phosphor: 'rgb(255, 255, 255)', glass: false, grain: false, retroRock: false, rockFill: '#000', vector: true },
  // bright, colourful and pixel-y (owner, 2026-12-01): "brown and tan dirt for the rocks, bordered
  // by grassy green, and a sunny blue sky for the background instead of darkness, stars and caves"
  { name: 'SUNNY DAY', phosphor: null, glass: false, grain: false, retroRock: false, sunny: true },
  { name: 'CLEAN NEON', phosphor: null, glass: false, grain: false, retroRock: false },
  // right after clean neon, and spelled the American way (owner, 2026-12-01)
  { name: 'COLOR CRT', phosphor: null, glass: true, grain: true, retroRock: true },
];

const KEY = 'thrustlifter.look';
/** The original look: the default for anyone who hasn't picked one (owner, 2026-12-01), and always in the editor. */
const CLEAN = LOOKS.find((l) => l.name === 'CLEAN NEON')!;
const DEFAULT = LOOKS.indexOf(CLEAN);

function savedIndex(): number {
  try {
    let saved = localStorage.getItem(KEY);
    if (saved === 'COLOUR CRT') saved = 'COLOR CRT'; // renamed 2026-12-01
    const i = LOOKS.findIndex((l) => l.name === saved);
    return i >= 0 ? i : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

export class Looks {
  private index = savedIndex();
  private tint = document.createElement('div');
  private glass = document.createElement('div');
  private toast = document.createElement('div');
  private toastTimer = 0;
  private editor = false;

  constructor() {
    const base = 'position:fixed;inset:0;pointer-events:none;display:none;';
    this.tint.style.cssText = base + 'z-index:1000;mix-blend-mode:color;';
    this.glass.className = 'look-glass';
    this.glass.style.cssText = base + 'z-index:1001;';
    // under the tint, so the label takes the look's own colour
    this.toast.className = 'look-toast';
    const css = document.createElement('style');
    css.textContent = `
      .look-glass {
        overflow: hidden;
        background:
          radial-gradient(ellipse at center, transparent 55%, rgba(0, 4, 2, 0.55) 100%),
          repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0) 0px, rgba(0, 0, 0, 0) 1.5px, rgba(0, 4, 2, 0.42) 2px, rgba(0, 4, 2, 0.42) 3px, rgba(0, 0, 0, 0) 3.5px, rgba(0, 0, 0, 0) 4px);
        animation: look-breathe 7s ease-in-out infinite;
      }
      .look-glass::after {
        content: ''; position: absolute; left: 0; right: 0; top: 0; height: 22vh;
        background: linear-gradient(to bottom, rgba(220, 255, 230, 0), rgba(220, 255, 230, 0.04) 50%, rgba(220, 255, 230, 0));
        animation: look-roll 9s linear infinite;
      }
      @keyframes look-roll { from { transform: translateY(-22vh); } to { transform: translateY(100vh); } }
      @keyframes look-breathe { 0%, 100% { opacity: 1; } 50% { opacity: 0.8; } }
      .look-toast {
        position: fixed; left: 50%; bottom: 9vh; transform: translateX(-50%); z-index: 999;
        pointer-events: none; font: 600 22px Oxanium, ui-monospace, monospace; letter-spacing: 0.25em;
        color: #e8fff0; text-shadow: 0 0 10px rgba(120, 255, 170, 0.9), 0 0 24px rgba(120, 255, 170, 0.5);
        opacity: 0; transition: opacity 0.4s;
      }
      .look-toast.on { opacity: 1; transition: opacity 0.1s; }
    `;
    document.head.append(css);
    document.body.append(this.toast, this.tint, this.glass);
    this.apply();
  }

  get current(): Look {
    return this.editor ? CLEAN : LOOKS[this.index];
  }

  /** Switch to the next look and flash its name. */
  next(): void {
    this.index = (this.index + 1) % LOOKS.length;
    try {
      localStorage.setItem(KEY, LOOKS[this.index].name);
    } catch {
      /* not saved */
    }
    this.apply();
    this.toast.textContent = LOOKS[this.index].name;
    this.toast.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('on'), 1400);
  }

  /** Call each frame; touches the page only when something changes. */
  update(editorActive: boolean): void {
    if (editorActive === this.editor) return;
    this.editor = editorActive;
    this.apply();
  }

  private apply(): void {
    const l = this.current;
    this.tint.style.display = l.phosphor ? 'block' : 'none';
    if (l.phosphor) this.tint.style.background = l.phosphor;
    this.glass.style.display = l.glass ? 'block' : 'none';
  }
}
