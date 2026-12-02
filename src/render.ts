import rockSaltUrl from './assets/fonts/RockSalt-Regular.ttf?url';
import { config } from './config';
import { minimapBounds, type MapBounds } from './minimap';
import { stepCamera } from './camera';
import { BALLOON_R, COLORS, CRADLE_COLOR, FUEL_TICKS, POINTS, SHIELD_RADIUS, STAR_FIRST, STAR_GAP, balloonGun, TANK_H, TANK_W, TURRET_BARREL, TURRET_RADIUS, toWorldPoint, turretCentre, type Game } from './game';
import type { Bowl, Level } from './level';
import { clamp, lerp, type Vec } from './math';

/** SURVIVAL BONUS line on the mission-complete tally. */
const SURVIVAL_COLOR = '#7fe8ff';
/** DEATHS line on the mission-complete tally. */
const DEATHS_COLOR = '#ff6a6a';
import { ANCHOR, BODY, MAST, NOSE, ROTOR_R, ROTOR_Y, SKID, SKID_TOE, STRUTS, TAIL_ROTOR_HUB, TAIL_ROTOR_R, toWorld } from './physics';

const P = (x: number, y: number): Vec => ({ x, y });
/** Decorative helicopter detail (local space, facing right). Collision shapes are in physics.ts. */
export const HELI = {
  boom: [P(-14, -4), P(-44, -4.5), P(-44, -1.5), P(-15, 3)],
  fin: [P(-38, -3.5), P(-46, -13), P(-50, -13), P(-45, -1.5)],
  ventral: [P(-42, -1.5), P(-46, 4)] as [Vec, Vec],
  stab: [P(-36, -0.5), P(-30, 0.5)] as [Vec, Vec],
  hump: [P(-10, -8.5), P(-7, -12), P(6, -12), P(9, -9)],
  canopy: [P(5, -8.6), P(13, -6.2), P(18, -1.5), P(20.4, 3), P(11, 3), P(7, -2)],
  window: [P(-9, -5.5), P(-1, -6.5), P(-1, -0.5), P(-9, -0.5)],
  door: [P(2, -7), P(1, 8)] as [Vec, Vec],
  exhaust: [P(-10, -10), P(-14, -9)] as [Vec, Vec],
  beacon: P(-49, -13.5),
  strobe: P(1, 10.5),
  nav: P(17, 7),
};

interface HeliPalette {
  line: string;
  canopy: string;
  fillTop: string;
  fillBottom: string;
  tailFill: string;
}
const HELI_PLAYER: HeliPalette = { line: COLORS.heli, canopy: '#7ffcff', fillTop: 'rgba(60,44,8,0.95)', fillBottom: 'rgba(14,10,2,0.95)', tailFill: 'rgba(26,18,4,0.95)' };
const HELI_ENEMY: HeliPalette = { line: '#ff3d6e', canopy: '#ffb0c8', fillTop: 'rgba(70,8,24,0.95)', fillBottom: 'rgba(16,2,6,0.95)', tailFill: 'rgba(30,4,10,0.95)' };

const BALLOON_LINE = '#ff3d6e';

const SUPPORTS_FILTER = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

/*
 * "Faux vector": everything is stroked lines drawn several times with additive
 * blending at decreasing widths (fake bloom), plus a white-hot core.
 * Canvas2D for now; the draw calls are isolated here so a WebGL bloom pass
 * can replace this later without touching game logic.
 */

const C = {
  bgTop: '#020109',
  bgBottom: '#120630',
  terrain: '#22e6ff',
  startPad: '#3dff8a',
  bowl: '#ffb020',
  fuelPad: '#ffe14d',
  padEnemy: '#ff3b3b',
  padSafe: '#ffd23f',
  shield: '#7ffcff',
  gate: '#ff3d8b',
  rotor: '#e8f6ff',
  rod: '#ffffff',
  hud: '#9fe8ff',
  far: '#7a3cff',
};

const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
/**
 * The score and status boxes use the logo's squared tech face, Oxanium (owner, 2026-11-30: "a little
 * more tech"; bundled, loaded by logo.ts; a monospaced 80s terminal face, VT323, was tried the same
 * night and reverted). Its digits vary in width, so readouts lay digits out in fixed-width slots (see
 * readout()) and the boxes never wobble as numbers change.
 */
const HUD_FONT = 'Oxanium, ' + FONT;
const hudFontReady = () => typeof document !== 'undefined' && !!document.fonts?.check('700 20px Oxanium');
/** Scratchy hand-writing for easter-egg notes in the sky (Rock Salt, Apache 2.0, bundled). Drawn only once loaded. */
const HAND = '"Rock Salt", cursive';
let handReady = false;
if (typeof FontFace !== 'undefined' && typeof document !== 'undefined') {
  new FontFace('Rock Salt', `url(${rockSaltUrl})`)
    .load()
    .then((f) => {
      document.fonts.add(f);
      handReady = true;
    })
    .catch(() => {});
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private overlay: HTMLCanvasElement | null = null;
  private bloomCanvas: HTMLCanvasElement | null = null;
  private stars: { x: number; y: number; z: number; b: number }[] = [];
  private far: Vec[] = [];
  private terrainPaths: Path2D[] = [];
  private terrainAll: Path2D | null = null;
  private terrainEdge: Path2D | null = null;
  private rockPattern: CanvasPattern | null = null;
  private rockPatternRetro: boolean | null = null;
  /** The current look's renderer parts (set by main.ts from looks.ts). */
  look: { grain: boolean; retroRock: boolean; rockFill?: string; vector?: boolean; sunny?: boolean } = { grain: true, retroRock: true };
  private dirtPattern: CanvasPattern | null = null;
  private grassPattern: CanvasPattern | null = null;
  /** SUNNY DAY's grass tufts along the level's surfaces, built with the terrain: [dark blades, light blades] */
  private tufts: [Path2D, Path2D] | null = null;
  private clouds: HTMLCanvasElement | null = null;
  private nebula: HTMLCanvasElement | null = null;
  private grainTiles: (CanvasPattern | null)[] | null = null;
  private phosphor: HTMLCanvasElement | null = null;
  private terrainFor: unknown = null;
  private cam = { x: 0, y: 0, init: false };
  private groundY: number | null = null;
  private ceilY: number | null = null;
  private aim: { x?: number; y?: number } = {};
  paused = false;
  private clock = 0;
  private frameDt = 0;
  private fuelNeedle = 1;
  /** Where the HUD put the fuel gauge and its two boxes this frame (screen px), for hints to avoid/point at. */
  private gaugeRect = { x: 0, y: 0, w: 0, h: 0 };
  private hudRects: { l: number; r: number; t: number; b: number }[] = [];
  private scorePop = 0;
  private lastScore = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unsupported');
    this.ctx = ctx;
    let seed = 1337;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) this.stars.push({ x: rnd(), y: rnd(), z: 0.03 + rnd() * 0.15, b: 0.3 + rnd() * 0.7 });
    let y = 0;
    for (let x = -1500; x <= 3500; x += 60) {
      y = clamp(y + (rnd() - 0.5) * 140, -260, 60);
      this.far.push({ x, y });
    }
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  /**
   * Automatic resolution drop for machines that can't keep up. The canvas normally draws at the screen's
   * full pixel density (capped at 2x). If frames keep coming in well under 50 fps, it draws at a lower
   * resolution and the browser stretches it to the window, one step at a time, never back up within a
   * session. A machine that keeps up is never touched. Off under automation, so screenshots stay sharp.
   */
  private resScale = 1;
  private static readonly RES_STEPS = [1, 0.75, 0.55, 0.4];
  private frameTimes: number[] = [];
  private resCooldown = 2; // seconds before judging (level load hitches, browser warm-up)

  /** Called once per animation frame with the real time since the last one (ms). */
  noteFrame(ms: number): void {
    if (typeof navigator !== 'undefined' && navigator.webdriver) return;
    // a long gap means the tab was hidden or the machine hiccuped: not evidence either way
    if (ms > 250 || document.hidden) {
      this.frameTimes.length = 0;
      return;
    }
    if (this.resCooldown > 0) {
      this.resCooldown -= ms / 1000;
      return;
    }
    this.frameTimes.push(ms);
    let total = 0;
    for (const t of this.frameTimes) total += t;
    if (total < 1500) return;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    this.frameTimes.length = 0;
    const steps = Renderer.RES_STEPS;
    const i = steps.indexOf(this.resScale);
    // the median ignores one-off spikes; 21.5 ms is ~46 fps, so even a 50 Hz screen never triggers it
    if (median > 21.5 && i < steps.length - 1 && this.baseDpr() * steps[i + 1] >= 0.5) {
      this.resScale = steps[i + 1];
      this.resize();
      this.resCooldown = 1;
    }
  }

  /** The current drawing resolution, as a fraction of the screen's own (for the console and the FPS readout). */
  get resolution(): number {
    return this.resScale;
  }

  private baseDpr(): number {
    return Math.min(devicePixelRatio || 1, 2);
  }

  private resize(): void {
    this.dpr = this.baseDpr() * this.resScale;
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.overlay = this.buildOverlay();
  }

  private buildOverlay(): HTMLCanvasElement {
    const o = document.createElement('canvas');
    o.width = this.canvas.width;
    o.height = this.canvas.height;
    const g = o.getContext('2d')!;
    const vg = g.createRadialGradient(o.width / 2, o.height / 2, o.height * 0.35, o.width / 2, o.height / 2, o.height * 0.95);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    g.fillStyle = vg;
    g.fillRect(0, 0, o.width, o.height);
    g.fillStyle = 'rgba(0,0,0,0.13)';
    const step = Math.max(2, Math.round(3 * this.dpr));
    for (let y = 0; y < o.height; y += step) g.fillRect(0, y, o.width, Math.max(1, step / 3));
    return o;
  }

  // -------------------------------------------------------------- frame

  /** Editor camera: when set, the view is fixed here instead of following the heli. */
  camOverride: { x: number; y: number; viewHeight: number } | null = null;
  showHud = true;

  /** World units per screen pixel scale for the current view. */
  get viewScale(): number {
    return this.h / (this.camOverride?.viewHeight ?? config.viewHeight);
  }

  screenToWorld(sx: number, sy: number): Vec {
    const s = this.viewScale;
    return { x: (sx - this.w / 2) / s + this.cam.x, y: (sy - this.h / 2) / s + this.cam.y };
  }

  worldToScreen(p: Vec): Vec {
    const s = this.viewScale;
    return { x: (p.x - this.cam.x) * s + this.w / 2, y: (p.y - this.cam.y) * s + this.h / 2 };
  }

  /** Run `fn` with the context in world coordinates (for editor overlays). */
  withWorld(fn: (ctx: CanvasRenderingContext2D, scale: number) => void): void {
    const ctx = this.ctx;
    const s = this.viewScale;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.translate(this.w / 2, this.h / 2);
    ctx.scale(s, s);
    ctx.translate(-this.cam.x, -this.cam.y);
    fn(ctx, s);
    ctx.restore();
  }

  /** Run `fn` with the context in CSS-pixel screen coordinates. */
  withScreen(fn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    fn(ctx, this.w, this.h);
    ctx.restore();
  }

  render(game: Game, dt: number): void {
    this.clock += dt;
    this.frameDt = dt;
    const ctx = this.ctx;
    if (this.terrainFor !== game.level) {
      this.buildTerrain(game);
      this.terrainFor = game.level;
      this.cam.init = false;
      this.groundY = null;
      this.ceilY = null;
    }
    const scale = this.viewScale;
    if (this.camOverride) {
      this.cam.x = this.camOverride.x;
      this.cam.y = this.camOverride.y;
      this.cam.init = true;
    } else {
      this.updateCamera(game, dt, scale);
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const bg = ctx.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, C.bgTop);
    bg.addColorStop(1, C.bgBottom);
    // SUNNY DAY draws the world on a clear canvas and slips the sky in behind it afterwards (see
    // sunnySky), so the neon's additive glow lands on nothing instead of washing out against the blue
    if (this.look.sunny) ctx.clearRect(0, 0, this.w, this.h);
    else {
      ctx.fillStyle = this.look.vector ? '#000' : bg;
      ctx.fillRect(0, 0, this.w, this.h);
    }
    if (!this.look.vector && !this.look.sunny) {
      this.drawStars();
      this.drawNebula();
    }

    const shake = game.shake * game.shake * 14;
    const sx = (Math.random() - 0.5) * shake;
    const sy = (Math.random() - 0.5) * shake;

    // distant parallax ridge (SUNNY DAY slips its hills in behind the finished world instead, with
    // the sky: drawn first, glows landing on them came out paler than over open sky)
    if (!this.look.sunny) {
      const ridge = this.ridgeAt(scale);
      ctx.save();
      const ridgeFill = new Path2D(ridge);
      ridgeFill.lineTo(this.far[this.far.length - 1].x, 2000);
      ridgeFill.lineTo(this.far[0].x, 2000);
      ctx.fillStyle = this.look.vector ? '#000' : 'rgba(20,6,50,0.55)';
      ctx.fill(ridgeFill);
      ctx.restore();
      glow(ctx, ridge, C.far, 1.5, 0.35 * config.glow);
    }

    // world
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.translate(this.w / 2 + sx, this.h / 2 + sy);
    ctx.scale(scale, scale);
    ctx.translate(-this.cam.x, -this.cam.y);

    if (this.look.vector) vectorFills(ctx, true);
    this.drawBackdrop(game);
    this.drawPedestal(game); // before the rock, so its buried foot is hidden
    this.drawCradles(game);
    this.drawTerrain(game);
    this.drawNotes(game);
    this.drawGates(game);
    this.drawBowl(game);
    this.drawTurrets(game);
    this.drawSurvivors(game);
    this.drawFuelTanks(game);
    this.drawBalloons(game);
    this.drawOrb(game);
    for (const e of game.enemies) {
      this.drawHeliShape(e, HELI_ENEMY);
      if (e.charge > 0) {
        const m = toWorldPoint(e, NOSE);
        dot(this.ctx, m.x, m.y, 1.5 + e.charge * 4, COLORS.enemyShot);
      }
    }
    if (game.alive) this.drawHeli(game);
    if (game.alive && game.shield) this.drawShield(game);
    this.drawProjectiles(game);
    this.drawShards(game);
    this.drawParticles(game);
    this.drawRings(game);
    if (this.look.vector) vectorFills(ctx, false);

    if (config.glow > 0 && !this.look.sunny) this.bloom();
    if (this.look.vector) this.vectorBeam();
    if (this.look.sunny) this.sunnySky();
    if (game.screenFlash > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = game.screenFlash * 0.3;
      ctx.fillStyle = '#ffe6c0';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.globalAlpha = 1;
    }

    if (this.look.grain) this.drawCrtGrain();

    // screen-space
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // (the faint scanlines and dark corners would only dirty SUNNY DAY's bright sky)
    if (this.overlay && !this.look.sunny) ctx.drawImage(this.overlay, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.showHud) this.drawHud(game);
  }

  /**
   * CRT grain (owner, 2026-11-30: "the space background and the texture both need crt grain"):
   * live static over the whole world view (space, rock and all), under the HUD. A few pre-made noise
   * tiles, swapped ~24 times a second at a random offset so the pattern never visibly repeats; one
   * full-screen pattern fill per frame. Part of the retro looks (looks.ts).
   */
  private drawCrtGrain(): void {
    if (!this.grainTiles) this.grainTiles = grainTiles(this.ctx);
    const ctx = this.ctx;
    const f = Math.floor(this.clock * 24);
    const tile = this.grainTiles[f % this.grainTiles.length];
    if (!tile) return;
    const ox = hash2(f, 17) * 256;
    const oy = hash2(f, 91) * 256;
    ctx.save();
    ctx.setTransform(this.dpr * 1.5, 0, 0, this.dpr * 1.5, 0, 0); // grains ~1.5 px, a touch chunky
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.translate(-ox, -oy);
    ctx.fillStyle = tile;
    ctx.fillRect(ox, oy, this.w / 1.5 + 1, this.h / 1.5 + 1);
    ctx.restore();
  }

  /**
   * The VECTOR look's display (owner, 2026-11-30: "as purely, realistically vector as possible", for
   * a vector-craze friend). A vector monitor has no frame buffer: the beam redraws every line each
   * refresh and the phosphor glows on briefly after it passes. So:
   *  - phosphor persistence: each frame is kept in a buffer that fades with a short time constant
   *    (~40 ms, starting at 70%), and the new frame lightens over it, so anything moving leaves a brief comet trail
   *    while still things stay exactly as bright;
   *  - refresh flicker: a slight, uneven dip in brightness each frame, as a busy display's refresh
   *    rate wavers.
   * Two full-screen copies a frame, in this look only.
   */
  private vectorBeam(): void {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (!this.phosphor || this.phosphor.width !== cw || this.phosphor.height !== ch) {
      this.phosphor = document.createElement('canvas');
      this.phosphor.width = cw;
      this.phosphor.height = ch;
    }
    const p = this.phosphor.getContext('2d')!;
    // a fast phosphor (the first afterimage already well down, gone within a few frames): longer
    // smeared the whole scene whenever the camera moved
    const keep = 0.7 * Math.exp(-Math.min(0.1, this.frameDt) / 0.04);
    p.globalCompositeOperation = 'source-over';
    p.globalAlpha = 1 - keep;
    p.fillStyle = '#000';
    p.fillRect(0, 0, cw, ch);
    p.globalAlpha = 1;
    p.globalCompositeOperation = 'lighten';
    p.drawImage(this.canvas, 0, 0);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(this.phosphor, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.03 + Math.random() * 0.05;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  /** Set the parallax transform for the distant ridge and return its outline. */
  private ridgeAt(scale: number): Path2D {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.translate(this.w / 2, this.h / 2);
    ctx.scale(scale * 0.8, scale * 0.8);
    ctx.translate(-this.cam.x * 0.35, -this.cam.y * 0.25 + 420);
    const ridge = new Path2D();
    this.far.forEach((p, i) => (i ? ridge.lineTo(p.x, p.y) : ridge.moveTo(p.x, p.y)));
    return ridge;
  }

  /**
   * SUNNY DAY's sky (owner, 2026-12-01: "a sunny blue sky for the background instead of darkness,
   * stars and caves"): drawn behind the finished world. Fluffy pixel clouds drift with slow parallax
   * in front of a blue gradient, deep at the top and pale toward the horizon.
   */
  private sunnySky(): void {
    if (!this.clouds) this.clouds = cloudTexture();
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.globalAlpha = 1;
    // hazy distant hills, nearest the world, then clouds behind them, then the sky
    const ridge = this.ridgeAt(this.viewScale);
    ridge.lineTo(this.far[this.far.length - 1].x, 2000);
    ridge.lineTo(this.far[0].x, 2000);
    ctx.fillStyle = 'rgb(150,196,214)';
    ctx.fill(ridge);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const tex = this.clouds;
    const s = 3; // blocky pixel clouds (blown up with hard edges)
    const tw = tex.width * s;
    const th = tex.height * s;
    const ox = -((((this.cam.x * 0.08 + this.clock * 6) % tw) + tw) % tw);
    const oy = -((((this.cam.y * 0.04) % th) + th) % th);
    ctx.imageSmoothingEnabled = false;
    for (let x = ox; x < this.w; x += tw) for (let y = oy; y < this.h; y += th) ctx.drawImage(tex, x, y, tw, th);
    const sky = ctx.createLinearGradient(0, 0, 0, this.h);
    sky.addColorStop(0, '#3f8fe8');
    sky.addColorStop(0.6, '#7cc0f5');
    sky.addColorStop(1, '#bfe6fb');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.restore();
  }

  /** Jump the camera straight to the heli next frame instead of easing there (after loading a save state). */
  snapCamera(): void {
    this.cam.init = false;
  }

  private updateCamera(game: Game, dt: number, scale: number): void {
    const st = { ...this.cam, groundY: this.groundY, ceilY: this.ceilY, aimX: this.aim.x, aimY: this.aim.y };
    stepCamera(st, game, dt, this.w / 2 / scale, this.h / 2 / scale);
    this.cam.x = st.x;
    this.cam.y = st.y;
    this.cam.init = st.init;
    this.groundY = st.groundY;
    this.ceilY = st.ceilY ?? null;
    this.aim = { x: st.aimX, y: st.aimY };
  }

  // -------------------------------------------------------------- layers

  private drawStars(): void {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'lighter';
    for (const s of this.stars) {
      const x = (((s.x * this.w * 3 - this.cam.x * s.z) % this.w) + this.w) % this.w;
      const y = (((s.y * this.h * 2 - this.cam.y * s.z * 0.6) % this.h) + this.h) % this.h;
      const tw = 0.6 + 0.4 * Math.sin(this.clock * (1 + s.z * 20) + s.x * 100);
      ctx.fillStyle = `rgba(190,220,255,${s.b * tw * 0.8})`;
      const r = s.z > 0.12 ? 1.6 : 1;
      ctx.fillRect(x, y, r, r);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private buildTerrain(game: Game): void {
    this.terrainPaths = game.level.polygons.map((pts) => {
      const p = new Path2D();
      pts.forEach((v, i) => (i ? p.lineTo(v.x, v.y) : p.moveTo(v.x, v.y)));
      p.closePath();
      return p;
    });
    this.terrainAll = new Path2D();
    for (const p of this.terrainPaths) this.terrainAll.addPath(p);
    // the lit edge follows only the surface facing air (seams where rocks overlap stay hidden)
    this.terrainEdge = outlinePath(game.level.outline);
    this.tufts = grassTufts(game.level.outline);
  }

  private drawTerrain(game: Game): void {
    const ctx = this.ctx;
    const deep = game.level.data.backdropY !== undefined;
    ctx.globalCompositeOperation = 'source-over';
    // solid rock with body: a generated stone texture, darkening with depth
    // (a look can swap in the dithered 80s texture, or a flat untextured fill: see looks.ts)
    if (!this.rockPattern || this.rockPatternRetro !== this.look.retroRock) {
      this.rockPattern = ctx.createPattern(rockTexture(this.look.retroRock), 'repeat');
      this.rockPatternRetro = this.look.retroRock;
    }
    if (this.look.sunny) {
      this.drawSunnyTerrain(game);
      return;
    }
    ctx.fillStyle = this.look.rockFill ?? this.rockPattern ?? 'rgb(10,16,40)';
    for (const p of this.terrainPaths) ctx.fill(p);
    if (!this.look.rockFill) {
      // (a flat fill stays one even shade all the way down)
      const depth = ctx.createLinearGradient(0, 350, 0, deep ? game.level.maxY : 1300);
      depth.addColorStop(0, 'rgba(2,3,10,0)');
      depth.addColorStop(1, deep ? 'rgba(2,3,10,0.35)' : 'rgba(2,3,10,0.75)'); // caves keep rock visible against the dark air
      ctx.fillStyle = depth;
      for (const p of this.terrainPaths) ctx.fill(p);
    }
    const edge = ctx.createLinearGradient(0, 350, 0, Math.max(1000, game.level.maxY - 300));
    edge.addColorStop(0, '#5afcff');
    edge.addColorStop(0.5, C.terrain);
    edge.addColorStop(1, '#7a5cff');
    // lit band just inside every surface
    if (this.terrainAll && !this.look.vector) {
      ctx.save();
      ctx.clip(this.terrainAll);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = edge;
      for (const [w, a] of [[36, 0.05], [16, 0.08]] as const) {
        ctx.globalAlpha = a * config.glow;
        ctx.lineWidth = w;
        if (this.terrainEdge) ctx.stroke(this.terrainEdge);
      }
      ctx.restore();
    }
    if (this.terrainEdge) glow(ctx, this.terrainEdge, this.look.vector ? '#ffffff' : edge, this.look.vector ? 1.6 : 2, config.glow);
    if (this.look.vector) {
      // the beam dwells a moment at each vertex as it turns, so a vector display's corners burn brighter
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      for (const [a] of game.level.outline) {
        ctx.moveTo(a.x + 1.4, a.y);
        ctx.arc(a.x, a.y, 1.4, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.restore();
    }

    this.drawPads(game);
  }

  private drawPads(game: Game): void {
    const ctx = this.ctx;
    for (const { pad, pts } of game.level.padPolygons) {
      // your pad: steady green. Rescue (enemy) pads: blinking red, turning yellow once you're
      // close enough that no new guard will spawn there.
      const rescue = pad.kind === 'rescue';
      const near = rescue && game.alive && Math.hypot(game.heli.pos.x - (pad.x + pad.w / 2), game.heli.pos.y - pad.y) < config.enemySpawnClear;
      const col = !rescue ? C.startPad : near ? C.padSafe : C.padEnemy;
      const flash = rescue ? 0.55 + 0.45 * (Math.sin(this.clock * (near ? 5 : 7)) > 0 ? 1 : 0) : 1;
      const body = new Path2D();
      pts.forEach((v, i) => (i ? body.lineTo(v.x, v.y) : body.moveTo(v.x, v.y)));
      body.closePath();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(6,10,26,1)';
      ctx.fill(body);
      glow(ctx, body, col, 1.2, 0.5 * config.glow);
      const top = new Path2D();
      top.moveTo(pad.x, pad.y);
      top.lineTo(pad.x + pad.w, pad.y);
      glow(ctx, top, col, 3, flash * config.glow);
      // landing lights
      const blink = Math.floor(this.clock * 2) % 2 === 0;
      for (let i = 0; i <= 4; i++) {
        const x = pad.x + (pad.w * i) / 4;
        const lit = (i % 2 === 0) === blink;
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = lit && (!rescue || flash > 0.6) ? col : 'rgba(255,255,255,0.15)';
        ctx.fillRect(x - 2, pad.y + 6, 4, 4);
      }
    }
  }

  /**
   * SUNNY DAY's ground (owner, 2026-12-01: "brown and tan dirt for the rocks, bordered by grassy
   * green"): pixel dirt with pebbles, darkening a little with depth, and a band of grass just inside
   * every surface facing air: a dark green underside, bright green, a sunlit top edge, and a thin
   * dark outline so the ground reads crisply against the sky.
   */
  private drawSunnyTerrain(game: Game): void {
    const ctx = this.ctx;
    if (!this.dirtPattern) this.dirtPattern = ctx.createPattern(dirtTexture(), 'repeat');
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = this.dirtPattern ?? 'rgb(120,80,45)';
    // the dirt's texels stay crisp blocks while the rock's edges stay smooth (owner, 2026-12-01: the
    // whole screen drawn in chunky pixels was too jagged: "needs some serious anti-aliasing")
    ctx.imageSmoothingEnabled = false;
    for (const p of this.terrainPaths) ctx.fill(p);
    ctx.imageSmoothingEnabled = true;
    const depth = ctx.createLinearGradient(0, 350, 0, Math.max(1300, game.level.maxY));
    depth.addColorStop(0, 'rgba(40,20,8,0)');
    depth.addColorStop(1, 'rgba(40,20,8,0.45)');
    ctx.fillStyle = depth;
    for (const p of this.terrainPaths) ctx.fill(p);
    if (this.terrainAll && this.terrainEdge) {
      ctx.save();
      ctx.clip(this.terrainAll);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // the turf: a dark rim, then blocky blade-streaked grass (crisp texels, like the dirt's), then
      // a sunlit lip (owner, 2026-12-01: "a little grassy texture to the green borders")
      if (!this.grassPattern) this.grassPattern = ctx.createPattern(grassTexture(), 'repeat');
      const bands: [string | CanvasPattern, number][] = [
        ['rgba(40,22,10,0.55)', 30], // a shadow in the dirt under the turf
        ['#2f7d1e', 22],
        [this.grassPattern ?? '#4cb52b', 17],
        ['#86e04a', 4],
      ];
      ctx.imageSmoothingEnabled = false;
      for (const [col, w] of bands) {
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.stroke(this.terrainEdge);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.restore();
      // tufts of blades poking up into the air: drawn only outside the rock, so the ones along
      // ceilings and walls (pointing into stone) vanish and only ground facing the sky grows grass
      if (this.tufts) {
        ctx.save();
        const air = new Path2D();
        air.rect(-5000, -5000, game.level.data.width + 10000, game.level.maxY + 10000);
        air.addPath(this.terrainAll);
        ctx.clip(air, 'evenodd');
        ctx.fillStyle = '#2f7d1e';
        ctx.fill(this.tufts[0]);
        ctx.fillStyle = '#6fd03a';
        ctx.fill(this.tufts[1]);
        ctx.restore();
      }
      ctx.strokeStyle = '#1d4a12';
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.stroke(this.terrainEdge);
    }
    this.drawPads(game);
  }

  /** Underground, empty space shows dark rock instead of sky. */
  private drawBackdrop(game: Game): void {
    const y0 = game.level.data.backdropY;
    if (y0 === undefined || this.look.sunny) return; // SUNNY DAY: open sky, even underground
    const ctx = this.ctx;
    const W = game.level.data.width;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + 300);
    g.addColorStop(0, 'rgba(3,2,8,0)');
    g.addColorStop(1, 'rgba(3,2,8,1)');
    ctx.globalCompositeOperation = 'source-over';
    // VECTOR outlines every solid shape, which drew the backdrop's edges as long white lines that
    // looked like ground (owner, 2026-12-01); there it is plain black with no outline, still hiding
    // the distant ridge underground
    const fillRect = this.look.vector ? CanvasRenderingContext2D.prototype.fillRect.bind(ctx) : ctx.fillRect.bind(ctx);
    ctx.fillStyle = g;
    fillRect(-200, y0, W + 400, 300);
    ctx.fillStyle = 'rgb(3,2,8)';
    // down past the deepest rock, wherever the backdrop starts (this used to pass the bottom's y as
    // the height, so a backdrop starting high stopped short of the bottom)
    fillRect(-200, y0 + 300, W + 400, Math.max(0, game.level.maxY - (y0 + 300)) + 1000);
    // Plain black, no far-wall texture: the textured wall (16 stacked see-through layers to fade it
    // in) was the main frame-rate cost on cave levels on weaker machines, so the owner chose black.
  }

  private drawGates(game: Game): void {
    const ctx = this.ctx;
    for (const g of game.level.gates) {
      const alpha = 1 - g.fade;
      if (alpha < 0.02) continue;
      const path = new Path2D();
      g.pts.forEach((v, i) => (i ? path.lineTo(v.x, v.y) : path.moveTo(v.x, v.y)));
      path.closePath();
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * (0.25 + 0.1 * Math.sin(this.clock * 9));
      ctx.fillStyle = C.gate;
      ctx.fill(path);
      // crackling scan lines across the barrier
      ctx.clip(path);
      ctx.globalAlpha = alpha * 0.5;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      const xs = g.pts.map((p) => p.x);
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      for (let x = x0 + ((this.clock * 120) % 16); x < x1; x += 16) {
        ctx.beginPath();
        ctx.moveTo(x, Math.min(...g.pts.map((p) => p.y)));
        ctx.lineTo(x + 8, Math.max(...g.pts.map((p) => p.y)));
        ctx.stroke();
      }
      ctx.restore();
      glow(ctx, path, C.gate, 1.6, alpha * config.glow);
    }
  }

  /** Orb pedestal: a dark metal plinth with a glowing cradle; the glow fades once the orb leaves. */
  private drawPedestal(game: Game): void {
    const ctx = this.ctx;
    const pts = game.level.pedestal;
    const path = new Path2D();
    pts.forEach((v, i) => (i ? path.lineTo(v.x, v.y) : path.moveTo(v.x, v.y)));
    path.closePath();
    const home = game.level.data.orb; // where the pedestal stands (the orb's respawn point can move to a holding spot)
    const top = home.y + 16.5;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createLinearGradient(home.x - 24, 0, home.x + 24, 0);
    g.addColorStop(0, 'rgb(40,20,50)');
    g.addColorStop(0.5, 'rgb(22,10,30)');
    g.addColorStop(1, 'rgb(10,4,16)');
    ctx.fillStyle = g;
    ctx.fill(path);
    ctx.restore();
    const resting = !game.orb.attached && !game.orb.free && !game.orb.delivered && game.orb.pos.x === home.x && game.orb.pos.y === home.y;
    const pulse = 0.7 + 0.3 * Math.sin(this.clock * 3);
    glow(ctx, path, COLORS.orb, 1.4, (resting ? 0.9 : 0.4) * config.glow);
    // glowing bands down the column
    const bands = new Path2D();
    for (const dy of [18, 30]) {
      bands.moveTo(home.x - 14 - dy * 0.06, top + dy);
      bands.lineTo(home.x + 14 + dy * 0.06, top + dy);
    }
    glow(ctx, bands, COLORS.orb, 1, (resting ? 0.6 * pulse : 0.2) * config.glow);
    if (resting) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const halo = ctx.createRadialGradient(home.x, top, 0, home.x, top, 40);
      halo.addColorStop(0, `rgba(255,61,242,${0.35 * pulse})`);
      halo.addColorStop(1, 'rgba(255,61,242,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(home.x - 40, top - 30, 80, 50);
      ctx.restore();
    }
  }

  /** Holding spots: bowls like the goal bowl in neutral silver, lit while the orb sits in one. */
  private drawCradles(game: Game): void {
    const orb = game.orb;
    for (const c of game.level.cradles) {
      const holding = !orb.attached && !orb.free && !orb.delivered && orb.pos.x === c.rest.x && orb.pos.y === c.rest.y;
      // the one a lost orb would come back to (it rested here last) keeps a soft glow
      const saved = orb.home.x === c.rest.x && orb.home.y === c.rest.y;
      this.drawCup(c, CRADLE_COLOR, [207, 216, 232], holding ? 1 : saved ? 0.6 : 0, false);
    }
  }

  private drawBowl(game: Game): void {
    const done = game.orb.delivered;
    this.drawCup(game.level.bowl, C.bowl, [255, 176, 32], done ? 1 : 0, !done, true);
  }

  /**
   * A bowl: dark body, glowing outline, light pooled in the cup. `lit` 0..1 = how full/finished it
   * looks (the goal bowl once delivered, a holding spot holding the orb). The goal bowl also gets
   * chevrons pointing in and blinking rim lights.
   */
  private drawCup(bowl: Bowl, col: string, rgb: [number, number, number], lit: number, chevrons: boolean, blinkRim = false): void {
    const ctx = this.ctx;
    const pulse = 0.6 + 0.4 * Math.sin(this.clock * 3);
    const [r, g0, b] = rgb;

    const body = new Path2D();
    bowl.pts.forEach((v, i) => (i ? body.lineTo(v.x, v.y) : body.moveTo(v.x, v.y)));
    body.closePath();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgb(${Math.round(r * 0.055)},${Math.round(g0 * 0.055)},${Math.round(b * 0.055)})`;
    ctx.fill(body);

    // glow pooled in the cup
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(bowl.cx, bowl.rest.y, 0, bowl.cx, bowl.rest.y, bowl.innerR * 2.2);
    g.addColorStop(0, `rgba(${r},${g0},${b},${0.12 + 0.1 * pulse + lit * 0.25})`);
    g.addColorStop(1, `rgba(${r},${g0},${b},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bowl.cx, bowl.rest.y, bowl.innerR * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    glow(ctx, body, col, 1.8, (0.8 + 0.2 * pulse + lit * 0.3) * config.glow);
    // rim lights
    const blink = Math.floor(this.clock * 3) % 2 === 0;
    for (const side of [-1, 1]) {
      dot(ctx, bowl.cx + side * (bowl.innerR + 6), bowl.rimY - 1, 1.8, !blinkRim || blink || lit >= 1 ? col : '#ffffff');
    }

    if (chevrons) {
      // chevrons pointing into the cup
      for (let i = 0; i < 3; i++) {
        const cy = bowl.rimY - 70 + i * 14 + ((this.clock * 20) % 14);
        const c = new Path2D();
        c.moveTo(bowl.cx - 12, cy);
        c.lineTo(bowl.cx, cy + 9);
        c.lineTo(bowl.cx + 12, cy);
        glow(ctx, c, col, 1.8, (0.25 + i * 0.25) * config.glow);
      }
    }
  }

  /** Gun emplacements: bolted armour base, faceted dome, twin barrels with a muzzle block, sensor slit. */
  private drawTurrets(game: Game): void {
    const ctx = this.ctx;
    for (const t of game.turrets) {
      if (!t.alive) continue;
      const n = t.normal;
      const tx = -n.y; // along the surface
      const ty = n.x;
      const L = (u: number, v: number): Vec => ({ x: t.pos.x + tx * u + n.x * v, y: t.pos.y + ty * u + n.y * v });
      const poly = (pts: [number, number][]) => {
        const path = new Path2D();
        pts.forEach(([u, v], i) => {
          const q = L(u, v);
          i ? path.lineTo(q.x, q.y) : path.moveTo(q.x, q.y);
        });
        path.closePath();
        return path;
      };
      const metal = (path: Path2D, light: number) => {
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        const a = L(-20, 30);
        const b = L(20, 0);
        const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        g.addColorStop(0, `rgba(${90 + light},${22 + light / 3},${34 + light / 3},0.98)`);
        g.addColorStop(1, 'rgba(18,4,8,0.98)');
        ctx.fillStyle = g;
        ctx.fill(path);
        ctx.restore();
      };
      // base plate
      const base = poly([[-36, -2], [36, -2], [30, 7], [-30, 7]]);
      metal(base, 0);
      glow(ctx, base, COLORS.target, 1.4, 0.9 * config.glow);
      // faceted dome
      const R = TURRET_RADIUS;
      const dome: [number, number][] = [];
      for (let i = 0; i <= 6; i++) {
        const a2 = Math.PI - (i / 6) * Math.PI;
        dome.push([Math.cos(a2) * R, 7 + Math.sin(a2) * R * 0.9]);
      }
      const domePath = poly(dome);
      metal(domePath, 25);
      // twin barrels with a muzzle block, drawn as solid shapes along the aim
      const c = turretCentre(t);
      const dx = Math.cos(t.aim);
      const dy = Math.sin(t.aim);
      const px = -dy;
      const py = dx;
      const bar = (off: number) => {
        const path = new Path2D();
        const pts = [
          [6, off - 2],
          [TURRET_BARREL - 6, off - 2],
          [TURRET_BARREL - 6, off + 2],
          [6, off + 2],
        ];
        pts.forEach(([a2, b2], i) => {
          const q = { x: c.x + dx * a2 + px * b2, y: c.y + dy * a2 + py * b2 };
          i ? path.lineTo(q.x, q.y) : path.moveTo(q.x, q.y);
        });
        path.closePath();
        return path;
      };
      const muzzle = new Path2D();
      [[TURRET_BARREL - 7, -5.5], [TURRET_BARREL + 1, -5.5], [TURRET_BARREL + 1, 5.5], [TURRET_BARREL - 7, 5.5]].forEach(([a2, b2], i) => {
        const q = { x: c.x + dx * a2 + px * b2, y: c.y + dy * a2 + py * b2 };
        i ? muzzle.lineTo(q.x, q.y) : muzzle.moveTo(q.x, q.y);
      });
      muzzle.closePath();
      const barrels = new Path2D();
      barrels.addPath(bar(-3.2));
      barrels.addPath(bar(3.2));
      barrels.addPath(muzzle);
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(40,8,14,0.98)';
      ctx.fill(barrels);
      ctx.restore();
      glow(ctx, barrels, t.charge > 0 ? '#ffb070' : COLORS.target, 1.2, (0.9 + t.charge) * config.glow);
      glow(ctx, domePath, COLORS.target, 1.8, config.glow);
      // dome panel lines and bolts
      const panel = new Path2D();
      const p0 = L(-R * 0.62, 7);
      const p1 = L(0, 7 + R * 0.9);
      const p2 = L(R * 0.62, 7);
      panel.moveTo(p0.x, p0.y);
      panel.lineTo(p1.x, p1.y);
      panel.lineTo(p2.x, p2.y);
      glow(ctx, panel, '#ff9a3c', 0.7, 0.35 * config.glow);
      for (const u of [-27, -14, 14, 27]) {
        const q = L(u, 2.5);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255,170,150,0.55)';
        ctx.beginPath();
        ctx.arc(q.x, q.y, 1.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      // sensor slit (blinks fast while tracking you)
      const sensor = L(0, 7 + R * 0.45);
      const on = t.tracking ? Math.sin(this.clock * 14) > 0 : Math.sin(this.clock * 3 + t.pos.x) > 0.2;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = on ? 'rgba(255,90,70,0.95)' : 'rgba(255,90,70,0.25)';
      ctx.beginPath();
      ctx.ellipse(sensor.x, sensor.y, 7, 2.2, Math.atan2(ty, tx), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (t.charge > 0) dot(ctx, c.x + dx * (TURRET_BARREL + 2), c.y + dy * (TURRET_BARREL + 2), 1.5 + t.charge * 4, COLORS.enemyShot);
    }
  }

  private drawOrb(game: Game): void {
    const ctx = this.ctx;
    const orb = game.orb;
    const R = config.orbRadius;
    let pos = orb.pos;
    const alpha = 1;
    const r = R;
    if (orb.delivered) {
      // settle from where it touched down into the bottom of the cup
      const k = 1 - Math.exp(-(game.time - orb.deliveredAt) * 6);
      const rest = game.level.bowl.rest;
      pos = { x: lerp(orb.pos.x, rest.x, k), y: lerp(orb.pos.y, rest.y, k) };
    } else if (orb.pos.x < -9999) {
      return;
    }

    // rod / beam
    if (game.alive) {
      const a = toWorld(game.heli.pos, game.heli.tilt, game.facingVis, ANCHOR);
      if (orb.attached) {
        const rod = new Path2D();
        rod.moveTo(a.x, a.y);
        rod.lineTo(pos.x, pos.y);
        glow(ctx, rod, C.rod, 1.6, 0.8 * config.glow);
      } else if (game.beam) {
        this.drawTractorBeam(a, pos, game.beamProgress, r);
      }
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'lighter';
    const pulse = 0.85 + 0.15 * Math.sin(this.clock * 4);
    const g = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, r * 3);
    g.addColorStop(0, 'rgba(255,200,250,0.55)');
    g.addColorStop(0.3, `rgba(255,61,242,${0.35 * pulse})`);
    g.addColorStop(1, 'rgba(255,61,242,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r * 3, 0, Math.PI * 2);
    ctx.fill();
    const ring = new Path2D();
    ring.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    glow(ctx, ring, COLORS.orb, 2, config.glow);
    const hex = new Path2D();
    const rot = this.clock * 1.2;
    for (let i = 0; i <= 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      const px = pos.x + Math.cos(a) * r * 0.55;
      const py = pos.y + Math.sin(a) * r * 0.55;
      i ? hex.lineTo(px, py) : hex.moveTo(px, py);
    }
    glow(ctx, hex, '#ffd0fb', 1, 0.7 * config.glow);
    ctx.restore();
  }

  private drawHeli(game: Game): void {
    const h = game.heli;
    this.drawHeliShape({ pos: h.pos, tilt: h.tilt, facing: game.facingVis, spin: game.rotorSpeed, rotorPhase: game.rotorPhase }, HELI_PLAYER);
  }

  /** Any helicopter (player or enemy) in a given colour scheme. */
  private drawHeliShape(h: { pos: Vec; tilt: number; facing: number; spin: number; rotorPhase: number }, pal: HeliPalette): void {
    const ctx = this.ctx;
    const f = h.facing;
    const spin = h.spin;
    const glowK = config.glow;
    // engine buzz: a sub-unit shake that grows with the rotor (visual only)
    const buzz = 0.15 + spin * 0.35;
    const pos = { x: h.pos.x + Math.sin(this.clock * 71) * buzz, y: h.pos.y + Math.cos(this.clock * 83) * buzz };
    const W = (p: Vec) => toWorld(pos, h.tilt, f, p);
    const poly = (pts: Vec[], close = true) => {
      const path = new Path2D();
      pts.forEach((v, i) => {
        const q = W(v);
        i ? path.lineTo(q.x, q.y) : path.moveTo(q.x, q.y);
      });
      if (close) path.closePath();
      return path;
    };
    const seg = (path: Path2D, a: Vec, b: Vec) => {
      const A = W(a);
      const B = W(b);
      path.moveTo(A.x, A.y);
      path.lineTo(B.x, B.y);
    };

    // ---- tail: tapered boom, swept fin, ventral fin
    const boom = poly(HELI.boom);
    const fin = poly(HELI.fin);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = pal.tailFill;
    ctx.fill(boom);
    ctx.fill(fin);
    const tail = new Path2D(boom);
    tail.addPath(fin);
    seg(tail, HELI.ventral[0], HELI.ventral[1]);
    seg(tail, HELI.stab[0], HELI.stab[1]);
    glow(ctx, tail, pal.line, 1.2, glowK);

    // ---- tail rotor: seen face-on from the side, so it's a spinning disc
    const hub = W(TAIL_ROTOR_HUB);
    const tdisc = new Path2D();
    tdisc.arc(hub.x, hub.y, TAIL_ROTOR_R, 0, Math.PI * 2);
    glow(ctx, tdisc, C.rotor, 0.6, (0.08 + spin * 0.3) * glowK);
    const tPhase = h.rotorPhase * 2.6 * Math.sign(f || 1);
    const tGhosts = Math.round(spin * 5);
    for (let g = tGhosts; g >= 0; g--) {
      const a = tPhase - g * 0.22;
      const blade = new Path2D();
      const dx = Math.cos(a) * TAIL_ROTOR_R;
      const dy = Math.sin(a) * TAIL_ROTOR_R;
      blade.moveTo(hub.x - dx, hub.y - dy);
      blade.lineTo(hub.x + dx, hub.y + dy);
      glow(ctx, blade, C.rotor, g ? 0.8 : 1.1, (g ? (1 - g / (tGhosts + 1)) * 0.3 : 0.9) * glowK);
    }

    // ---- fuselage
    const body = poly(BODY);
    const hump = poly(HELI.hump);
    const fill = ctx.createLinearGradient(pos.x, pos.y - 12, pos.x, pos.y + 12);
    fill.addColorStop(0, pal.fillTop);
    fill.addColorStop(1, pal.fillBottom);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = fill;
    ctx.fill(hump);
    ctx.fill(body);
    const hull = new Path2D(body);
    hull.addPath(hump);
    seg(hull, MAST[0], MAST[1]);
    glow(ctx, hull, pal.line, 1.5, glowK);

    // panel lines + side window
    const detail = new Path2D();
    seg(detail, HELI.door[0], HELI.door[1]);
    seg(detail, HELI.exhaust[0], HELI.exhaust[1]);
    detail.addPath(poly(HELI.window));
    glow(ctx, detail, pal.line, 0.7, 0.45 * glowK);

    // canopy glass with a lit cockpit
    const glass = poly(HELI.canopy);
    const cg = W({ x: 13, y: -1 });
    const gfill = ctx.createRadialGradient(cg.x, cg.y, 0, cg.x, cg.y, 12);
    gfill.addColorStop(0, 'rgba(127,252,255,0.45)');
    gfill.addColorStop(1, 'rgba(40,120,200,0.12)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = gfill;
    ctx.fill(glass);
    glow(ctx, glass, pal.canopy, 1, 0.9 * glowK);

    // ---- landing gear
    const gear = new Path2D();
    STRUTS.forEach(([a, b]) => seg(gear, a, b));
    seg(gear, SKID[0], SKID[1]);
    seg(gear, SKID_TOE[0], SKID_TOE[1]);
    glow(ctx, gear, pal.line, 1.2, glowK);

    // ---- main rotor: blades sweep round an edge-on ellipse, with motion-blur ghosts
    const ry = 3.2;
    const tip = (phi: number) => W({ x: ROTOR_R * Math.cos(phi), y: ROTOR_Y + ry * Math.sin(phi) });
    const disc = new Path2D();
    for (let i = 0; i <= 32; i++) {
      const q = tip((i / 32) * Math.PI * 2);
      i ? disc.lineTo(q.x, q.y) : disc.moveTo(q.x, q.y);
    }
    glow(ctx, disc, C.rotor, 0.7, (0.05 + spin * 0.28) * glowK);
    const rhub = W({ x: 0, y: ROTOR_Y });
    const ghosts = Math.round(spin * 7);
    for (let g = ghosts; g >= 0; g--) {
      const path = new Path2D();
      for (let b = 0; b < 2; b++) {
        const t = tip(h.rotorPhase + b * Math.PI - g * 0.14);
        path.moveTo(rhub.x, rhub.y);
        path.lineTo(t.x, t.y);
      }
      const a = g === 0 ? 0.85 : (1 - g / (ghosts + 1)) * 0.16;
      glow(ctx, path, C.rotor, g === 0 ? 1.4 : 1, a * glowK);
    }
    dot(ctx, rhub.x, rhub.y, 1.6, '#ffffff');

    // ---- lights: red tail beacon, white belly strobe, green nav
    const beacon = W(HELI.beacon);
    if ((this.clock * 1.1) % 1 < 0.18) dot(ctx, beacon.x, beacon.y, 1.6, '#ff3030');
    const st = this.clock % 1.4;
    if (st < 0.05 || (st > 0.13 && st < 0.18)) {
      const strobe = W(HELI.strobe);
      dot(ctx, strobe.x, strobe.y, 1.8, '#ffffff');
    }
    const nav = W(HELI.nav);
    dot(ctx, nav.x, nav.y, 1.1, '#3dff8a');
  }

  /** Enemy balloons: an angular armoured gasbag with fins, a glowing red eye and a rigid gun pod. */
  private drawBalloons(game: Game): void {
    const ctx = this.ctx;
    for (const b of game.balloons) {
      const R = BALLOON_R;
      const sway = Math.sin(b.t * 0.9) * 0.07;
      const cs = Math.cos(sway);
      const sn = Math.sin(sway);
      const P = (x: number, y: number): Vec => ({ x: b.pos.x + (x * cs - y * sn) * R, y: b.pos.y + (x * sn + y * cs) * R });
      const poly = (pts: [number, number][], close = true) => {
        const path = new Path2D();
        pts.forEach(([x, y], i) => {
          const q = P(x, y);
          i ? path.lineTo(q.x, q.y) : path.moveTo(q.x, q.y);
        });
        if (close) path.closePath();
        return path;
      };
      const hull: [number, number][] = [
        [0, -1.25], [0.75, -0.85], [1.0, -0.1], [0.7, 0.7], [0.2, 1.05], [-0.2, 1.05], [-0.7, 0.7], [-1.0, -0.1], [-0.75, -0.85],
      ];
      const body = poly(hull);
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      const g = ctx.createLinearGradient(b.pos.x - R, b.pos.y - R, b.pos.x + R, b.pos.y + R);
      g.addColorStop(0, 'rgba(70,10,26,0.97)');
      g.addColorStop(1, 'rgba(16,2,8,0.97)');
      ctx.fillStyle = g;
      ctx.fill(body);
      ctx.restore();
      // fins and top spike
      const fins = new Path2D();
      fins.addPath(poly([[1.0, -0.35], [1.42, -0.05], [1.0, 0.2]], false));
      fins.addPath(poly([[-1.0, -0.35], [-1.42, -0.05], [-1.0, 0.2]], false));
      fins.addPath(poly([[0, -1.25], [0, -1.65]], false));
      fins.addPath(poly([[-0.12, -1.5], [0.12, -1.5]], false));
      glow(ctx, body, BALLOON_LINE, 1.7, config.glow);
      glow(ctx, fins, BALLOON_LINE, 1.5, config.glow);
      // armour facets
      const facets = new Path2D();
      facets.addPath(poly([[-1.0, -0.1], [1.0, -0.1]], false));
      facets.addPath(poly([[-0.75, -0.85], [-0.3, -0.1], [-0.2, 1.05]], false));
      facets.addPath(poly([[0.75, -0.85], [0.3, -0.1], [0.2, 1.05]], false));
      facets.addPath(poly([[0, -1.25], [-0.3, -0.1]], false));
      facets.addPath(poly([[0, -1.25], [0.3, -0.1]], false));
      glow(ctx, facets, '#ff9a3c', 0.8, 0.45 * config.glow);
      // the eye: a red slit that glances toward you and flares when charging
      const look = clamp(Math.cos(b.aim) * 0.25, -0.25, 0.25);
      const eye = P(look, 0.25);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const flare = 0.55 + 0.25 * Math.sin(this.clock * 6 + b.t) + b.charge * 0.8;
      const eg = ctx.createRadialGradient(eye.x, eye.y, 0, eye.x, eye.y, R * (0.55 + b.charge * 0.4));
      eg.addColorStop(0, `rgba(255,80,60,${Math.min(1, flare)})`);
      eg.addColorStop(1, 'rgba(255,0,40,0)');
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, R * (0.55 + b.charge * 0.4), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255,${180 + b.charge * 75},${160 + b.charge * 95},${Math.min(1, 0.7 + b.charge)})`;
      ctx.beginPath();
      ctx.ellipse(eye.x, eye.y, R * 0.26, R * 0.06 + b.charge * 2, sway, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // rigid strut down to a hex gun pod
      const gun = balloonGun(b);
      const strut = new Path2D();
      const bottom = P(0, 1.05);
      strut.moveTo(bottom.x, bottom.y);
      strut.lineTo(gun.x, gun.y - 8);
      for (let i = 0; i <= 6; i++) {
        const a2 = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const q = { x: gun.x + Math.cos(a2) * 8, y: gun.y + Math.sin(a2) * 8 };
        i ? strut.lineTo(q.x, q.y) : strut.moveTo(q.x, q.y);
      }
      glow(ctx, strut, BALLOON_LINE, 1.3, config.glow);
      const barrel = new Path2D();
      barrel.moveTo(gun.x, gun.y);
      barrel.lineTo(gun.x + Math.cos(b.aim) * 20, gun.y + Math.sin(b.aim) * 20);
      glow(ctx, barrel, b.charge > 0 ? '#ffb070' : BALLOON_LINE, 2.6, (1 + b.charge) * config.glow);
      if (b.charge > 0) dot(ctx, gun.x + Math.cos(b.aim) * 20, gun.y + Math.sin(b.aim) * 20, 1.5 + b.charge * 3.5, COLORS.enemyShot);
    }
  }

  /**
   * LED bar fuel gauge: a recessed housing with a row of LED lenses. Lit LEDs have a hot core,
   * a specular glint and a halo; unlit ones are dark lenses that still catch a reflection.
   * Red at the low end, then amber, yellow, and green at the full end. Blinks when low; a light sweeps along it while refuelling.
   */
  /**
   * Vertical LED fuel gauge (bottom-left, in its own box): a recessed strip of LED lenses, empty at
   * the bottom, full at the top. Lit LEDs have a hot core, a specular glint and a halo; unlit lenses
   * still catch the light. Red to amber to yellow to green; blinks when low; a light sweeps up it
   * while refuelling.
   */
  private drawFuelGauge(game: Game, x0: number, y0: number, w: number, h: number): void {
    const ctx = this.ctx;
    const k = clamp(game.fuel / config.fuelMax, 0, 1);
    this.fuelNeedle += (k - this.fuelNeedle) * (1 - Math.exp(-6 * this.frameDt));
    const low = k < 0.2;
    const blinkOn = Math.sin(this.clock * 9) > -0.1;
    const segs = FUEL_TICKS;
    const pad = 4;
    const gap = 2;
    const ledW = w - pad * 2;
    const ledH = (h - pad * 2 - gap * (segs - 1)) / segs;

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    roundRect(ctx, x0, y0, w, h, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    roundRect(ctx, x0 + 0.5, y0 + 0.5, w - 1, h - 1, 4);
    ctx.stroke();
    ctx.restore();

    const lit = this.fuelNeedle * segs;
    const sweep = game.refueling ? ((this.clock * 1.6) % 1.4) * segs : -99;
    for (let i = 0; i < segs; i++) {
      const lx = x0 + pad;
      const ly = y0 + h - pad - (i + 1) * ledH - i * gap; // i = 0 at the bottom
      const v = i / (segs - 1);
      const [cr, cg, cb] = v < 0.2 ? [255, 60, 50] : v < 0.45 ? [255, 160, 40] : v < 0.75 ? [255, 225, 70] : [80, 255, 120];
      let on = clamp(lit - i, 0, 1);
      if (low && !blinkOn) on *= 0.25;
      const sw = Math.max(0, 1 - Math.abs(sweep - i) / 2.5) * 0.6;
      const glowK = on > 0 ? on : sw * 0.5;
      const cx = lx + ledW / 2;
      const cy = ly + ledH / 2;
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgb(${Math.round(cr * 0.12)},${Math.round(cg * 0.1)},${Math.round(cb * 0.1)})`;
      roundRect(ctx, lx, ly, ledW, ledH, 2);
      ctx.fill();
      if (glowK > 0) {
        ctx.globalCompositeOperation = 'lighter';
        const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, ledW * 0.9);
        halo.addColorStop(0, `rgba(${cr},${cg},${cb},${0.3 * glowK})`);
        halo.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
        ctx.fillStyle = halo;
        ctx.fillRect(lx - ledW * 0.5, ly - ledH, ledW * 2, ledH * 3);
        const core = ctx.createRadialGradient(cx, cy, 1, cx, cy, ledW * 0.6);
        core.addColorStop(0, `rgba(255,${Math.min(255, cg + 80)},${Math.min(255, cb + 120)},${glowK})`);
        core.addColorStop(0.45, `rgba(${cr},${cg},${cb},${0.95 * glowK})`);
        core.addColorStop(1, `rgba(${Math.round(cr * 0.5)},${Math.round(cg * 0.4)},${Math.round(cb * 0.3)},${0.8 * glowK})`);
        ctx.fillStyle = core;
        roundRect(ctx, lx, ly, ledW, ledH, 2);
        ctx.fill();
      }
      // specular glint along the top of each lens (always there; brighter when lit)
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(255,255,255,${0.1 + 0.3 * glowK})`;
      roundRect(ctx, lx + 2, ly + 0.8, ledW - 4, Math.max(1, ledH * 0.35), 1);
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${0.2 + 0.5 * glowK})`;
      ctx.beginPath();
      ctx.ellipse(lx + ledW * 0.25, ly + ledH * 0.35, 1.8, Math.max(0.8, ledH * 0.18), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    text(ctx, 'F', x0 + w + 13, y0 + 8, 14, '#50ff78', 'center', 0.85, HUD_FONT);
    text(ctx, 'E', x0 + w + 13, y0 + h - 8, 14, '#ff6a6a', 'center', 0.85, HUD_FONT);
  }

  /** The end-of-level bonus tally, big in the middle of the screen: rescues (if any), time, fuel, survival, then the death penalty. */
  private drawTally(game: Game, y: number): void {
    const t = game.tally!;
    // in the score/status boxes' tech face (owner, 2026-11-30)
    const htext = (str: string, x: number, yy: number, size: number, color: string, align: CanvasTextAlign, alpha = 1): void => text(this.ctx, str, x, yy, size, color, align, alpha, HUD_FONT);
    const pulse = 1 + 0.06 * Math.sin(this.clock * 30);
    let row = y + 40;
    // rescue bonus line: a hostage per rescue, each lighting up (with a pop) as it's paid
    if (t.rescuesTotal > 0) {
      const on = t.stage === 'rescue' || (t.stage === 'intro' && t.rescues > 0);
      const paid = t.rescuesTotal - t.rescues;
      htext('RESCUE BONUS', this.w / 2 - 30, row, 30, COLORS.survivor, 'right', on ? 1 : 0.45);
      for (let i = 0; i < t.rescuesTotal; i++) {
        const lit = i < paid;
        const justPaid = lit && i === paid - 1 && t.stage === 'rescue' ? Math.max(0, 1 - t.t / 0.35) : 0;
        this.drawHostageIcon(this.w / 2 + 44 + i * 40, row + 22, 2.1 * (1 + justPaid * 0.35), lit ? 1 : 0.3);
      }
      const after = this.w / 2 + 44 + t.rescuesTotal * 40;
      htext(`${paid} × ${POINTS.rescue}`, after, row, 52 * (on && t.t < 0.25 && paid > 0 ? pulse : 1), paid > 0 ? COLORS.survivor : 'rgba(157,255,157,0.45)', 'left', on ? 1 : 0.6);
      row += 70;
    }
    // time bonus line
    const timeOn = t.stage === 'time' || t.stage === 'pause' || (t.stage === 'intro' && t.rescuesTotal === 0);
    const tt = game.bonusTime;
    const clock = `${Math.floor(tt / 60)}:${(tt % 60).toFixed(1).padStart(4, '0')}`;
    htext('TIME BONUS', this.w / 2 - 30, row, 30, C.hud, 'right', timeOn ? 1 : 0.45);
    htext(clock, this.w / 2 + 30, row, 52 * (t.stage === 'time' ? pulse : 1), t.tenths > 0 ? '#3dff8a' : 'rgba(61,255,138,0.45)', 'left');
    row += 70;
    // fuel bonus line
    const fuelOn = t.stage === 'fuel';
    htext('FUEL BONUS', this.w / 2 - 30, row, 30, C.fuelPad, 'right', fuelOn ? 1 : 0.45);
    htext(`${t.ticks} × ${POINTS.perFuelTick}`, this.w / 2 + 30, row, 52 * (fuelOn ? pulse : 1), t.ticks > 0 ? C.fuelPad : 'rgba(255,225,77,0.45)', 'left');
    row += 70;
    // survival bonus line (no deaths this level): always shown, so you learn it exists; 0 if you died
    const survOn = t.stage === 'survival';
    const stamp = survOn && t.survivalPaid ? Math.max(0, 1 - t.t / 0.4) : 0; // pops big as it's paid
    htext('SURVIVAL BONUS', this.w / 2 - 30, row, 30, SURVIVAL_COLOR, 'right', survOn ? 1 : 0.45);
    htext(t.survival ? `${POINTS.survival}` : '0', this.w / 2 + 30, row, 52 * (1 + stamp * 0.4) * (survOn && !t.survivalPaid ? pulse : 1), t.survival ? SURVIVAL_COLOR : 'rgba(127,232,255,0.45)', 'left', t.survival ? 1 : 0.6);
    row += 70;
    // deaths on this level, charged last (100 each), counting down like the fuel line
    const penOn = t.stage === 'penalty';
    const deaths = t.deaths;
    htext('DEATHS', this.w / 2 - 30, row, 30, DEATHS_COLOR, 'right', penOn ? 1 : 0.85);
    htext(`${deaths} × −${POINTS.deathPenalty}`, this.w / 2 + 30, row, 52 * (penOn ? pulse : 1), deaths > 0 ? DEATHS_COLOR : 'rgba(255,106,106,0.45)', 'left', deaths > 0 ? 1 : 0.6);
  }

  /**
   * The run's three stars on the results, after the tally: no deaths, beat the clock, all rescued,
   * each with a little icon under it (heli, clock, hostage) instead of words. Empty slots show from
   * the start; each star stamps in on its beat (gold, punching down from big), and one earned for
   * the first time bursts with rays. Missed stars stay as dim outlines.
   */
  private drawResultStars(game: Game, y: number): void {
    const ctx = this.ctx;
    const t = game.tally!.t;
    const stars = game.stars!;
    const gap = Math.min(170, this.w * 0.22);
    const r = 46;
    for (let i = 0; i < 3; i++) {
      const x = this.w / 2 + (i - 1) * gap;
      const since = t - (STAR_FIRST + i * STAR_GAP);
      const landed = since >= 0;
      const earned = stars[i] && landed;
      // the empty slot
      const slot = starPath(x, y, r);
      ctx.save();
      ctx.fillStyle = 'rgba(8,6,24,0.75)';
      ctx.fill(slot);
      ctx.restore();
      glow(ctx, slot, earned ? 'rgba(255,210,63,0.4)' : 'rgba(207,233,255,0.35)', 1.6, (earned ? 0.4 : 0.5) * config.glow);
      if (earned) {
        const k = since < 0.18 ? 1 + 0.9 * Math.pow(1 - since / 0.18, 2) : 1; // punches down from big
        const star = starPath(x, y, r * k);
        if (game.starsFresh[i]) {
          // first time ever: a burst of rays and an expanding ring
          const b = clamp(since / 0.7, 0, 1);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = '#ffd23f';
          ctx.lineCap = 'round';
          ctx.globalAlpha = (1 - b) * 0.9;
          ctx.lineWidth = 3;
          for (let a = 0; a < 10; a++) {
            const ang = (a / 10) * Math.PI * 2 + 0.31;
            const r0 = r * (1.1 + b * 0.6);
            const r1 = r * (1.4 + b * 1.3);
            ctx.beginPath();
            ctx.moveTo(x + Math.cos(ang) * r0, y + Math.sin(ang) * r0);
            ctx.lineTo(x + Math.cos(ang) * r1, y + Math.sin(ang) * r1);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(x, y, r * (1 + b * 1.6), 0, Math.PI * 2);
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
          // and a slow shimmer for the rest of the results
          const sh = 0.5 + 0.5 * Math.sin(this.clock * 5 + i);
          glow(ctx, starPath(x, y, r * 1.12), 'rgba(255,240,180,0.6)', 1.2, 0.3 + 0.3 * sh);
        }
        ctx.save();
        const g = ctx.createLinearGradient(x, y - r * k, x, y + r * k);
        g.addColorStop(0, '#fff3a8');
        g.addColorStop(0.5, '#ffd23f');
        g.addColorStop(1, '#e08a10');
        ctx.fillStyle = g;
        ctx.shadowColor = 'rgba(255,190,40,0.85)';
        ctx.shadowBlur = 24;
        ctx.fill(star);
        ctx.restore();
        glow(ctx, star, '#ffe27a', 1.6, config.glow);
      }
      // what this star is for, as a picture
      const iy = y + r + 34;
      const a = earned ? 1 : 0.45;
      if (i === 0) this.drawHeliIcon(x, iy, a);
      else if (i === 1) this.drawClockIcon(x, iy, earned ? '#3dff8a' : 'rgba(207,233,255,0.8)', a);
      else this.drawHostageIcon(x, iy + 14, 2.4, a);
    }
  }

  /** A small player heli, rotor still, for the no-deaths star. */
  private drawHeliIcon(x: number, y: number, alpha: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.scale(0.95, 0.95);
    this.drawHeliShape({ pos: { x: 0, y: 0 }, tilt: 0, facing: 1, spin: 0, rotorPhase: 0.6 }, HELI_PLAYER);
    ctx.restore();
  }

  /** A small stopwatch, for the beat-the-clock star. */
  private drawClockIcon(x: number, y: number, color: string, alpha: number): void {
    const ctx = this.ctx;
    const p = new Path2D();
    p.arc(x, y + 2, 15, 0, Math.PI * 2);
    p.moveTo(x, y + 2);
    p.lineTo(x, y - 8);
    p.moveTo(x, y + 2);
    p.lineTo(x + 7, y + 6);
    p.moveTo(x - 4, y - 17);
    p.lineTo(x + 4, y - 17);
    p.moveTo(x, y - 17);
    p.lineTo(x, y - 13);
    ctx.save();
    ctx.globalAlpha = alpha;
    glow(ctx, p, color, 2, config.glow);
    ctx.restore();
  }

  /** A little hostage (the same figure as in the level, standing, arms down) for the carried count. */
  private drawHostageIcon(x: number, y: number, k: number, alpha = 1): void {
    drawPerson(this.ctx, x, y, k, 'idle', 1, 0, alpha, true);
  }

  /** Hand-written easter-egg notes: chalky marker scrawl, each line a little crooked, with a faint doubled stroke. */
  private drawNotes(game: Game): void {
    const notes = game.level.data.notes;
    if (!notes?.length || !handReady) return;
    const ctx = this.ctx;
    for (const n of notes) {
      if (Math.abs(n.x - this.cam.x) > 2500 || Math.abs(n.y - this.cam.y) > 2000) continue;
      const size = n.size ?? 44;
      const lines = n.text.split('\n');
      const lead = size * 1.9;
      ctx.save();
      ctx.translate(n.x, n.y);
      ctx.rotate(-0.035);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      lines.forEach((line, i) => {
        // the sign-off is smaller and pushed right, like a signature
        const last = i === lines.length - 1 && lines.length > 1;
        const k = last ? 0.8 : 1;
        const x = last ? size * 4 : (i % 2 ? 1 : -1) * size * 0.3;
        const y = (i - (lines.length - 1) / 2) * lead;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate((i % 2 ? 1 : -1) * 0.012 * (i + 1));
        ctx.font = `${Math.round(size * k)}px ${HAND}`;
        ctx.fillStyle = 'rgba(255, 240, 210, 0.35)';
        ctx.fillText(line, 2.5, 1.5); // doubled stroke
        ctx.shadowColor = 'rgba(255, 210, 140, 0.8)';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#fff4dc';
        ctx.fillText(line, 0, 0);
        ctx.restore();
      });
      ctx.restore();
    }
  }

  /**
   * The tether beam while it pulls (owner, 2026-11-30: the old dashed line "just ain't doin' it"): a
   * tractor beam from the heli's hook to the orb. A narrow cone of soft magenta light widening a little
   * toward the orb, two energy strands twisting round it, rungs of light travelling up it toward the
   * heli (it pulls), and a bright, shining blue core. It builds as the orb nears lock-on (progress 0..1): brighter, wider,
   * strands twisting faster.
   */
  private drawTractorBeam(a: Vec, b: Vec, progress: number, orbR: number): void {
    const ctx = this.ctx;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy; // perpendicular
    const ny = ux;
    const k = 0.45 + 0.55 * progress; // builds toward lock-on
    const gk = config.glow;
    const at = (t: number, off: number) => ({ x: a.x + dx * t + nx * off, y: a.y + dy * t + ny * off });
    const halfW = (t: number) => 2 + t * (orbR * 0.7 + 2) * (0.8 + 0.3 * k); // narrow at the hook, a little wider over the orb (owner: narrower)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // the cone of light
    const p0 = at(0, -halfW(0));
    const p1 = at(0, halfW(0));
    const p2 = at(1, halfW(1));
    const p3 = at(1, -halfW(1));
    const cone = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    cone.addColorStop(0, `rgba(255,120,245,${0.08 * k})`);
    cone.addColorStop(1, `rgba(255,61,242,${0.24 * k})`);
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.closePath();
    ctx.fill();
    // rungs of light travelling up toward the heli
    const rungs = 5;
    for (let i = 0; i < rungs; i++) {
      const t = 1 - ((this.clock * (0.9 + 0.9 * k) + i / rungs) % 1);
      const w = halfW(t) * 0.9;
      const q0 = at(t, -w);
      const q1 = at(t, w);
      ctx.strokeStyle = `rgba(255,170,250,${(0.55 * Math.sin(Math.PI * t)) * k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(q0.x, q0.y);
      ctx.lineTo(q1.x, q1.y);
      ctx.stroke();
    }
    ctx.restore();
    // two strands twisting round the beam, flowing toward the heli
    const steps = Math.max(12, Math.min(48, Math.round(len / 6)));
    const twists = len / 38;
    const speed = 7 + 9 * k;
    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const strand = new Path2D();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const ph = t * twists * Math.PI * 2 + this.clock * speed + sIdx * Math.PI;
        const p = at(t, Math.sin(ph) * halfW(t) * 0.75);
        if (i === 0) strand.moveTo(p.x, p.y);
        else strand.lineTo(p.x, p.y);
      }
      glow(ctx, strand, COLORS.orb, 1.1, (0.45 + 0.4 * k) * gk);
    }
    // a bright, shining blue core (owner, 2026-11-30): a wide soft blue haze, a blue glow line, and a
    // near-white hot centre, flickering a touch
    const core = new Path2D();
    core.moveTo(a.x, a.y);
    core.lineTo(b.x, b.y);
    const flick = 0.85 + 0.15 * Math.random();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(60,140,255,${0.32 * k * flick})`;
    ctx.lineWidth = 11;
    ctx.stroke(core);
    ctx.restore();
    glow(ctx, core, '#3d9bff', 2.1, (0.75 + 0.45 * k) * flick * gk);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgba(210,232,255,${0.8 * flick})`;
    ctx.lineWidth = 1.3;
    ctx.stroke(core);
    ctx.restore();
  }

  /** Fuel tanks: a squat canister with a fill gauge. */
  private drawFuelTanks(game: Game): void {
    const ctx = this.ctx;
    for (const t of game.fuelTanks) {
      if (!t.alive) continue;
      const x0 = t.pos.x - TANK_W / 2;
      const y0 = t.pos.y - TANK_H;
      const body = new Path2D();
      body.moveTo(x0, t.pos.y);
      body.lineTo(x0, y0 + 8);
      body.quadraticCurveTo(x0, y0, x0 + 8, y0);
      body.lineTo(x0 + TANK_W - 8, y0);
      body.quadraticCurveTo(x0 + TANK_W, y0, x0 + TANK_W, y0 + 8);
      body.lineTo(x0 + TANK_W, t.pos.y);
      body.closePath();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgb(24,20,4)';
      ctx.fill(body);
      // fuel level
      const k = t.amount / t.max;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(255,225,77,${0.25 + 0.15 * Math.sin(this.clock * 4 + t.pos.x)})`;
      const fh = (TANK_H - 6) * k;
      ctx.fillRect(x0 + 4, t.pos.y - 3 - fh, TANK_W - 8, fh);
      ctx.restore();
      const trim = new Path2D(body);
      trim.moveTo(x0 + TANK_W / 2 - 6, y0);
      trim.lineTo(x0 + TANK_W / 2 - 6, y0 - 6); // cap
      trim.lineTo(x0 + TANK_W / 2 + 6, y0 - 6);
      trim.lineTo(x0 + TANK_W / 2 + 6, y0);
      // hazard bands
      trim.moveTo(x0, t.pos.y - 7);
      trim.lineTo(x0 + TANK_W, t.pos.y - 7);
      // fuel-drop glyph on the side
      const dx = t.pos.x;
      const dy = t.pos.y - TANK_H / 2 - 1;
      trim.moveTo(dx, dy - 8);
      trim.quadraticCurveTo(dx + 6, dy, dx + 5, dy + 3);
      trim.arc(dx, dy + 3, 5, 0, Math.PI);
      trim.quadraticCurveTo(dx - 6, dy, dx, dy - 8);
      glow(ctx, trim, C.fuelPad, 1.5, config.glow);
    }
    // (no beam while refuelling: the dotted line from tank to heli was removed, owner's call
    // 2026-11-30; the tank's level dropping, the gauge sweep and the blips show it)
  }

  /** Hostages: small solid figures (not stick men). Wave when you're near, run when called, scurry off the pad when home. */
  private drawSurvivors(game: Game): void {
    const ctx = this.ctx;
    const near = (x: number) => Math.abs(game.heli.pos.x - x) < 700 && game.alive;
    for (const s of game.survivors) {
      if (s.state === 'waiting') drawPerson(ctx, s.pos.x, s.pos.y, 1, near(s.pos.x) ? 'wave' : 'idle', s.dir, s.t + s.pos.x * 0.37);
      else if (s.state === 'running') drawPerson(ctx, s.pos.x, s.pos.y, 1, 'run', s.dir, s.t);
    }
    for (const d of game.disembarking) if (d.t > 0) drawPerson(ctx, d.pos.x, d.pos.y, 1, 'run', -1, d.t, Math.max(0, 1 - d.t / 2.5));
  }

  /**
   * The shield: a bubble that pulses slowly from green to pink (owner, 2026-11-30: "a pulsing greenish-blue
   * effect", then "lean a little more green/pink"; it used to be a steady cyan with a fast flicker). It swells a little on each
   * beat, its inner glow breathes, and a soft ripple rolls outward from it every pulse. A hit flashes it.
   */
  private drawShield(game: Game): void {
    const ctx = this.ctx;
    const p = game.heli.pos;
    const flash = game.shieldFlash;
    const beat = 0.5 + 0.5 * Math.sin(this.clock * 2 * Math.PI * 1.6); // ~1.6 pulses a second
    const r = SHIELD_RADIUS + beat * 2.5 + Math.sin(this.clock * 23) * 0.6;
    // colour swings from green to pink with the pulse, through blue and violet (by hue, so it stays vivid
    // instead of greying out halfway); owner asked for it to lean green/pink
    const hue = 145 + 175 * beat;
    const col = (a: number) => `hsla(${hue.toFixed(0)},100%,64%,${a})`;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(p.x, p.y, r * 0.35, p.x, p.y, r);
    g.addColorStop(0, col(0));
    g.addColorStop(0.7, col(0.05 + beat * 0.07));
    g.addColorStop(1, col(0.16 + beat * 0.14 + flash * 0.35));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    // ripple: a faint ring rolling outward and fading, once per pulse
    const ph = (this.clock * 1.6) % 1;
    ctx.strokeStyle = col((1 - ph) * 0.35);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + ph * 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    const ring = new Path2D();
    ring.arc(p.x, p.y, r, 0, Math.PI * 2);
    glow(ctx, ring, col(1), 1.4 + beat * 0.6 + flash * 1.5, (0.5 + 0.35 * beat + flash) * config.glow);
    // a few rotating arc segments for a force-field shimmer
    const arcs = new Path2D();
    for (let i = 0; i < 3; i++) {
      const a0 = this.clock * 2.4 + (i * Math.PI * 2) / 3;
      arcs.moveTo(p.x + Math.cos(a0) * (r - 5), p.y + Math.sin(a0) * (r - 5));
      arcs.arc(p.x, p.y, r - 5, a0, a0 + 0.7);
    }
    glow(ctx, arcs, '#e8fff8', 1, (0.25 + 0.2 * beat + flash) * config.glow);
  }

  private drawShards(game: Game): void {
    for (const s of game.shards) {
      const c = Math.cos(s.ang);
      const sn = Math.sin(s.ang);
      const hx = s.half.x * c - s.half.y * sn;
      const hy = s.half.x * sn + s.half.y * c;
      const path = new Path2D();
      path.moveTo(s.pos.x - hx, s.pos.y - hy);
      path.lineTo(s.pos.x + hx, s.pos.y + hy);
      glow(this.ctx, path, s.color, 1.4, (s.life / s.maxLife) * config.glow);
    }
  }

  /** Faint nebula clouds behind the stars, drifting with slow parallax. */
  private drawNebula(): void {
    if (!this.nebula) this.nebula = nebulaTexture();
    const ctx = this.ctx;
    const tex = this.nebula;
    // tile the texture across the screen, scrolled with very slow parallax
    const s = (Math.max(this.w, this.h) / tex.width) * 1.25;
    const tw = tex.width * s;
    const th = tex.height * s;
    const ox = -(((this.cam.x * 0.04) % tw) + tw) % tw;
    const oy = -(((this.cam.y * 0.025 + th * 0.3) % th) + th) % th;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.85;
    for (let x = ox; x < this.w; x += tw) for (let y = oy; y < this.h; y += th) ctx.drawImage(tex, x, y, tw, th);
    ctx.restore();
  }

  /** Real bloom: blur a downscaled copy of the frame and add it back on top. */
  private bloom(): void {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const bw = Math.max(1, Math.round(cw / 4));
    const bh = Math.max(1, Math.round(ch / 4));
    if (!this.bloomCanvas || this.bloomCanvas.width !== bw || this.bloomCanvas.height !== bh) {
      this.bloomCanvas = document.createElement('canvas');
      this.bloomCanvas.width = bw;
      this.bloomCanvas.height = bh;
    }
    const b = this.bloomCanvas.getContext('2d')!;
    b.globalCompositeOperation = 'copy';
    if (SUPPORTS_FILTER) b.filter = 'blur(3px) contrast(1.7) brightness(1.15)';
    b.drawImage(this.canvas, 0, 0, bw, bh);
    b.filter = 'none';
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(0.6 * config.glow, 0, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.bloomCanvas, 0, 0, cw, ch);
    ctx.restore();
  }

  private drawProjectiles(game: Game): void {
    const ctx = this.ctx;
    for (const p of game.projectiles) {
      if (p.kind === 'missile') {
        const sp = Math.hypot(p.vel.x, p.vel.y) || 1;
        const path = new Path2D();
        path.moveTo(p.pos.x, p.pos.y);
        path.lineTo(p.pos.x - (p.vel.x / sp) * 14, p.pos.y - (p.vel.y / sp) * 14);
        glow(ctx, path, COLORS.missile, 2, config.glow);
      } else if (p.kind === 'enemy') {
        const sp = Math.hypot(p.vel.x, p.vel.y) || 1;
        const tail = new Path2D();
        tail.moveTo(p.pos.x, p.pos.y);
        tail.lineTo(p.pos.x - (p.vel.x / sp) * 10, p.pos.y - (p.vel.y / sp) * 10);
        glow(ctx, tail, COLORS.enemyShot, 2, 0.6 * config.glow);
        dot(ctx, p.pos.x, p.pos.y, 3, COLORS.enemyShot);
      }
    }
  }

  private drawParticles(game: Game): void {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const p of game.particles) {
      const a = p.life / p.maxLife;
      ctx.globalAlpha = a;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.moveTo(p.pos.x, p.pos.y);
      ctx.lineTo(p.pos.x - p.vel.x * 0.025, p.pos.y - p.vel.y * 0.025);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private drawRings(game: Game): void {
    for (const r of game.rings) {
      const k = r.t / r.life;
      const p = new Path2D();
      p.arc(r.pos.x, r.pos.y, r.radius * (0.2 + 0.8 * Math.sqrt(k)), 0, Math.PI * 2);
      glow(this.ctx, p, r.color, 2 * (1 - k) + 0.3, (1 - k) * config.glow);
    }
  }

  // -------------------------------------------------------------- HUD

  private minimapCache: { level: Level; w: number; h: number; dpr: number; img: HTMLCanvasElement; bounds: MapBounds } | null = null;

  /**
   * Whole-level minimap, lower right, in neon corner brackets like the other HUD panels. No text:
   * rock in miniature, your heli (blinking), the orb (travels with you when carried), bowl, pads,
   * fuel tanks, closed gates (no enemies, on purpose), and a faint box for what's on screen.
   */
  private drawMinimap(game: Game): void {
    const ctx = this.ctx;
    const level = game.level;
    const maxW = Math.min(300, this.w * 0.25);
    const maxH = 150;
    let cache = this.minimapCache;
    if (!cache || cache.level !== level || cache.dpr !== this.dpr || cache.w > maxW + 0.5 || (cache.w < maxW - 0.5 && cache.h < maxH - 0.5)) {
      const bounds = minimapBounds(level.data);
      const k = Math.min(maxW / (bounds.x1 - bounds.x0), maxH / (bounds.y1 - bounds.y0));
      const w = (bounds.x1 - bounds.x0) * k;
      const h = (bounds.y1 - bounds.y0) * k;
      const img = document.createElement('canvas');
      img.width = Math.ceil(w * this.dpr);
      img.height = Math.ceil(h * this.dpr);
      const c = img.getContext('2d')!;
      c.scale(this.dpr * k, this.dpr * k);
      c.translate(-bounds.x0, -bounds.y0);
      const paths = level.polygons.map((poly) => {
        const p = new Path2D();
        poly.forEach((v, i) => (i ? p.lineTo(v.x, v.y) : p.moveTo(v.x, v.y)));
        p.closePath();
        return p;
      });
      // green monochrome monitor (owner, 2026-11-30): dim phosphor rock, bright phosphor outline
      c.fillStyle = 'rgba(18,64,28,0.95)';
      for (const p of paths) c.fill(p);
      c.strokeStyle = phos(1);
      c.globalAlpha = 0.8;
      c.lineWidth = 1.4 / k;
      c.lineJoin = 'round';
      c.stroke(outlinePath(level.outline));
      cache = this.minimapCache = { level, w, h, dpr: this.dpr, img, bounds };
    }
    const { w, h, bounds } = cache;
    const k = w / (bounds.x1 - bounds.x0);
    // top-centre, between the score and time boxes (owner, 2026-11-30: bottom-right it hid things on the ground)
    const x0 = (this.w - w) / 2;
    const y0 = 24;
    const toMap = (p: Vec) => ({ x: x0 + (p.x - bounds.x0) * k, y: y0 + clamp(p.y - bounds.y0, 0, bounds.y1 - bounds.y0) * k });

    // A green monochrome monitor (owner's call, 2026-11-30): everything in shades of phosphor green,
    // told apart by brightness and shape (the orb is a hollow ring, you're the solid blinking dot),
    // with scanlines, rounded screen corners, a dark vignette and a faint flicker.
    const flick = 0.93 + 0.07 * Math.sin(this.clock * 53) * Math.sin(this.clock * 7.3);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    roundRect(ctx, x0 - 6, y0 - 6, w + 12, h + 12, 8);
    ctx.fillStyle = 'rgba(1,10,3,0.88)';
    ctx.fill();
    ctx.clip();
    ctx.globalAlpha = flick;
    ctx.drawImage(cache.img, x0, y0, w, h);

    // what's on screen
    const tl = toMap(this.screenToWorld(0, 0));
    const br = toMap(this.screenToWorld(this.w, this.h));
    ctx.strokeStyle = phos(0.4);
    ctx.lineWidth = 1;
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

    // closed gates
    ctx.strokeStyle = phos(0.75);
    ctx.lineWidth = 2;
    for (const g of level.gates) {
      if (g.fade > 0.5) continue;
      ctx.beginPath();
      g.pts.forEach((v, i) => {
        const m = toMap(v);
        i ? ctx.lineTo(m.x, m.y) : ctx.moveTo(m.x, m.y);
      });
      ctx.closePath();
      ctx.stroke();
    }

    ctx.shadowColor = phos(0.9);
    ctx.shadowBlur = 6;
    const pip = (p: Vec, a: number, r: number, shape: 'dot' | 'square' | 'ring' = 'dot') => {
      const m = toMap(p);
      if (shape === 'square') {
        ctx.fillStyle = phos(a);
        ctx.fillRect(m.x - r, m.y - r, r * 2, r * 2);
      } else if (shape === 'ring') {
        ctx.strokeStyle = phos(a);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = phos(a);
        ctx.beginPath();
        ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const bar = (x: number, y: number, wd: number, a: number) => {
      const p = toMap({ x, y });
      ctx.fillStyle = phos(a);
      ctx.fillRect(p.x, p.y - 3, Math.max(4, wd * k), 3);
    };
    // brightness ranks what matters: your pad and the bowl brightest, rescue pads and holding spots dimmer
    for (const p of level.data.pads) bar(p.x, p.y, p.w, p.kind === 'start' ? 1 : 0.6);
    bar(level.bowl.cx - level.bowl.halfW, level.bowl.rimY + 20, level.bowl.halfW * 2, 1);
    for (const c of level.cradles) bar(c.cx - c.halfW, c.rimY + 20, c.halfW * 2, 0.55);
    // tanks beyond the map's frame stay off it (not squashed onto its edge): HYPNOTIZE's secret clifftop tanks
    const onMap = (y: number) => y >= bounds.y0 && y <= bounds.y1;
    for (const t of game.fuelTanks) if (t.alive && onMap(t.pos.y - 10)) pip({ x: t.pos.x, y: t.pos.y - 10 }, 0.65, 2, 'square');
    // enemies are deliberately left off (owner's call): you find them by flying
    const orb = game.orb;
    if (!orb.delivered && orb.pos.x > -9999) pip(orb.pos, 1, 3.2, 'ring');
    if (game.alive && Math.sin(this.clock * 8) > -0.6) {
      pip(game.heli.pos, 1, 3.4);
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(230,255,235,0.9)'; // a hot white-green core
      const m = toMap(game.heli.pos);
      ctx.beginPath();
      ctx.arc(m.x, m.y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    // CRT: scanlines, then a vignette darkening the corners
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (let yy = y0 - 6; yy < y0 + h + 6; yy += 3) ctx.fillRect(x0 - 6, yy, w + 12, 1);
    const vg = ctx.createRadialGradient(x0 + w / 2, y0 + h / 2, Math.min(w, h) * 0.35, x0 + w / 2, y0 + h / 2, Math.hypot(w, h) * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg;
    ctx.fillRect(x0 - 6, y0 - 6, w + 12, h + 12);
    ctx.restore();
    // the screen's rim, faintly lit
    ctx.save();
    roundRect(ctx, x0 - 6, y0 - 6, w + 12, h + 12, 8);
    ctx.strokeStyle = phos(0.25);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    brackets(ctx, x0 - 12, y0 - 12, w + 24, h + 24, phos(1), 0.6);
  }

  /**
   * First-level hints, each floating above what it's about with a little arrow pointing down at it.
   * Hints are independent, so several can be up at once: a box that would overlap one already placed
   * (earlier hints keep their spot) stacks above it, with a thin line down to its target.
   */
  private drawTips(game: Game): void {
    const tips = game.tutorial?.views ?? [];
    const ctx = this.ctx;
    const size = 22;
    const lineH = size * 1.25;
    const bob = Math.sin(this.clock * 3) * 4; // float gently (all together, so stacks stay neat)
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    for (const tip of tips) {
      if (tip.alpha <= 0) continue;
      let ax: number;
      let ay: number; // the point the arrow touches (screen px)
      // hints float above what they point at (things in the world, or the fuel gauge) with an arrow down
      const up = false; // (an up-pointing hint below a HUD box is supported, but nothing uses it now)
      if (tip.at === 'fuelGauge') {
        // sits above the bottom-left gauge, pointing down at it
        ax = this.gaugeRect.x + this.gaugeRect.w / 2;
        ay = this.gaugeRect.y - 18;
      } else {
        const p = this.worldToScreen(tip.at.world);
        ax = p.x;
        ay = p.y - tip.at.lift * this.viewScale;
        if (ax < -40 || ax > this.w + 40 || ay < 40 || ay > this.h + 40) continue; // off screen
      }
      ctx.save();
      ctx.font = `bold ${size}px ${FONT}`;
      const tw = Math.max(...tip.lines.map((l) => ctx.measureText(l).width));
      ctx.restore();
      const boxW = tw + 36;
      const boxH = tip.lines.length * lineH + 16;
      // where the box wants to be: just above its target (or just below, pointing up)
      const aim = up ? ay + 14 + bob : ay - 16 + bob - boxH;
      let cx = clamp(ax, boxW / 2 + 12, this.w - boxW / 2 - 12);
      // never cover a HUD box: slide sideways clear of it (never up or down, which would leave the
      // box far from its target with a long line to it)
      for (const o of this.hudRects) {
        const overlaps = cx - boxW / 2 < o.r + 8 && cx + boxW / 2 > o.l - 8 && aim + boxH > o.t - 6 && aim < o.b + 6;
        if (!overlaps) continue;
        cx = (o.l + o.r) / 2 < this.w / 2 ? o.r + 10 + boxW / 2 : o.l - 10 - boxW / 2;
      }
      const l = cx - boxW / 2;
      const r = cx + boxW / 2;
      const hits = (o: { l: number; r: number; t: number; b: number }, top: number, gapY: number) =>
        l < o.r + 8 && r > o.l - 8 && top + boxH > o.t - gapY && top < o.b + gapY;
      const wantTop = aim;
      // stack clear of hints already placed: upward for down-pointing hints, downward for up-pointing ones
      let top = wantTop;
      for (let moved = true; moved; ) {
        moved = false;
        for (const o of placed) {
          if (hits(o, top, 22)) {
            top = up ? o.b + 22 : o.t - 22 - boxH;
            moved = true;
          }
        }
      }
      const bottom = top + boxH;
      placed.push({ l, r, t: top, b: bottom });
      const a = tip.alpha;
      ctx.save();
      ctx.globalAlpha = a * 0.82;
      ctx.fillStyle = '#05040f';
      roundRect(ctx, l, top, boxW, boxH, 6);
      ctx.fill();
      ctx.globalAlpha = a;
      ctx.strokeStyle = COLORS.heli;
      ctx.lineWidth = 2;
      ctx.shadowColor = COLORS.heli;
      ctx.shadowBlur = 12;
      ctx.stroke();
      // arrow at the thing (a thin line first if the box got moved out of the way)
      const tipX = clamp(ax, l + 14, r - 14);
      const edge = up ? top : bottom; // the box edge facing the target
      // the arrow sits where the box wanted to be; if the box had to move, a thin line joins them
      const arrowBase = up ? aim : aim + boxH;
      if (Math.abs(edge - arrowBase) > 0.5) {
        ctx.globalAlpha = a * 0.6;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(tipX, edge);
        ctx.lineTo(tipX, arrowBase);
        ctx.stroke();
        ctx.globalAlpha = a;
      }
      const dir = up ? -1 : 1;
      ctx.beginPath();
      ctx.moveTo(tipX - 10, arrowBase + dir);
      ctx.lineTo(tipX, arrowBase + 13 * dir);
      ctx.lineTo(tipX + 10, arrowBase + dir);
      ctx.fillStyle = COLORS.heli;
      ctx.fill();
      ctx.restore();
      tip.lines.forEach((ln, i) => text(ctx, ln, cx, top + 8 + lineH * (i + 0.5), size, i === 0 ? '#fff4b0' : C.hud, 'center', a));
    }
  }

  private drawHud(game: Game): void {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'source-over';

    // the score brightens briefly when it changes (it used to grow too, poking out of its box during
    // the tally; owner, 2026-11-30)
    if (game.score !== this.lastScore) {
      this.scorePop = 1;
      this.lastScore = game.score;
    }
    this.scorePop = Math.max(0, this.scorePop - this.frameDt * 2.5);

    // ---- top left: the score, in a compact translucent box (no lives: unlimited, owner's call)
    const rowH = 52;
    const rowY = 10 + rowH / 2; // centre line of both top boxes
    const pop = this.scorePop;
    const scoreStr = String(game.score).padStart(6, '0');
    // the score and status boxes are little green monochrome monitors, like the minimap (owner, 2026-11-30)
    const flick = 0.93 + 0.07 * Math.sin(this.clock * 53) * Math.sin(this.clock * 7.3);
    const scoreW = readoutWidth(scoreStr, 32);
    crtBox(ctx, 12, 10, scoreW + 24, rowH);
    readout(ctx, scoreStr, 24, rowY + 1, 32, pop > 0 ? 'rgba(225,255,230,1)' : phos(1), flick);
    crtGlass(ctx, 12, 10, scoreW + 24, rowH);

    // ---- top right, one line: time bonus, hostage icon + rescued count, orb lamp (no labels)
    const t = game.bonusTime;
    const clockStr = `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
    const out = t <= 0;
    // hostages you're carrying right now, out of the level's total
    const rescuedStr = game.survivors.length ? `${game.survivors.filter((s) => s.state === 'aboard').length}/${game.survivors.length}` : '';
    const clockW = readoutWidth('0:00.0', 30); // fixed width so the box doesn't twitch
    const rescW = rescuedStr ? readoutWidth(rescuedStr, 24) : 0;
    const orbR = 11;
    const figsW = 15; // one little figure, so you know what the count is
    const bw = 16 + clockW + (rescuedStr ? 24 + figsW + 10 + rescW : 0) + 24 + orbR * 2 + 16;
    const bh = rowH;
    const bx = this.w - 12 - bw;
    const by = 10;
    crtBox(ctx, bx, by, bw, bh);
    let cx = bx + 16;
    readout(ctx, clockStr, cx, rowY + 1, 30, out ? phos(0.35) : phos(1), flick);
    cx += clockW + 24;
    if (rescuedStr) {
      this.drawHostageIcon(cx + 6, rowY + 12, 1.25, flick);
      cx += figsW + 10;
      readout(ctx, rescuedStr, cx, rowY + 1, 24, phos(1), flick);
      cx += rescW + 24;
    }
    const lx = cx + orbR;
    const ly = rowY;

    // ---- bottom left: a big vertical fuel gauge in its own translucent box
    const gh = Math.round(Math.min(255, this.h * 0.34));
    const gw = 30;
    const fbw = gw + 36; // room for the F/E marks to its right
    const fbh = gh + 20;
    const fbx = 12;
    const fby = this.h - 12 - fbh;
    hudBox(ctx, fbx, fby, fbw, fbh, C.hud);
    const gx = fbx + 10;
    const gy = fby + 10;
    this.gaugeRect = { x: gx, y: gy, w: gw, h: gh };
    this.hudRects = [
      { l: 12, r: 12 + scoreW + 24, t: 10, b: 10 + rowH },
      { l: bx, r: bx + bw, t: by, b: by + bh },
      { l: fbx, r: fbx + fbw, t: fby, b: fby + fbh },
    ];
    this.drawFuelGauge(game, gx, gy, gw, gh);

    const lit = game.orb.delivered;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // the orb lamp: the one touch of colour on the green monitor, a soft magenta from the orb itself
    // (owner, 2026-11-30); a dim ring until delivery, then a bright pulsing glow
    const orbTint = (al: number) => `rgba(255,110,240,${al})`;
    ctx.strokeStyle = lit ? orbTint(1) : orbTint(0.4);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(lx, ly, orbR, 0, Math.PI * 2);
    ctx.stroke();
    if (lit) {
      const pulse = 0.8 + 0.2 * Math.sin(this.clock * 5);
      const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, 26 * pulse);
      g.addColorStop(0, 'rgba(255,235,252,1)');
      g.addColorStop(0.3, orbTint(0.7));
      g.addColorStop(1, orbTint(0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(lx, ly, 26 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    crtGlass(ctx, bx, by, bw, bh);

    // ---- minimap (top centre)
    this.drawMinimap(game);

    // ---- first-level tutorial hint
    this.drawTips(game);

    // ---- centre messages
    const m = game.message;
    if (m) {
      const fadeIn = clamp(m.t / 0.15, 0, 1);
      const fadeOut = clamp((m.life - m.t) / 0.4, 0, 1);
      const a = Math.min(fadeIn, fadeOut);
      // below the corner panels, and shrunk only if the screen is too narrow for it
      const size = Math.min(68, (this.w * 0.92) / (m.text.length * 0.62));
      const my = 250;
      if (m.title) {
        // below the top-centre minimap (up to ~190 px down, frame included), with room for the tilt
        // raising the letters over it (owner, 2026-12-01: the names ran into the minimap)
        this.drawTitleCard(m.text, m.t, a, my + 30);
      } else {
        text(ctx, m.text, this.w / 2, my, size, m.color, 'center', a, HUD_FONT); // the score/status boxes' face
        if (m.sub) text(ctx, m.sub, this.w / 2, my + size * 0.75, Math.min(24, (this.w * 0.92) / (m.sub.length * 0.62)), C.hud, 'center', a * 0.9, HUD_FONT);
        if (game.tally && game.tally.stage !== 'done') this.drawTally(game, my + size * 0.9);
        else if (game.tally && game.stars) this.drawResultStars(game, my + size * 0.9 + 110);
      }
    }

    if (this.paused) {
      ctx.fillStyle = 'rgba(2,1,9,0.55)';
      ctx.fillRect(0, 0, this.w, this.h);
      text(ctx, 'PAUSED', this.w / 2, this.h / 2, 96, C.hud, 'center');
    }
  }

  /**
   * The level name at the start of a level, styled like the front-page logo: Oxanium, tilted up
   * at the logo's angle, neon yellow with a pink haze. It punches in, a light sweeps across it,
   * then it fades.
   */
  private drawTitleCard(name: string, t: number, alpha: number, y: number): void {
    const ctx = this.ctx;
    const size = Math.min(74, (this.w * 0.8) / (name.length * 0.66));
    const img = titleImage(name, Math.round(size * 2) / 2);
    const punch = 1 + 0.18 * Math.pow(1 - clamp(t / 0.22, 0, 1), 2);
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.translate(this.w / 2, y);
    ctx.rotate((TITLE_TILT * Math.PI) / 180);
    ctx.scale(punch / this.dpr, punch / this.dpr);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(img.glow, -img.w / 2, -img.h / 2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(img.face, -img.w / 2, -img.h / 2);
    // the sweep: a soft white band crossing the letters once, just after they land
    const st = clamp((t - 0.35) / 0.7, 0, 1);
    if (st > 0 && st < 1) {
      const bx = -img.w / 2 + st * img.w * 1.2 - img.w * 0.1;
      const band = img.h * 0.5;
      ctx.beginPath();
      ctx.rect(bx - band, -img.h / 2, band * 2, img.h);
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(alpha, 0, 1) * 0.55 * Math.sin(st * Math.PI);
      ctx.drawImage(img.white, -img.w / 2, -img.h / 2);
    }
    ctx.restore();
  }
}

// -------------------------------------------------------------- helpers

/** The front-page logo's tilt and face, shared by the level title card. */
const TITLE_TILT = -7;
const TITLE_FONT = 'Oxanium, "Arial Black", sans-serif';
const titleCache = new Map<string, { glow: HTMLCanvasElement; face: HTMLCanvasElement; white: HTMLCanvasElement; w: number; h: number }>();

/** A level name drawn once per size (in device pixels) into three layers: glow, face, and a white copy for the sweep. */
function titleImage(s: string, px: number) {
  const ready = typeof document !== 'undefined' && document.fonts?.check(`800 ${px}px Oxanium`);
  const key = `${px}|${ready ? 1 : 0}|${s}`;
  const hit = titleCache.get(key);
  if (hit) return hit;
  const font = `800 ${px}px ${TITLE_FONT}`;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const tw = probe.measureText(s).width;
  const pad = Math.ceil(px * 0.9);
  const w = Math.ceil(tw + pad * 2);
  const h = Math.ceil(px * 1.2 + pad * 2);
  const layer = (draw: (c: CanvasRenderingContext2D) => void) => {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const c = cv.getContext('2d')!;
    c.font = font;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    draw(c);
    return cv;
  };
  const glow = layer((c) => {
    c.shadowColor = 'rgba(255,61,242,0.75)';
    c.shadowBlur = px * 0.55;
    c.fillStyle = 'rgba(255,61,242,0.35)';
    c.fillText(s, w / 2, h / 2);
    c.shadowColor = 'rgba(255,210,63,0.9)';
    c.shadowBlur = px * 0.22;
    c.fillStyle = 'rgba(255,210,63,0.6)';
    c.fillText(s, w / 2, h / 2);
  });
  const face = layer((c) => {
    c.fillStyle = '#ffd23f';
    c.fillText(s, w / 2, h / 2);
  });
  const white = layer((c) => {
    c.fillStyle = '#ffffff';
    c.fillText(s, w / 2, h / 2);
  });
  const entry = { glow, face, white, w, h };
  titleCache.set(key, entry);
  if (titleCache.size > 40) titleCache.delete(titleCache.keys().next().value!);
  return entry;
}


/** A path along rock edges, joining edges that meet end to end (so corners are drawn as corners). */
function outlinePath(edges: [Vec, Vec][]): Path2D {
  const p = new Path2D();
  let last: Vec | null = null;
  for (const [a, b] of edges) {
    if (!last || Math.abs(last.x - a.x) > 0.01 || Math.abs(last.y - a.y) > 0.01) p.moveTo(a.x, a.y);
    p.lineTo(b.x, b.y);
    last = b;
  }
  return p;
}

/**
 * A person, short and stocky (about 17 tall), standing with feet at (x, y): a solid silhouette (head, tapered torso,
 * jointed arms and legs) with a soft glow, posed for idling, waving for help, or running. `dir` is
 * the way they face (1 = right). `still` freezes the pose (HUD icon).
 */
/** Far-side arm and leg: a darker shade, so the figure has some depth. */
const FAR_SURVIVOR = '#4f9a5c';

function drawPerson(ctx: CanvasRenderingContext2D, x: number, y: number, k: number, mode: 'idle' | 'wave' | 'run', dir: number, t: number, alpha = 1, still = false): void {
  // angles are measured from hanging straight down; positive swings toward the way they face
  const seg = (from: { x: number; y: number }, ang: number, len: number) => ({ x: from.x + Math.sin(ang) * dir * len * k, y: from.y + Math.cos(ang) * len * k });
  const run = mode === 'run';
  const ph = still ? 0 : t * 15;
  const lean = run ? 0.22 : 0;
  const breathe = still || run ? 0 : Math.sin(t * 2.2) * 0.25;
  const bob = run ? Math.abs(Math.sin(ph)) * 0.9 : 0;
  const hip = { x, y: y - (7 + bob) * k };
  const shoulder = { x: hip.x + Math.sin(lean) * dir * 6 * k, y: hip.y - (6 - breathe * 0.4) * k };
  const head = { x: shoulder.x + Math.sin(lean) * dir * 3.4 * k, y: shoulder.y - 3.4 * k };
  // legs: thigh swing and knee bend through a stride (left and right half a cycle apart)
  const leg = (off: number) => {
    const p = ph + off;
    const thigh = run ? Math.sin(p) * 0.75 : off ? -0.16 : 0.16;
    const knee = run ? thigh - (0.25 + Math.max(0, -Math.cos(p)) * 1.3) : thigh - 0.05;
    // each leg hangs from its own side of the hips (off = 0: the near side)
    const at = { x: hip.x + (off ? -1 : 1) * dir * (run ? 0.6 : 1.5) * k, y: hip.y };
    const kn = seg(at, thigh, 3.7);
    return [at, kn, seg(kn, knee, 3.5)] as const;
  };
  // arms swing opposite the legs when running; hang loosely when idle; one waves when you're near
  // arms hang from the shoulder edges (from the middle they'd be hidden inside the stocky body)
  const arm = (off: number, waving: boolean) => {
    const side = off ? 1 : -1; // +1: the near side (the way they face)
    const at = { x: shoulder.x + side * dir * (run ? 1 : 3) * k, y: shoulder.y + 0.6 * k };
    if (waving) {
      // elbow out, forearm up and clear of the head, waving
      const up = seg(at, Math.PI / 2 + 0.15, 3.4);
      return [at, up, seg(up, Math.PI - 0.35 + Math.sin(t * 9) * 0.35, 3.4)] as const;
    }
    const sw = run ? -Math.sin(ph + off) * 0.9 : side * (0.22 + breathe * 0.1);
    const el = seg(at, sw, 3.4);
    return [at, el, seg(el, sw + (run ? 1.4 : side * 0.08), 3.2)] as const;
  };
  const limbs = [leg(Math.PI), arm(0, false), leg(0), arm(Math.PI, mode === 'wave')];
  const col = COLORS.survivor;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'source-over'; // solid, not additive: overlapping parts stay one colour
  ctx.shadowColor = col;
  ctx.shadowBlur = 3 * k * config.glow;
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // far-side limbs dimmer, for a bit of depth
  limbs.forEach(([a, b, c], i) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = i < 2 ? FAR_SURVIVOR : col;
    ctx.lineWidth = (i % 2 === 0 ? 3.4 : 2.7) * k;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
    if (i === 1) {
      // torso (drawn between the far and near limbs): shoulders wider than hips
      ctx.fillStyle = col;
      const ux = shoulder.x - hip.x, uy = shoulder.y - hip.y;
      const ul = Math.hypot(ux, uy) || 1;
      const nx = -uy / ul, ny = ux / ul;
      ctx.beginPath();
      ctx.moveTo(hip.x + nx * 3.2 * k, hip.y + ny * 3.2 * k);
      ctx.lineTo(shoulder.x + nx * 3.8 * k, shoulder.y + ny * 3.8 * k);
      ctx.lineTo(shoulder.x - nx * 3.8 * k, shoulder.y - ny * 3.8 * k);
      ctx.lineTo(hip.x - nx * 3.2 * k, hip.y - ny * 3.2 * k);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 1.6 * k; // round off the torso's corners
      ctx.strokeStyle = col;
      ctx.stroke();
      // head
      ctx.beginPath();
      ctx.ellipse(head.x, head.y, 2.7 * k, 2.8 * k, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  ctx.restore();
}

/** Phosphor green for the minimap's monochrome monitor, at an alpha. */
const PHOS_RGB = 'rgba(90,255,130,';
function phos(a: number): string {
  return `${PHOS_RGB}${a})`;
}

/** A five-pointed star, point up. */
export function starPath(x: number, y: number, r: number): Path2D {
  const p = new Path2D();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    if (i === 0) p.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else p.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  p.closePath();
  return p;
}

function glow(ctx: CanvasRenderingContext2D, path: Path2D, color: string | CanvasGradient, width: number, intensity = 1): void {
  if (intensity <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const passes: [number, number][] = [
    [7, 0.05],
    [4, 0.1],
    [2.2, 0.22],
    [1, 0.9],
  ];
  for (const [mul, a] of passes) {
    ctx.globalAlpha = clamp(a * intensity, 0, 1);
    ctx.lineWidth = width * mul;
    ctx.stroke(path);
  }
  ctx.globalAlpha = clamp(0.55 * intensity, 0, 1);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(0.5, width * 0.35);
  ctx.stroke(path);
  ctx.restore();
}

/**
 * Tileable nebula: several layers of soft, wrapped fractal noise tinted magenta, violet, teal
 * and a touch of amber, masked so they form wisps and patches with dark gaps. Very faint.
 */
function nebulaTexture(): HTMLCanvasElement {
  const N = 384;
  let seed = 777;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const octave = (g: number) => {
    const v = new Float32Array(g * g);
    for (let i = 0; i < v.length; i++) v[i] = rnd();
    return (x: number, y: number) => {
      const fx = (x / N) * g;
      const fy = (y / N) * g;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const at = (i: number, j: number) => v[(((j % g) + g) % g) * g + (((i % g) + g) % g)];
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      return a + (b - a) * sy;
    };
  };
  const fbm = () => {
    const os = [octave(3), octave(6), octave(12), octave(24), octave(48)];
    return (x: number, y: number) => {
      let h = 0;
      let a = 0.5;
      for (const o of os) {
        h += o(x, y) * a;
        a *= 0.5;
      }
      return h / 0.97;
    };
  };
  const layers: [ReturnType<typeof fbm>, [number, number, number], number, number][] = [
    [fbm(), [190, 40, 170], 0.5, 0.8], // magenta
    [fbm(), [80, 50, 220], 0.47, 0.9], // violet
    [fbm(), [20, 140, 170], 0.52, 0.75], // teal
    [fbm(), [230, 110, 40], 0.6, 0.5], // amber wisps
  ];
  // domain warp: bends the clouds into swirls and filaments instead of round blobs
  const warpX = fbm();
  const warpY = fbm();
  const dust = fbm(); // dark dust lanes cutting through
  const c = document.createElement('canvas');
  c.width = N;
  c.height = N;
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const wx = x + (warpX(x, y) - 0.5) * N * 0.35;
      const wy = y + (warpY(x, y) - 0.5) * N * 0.35;
      let r = 0;
      let gg = 0;
      let b = 0;
      for (const [f, col, thresh, k] of layers) {
        const v = Math.max(0, f(wx, wy) - thresh) / (1 - thresh);
        const a = Math.pow(v, 1.3) * k;
        r += col[0] * a;
        gg += col[1] * a;
        b += col[2] * a;
      }
      const lane = 1 - Math.max(0, Math.min(1, (dust(wx * 1.3, wy * 1.3) - 0.45) * 3));
      const i = (y * N + x) * 4;
      img.data[i] = Math.min(255, r * 0.42 * lane);
      img.data[i + 1] = Math.min(255, gg * 0.42 * lane);
      img.data[i + 2] = Math.min(255, b * 0.42 * lane);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * VECTOR look: a vector display can only draw lines, so while the world draws, every solid fill
 * becomes a black shape (still hiding what's behind it, like hidden-line removal) traced by a thin
 * line in its own colour. Glow fills (additive light) are left alone. Patched onto this one context
 * and removed again straight after.
 */
function vectorFills(ctx: CanvasRenderingContext2D, on: boolean): void {
  const c = ctx as CanvasRenderingContext2D;
  if (!on) {
    const own = ctx as unknown as Record<string, unknown>;
    delete own.fill;
    delete own.fillRect;
    return;
  }
  const proto = CanvasRenderingContext2D.prototype;
  const trace = (g: CanvasRenderingContext2D, draw: () => void, outline: () => void) => {
    if (g.globalCompositeOperation !== 'source-over') return draw();
    const fs = g.fillStyle;
    const ss = g.strokeStyle;
    const lw = g.lineWidth;
    g.fillStyle = '#000';
    draw();
    g.strokeStyle = typeof fs === 'string' ? fs : '#ffffff';
    g.lineWidth = 1.1;
    outline();
    g.fillStyle = fs;
    g.strokeStyle = ss;
    g.lineWidth = lw;
  };
  c.fill = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
    const path = a[0] instanceof Path2D ? a[0] : null;
    trace(
      this,
      () => (proto.fill as (...x: unknown[]) => void).apply(this, a),
      () => (path ? this.stroke(path) : this.stroke()),
    );
  } as CanvasRenderingContext2D['fill'];
  c.fillRect = function (this: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    trace(
      this,
      () => proto.fillRect.call(this, x, y, w, h),
      () => this.strokeRect(x, y, w, h),
    );
  };
}

/**
 * SUNNY DAY's dirt (built once): chunky 4x4 texels of brown and tan, mottled with value noise,
 * stepped to a few shades with an ordered dither, a scatter of pale pebbles with a dark underside.
 */
function dirtTexture(): HTMLCanvasElement {
  const N = 256; // in screen units; texels are 4x4
  const T = 4;
  const n = N / T;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  // tileable value noise on a coarse grid
  const noise = (x: number, y: number, cell: number, salt: number) => {
    const m = n / cell;
    const fx = x / cell;
    const fy = y / cell;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const v = (i: number, j: number) => hash2(((i % m) + m) % m + salt, ((j % m) + m) % m + salt * 3);
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    return (v(x0, y0) * (1 - sx) + v(x0 + 1, y0) * sx) * (1 - sy) + (v(x0, y0 + 1) * (1 - sx) + v(x0 + 1, y0 + 1) * sx) * sy;
  };
  const shades = ['#5a3a20', '#6e4828', '#835a32', '#9a6e3e', '#b4874f', '#c9a066'];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = noise(x, y, 16, 11) * 0.6 + noise(x, y, 4, 37) * 0.3 + hash2(x + 501, y + 77) * 0.1;
      const d = (BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5;
      const k = Math.max(0, Math.min(shades.length - 1, Math.round(v * (shades.length - 1) + d * 0.9)));
      g.fillStyle = shades[k];
      g.fillRect(x * T, y * T, T, T);
    }
  }
  // pebbles: a pale top texel or two over a dark one
  for (let i = 0; i < 70; i++) {
    const x = Math.floor(hash2(i, 901) * n);
    const y = Math.floor(hash2(i, 313) * n);
    const wide = hash2(i, 55) < 0.4;
    g.fillStyle = '#3e2714';
    g.fillRect(x * T, ((y + 1) % n) * T, (wide ? 2 : 1) * T, T);
    g.fillStyle = hash2(i, 7) < 0.5 ? '#d8bd8c' : '#a89a86';
    g.fillRect(x * T, y * T, (wide ? 2 : 1) * T, T);
  }
  return c;
}

/**
 * SUNNY DAY's turf texture (built once): 2x2 texels of mid greens, streaked with short vertical
 * blades of lighter and darker green, so the grass band reads as grass rather than a flat stripe.
 */
function grassTexture(): HTMLCanvasElement {
  const N = 64;
  const T = 2;
  const n = N / T;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const base = ['#3f9e25', '#45a829', '#4cb52b', '#52bd2f'];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      g.fillStyle = base[Math.floor(hash2(x + 3, y + 17) * base.length)];
      g.fillRect(x * T, y * T, T, T);
    }
  // blades: short vertical streaks, light ones and dark ones
  for (let i = 0; i < 90; i++) {
    const x = Math.floor(hash2(i, 41) * n);
    const y = Math.floor(hash2(i, 83) * n);
    const len = 2 + Math.floor(hash2(i, 29) * 3);
    g.fillStyle = hash2(i, 5) < 0.55 ? '#74d640' : '#2c7a1c';
    for (let k = 0; k < len; k++) g.fillRect(x * T, ((y + k) % n) * T, T, T);
  }
  return c;
}

/**
 * SUNNY DAY's grass tufts: little clumps of pointed blades along every fairly level stretch of
 * surface, pointing up. Built once per level; the caller clips them to the air, so only ground
 * facing the sky keeps them. Placement is seeded by position, so tufts never shimmer or move.
 */
function grassTufts(edges: [Vec, Vec][]): [Path2D, Path2D] {
  const dark = new Path2D();
  const light = new Path2D();
  for (const [a, b] of edges) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1 || Math.abs(dy) > Math.abs(dx) * 1.4) continue; // steep walls grow no grass
    for (let d = 3; d < len - 2; d += 7) {
      const t = d / len;
      const x = a.x + dx * t;
      const y = a.y + dy * t;
      const h1 = hash2(Math.round(x * 3), Math.round(y * 3));
      if (h1 < 0.35) continue; // gaps between clumps
      const blades = 2 + Math.floor(h1 * 3);
      for (let k = 0; k < blades; k++) {
        const hk = hash2(Math.round(x * 7) + k * 131, Math.round(y * 5) + k * 17);
        const bx = x + (k - (blades - 1) / 2) * 2.2 + (hk - 0.5) * 1.5;
        const by = y + dy * ((bx - x) / (dx || 1)) + 1.5; // sit on the slope, rooted a touch inside
        const h = 4.5 + hk * 5;
        const lean = (hk - 0.5) * 3;
        const p = k % 2 ? light : dark;
        p.moveTo(bx - 1.3, by);
        p.lineTo(bx + lean, by - h);
        p.lineTo(bx + 1.3, by);
        p.closePath();
      }
    }
  }
  return [dark, light];
}

/** SUNNY DAY's clouds (built once): a wide strip of fluffy, flat-shaded pixel clouds on clear sky. */
function cloudTexture(): HTMLCanvasElement {
  const W = 400;
  const H = 260;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const clouds = [
    { x: 40, y: 40, w: 70 },
    { x: 190, y: 90, w: 50 },
    { x: 300, y: 30, w: 60 },
    { x: 110, y: 180, w: 45 },
    { x: 330, y: 200, w: 40 },
  ];
  const blob = (cx: number, cy: number, r: number, col: string) => {
    g.fillStyle = col;
    for (let y = -r; y <= r; y++) {
      const half = Math.floor(Math.sqrt(r * r - y * y));
      for (const wrap of [0, -W, W]) g.fillRect(cx - half + wrap, cy + y, half * 2 + 1, 1);
    }
  };
  for (const pass of ['#cfe3f2', '#ffffff']) {
    for (const cl of clouds) {
      const lift = pass === '#ffffff' ? -2 : 0;
      const r = Math.round(cl.w * 0.22);
      blob(cl.x, cl.y + lift, r, pass);
      blob(cl.x - Math.round(cl.w * 0.3), cl.y + 3 + lift, Math.round(r * 0.7), pass);
      blob(cl.x + Math.round(cl.w * 0.32), cl.y + 2 + lift, Math.round(r * 0.8), pass);
      g.fillStyle = pass;
      for (const wrap of [0, -W, W]) g.fillRect(cl.x - Math.round(cl.w * 0.5) + wrap, cl.y + lift, cl.w, Math.round(r * 0.6));
    }
  }
  return c;
}

/** Noise tiles for the CRT grain: speckles of light and dark, mostly faint, a few brighter. */
function grainTiles(ctx: CanvasRenderingContext2D): (CanvasPattern | null)[] {
  const N = 256;
  const out: (CanvasPattern | null)[] = [];
  for (let t = 0; t < 4; t++) {
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d')!;
    const img = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) {
      const n = hash2((i % N) + t * 1013, Math.floor(i / N) + t * 7919);
      const light = n > 0.5;
      const amt = Math.abs(n - 0.5) * 2; // 0..1
      const v = light ? 200 : 0;
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = Math.round((light ? 42 : 60) * amt * amt);
    }
    g.putImageData(img, 0, 0);
    out.push(ctx.createPattern(c, 'repeat'));
  }
  return out;
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** Repeatable 0..1 noise per integer cell. */
function hash2(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * A tileable stone texture (built once): layered value noise for mottled rock, ridged noise for
 * lighter mineral veins, relief shading lit from the upper left, and fine grain/speckles.
 */
function rockTexture(retro: boolean): HTMLCanvasElement {
  const N = 512;
  let seed = 4242;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lattice = (g: number) => {
    const v = new Float32Array(g * g);
    for (let i = 0; i < v.length; i++) v[i] = rnd();
    return v;
  };
  const octave = (g: number) => {
    const v = lattice(g);
    return (x: number, y: number) => {
      const fx = (x / N) * g;
      const fy = (y / N) * g;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const at = (i: number, j: number) => v[(((j % g) + g) % g) * g + (((i % g) + g) % g)];
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      return a + (b - a) * sy;
    };
  };
  const oct = [octave(4), octave(8), octave(16), octave(32), octave(64)];
  const vein = [octave(6), octave(12), octave(24)];
  const H = new Float32Array(N * N);
  const V = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let h = 0;
      let amp = 0.5;
      for (const o of oct) {
        h += o(x, y) * amp;
        amp *= 0.5;
      }
      H[y * N + x] = h / 0.97;
      let r = 0;
      let ra = 0.6;
      for (const o of vein) {
        r += (1 - Math.abs(o(x, y) * 2 - 1)) * ra;
        ra *= 0.5;
      }
      V[y * N + x] = Math.pow(Math.min(1, r / 1.05), 9);
    }
  }
  const c = document.createElement('canvas');
  c.width = N;
  c.height = N;
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  const at = (x: number, y: number) => H[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const h = H[i];
      const relief = Math.max(0.55, Math.min(1.45, 1 + (at(x - 1, y - 1) - at(x + 1, y + 1)) * 9));
      let r = 12 + h * 30;
      let gg = 16 + h * 34;
      let b = 36 + h * 62;
      const v = V[i];
      r += v * 55;
      gg += v * 70;
      b += v * 120;
      if (!retro) {
        // the original smooth stone (the clean neon look)
        const grain = (rnd() - 0.5) * 10;
        const speck = rnd() < 0.004 ? 40 : rnd() < 0.006 ? -14 : 0;
        img.data[i * 4] = Math.max(0, Math.min(255, r * relief + grain + speck));
        img.data[i * 4 + 1] = Math.max(0, Math.min(255, gg * relief + grain + speck));
        img.data[i * 4 + 2] = Math.max(0, Math.min(255, b * relief + grain + speck * 1.3));
        img.data[i * 4 + 3] = 255;
        continue;
      }
      // 80s grain (owner, 2026-11-30): chunky 2x2 "pixels", the brightness snapped to a few steps
      // with an ordered (Bayer) dither between them, like an old home computer's screen, plus a
      // coarse grain per chunk. The colour keeps its hue; only its brightness is stepped.
      const bx = x >> 1;
      const by = y >> 1;
      const lum = Math.max(1, (r + gg + b) / 3) * relief;
      const chunkGrain = (hash2(bx, by) - 0.5) * 14;
      const dither = (BAYER4[(by & 3) * 4 + (bx & 3)] + 0.5) / 16 - 0.5;
      const STEP = 15;
      const stepped = Math.max(0, Math.round((lum + chunkGrain) / STEP + dither) * STEP);
      const speck = hash2(bx + 977, by + 331) < 0.006 ? 34 : 0;
      const k = stepped / lum;
      img.data[i * 4] = Math.max(0, Math.min(255, r * relief * k + speck));
      img.data[i * 4 + 1] = Math.max(0, Math.min(255, gg * relief * k + speck));
      img.data[i * 4 + 2] = Math.max(0, Math.min(255, b * relief * k + speck * 1.3));
      img.data[i * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Neon corner brackets framing a HUD panel. */
/** A compact, slightly translucent HUD box with a thin coloured edge. */
function hudBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(6,5,20,0.58)';
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 8);
  ctx.stroke();
  ctx.restore();
}

/** A HUD box as a little green monochrome monitor: dark phosphor glass and a softly lit green rim. Draw its contents, then crtGlass(). */
function crtBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(1,10,3,0.82)';
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = phos(0.45);
  ctx.lineWidth = 1.2;
  ctx.shadowColor = phos(0.8);
  ctx.shadowBlur = 8;
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 8);
  ctx.stroke();
  ctx.restore();
}

/** The monitor's glass over a crtBox's contents: scanlines and a vignette darkening the corners. */
function crtGlass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  roundRect(ctx, x + 1, y + 1, w - 2, h - 2, 7);
  ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let yy = y + 1; yy < y + h; yy += 3) ctx.fillRect(x, yy, w, 1);
  const vg = ctx.createRadialGradient(x + w / 2, y + h / 2, Math.min(w, h) * 0.3, x + w / 2, y + h / 2, Math.hypot(w, h) * 0.6);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vg;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function brackets(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, alpha: number): void {
  const L = 16;
  const p = new Path2D();
  p.moveTo(x, y + L);
  p.lineTo(x, y);
  p.lineTo(x + L, y);
  p.moveTo(x + w - L, y);
  p.lineTo(x + w, y);
  p.lineTo(x + w, y + L);
  p.moveTo(x + w, y + h - L);
  p.lineTo(x + w, y + h);
  p.lineTo(x + w - L, y + h);
  p.moveTo(x + L, y + h);
  p.lineTo(x, y + h);
  p.lineTo(x, y + h - L);
  glow(ctx, p, color, 1.5, alpha * config.glow);
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.25;
  ctx.beginPath();
  ctx.arc(x, y, r * 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Glowing text is cached: each (string, size, colour, scale) is drawn once with its shadow blur into a
 * small offscreen image, then just copied. Live shadow blur on text was over half the frame time on
 * machines that draw the canvas without the GPU, and the cached image looks the same.
 */
const TEXT_CACHE_MAX = 400;
const textCache = new Map<string, { img: HTMLCanvasElement; left: number; top: number; w: number }>();

/** Width of one digit slot and of other characters in the HUD font, at a size. */
function readoutMetrics(size: number): { digit: number; char: (c: string) => number } {
  const probe = readoutProbe ?? (readoutProbe = document.createElement('canvas').getContext('2d')!);
  probe.font = `bold ${size}px ${HUD_FONT}`;
  let digit = 0;
  for (let d = 0; d <= 9; d++) digit = Math.max(digit, probe.measureText(String(d)).width);
  return { digit, char: (c) => (c >= '0' && c <= '9' ? digit : probe.measureText(c).width) };
}
let readoutProbe: CanvasRenderingContext2D | null = null;

/** How wide a readout() of this string is. */
function readoutWidth(s: string, size: number): number {
  const m = readoutMetrics(size);
  let w = 0;
  for (const c of s) w += m.char(c);
  return w;
}

/** A HUD number in the tech font, digits centred in fixed slots like a digital readout (left-aligned at x). */
function readout(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, alpha = 1): void {
  const m = readoutMetrics(size);
  let cx = x;
  for (const c of s) {
    const w = m.char(c);
    text(ctx, c, cx + w / 2, y, size, color, 'center', alpha, HUD_FONT);
    cx += w;
  }
}

function glowTextImage(s: string, px: number, blur: number, color: string, family = FONT) {
  // (a font still loading would bake the fallback into the cache: key on whether it's ready)
  const ready = family === FONT || hudFontReady();
  const key = `${px}|${blur}|${color}|${family}|${ready}|${s}`;
  const hit = textCache.get(key);
  if (hit) {
    textCache.delete(key); // keep recently used entries at the end (oldest get evicted first)
    textCache.set(key, hit);
    return hit;
  }
  const font = `bold ${px}px ${family}`;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  probe.textBaseline = 'middle';
  const m = probe.measureText(s);
  const asc = Math.ceil(m.actualBoundingBoxAscent || px * 0.6);
  const desc = Math.ceil(m.actualBoundingBoxDescent || px * 0.6);
  const pad = Math.ceil(blur * 1.6) + 2;
  const img = document.createElement('canvas');
  img.width = Math.max(1, Math.ceil(m.width) + pad * 2);
  img.height = Math.max(1, asc + desc + pad * 2);
  const c = img.getContext('2d')!;
  c.font = font;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.globalCompositeOperation = 'lighter';
  c.shadowColor = color;
  c.shadowBlur = blur;
  c.fillStyle = color;
  c.fillText(s, pad, pad + asc);
  c.shadowBlur = 0;
  // a hot core: white on most text; on the green monitor boxes a faint green-white, so they read as phosphor
  const phosphor = color.startsWith(PHOS_RGB);
  c.globalAlpha = phosphor ? 0.3 : 0.6;
  c.fillStyle = phosphor ? '#d8ffe0' : '#ffffff';
  c.fillText(s, pad, pad + asc);
  const entry = { img, left: pad, top: pad + asc, w: m.width };
  textCache.set(key, entry);
  if (textCache.size > TEXT_CACHE_MAX) textCache.delete(textCache.keys().next().value!);
  return entry;
}

function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: CanvasTextAlign,
  alpha = 1,
  family = FONT,
): void {
  if (alpha <= 0) return;
  const t = ctx.getTransform();
  if (t.b === 0 && t.c === 0 && t.a > 0 && t.d > 0) {
    // axis-aligned (all HUD text): draw from the cache in device pixels
    const px = Math.round(size * t.a * 2) / 2;
    const e = glowTextImage(s, px, Math.round(size * 0.8 * 2) / 2, color, family);
    const dx = t.a * x + t.e - (align === 'center' ? e.w / 2 : align === 'right' || align === 'end' ? e.w : 0);
    const dy = t.d * y + t.f;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(e.img, Math.round(dx - e.left), Math.round(dy - e.top));
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.font = `bold ${size}px ${family}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.8;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
  ctx.shadowBlur = 0;
  ctx.globalAlpha = clamp(alpha * 0.6, 0, 1);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(s, x, y);
  ctx.restore();
}
