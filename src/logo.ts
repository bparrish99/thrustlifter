import oxaniumUrl from './assets/fonts/Oxanium-VF.ttf?url';
import { HELI } from './render';
import { BODY, MAST, ROTOR_R, ROTOR_Y, SKID, SKID_TOE, STRUTS, TAIL_ROTOR_HUB, TAIL_ROTOR_R } from './physics';
import type { Vec } from './math';

/**
 * Front-page logo: a still. The player's helicopter, drawn from the game's own shapes in the same
 * neon-outline style, flying left to right with its nose tilted slightly up, and THRUSTLIFTER
 * lined up underneath at the same tilt, in a squared military/tech face (Oxanium, bundled, OFL).
 * A little life: glints twinkle on the letters and the heli, a light sweeps across the title, and
 * the title flickers like a neon sign every few seconds.
 */
export const LOGO_FONT = 'Oxanium, "Arial Black", sans-serif';
if (typeof FontFace !== 'undefined' && typeof document !== 'undefined') {
  new FontFace('Oxanium', `url(${oxaniumUrl})`, { weight: '200 800' })
    .load()
    .then((f) => document.fonts.add(f))
    .catch(() => {});
}

const LINE = '#ffd23f';
const ROTOR = '#e8f6ff';
const TILT = -7; // degrees: nose up, title rising to the right to match

// the title, in the helicopter's units: centred under it
const WORD_X = -6; // roughly the middle of the heli (tail to nose)
const WORD_Y = 38; // baseline
const WORD_W = 150;
const WORD_SIZE = 25;

const pts = (p: Vec[]) => p.map((v) => `${v.x},${v.y}`).join(' ');
const line = ([a, b]: [Vec, Vec]) => `M${a.x},${a.y}L${b.x},${b.y}`;

/** A four-point glint at (x, y) that pops in and out once per cycle, starting `delay` seconds in. */
function sparkle(x: number, y: number, size: number, delay: number, dur: number): string {
  const r = size;
  const w = size * 0.18;
  const star = `M0,${-r} L${w},${-w} L${r},0 L${w},${w} L0,${r} L${-w},${w} L${-r},0 L${-w},${-w}Z`;
  return `<g transform="translate(${x} ${y})"><path d="${star}" fill="#fffbe8" transform="scale(0)">
    <animateTransform attributeName="transform" type="scale" values="0;0;1;0;0" keyTimes="0;0.55;0.68;0.82;1" dur="${dur}s" begin="${delay}s" repeatCount="indefinite"/>
  </path></g>`;
}

// where the glints appear: corners of the letters, the rotor tips, the fin, the nose
const SPARKLES: [number, number, number, number, number][] = [
  [-79, 21.5, 3.2, 0, 3.1],
  [-38, 21, 2.6, 0.9, 3.7],
  [-3, 38, 2.4, 2.1, 4.3],
  [27, 21, 3.4, 1.4, 3.3],
  [67, 22.5, 2.8, 2.7, 3.9],
  [ROTOR_R, ROTOR_Y, 3, 0.4, 4.1],
  [-ROTOR_R, ROTOR_Y, 2.4, 3.0, 4.7],
  [-49, -13.5, 2.2, 1.8, 3.5],
  [21, 3, 2.2, 3.4, 4.9],
];

export function logoSvg(): string {
  const hub = TAIL_ROTOR_HUB;
  const ry = 3.2; // the main rotor's disc, seen nearly edge-on (as in the game)
  return `
<svg class="menu-logo-svg" viewBox="-92 -34 172 86" role="img" aria-label="THRUSTLIFTER">
  <defs>
    <filter id="lg-glow" x="-20%" y="-60%" width="140%" height="220%">
      <feGaussianBlur in="SourceGraphic" stdDeviation="1.6" result="b1"/>
      <feGaussianBlur in="SourceGraphic" stdDeviation="0.5" result="b2"/>
      <feMerge><feMergeNode in="b1"/><feMergeNode in="b2"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="lg-word" x="-10%" y="-60%" width="120%" height="220%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="3.2" result="far"/>
      <feFlood flood-color="#ff3df2" flood-opacity="0.45"/><feComposite in2="far" operator="in" result="pink"/>
      <feGaussianBlur in="SourceGraphic" stdDeviation="1.1" result="near"/>
      <feMerge><feMergeNode in="pink"/><feMergeNode in="near"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <linearGradient id="lg-body" x1="0" y1="-12" x2="0" y2="12" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="rgba(60,44,8,0.95)"/><stop offset="1" stop-color="rgba(14,10,2,0.95)"/>
    </linearGradient>
    <radialGradient id="lg-glass" cx="13" cy="-1" r="12" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="rgba(127,252,255,0.45)"/><stop offset="1" stop-color="rgba(40,120,200,0.12)"/>
    </radialGradient>
    <linearGradient id="lg-sweep" x1="-20" y1="0" x2="0" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      <animateTransform attributeName="gradientTransform" type="translate" values="-100 0; 90 0; 90 0" keyTimes="0; 0.28; 1" dur="4.5s" begin="0.6s" repeatCount="indefinite"/>
    </linearGradient>
    <linearGradient id="lg-landing" x1="${HELI.nav.x}" y1="${HELI.nav.y}" x2="41" y2="21" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff8dc" stop-opacity="0.35"/><stop offset="1" stop-color="#fff8dc" stop-opacity="0"/>
    </linearGradient>
    <filter id="lg-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.2"/></filter>
  </defs>

  <g transform="rotate(${TILT})">
    <!-- tail -->
    <g filter="url(#lg-glow)" stroke="${LINE}" stroke-width="0.9" stroke-linejoin="round" stroke-linecap="round">
      <polygon points="${pts(HELI.boom)}" fill="rgba(26,18,4,0.95)"/>
      <polygon points="${pts(HELI.fin)}" fill="rgba(26,18,4,0.95)"/>
      <path d="${line(HELI.ventral)}${line(HELI.stab)}" fill="none"/>
    </g>
    <g filter="url(#lg-glow)" stroke="${ROTOR}" stroke-linecap="round">
      <circle cx="${hub.x}" cy="${hub.y}" r="${TAIL_ROTOR_R}" fill="none" stroke-width="0.4" opacity="0.35"/>
      <path d="M${hub.x - TAIL_ROTOR_R * 0.7},${hub.y - TAIL_ROTOR_R * 0.7}L${hub.x + TAIL_ROTOR_R * 0.7},${hub.y + TAIL_ROTOR_R * 0.7}" stroke-width="0.9"/>
    </g>

    <!-- fuselage, mast, gear -->
    <g filter="url(#lg-glow)" stroke="${LINE}" stroke-linejoin="round" stroke-linecap="round">
      <polygon points="${pts(HELI.hump)}" fill="url(#lg-body)" stroke-width="1.1"/>
      <polygon points="${pts(BODY)}" fill="url(#lg-body)" stroke-width="1.1"/>
      <path d="${line(MAST)}" stroke-width="1.2" fill="none"/>
      <path d="${line(HELI.door)}${line(HELI.exhaust)}" stroke-width="0.5" opacity="0.5" fill="none"/>
      <polygon points="${pts(HELI.window)}" stroke-width="0.5" opacity="0.5" fill="none"/>
      <path d="${STRUTS.map(line).join('')}${line(SKID)}${line(SKID_TOE)}" stroke-width="0.9" fill="none"/>
    </g>
    <polygon points="${pts(HELI.canopy)}" fill="url(#lg-glass)" stroke="#7ffcff" stroke-width="0.7" stroke-linejoin="round" filter="url(#lg-glow)"/>

    <!-- lights, as in the game: red anti-collision beacon on the fin (blinks), white strobe under the
         belly (double flash), steady green nav light at the nose, and a landing light beaming ahead -->
    <polygon points="${HELI.nav.x + 1},${HELI.nav.y} 44,17 37,24" fill="url(#lg-landing)" filter="url(#lg-soft)"/>
    <g filter="url(#lg-glow)">
      <circle cx="${HELI.beacon.x}" cy="${HELI.beacon.y}" r="1.5" fill="#ff3030" opacity="0">
        <animate attributeName="opacity" values="1;0" keyTimes="0;0.18" calcMode="discrete" dur="0.91s" repeatCount="indefinite"/>
      </circle>
      <circle cx="${HELI.strobe.x}" cy="${HELI.strobe.y}" r="1.7" fill="#ffffff" opacity="0">
        <animate attributeName="opacity" values="1;0;1;0" keyTimes="0;0.036;0.093;0.129" calcMode="discrete" dur="1.4s" repeatCount="indefinite"/>
      </circle>
      <circle cx="${HELI.nav.x}" cy="${HELI.nav.y}" r="1.1" fill="#3dff8a"/>
    </g>

    <!-- main rotor: the faint disc and the blade, edge-on -->
    <g filter="url(#lg-glow)" stroke="${ROTOR}" stroke-linecap="round" fill="none">
      <ellipse cx="0" cy="${ROTOR_Y}" rx="${ROTOR_R}" ry="${ry}" stroke-width="0.5" opacity="0.3"/>
      <path d="M${-ROTOR_R},${ROTOR_Y}L${ROTOR_R},${ROTOR_Y}" stroke-width="1.1"/>
    </g>

    <!-- the title, underneath, at the same tilt: a neon sign that flickers now and then, with a
         light sweeping across it -->
    <g font-family='${LOGO_FONT}' font-weight="800" font-size="${WORD_SIZE}" text-anchor="middle">
      <text x="${WORD_X}" y="${WORD_Y}" textLength="${WORD_W}" lengthAdjust="spacingAndGlyphs" fill="${LINE}" filter="url(#lg-word)">THRUSTLIFTER<animate attributeName="opacity" values="1;1;0.35;1;0.6;1;1" keyTimes="0;0.9;0.915;0.93;0.945;0.96;1" dur="9s" repeatCount="indefinite"/></text>
      <text x="${WORD_X}" y="${WORD_Y}" textLength="${WORD_W}" lengthAdjust="spacingAndGlyphs" fill="url(#lg-sweep)" opacity="0.7">THRUSTLIFTER</text>
    </g>

    <!-- glints popping on the letters and the heli -->
    <g filter="url(#lg-glow)">${SPARKLES.map(([x, y, r, d, t]) => sparkle(x, y, r, d, t)).join('')}</g>
  </g>
</svg>`;
}
