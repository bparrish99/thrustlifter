import { ACTIONS, bindKey, bindings, bindPad, keyName, padName, resetBindings, saveBindings, type Action } from './bindings';
import { firstGamepad } from './input';
import { logoSvg } from './logo';
import { countStars, loadProgress, resetProgress, starsFor, totalStars, type Stars } from './progress';

/*
 * Front page (PLAY, starting level, CONTROLS) and the Controls screen, as an HTML overlay over the game canvas
 * (the first level idles behind it). The Controls screen lists every action with two keyboard
 * slots and a gamepad slot: click a slot, then press the key or gamepad button you want.
 * Mouse, keyboard (arrows/Enter) and gamepad (d-pad/A, B for back) all work in the menus.
 * The star total on the front page opens the Stars screen: each level's stars, and a reset.
 */

type Screen = 'title' | 'controls' | 'stars' | null;

/** What each star is for, in order (see progress.ts). */
const STAR_NAMES = ['NO DEATHS', 'BEAT THE CLOCK', 'ALL RESCUED'];

export class Menu {
  screen: Screen = 'title';
  /** Set by main.ts: start the game at this level (0-based). */
  onPlay: ((level: number) => void) | null = null;
  /** The starting level picked on the front page (0-based). */
  level = 0;
  /** Set by main.ts: the Controls screen is listening for a key (the game should ignore keys). */
  onListening: ((on: boolean) => void) | null = null;

  private root: HTMLDivElement;
  private listen: { action: Action; slot: 0 | 1 | 'pad' } | null = null;
  private padBaseline: boolean[] = [];
  private prevPad: boolean[] = [];
  private prevAxis = { x: 0, y: 0 };
  private note = '';
  private focus = 0;
  /** The Stars screen's reset button has been pressed once and is asking to be pressed again. */
  private confirmReset = false;

  constructor(
    private levelNames: string[],
    private levelFiles: string[],
  ) {
    this.root = document.createElement('div');
    this.root.className = 'menu';
    document.body.append(this.root);
    injectStyles();
    addEventListener('keydown', (e) => this.onKey(e), true);
    this.show('title');
  }

  get open(): boolean {
    return this.screen !== null;
  }

  show(s: Screen): void {
    this.screen = s;
    this.listen = null;
    this.note = '';
    this.focus = 0;
    this.confirmReset = false;
    this.onListening?.(false);
    const pad = firstGamepad();
    this.prevPad = pad ? pad.buttons.map((b) => b.pressed) : [];
    this.build();
  }

  hide(): void {
    this.show(null);
  }

  /** Called every frame while open: gamepad navigation and gamepad rebinding. */
  frame(): void {
    if (!this.open) return;
    const pad = firstGamepad();
    if (!pad) return;
    const now = pad.buttons.map((b) => b.pressed);
    const edge = (i: number) => !!now[i] && !this.prevPad[i];
    if (this.listen) {
      // rebinding: the first button that wasn't already held when we started listening
      const i = now.findIndex((p, k) => p && !this.padBaseline[k]);
      if (i >= 0 && this.listen.slot === 'pad') this.assignPad(this.listen.action, i);
      this.padBaseline = this.padBaseline.map((b, k) => b && !!now[k]);
    } else {
      // navigate: d-pad or stick up/down, A to choose, B to go back
      const ay = pad.axes[1] ?? 0;
      const up = edge(12) || (ay < -0.6 && this.prevAxis.y >= -0.6);
      const down = edge(13) || (ay > 0.6 && this.prevAxis.y <= 0.6);
      const ax = pad.axes[0] ?? 0;
      const left = edge(14) || (ax < -0.6 && this.prevAxis.x >= -0.6);
      const right = edge(15) || (ax > 0.6 && this.prevAxis.x <= 0.6);
      if (up) this.move(-1);
      if (down) this.move(1);
      if (left) this.side(-1);
      if (right) this.side(1);
      if (edge(0) || (this.screen === 'title' && edge(9))) this.activate();
      if (edge(1) && (this.screen === 'controls' || this.screen === 'stars')) this.show('title');
      this.prevAxis = { x: pad.axes[0] ?? 0, y: ay };
    }
    this.prevPad = now;
  }

  // ------------------------------------------------------------------ keyboard

  private onKey(e: KeyboardEvent): void {
    if (!this.open) return;
    if (this.listen) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (this.listen.slot === 'pad') {
        if (e.code === 'Escape') this.stopListening('');
        return;
      }
      if (e.code === 'Escape') return this.stopListening('');
      this.assignKey(this.listen.action, this.listen.slot, e.code);
      return;
    }
    // menu navigation (the game doesn't see these keys while a menu is open)
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Space', 'Escape', 'Tab'].includes(e.code)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    if (e.code === 'ArrowUp' || (e.code === 'Tab' && e.shiftKey)) this.move(-1);
    else if (e.code === 'ArrowDown' || e.code === 'Tab') this.move(1);
    else if (e.code === 'ArrowLeft') this.side(-1);
    else if (e.code === 'ArrowRight') this.side(1);
    else if (e.code === 'Enter' || e.code === 'Space') this.activate();
    else if (e.code === 'Escape' && (this.screen === 'controls' || this.screen === 'stars')) this.show('title');
  }

  private focusables(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('[data-nav]')];
  }

  private move(d: number): void {
    const els = this.focusables();
    if (!els.length) return;
    this.focus = (this.focus + d + els.length) % els.length;
    this.paintFocus();
  }

  /** Left/right: change the starting level when the level picker is focused. */
  private side(d: number): void {
    if (this.screen !== 'title' || !this.focusables()[this.focus]?.classList.contains('menu-level')) return;
    this.pickLevel(d);
  }

  private pickLevel(d: number): void {
    const n = this.levelNames.length;
    this.level = (this.level + d + n) % n;
    this.build();
  }

  private activate(): void {
    this.focusables()[this.focus]?.click();
  }

  private paintFocus(): void {
    this.focusables().forEach((el, i) => el.classList.toggle('focus', i === this.focus));
    this.focusables()[this.focus]?.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------------------ rebinding

  private startListening(action: Action, slot: 0 | 1 | 'pad'): void {
    this.listen = { action, slot };
    this.note = slot === 'pad' ? 'Press a gamepad button… (Esc to cancel)' : 'Press a key… (Esc to cancel)';
    const pad = firstGamepad();
    this.padBaseline = pad ? pad.buttons.map((b) => b.pressed) : [];
    this.onListening?.(true);
    this.build();
  }

  private stopListening(note: string): void {
    this.listen = null;
    this.note = note;
    this.onListening?.(false);
    // the button that was just pressed shouldn't also act on the menu
    const pad = firstGamepad();
    this.prevPad = pad ? pad.buttons.map((b) => b.pressed) : [];
    this.build();
  }

  private assignKey(action: Action, slot: 0 | 1, code: string): void {
    const from = bindKey(bindings, action, slot, code);
    saveBindings();
    this.stopListening(from ? `${keyName(code)} moved here from “${label(from)}”.` : '');
  }

  private assignPad(action: Action, button: number): void {
    const from = bindPad(bindings, action, button);
    saveBindings();
    this.stopListening(from ? `${padName(button)} moved here from “${label(from)}”.` : '');
  }

  // ------------------------------------------------------------------ screens

  private build(): void {
    this.root.style.display = this.screen ? '' : 'none';
    if (!this.screen) return this.root.replaceChildren();
    const keepFocus = this.focus;
    if (this.screen === 'title') this.buildTitle();
    else if (this.screen === 'stars') this.buildStars();
    else this.buildControls();
    this.focus = Math.min(keepFocus, Math.max(0, this.focusables().length - 1));
    this.paintFocus();
  }

  private buildTitle(): void {
    const play = button('PLAY', 'big play', () => {
      this.hide();
      this.onPlay?.(this.level);
    });
    // starting level: ◀ LEVEL 2 · NAME ▶ (click the arrows, or left/right when it's focused)
    const prev = el('span', { class: 'menu-arrow' }, '◀');
    const next = el('span', { class: 'menu-arrow' }, '▶');
    prev.onclick = (e) => {
      e.stopPropagation();
      this.pickLevel(-1);
    };
    next.onclick = (e) => {
      e.stopPropagation();
      this.pickLevel(1);
    };
    // two lines: "LEVEL 2 of 9" over the name, in a box as wide as the longest name, so the
    // arrows never move as you step through the levels
    const n = this.levelNames.length;
    const progress = loadProgress();
    const widest = Math.max(...this.levelNames.map((s) => s.length), 10);
    const title = el('span', { class: 'menu-level-title' }, this.levelNames[this.level] ?? '');
    title.style.width = `calc(${widest}ch + ${widest * 2}px)`; // ch of its own font, plus the letter spacing
    const picker = el(
      'button',
      { class: 'menu-level', 'data-nav': '' },
      prev,
      el(
        'span',
        { class: 'menu-level-name' },
        el('span', { class: 'menu-level-num' }, `LEVEL ${this.level + 1} of ${n}`),
        title,
        starRow(starsFor(progress, this.levelFiles[this.level] ?? ''), 'menu-level-stars'),
      ),
      next,
    );
    picker.onclick = () => this.pickLevel(1);
    const controls = button('CONTROLS', 'big', () => this.show('controls'));
    // star total: opens the Stars screen
    const starsBtn = button('', 'big menu-stars-btn', () => this.show('stars'));
    starsBtn.append(starSvg(true, 26), el('span', {}, `${totalStars(progress, this.levelFiles)} / ${n * 3}`));
    const logo = el('h1', { class: 'menu-logo' });
    logo.innerHTML = logoSvg();
    this.root.replaceChildren(
      el(
        'div',
        { class: 'menu-title-screen' },
        logo,
        el('div', { class: 'menu-buttons' }, play, el('div', { class: 'menu-level-wrap' }, el('div', { class: 'menu-level-cap' }, 'CHOOSE YOUR STARTING LEVEL'), picker), starsBtn, controls),
        el('div', { class: 'menu-scrawl' }, 'Better with a keyboard!'),
      ),
    );
  }

  /** Each played level's stars, the total, and a reset (press twice). */
  private buildStars(): void {
    const progress = loadProgress();
    const rows = this.levelFiles.map((f, i) => {
      const st = starsFor(progress, f);
      return el(
        'div',
        { class: `menu-star-row${countStars(st) === 3 ? ' full' : ''}` },
        el('div', { class: 'menu-star-num' }, String(i + 1)),
        el('div', { class: 'menu-star-name' }, this.levelNames[i] ?? f),
        ...st.map((on, k) => {
          const c = el('div', { class: 'menu-star-cell' }, starSvg(on, 22));
          c.title = STAR_NAMES[k];
          return c;
        }),
      );
    });
    const total = totalStars(progress, this.levelFiles);
    const reset = button(this.confirmReset ? 'REALLY ERASE ALL STARS?' : 'RESET PROGRESS', this.confirmReset ? 'danger' : '', () => {
      if (!this.confirmReset) {
        this.confirmReset = true;
        this.note = 'Press again to erase every star. This can’t be undone.';
      } else {
        resetProgress();
        this.confirmReset = false;
        this.note = 'Progress reset.';
      }
      this.build();
    });
    const totalEl = el('div', { class: 'menu-star-total' }, starSvg(true, 30), el('span', {}, `${total} / ${this.levelFiles.length * 3}`));
    this.root.replaceChildren(
      el(
        'div',
        { class: 'menu-panel menu-stars' },
        el('h2', {}, 'STARS'),
        totalEl,
        el(
          'div',
          { class: 'menu-star-row menu-head' },
          el('div', {}, ''),
          el('div', {}, ''),
          ...STAR_NAMES.map((s) => el('div', {}, s)),
        ),
        ...rows,
        el('div', { class: 'menu-status' }, this.note),
        el('div', { class: 'menu-buttons row' }, reset, button('BACK', '', () => this.show('title'))),
      ),
    );
  }

  private buildControls(): void {
    const rows = ACTIONS.map((a) => {
      const b = bindings[a.id];
      const slot = (s: 0 | 1 | 'pad') => {
        const listening = this.listen?.action === a.id && this.listen.slot === s;
        const text = listening ? '…' : s === 'pad' ? padName(b.pad) || '—' : keyName(b.keys[s]) || '—';
        const btn = button(text, `slot${listening ? ' listening' : ''}${s === 'pad' ? ' pad' : ''}`, () => this.startListening(a.id, s));
        btn.title = s === 'pad' ? 'Click, then press a gamepad button' : 'Click, then press a key';
        return btn;
      };
      return el(
        'div',
        { class: 'menu-row' },
        el('div', { class: 'menu-action' }, a.label, a.note ? el('div', { class: 'menu-note' }, a.note) : ''),
        slot(0),
        slot(1),
        slot('pad'),
      );
    });
    this.root.replaceChildren(
      el(
        'div',
        { class: 'menu-panel' },
        el('h2', {}, 'CONTROLS'),
        el('div', { class: 'menu-row menu-head' }, el('div', {}, ''), el('div', {}, 'KEY'), el('div', {}, 'ALT KEY'), el('div', {}, 'GAMEPAD')),
        ...rows,
        el('div', { class: 'menu-note menu-fixed' }, 'F toggles fullscreen and C switches the look (green monitor, amber monitor, colour CRT, vector, sunny day, clean neon), unless you bind F or C to something above. Gamepad: the left stick always tilts, and pushing it down dives. Triggers work as analog thrust and dive.'),
        el('div', { class: 'menu-status' }, this.note),
        el(
          'div',
          { class: 'menu-buttons row' },
          button('RESET TO DEFAULTS', '', () => {
            resetBindings();
            this.note = 'Controls reset to the defaults.';
            this.build();
          }),
          button('BACK', '', () => this.show('title')),
        ),
      ),
    );
  }
}

/** A star as inline SVG: gold when earned, a dim outline when not. */
function starSvg(on: boolean, size: number): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-12 -12 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('class', `menu-star${on ? ' on' : ''}`);
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 4.6 : 10.5;
    pts.push(`${(Math.cos(a) * r).toFixed(2)},${(Math.sin(a) * r).toFixed(2)}`);
  }
  const poly = document.createElementNS(ns, 'polygon');
  poly.setAttribute('points', pts.join(' '));
  svg.append(poly);
  return svg;
}

function starRow(st: Stars, cls: string): HTMLElement {
  return el('span', { class: cls }, ...st.map((on) => starSvg(on, 16)));
}

function label(a: Action): string {
  return ACTIONS.find((x) => x.id === a)!.label;
}

function button(text: string, cls: string, fn: () => void): HTMLElement {
  const b = el('button', { class: cls, 'data-nav': '' }, text);
  b.onclick = (e) => {
    e.preventDefault();
    fn();
  };
  return b;
}

function el(tag: string, attrs: Record<string, string>, ...kids: (string | Node)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

function injectStyles(): void {
  if (document.getElementById('menu-styles')) return;
  const s = document.createElement('style');
  s.id = 'menu-styles';
  s.textContent = `
  .menu { position: fixed; inset: 0; z-index: 20; display: flex; align-items: center; justify-content: center;
    background: radial-gradient(ellipse at center, rgba(4,3,12,0.35), rgba(4,3,12,0.82));
    font: 16px ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #cfe9ff; }
  .menu button { font: inherit; color: inherit; cursor: pointer; background: rgba(8,6,24,0.7);
    border: 1px solid rgba(90,252,255,0.35); border-radius: 6px; padding: 8px 14px; letter-spacing: 1px; }
  .menu button:hover, .menu button.focus { background: rgba(90,252,255,0.16); border-color: #5afcff; color: #fff;
    box-shadow: 0 0 14px rgba(90,252,255,0.35); outline: none; }
  .menu-title-screen { text-align: center; }
  .menu-logo { margin: 0 0 28px; line-height: 0; }
  .menu-logo-svg { width: min(860px, 92vw, 80vh); height: auto; overflow: visible; }
  .menu-buttons { display: flex; flex-direction: column; gap: 14px; align-items: center; }
  .menu-title-screen .menu-buttons { width: max-content; margin: 0 auto; align-items: stretch; } /* PLAY, picker, CONTROLS share one width */
  .menu-buttons.row { flex-direction: row; justify-content: center; margin-top: 14px; }
  .menu button.big { min-width: 280px; font-size: 26px; font-weight: bold; padding: 12px 24px; letter-spacing: 4px; }
  .menu button.menu-level { min-width: 280px; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 8px; color: #9fe8ff; padding: 8px 10px; }
  .menu-arrow { color: #ffd23f; font-size: 22px; padding: 0 8px; flex: none; text-shadow: 0 0 10px rgba(255,210,63,0.6); }
  .menu-arrow:first-child { animation: menu-nudge-l 1.6s ease-in-out infinite; }
  .menu-arrow:last-child { animation: menu-nudge-r 1.6s ease-in-out infinite; }
  .menu-arrow:hover { color: #fff; }
  @keyframes menu-nudge-l { 0%, 70%, 100% { transform: none; } 85% { transform: translateX(-4px); } }
  @keyframes menu-nudge-r { 0%, 70%, 100% { transform: none; } 85% { transform: translateX(4px); } }
  /* ---- title-screen hardware: the buttons are cockpit panel plates (gunmetal, four corner screws, a
     status lamp that lights when selected); PLAY sits in a hazard-striped guard like an ignition
     switch; the level picker is an instrument readout */
  .menu-title-screen button.big, .menu-title-screen button.menu-level {
    position: relative; border-radius: 3px; border: 1px solid #05060a; color: #e9dfc6;
    background:
      radial-gradient(circle at 9px 9px, #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      radial-gradient(circle at calc(100% - 9px) 9px, #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      radial-gradient(circle at 9px calc(100% - 9px), #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      radial-gradient(circle at calc(100% - 9px) calc(100% - 9px), #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      repeating-linear-gradient(90deg, rgba(255,255,255,0.018) 0 1px, rgba(0,0,0,0.03) 1px 3px),
      linear-gradient(180deg, #353a43 0%, #22262d 48%, #181b21 100%);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.14), inset 0 -2px 0 rgba(0,0,0,0.55), inset 0 0 0 1px rgba(255,255,255,0.03),
      0 3px 0 #06070a, 0 6px 14px rgba(0,0,0,0.65);
    text-shadow: 0 -1px 0 rgba(0,0,0,0.8);
    transition: transform 60ms, box-shadow 60ms, color 120ms;
  }
  .menu-title-screen button.big { padding-left: 44px; padding-right: 44px; }
  /* status lamp */
  .menu-title-screen button.big::before {
    content: ''; position: absolute; left: 22px; top: 50%; width: 8px; height: 8px; margin-top: -4px; border-radius: 50%;
    background: radial-gradient(circle at 35% 35%, #6b3a20, #2a1208); box-shadow: inset 0 0 0 1px #000, 0 0 0 2px #14161a;
  }
  .menu-title-screen button.big:hover, .menu-title-screen button.big.focus,
  .menu-title-screen button.menu-level:hover, .menu-title-screen button.menu-level.focus {
    color: #fff3c4; border-color: #05060a;
    background:
      radial-gradient(circle at 9px 9px, #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      radial-gradient(circle at calc(100% - 9px) 9px, #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      radial-gradient(circle at 9px calc(100% - 9px), #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      radial-gradient(circle at calc(100% - 9px) calc(100% - 9px), #8a919c 0 1.6px, #2a2e35 2.2px, transparent 3px),
      repeating-linear-gradient(90deg, rgba(255,255,255,0.018) 0 1px, rgba(0,0,0,0.03) 1px 3px),
      linear-gradient(180deg, #3d434d 0%, #282c34 48%, #1c1f26 100%);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.18), inset 0 -2px 0 rgba(0,0,0,0.55), inset 0 0 0 1px rgba(255,210,63,0.18),
      0 3px 0 #06070a, 0 6px 14px rgba(0,0,0,0.65), 0 0 18px rgba(255,210,63,0.12);
    text-shadow: 0 -1px 0 rgba(0,0,0,0.8), 0 0 10px rgba(255,210,63,0.45);
  }
  .menu-title-screen button.big:hover::before, .menu-title-screen button.big.focus::before {
    background: radial-gradient(circle at 35% 35%, #fff6c0, #ffb020 55%, #c06000);
    box-shadow: inset 0 0 0 1px #000, 0 0 0 2px #14161a, 0 0 10px 2px rgba(255,176,32,0.75);
  }
  .menu-title-screen button.big:active, .menu-title-screen button.menu-level:active {
    transform: translateY(2px);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), inset 0 -1px 0 rgba(0,0,0,0.55), 0 1px 0 #06070a, 0 2px 6px rgba(0,0,0,0.6);
  }
  /* PLAY: hazard-striped guard round the plate */
  .menu-title-screen button.play { margin: 8px 0 6px; }
  .menu-title-screen button.play::after {
    content: ''; position: absolute; inset: -8px; z-index: -1; border-radius: 5px;
    background: repeating-linear-gradient(-45deg, #e8b52a 0 9px, #15130c 9px 18px);
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.7), inset 0 2px 3px rgba(255,255,255,0.15), 0 4px 12px rgba(0,0,0,0.7);
    filter: saturate(0.85) brightness(0.9);
  }
  /* level picker: an instrument readout set into the plate */
  .menu-title-screen button.menu-level { padding: 8px 14px; }
  .menu-title-screen .menu-level-name { padding: 5px 4px; border-radius: 2px;
    background: repeating-linear-gradient(0deg, rgba(0,0,0,0.28) 0 1px, transparent 1px 3px), radial-gradient(ellipse at 50% 40%, #0d2a2e, #051214);
    box-shadow: inset 0 2px 4px rgba(0,0,0,0.9), inset 0 0 0 1px rgba(0,0,0,0.8), 0 1px 0 rgba(255,255,255,0.08); }
  .menu-title-screen .menu-level-num { color: rgba(127,252,255,0.6); text-shadow: 0 0 6px rgba(127,252,255,0.35); }
  .menu-title-screen .menu-level-title { color: #9ffcff; text-shadow: 0 0 8px rgba(127,252,255,0.55); }
  .menu-title-screen .menu-level-cap { font-size: 13px; color: #9dff9d; text-shadow: 0 0 8px rgba(157,255,157,0.45); }
  .menu-level-name { flex: 1; text-align: center; align-items: center; display: flex; flex-direction: column; gap: 3px; }
  .menu-level-num { font-size: 12px; letter-spacing: 3px; color: rgba(159,232,255,0.7); }
  .menu-level-title { font-size: 18px; font-weight: bold; letter-spacing: 2px; white-space: nowrap; }
  .menu-level-wrap { display: flex; flex-direction: column; align-items: stretch; gap: 6px; }
  .menu-level-cap { font-size: 11px; letter-spacing: 3px; color: rgba(207,233,255,0.55); }
  /* the owner's hand-written aside under the buttons (Rock Salt, loaded by render.ts) */
  .menu-scrawl { margin-top: 36px; transform: rotate(-4deg); white-space: nowrap;
    font: clamp(14px, 1.8vw, 20px) "Rock Salt", cursive; color: #fff4dc;
    text-shadow: 0 0 8px rgba(255,61,242,0.7), 0 0 2px rgba(255,240,210,0.6); }
  .menu-panel { background: rgba(6,5,20,0.88); border: 1px solid rgba(90,252,255,0.3); border-radius: 10px;
    padding: 22px 26px; max-height: 92vh; overflow-y: auto; box-shadow: 0 0 30px rgba(90,252,255,0.12); }
  .menu-panel h2 { margin: 0 0 14px; text-align: center; color: #ffd23f; letter-spacing: 5px; text-shadow: 0 0 12px rgba(255,210,63,0.6); }
  .menu-row { display: grid; grid-template-columns: 260px 110px 110px 120px; gap: 8px; align-items: center; margin: 6px 0; }
  .menu-head { color: rgba(207,233,255,0.55); font-size: 12px; letter-spacing: 2px; margin-bottom: 2px; }
  .menu-head > div { text-align: center; } .menu-head > div:first-child { text-align: left; }
  .menu-action { font-weight: bold; }
  .menu-note { font-weight: normal; font-size: 12px; color: rgba(207,233,255,0.55); margin-top: 2px; }
  .menu-fixed { margin-top: 12px; text-align: center; }
  .menu button.slot { padding: 6px 4px; color: #7dffb0; }
  .menu button.slot.pad { color: #ffd23f; }
  .menu button.slot.listening { background: rgba(255,210,63,0.25); border-color: #ffd23f; color: #fff; animation: menu-blink 0.6s infinite alternate; }
  @keyframes menu-blink { from { opacity: 1; } to { opacity: 0.45; } }
  /* stars: gold when earned, dim outlines when not */
  .menu-star { flex: none; overflow: visible; }
  .menu-star polygon { fill: rgba(8,6,24,0.6); stroke: rgba(207,233,255,0.35); stroke-width: 1.4; stroke-linejoin: round; }
  .menu-star.on polygon { fill: #ffd23f; stroke: #fff0a0; filter: drop-shadow(0 0 3px rgba(255,190,40,0.8)); }
  .menu-level-stars { display: flex; gap: 4px; justify-content: center; margin-top: 2px; }
  .menu-title-screen button.menu-stars-btn { display: flex; align-items: center; justify-content: center; gap: 12px; color: #ffe27a; }
  .menu-stars { min-width: 640px; }
  .menu-star-total { display: flex; align-items: center; justify-content: center; gap: 10px; font-size: 28px; font-weight: bold;
    letter-spacing: 3px; color: #ffe27a; text-shadow: 0 0 10px rgba(255,210,63,0.5); margin: -4px 0 16px; }
  .menu-star-row { display: grid; grid-template-columns: 34px 1fr 110px 130px 120px; gap: 8px; align-items: center; margin: 4px 0; }
  .menu-star-row.menu-head { font-size: 11px; }
  .menu-star-num { color: rgba(207,233,255,0.55); text-align: right; }
  .menu-star-name { font-weight: bold; letter-spacing: 1px; white-space: nowrap; }
  .menu-star-row.full .menu-star-name { color: #ffe27a; }
  .menu-star-cell { display: flex; justify-content: center; }
  .menu button.danger { border-color: #ff6a6a; color: #ffb0b0; background: rgba(80,10,20,0.6); }
  .menu-status { min-height: 20px; margin-top: 10px; text-align: center; color: #ffcf66; }
  `;
  document.head.append(s);
}
