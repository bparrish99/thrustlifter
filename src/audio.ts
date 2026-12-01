import { config } from './config';
import type { Game, GameEvent } from './game';
import type { Vec } from './math';

/*
 * Procedural helicopter sound (Web Audio, no sample files).
 *
 *   rotor:   looped noise -> low-pass -> "chop" gain  ┐
 *   body:    low sine thump              -> chop gain  ├-> rotor bus ┐
 *   rumble:  deep noise + sub sine, NOT pulsed (steady bed)         ├-> master -> low-pass (tames treble)
 *   whine:   faint turbine tone (band-passed)                       ┘
 *
 * The chop gain is pulsed by an LFO whose waveform is a sharp-attack/decay
 * "thwup" shape, at the blade-pass rate. Rate, loudness and brightness all
 * follow the rotor spin, so it idles slowly on the pad and roars at full throttle.
 *
 * Browsers only allow audio after a user gesture, so the context is created
 * on the first key press or click.
 */

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private rotorBus!: GainNode;
  private chopLfo!: OscillatorNode;
  private chopDepth!: GainNode;
  private chopGain!: GainNode;
  private noiseFilter!: BiquadFilterNode;
  private body!: OscillatorNode;
  private whine!: OscillatorNode;
  private whineGain!: GainNode;
  private rumbleGain!: GainNode;
  private rumbleFilter!: BiquadFilterNode;
  private beamGain!: GainNode;
  private beamOsc!: OscillatorNode;
  private beamOsc2!: OscillatorNode;
  private beamAir!: BiquadFilterNode;
  private shieldGain!: GainNode;
  private enemyRotor!: GainNode;
  private nextBlip = 0;
  private nextLowFuel = 0;
  private beamTime = 0; // seconds the beam has been on (drives the rising pitch)
  private lastT = 0;
  private sfx!: GainNode; // effects volume (end of chain)
  private sfxIn!: GainNode; // effects voices connect here
  /** Effects voices that want crunch connect here: soft-clipped (overtones a laptop speaker can play), then into sfxIn. */
  private gritIn!: GainNode;
  private noise!: AudioBuffer;
  private brown!: AudioBuffer;
  muted = false;

  constructor(target: Window) {
    const start = () => {
      this.ensure();
      void this.ctx?.resume();
    };
    target.addEventListener('keydown', start);
    target.addEventListener('pointerdown', start);
  }

  toggleMute(): void {
    this.muted = !this.muted;
  }

  private ensure(): void {
    if (this.ctx) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    // one-shot effects get their own bus: they must keep playing while the rotor bus is
    // silenced (e.g. your own crash explosion)
    //   voices -> sfxIn -> dry ------------------┐
    //                   -> reverb send -> convolver -> wet ┴-> compressor -> tone -> sfx (volume) -> out
    // The reverb gives every effect space and a tail; the compressor adds weight and stops clipping.
    this.noise = noiseBuffer(ctx, 2);
    this.brown = brownNoiseBuffer(ctx, 3);
    this.sfxIn = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    const verb = ctx.createConvolver();
    verb.buffer = reverbImpulse(ctx, 3.2);
    const send = ctx.createGain();
    send.gain.value = 0.35;
    const wet = ctx.createGain();
    wet.gain.value = 0.4;
    this.sfxIn.connect(comp);
    this.sfxIn.connect(send).connect(verb).connect(wet).connect(comp);
    // grit: a tanh soft-clipper for explosions, so their low end grows audible low-mid harmonics
    // (laptop speakers can't play the sub-bass; the distortion puts its weight where they can)
    this.gritIn = ctx.createGain();
    this.gritIn.gain.value = 2.2; // drive
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 2.5);
    shaper.curve = curve;
    shaper.oversample = '2x';
    const gritTone = ctx.createBiquadFilter();
    gritTone.type = 'lowpass';
    gritTone.frequency.value = 1900; // keep the fizz off the distortion (1400 was a tad muffled)
    const gritOut = ctx.createGain();
    gritOut.gain.value = 0.45;
    this.gritIn.connect(shaper).connect(gritTone).connect(gritOut).connect(this.sfxIn);
    const sfxTone = ctx.createBiquadFilter();
    sfxTone.type = 'lowpass';
    sfxTone.frequency.value = 5000; // keep the treble soft
    this.sfx = ctx.createGain();
    this.sfx.gain.value = config.volume * config.sfxVolume;
    comp.connect(sfxTone).connect(this.sfx).connect(ctx.destination);

    // tether beam: a rising "sucking" hum (fundamental + soft octave) plus a breathy
    // band of noise that rises with it; pitch swoops up the longer the beam pulls
    this.beamOsc = ctx.createOscillator();
    this.beamOsc.type = 'sine';
    this.beamOsc.frequency.value = 110;
    this.beamOsc2 = ctx.createOscillator();
    this.beamOsc2.type = 'sine';
    this.beamOsc2.frequency.value = 220;
    const octave = ctx.createGain();
    octave.gain.value = 0.3;
    const humMix = ctx.createGain();
    humMix.gain.value = 0.8;
    const pulse = ctx.createOscillator();
    pulse.frequency.value = 3;
    const pulseDepth = ctx.createGain();
    pulseDepth.gain.value = 0.05;
    pulse.connect(pulseDepth).connect(humMix.gain);
    this.beamOsc.connect(humMix);
    this.beamOsc2.connect(octave).connect(humMix);
    this.beamGain = ctx.createGain();
    this.beamGain.gain.value = 0;
    humMix.connect(this.beamGain).connect(this.sfxIn);
    const air = ctx.createBufferSource();
    air.buffer = this.noise;
    air.loop = true;
    this.beamAir = ctx.createBiquadFilter();
    this.beamAir.type = 'bandpass';
    this.beamAir.frequency.value = 300;
    this.beamAir.Q.value = 4;
    const airLevel = ctx.createGain();
    airLevel.gain.value = 0.35;
    air.connect(this.beamAir).connect(airLevel).connect(this.beamGain);
    air.start();

    // shield: a soft electric hum (two tones a fifth apart) with a fast shimmer, and a phased low buzz (below)
    const s1 = ctx.createOscillator();
    s1.type = 'sine';
    s1.frequency.value = 196;
    const s2 = ctx.createOscillator();
    s2.type = 'triangle';
    s2.frequency.value = 294;
    s2.detune.value = 6;
    const s2lvl = ctx.createGain();
    s2lvl.gain.value = 0.35;
    const shimmer = ctx.createOscillator();
    shimmer.frequency.value = 16;
    const shimmerDepth = ctx.createGain();
    shimmerDepth.gain.value = 0.25;
    const shieldMix = ctx.createGain();
    shieldMix.gain.value = 0.62; // (was 0.75 before the whine went on top)
    shimmer.connect(shimmerDepth).connect(shieldMix.gain);
    s1.connect(shieldMix);
    s2.connect(s2lvl).connect(shieldMix);
    const shieldTone = ctx.createBiquadFilter();
    shieldTone.type = 'lowpass';
    shieldTone.frequency.value = 1400;
    this.shieldGain = ctx.createGain();
    this.shieldGain.gain.value = 0;
    shieldMix.connect(shieldTone).connect(this.shieldGain).connect(this.sfxIn);
    // ...plus a low, swirling buzz in the same register (owner, 2026-11-30: the hum alone was "just a low
    // hum", but a high whine was too trebly): two detuned sawtooths at the hum's root (they beat slowly),
    // kept under ~900 Hz, through a slowly swept phaser (four all-pass stages mixed with the dry tone)
    // and then a gentle flange (a short, slowly wobbling delay). It stays a hum, but it moves.
    const w1 = ctx.createOscillator();
    w1.type = 'sawtooth';
    w1.frequency.value = 147;
    const w2 = ctx.createOscillator();
    w2.type = 'sawtooth';
    w2.frequency.value = 148.2;
    const wTone = ctx.createBiquadFilter();
    wTone.type = 'lowpass';
    wTone.frequency.value = 850;
    const wIn = ctx.createGain();
    wIn.gain.value = 0.5;
    w1.connect(wTone);
    w2.connect(wTone);
    wTone.connect(wIn);
    const phased = ctx.createGain();
    wIn.connect(phased); // dry half of the phaser
    const phLfo = ctx.createOscillator();
    phLfo.frequency.value = 0.55;
    const phDepth = ctx.createGain();
    phDepth.gain.value = 300;
    phLfo.connect(phDepth);
    let chain: AudioNode = wIn;
    for (let i = 0; i < 4; i++) {
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 450;
      ap.Q.value = 0.6;
      phDepth.connect(ap.frequency);
      chain = chain.connect(ap);
    }
    chain.connect(phased);
    const flDelay = ctx.createDelay(0.02);
    flDelay.delayTime.value = 0.0035;
    const flLfo = ctx.createOscillator();
    flLfo.frequency.value = 0.31;
    const flDepth = ctx.createGain();
    flDepth.gain.value = 0.0025;
    flLfo.connect(flDepth).connect(flDelay.delayTime);
    const flFb = ctx.createGain();
    flFb.gain.value = 0.55;
    const whine = ctx.createGain();
    whine.gain.value = 0.4;
    phased.connect(whine);
    phased.connect(flDelay);
    flDelay.connect(flFb).connect(flDelay);
    flDelay.connect(whine);
    whine.connect(this.shieldGain);
    for (const o of [s1, s2, shimmer, w1, w2, phLfo, flLfo]) o.start();

    // enemy rotors: a lighter, higher chop, loudest when a guard heli is close
    const eNoise = ctx.createBufferSource();
    eNoise.buffer = this.noise;
    eNoise.loop = true;
    const eBand = ctx.createBiquadFilter();
    eBand.type = 'bandpass';
    eBand.frequency.value = 520;
    eBand.Q.value = 1.1;
    const eChop = ctx.createGain();
    eChop.gain.value = 0.3;
    const eLfo = ctx.createOscillator();
    eLfo.setPeriodicWave(thwupWave(ctx));
    eLfo.frequency.value = 17;
    const eDepth = ctx.createGain();
    eDepth.gain.value = 0.3;
    eLfo.connect(eDepth).connect(eChop.gain);
    this.enemyRotor = ctx.createGain();
    this.enemyRotor.gain.value = 0;
    eNoise.connect(eBand).connect(eChop).connect(this.enemyRotor).connect(this.sfxIn);
    eNoise.start();
    eLfo.start();
    for (const o of [this.beamOsc, this.beamOsc2, pulse]) o.start();

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const tone = ctx.createBiquadFilter(); // overall treble cut
    tone.type = 'lowpass';
    tone.frequency.value = 1200;
    tone.Q.value = 0.5;
    this.master.connect(tone).connect(ctx.destination);

    this.rotorBus = ctx.createGain();
    this.rotorBus.gain.value = 0.6;
    this.rotorBus.connect(this.master);

    // pulsed gain: base level + LFO swing
    this.chopGain = ctx.createGain();
    this.chopGain.gain.value = 0.32; // base level between thumps: higher = steadier, lower = punchier
    this.chopGain.connect(this.rotorBus);
    this.chopLfo = ctx.createOscillator();
    this.chopLfo.setPeriodicWave(thwupWave(ctx));
    this.chopLfo.frequency.value = 5;
    this.chopDepth = ctx.createGain();
    this.chopDepth.gain.value = 0.2;
    this.chopLfo.connect(this.chopDepth).connect(this.chopGain.gain);
    this.chopLfo.start();

    // air noise
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx, 2);
    noise.loop = true;
    this.noiseFilter = ctx.createBiquadFilter();
    this.noiseFilter.type = 'lowpass';
    this.noiseFilter.frequency.value = 200;
    this.noiseFilter.Q.value = 0.5;
    const noiseLevel = ctx.createGain();
    noiseLevel.gain.value = 0.9;
    noise.connect(this.noiseFilter).connect(noiseLevel).connect(this.chopGain);
    noise.start();

    // low body thump
    this.body = ctx.createOscillator();
    this.body.type = 'triangle'; // overtones make the thump audible on small speakers
    this.body.frequency.value = 64;
    const bodyLevel = ctx.createGain();
    bodyLevel.gain.value = 0.55;
    this.body.connect(bodyLevel).connect(this.chopGain);
    this.body.start();

    // steady low rumble bed (not pulsed by the chop)
    const rumbleNoise = ctx.createBufferSource();
    rumbleNoise.buffer = noiseBuffer(ctx, 3);
    rumbleNoise.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 110;
    this.rumbleFilter.Q.value = 0.7;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    rumbleNoise.connect(this.rumbleFilter).connect(this.rumbleGain).connect(this.master);
    rumbleNoise.start();
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = 38;
    const subLevel = ctx.createGain();
    subLevel.gain.value = 0.35;
    sub.connect(subLevel).connect(this.rumbleGain);
    sub.start();

    // turbine whine
    this.whine = ctx.createOscillator();
    this.whine.type = 'triangle';
    this.whine.frequency.value = 380;
    const whineBand = ctx.createBiquadFilter();
    whineBand.type = 'bandpass';
    whineBand.frequency.value = 900;
    whineBand.Q.value = 2;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(whineBand).connect(this.whineGain).connect(this.master);
    this.whine.start();
  }

  /** One-shot effects for game events. Distant events (from the listener) play quieter. */
  play(e: GameEvent, listener?: Vec): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    let v = 1;
    if (e.pos && listener) v = Math.max(0.15, Math.min(1, 1 - Math.hypot(e.pos.x - listener.x, e.pos.y - listener.y) / 1600));
    const t = ctx.currentTime + 0.005;
    switch (e.type) {
      case 'missile': { // a launch-tube thud with a bassy "pewww": low thump, a short dark puff of exhaust,
        // and a low falling tone sustained under it. Owner, 2026-11-30: the old one-second bright roar ("WHOOSH WHOOSH") was
        // annoying and treble-y; a pure "pew" (falling square-wave zap) was too arcade. This is between.
        const p = 0.94 + Math.random() * 0.12; // a hair of variation per shot
        this.tone(t, { type: 'sine', f0: 170 * p, f1: 60, dur: 0.16, gain: 0.45 * v, attack: 0.002 });
        this.noiseHit(t, { dur: 0.3, type: 'lowpass', f0: 1100, f1: 260, gain: 0.55 * v, attack: 0.008, brown: true });
        this.noiseHit(t, { dur: 0.12, type: 'bandpass', f0: 900, f1: 500, q: 0.8, gain: 0.12 * v, attack: 0.004 });
        // the "pewww": a low, sustained falling tone with a soft growl under it (owner: the thud alone was just a thud),
        // through a flange that sweeps as it falls, a jet-like swirl of the missile tearing away (owner's pick of effects);
        // a faint breath of exhaust goes through it too, since the flange needs overtones to be heard
        const fl = this.flanger(t, 0.75);
        this.tone(t, { type: 'triangle', f0: 510 * p, f1: 110 * p, dur: 0.75, gain: 0.17 * v, attack: 0.004, lowpass: 1300, out: fl });
        this.tone(t, { type: 'sawtooth', f0: 255 * p, f1: 58 * p, dur: 0.7, gain: 0.06 * v, attack: 0.004, lowpass: 900, out: fl });
        this.noiseHit(t, { dur: 0.6, type: 'bandpass', f0: 1100, f1: 450, q: 0.7, gain: 0.08 * v, attack: 0.02, out: fl });
        break;
      }
      case 'tankEmpty': // drained: a hollow little clunk
        this.tone(t, { type: 'triangle', f0: 300, f1: 160, dur: 0.2, gain: 0.25 * v });
        this.ring(t, 900, 0.3, 0.12 * v);
        break;
      case 'board': // cheerful little hop aboard, plus fuel-top-up blips
        this.tone(t, { type: 'triangle', f0: 660, f1: 660, dur: 0.12, gain: 0.16, attack: 0.005, lowpass: 2500 });
        this.tone(t + 0.08, { type: 'triangle', f0: 880, f1: 880, dur: 0.18, gain: 0.16, attack: 0.005, lowpass: 2500 });
        [520, 700, 940].forEach((f, i) => this.tone(t + 0.2 + i * 0.06, { type: 'sine', f0: f, f1: f, dur: 0.1, gain: 0.1, attack: 0.005 }));
        break;
      case 'rescued': // short happy run up
        [523.25, 659.25, 783.99, 880, 1046.5].forEach((f, i) => this.tone(t + i * 0.07, { type: 'triangle', f0: f, f1: f, dur: 0.5, gain: 0.13, attack: 0.005, lowpass: 2600 }));
        break;
      case 'tallyRescue': { // one warm, ringing "rescued!" chord per hostage, a step higher each time
        const up = Math.pow(2, (((e.value ?? 1) - 1) * 4) / 12);
        [392, 493.88, 587.33, 783.99].forEach((f, i) =>
          this.tone(t + i * 0.045, { type: 'triangle', f0: f * up, f1: f * up, dur: 0.6, gain: 0.11, attack: 0.004, lowpass: 3000 }),
        );
        this.tone(t, { type: 'sine', f0: 196 * up, f1: 196 * up, dur: 0.5, gain: 0.12, attack: 0.004 });
        break;
      }
      case 'tallyTime': { // rapid rising blips as the clock drains
        const f = 520 + (e.value ?? 0) * 900;
        this.tone(t, { type: 'square', f0: f, f1: f * 1.02, dur: 0.045, gain: 0.05, attack: 0.002, lowpass: 3200 });
        break;
      }
      case 'tallyFuel': { // a bright "ka-ching" per fuel tick, climbing the scale
        const steps = [0, 2, 4, 5, 7, 9, 11, 12];
        const n = (e.value ?? 1) - 1;
        const f = 440 * Math.pow(2, (steps[n % 8] + 12 * Math.floor(n / 8)) / 12);
        this.tone(t, { type: 'triangle', f0: f, f1: f, dur: 0.16, gain: 0.12, attack: 0.003, lowpass: 3500 });
        this.tone(t + 0.03, { type: 'sine', f0: f * 2, f1: f * 2, dur: 0.2, gain: 0.06, attack: 0.003 });
        break;
      }
      case 'parked': // the orb settles on a holding spot: a soft, low two-note "clunk-ting"
        this.tone(t, { type: 'sine', f0: 180, f1: 120, dur: 0.18, gain: 0.25 * v, attack: 0.003 });
        this.tone(t + 0.04, { type: 'triangle', f0: 587.33, f1: 587.33, dur: 0.5, gain: 0.09 * v, attack: 0.004, lowpass: 2400 });
        this.tone(t + 0.12, { type: 'triangle', f0: 880, f1: 880, dur: 0.6, gain: 0.07 * v, attack: 0.004, lowpass: 2400 });
        break;
      case 'tallySurvival': // no deaths: a deep thump under a big bright chord, one beat
        this.tone(t, { type: 'sine', f0: 130.81, f1: 65.41, dur: 0.5, gain: 0.3, attack: 0.003 });
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
          this.tone(t + i * 0.02, { type: 'square', f0: f, f1: f, dur: 0.9, gain: 0.05, attack: 0.004, lowpass: 3200 }),
        );
        this.tone(t, { type: 'triangle', f0: 1568, f1: 1568, dur: 1.1, gain: 0.07, attack: 0.004 });
        break;
      case 'tallyDeath': { // a sour falling "bwomp" per death charged, a step lower each time
        // midrange on purpose: a bass thunk was inaudible on laptop speakers
        const down = Math.pow(2, -Math.min(5, (e.value ?? 1) - 1) / 12); // only a few steps: lower and it's bass again
        this.tone(t, { type: 'square', f0: 523 * down, f1: 392 * down, dur: 0.2, gain: 0.09, attack: 0.003, lowpass: 2400 });
        this.tone(t, { type: 'sawtooth', f0: 494 * down, f1: 370 * down, dur: 0.2, gain: 0.07, attack: 0.003, lowpass: 2000 }); // slightly sour against the square
        this.tone(t, { type: 'sine', f0: 140 * down, f1: 70 * down, dur: 0.15, gain: 0.12, attack: 0.003 }); // a little weight underneath
        break;
      }
      case 'tallyDone': // final chord
        for (const f of [523.25, 659.25, 783.99, 1046.5]) this.tone(t, { type: 'triangle', f0: f, f1: f, dur: 1.4, gain: 0.08, attack: 0.01, lowpass: 2600 });
        break;
      case 'star': { // a star stamps in on the results: a punchy thump and a bright bell "ching" with a sparkle on top, a step higher per star
        const up = Math.pow(2, ([0, 4, 7][Math.min(2, (e.value ?? 1) - 1)]) / 12);
        this.tone(t, { type: 'sine', f0: 220, f1: 110, dur: 0.18, gain: 0.22, attack: 0.002 });
        this.noiseHit(t, { dur: 0.05, type: 'highpass', f0: 3000, f1: 2000, gain: 0.15 });
        for (const f of [783.99, 1174.66, 1567.98]) this.tone(t, { type: 'triangle', f0: f * up, f1: f * up, dur: 0.9, gain: 0.1 * up * up, // louder as it climbs: the master treble cut eats the higher ones
 attack: 0.003, lowpass: 4200 });
        [2093, 2637, 3136].forEach((f, i) => this.tone(t + 0.05 + i * 0.04, { type: 'sine', f0: f * up, f1: f * up, dur: 0.35, gain: 0.04, attack: 0.002 }));
        break;
      }
      case 'balloonPop': // the skin pops, then its payload goes off: a mid-size blast (bigger than a missile on rock,
        // smaller than a turret), a few crackles and some light debris. Owner, 2026-11-30: it used to be little
        // more than a balloon popping; "it's a big technological balloon with explosives on it"
        this.noiseHit(t, { dur: 0.1, type: 'highpass', f0: 1200, f1: 600, gain: 0.5 * v });
        this.tone(t, { type: 'sine', f0: 160, f1: 70, dur: 0.2, gain: 0.4 * v });
        this.tone(t + 0.04, { type: 'triangle', f0: 420, f1: 140, dur: 0.4, gain: 0.07 * v, lowpass: 1200 });
        this.boom(t + 0.03, 0.75, v * 0.85);
        this.debris(t + 0.05, 3, v * 0.6);
        break;
      case 'enemyLaunch': // guard spinning up: a rising whoosh with a turbine whine
        this.noiseHit(t, { dur: 1.2, type: 'bandpass', f0: 250, f1: 900, q: 1.2, gain: 0.45 * v, attack: 0.4 });
        this.tone(t, { type: 'triangle', f0: 180, f1: 520, dur: 1.2, gain: 0.08 * v, attack: 0.3, lowpass: 1500 });
        break;
      case 'shieldHit': // electric zap as the shield eats a shot
        this.noiseHit(t, { dur: 0.3, type: 'bandpass', f0: 2400, f1: 700, q: 2, gain: 0.5 * v });
        this.tone(t, { type: 'sawtooth', f0: 900, f1: 260, dur: 0.25, gain: 0.08 * v, lowpass: 2200 });
        this.tone(t, { type: 'sine', f0: 180, f1: 90, dur: 0.3, gain: 0.3 * v });
        break;
      case 'enemyShot': // deep "thoom" rather than a pew
        this.tone(t, { type: 'sine', f0: 230, f1: 85, dur: 0.45, gain: 0.45 * v });
        this.tone(t, { type: 'square', f0: 460, f1: 180, dur: 0.3, gain: 0.07 * v, lowpass: 1100 });
        this.noiseHit(t, { dur: 0.4, type: 'bandpass', f0: 650, f1: 280, q: 1.2, gain: 0.35 * v });
        break;
      case 'impact': // missile hits rock: a small, dull "thock" and a patter of grit, deliberately
        // nothing like a kill (owner, 2026-11-30: tell an off-screen hit from a miss by ear)
        this.tone(t, { type: 'sine', f0: 140, f1: 70, dur: 0.12, gain: 0.22 * v, attack: 0.002 });
        this.noiseHit(t, { dur: 0.09, type: 'lowpass', f0: 600, f1: 180, gain: 0.3 * v, attack: 0.002, brown: true });
        for (let i = 0; i < 3; i++) this.noiseHit(t + 0.05 + Math.random() * 0.15, { dur: 0.02, type: 'bandpass', f0: 900 + Math.random() * 600, f1: 600, q: 1.5, gain: 0.05 * v, attack: 0.001 });
        break;
      case 'turretDown':
        this.boom(t, 0.9, v);
        this.debris(t + 0.08, 5, v);
        break;
      case 'heliDown':
        this.boom(t, 1.3, 1);
        this.tear(t, 1);
        this.crackle(t, 1);
        this.boom(t + 0.16, 0.6, 0.8);
        this.debris(t + 0.1, 7, 1);
        break;
      case 'orbLost': {
        // crystal glass breaking: a sharp crack, a brief crunch, then a scatter of tiny high
        // tinkles as the pieces fall and bounce, thinning out (no low boom: that read as a gong)
        this.noiseHit(t, { dur: 0.07, type: 'highpass', f0: 1800, f1: 4200, gain: 0.55 * v, attack: 0.001 });
        this.noiseHit(t + 0.005, { dur: 0.32, type: 'bandpass', f0: 3400, f1: 2600, q: 1.4, gain: 0.32 * v, attack: 0.002 });
        for (let i = 0; i < 26; i++) {
          const at = t + 0.01 + Math.pow(Math.random(), 1.7) * 0.85; // dense at first, sparser later
          const f = 2300 + Math.random() * 2500;
          const fade = 1 - (at - t) / 1.0;
          const dur = 0.05 + Math.random() * 0.2;
          this.tone(at, { type: 'sine', f0: f, f1: f * 0.992, dur, gain: (0.05 + Math.random() * 0.05) * fade * v, attack: 0.001 });
          if (i % 3 === 0) this.tone(at, { type: 'triangle', f0: f * 1.5, f1: f * 1.49, dur: dur * 0.6, gain: 0.025 * fade * v, attack: 0.001 });
        }
        break;
      }
      case 'tether': // "...up!" chirp to finish the beam's swoop, then a magnetic lock: thump, clank, hum
        this.tone(t, { type: 'sine', f0: 480, f1: 1100, dur: 0.14, gain: 0.3, attack: 0.01 });
        this.tone(t, { type: 'sine', f0: 120, f1: 65, dur: 0.3, gain: 0.6 });
        this.ring(t, 720, 0.6, 0.35);
        this.tone(t, { type: 'sawtooth', f0: 80, f1: 160, dur: 0.4, gain: 0.12, attack: 0.05, lowpass: 500 });
        break;
      case 'release':
        this.tone(t, { type: 'sine', f0: 110, f1: 55, dur: 0.3, gain: 0.55 });
        this.ring(t, 520, 0.5, 0.3);
        break;
      case 'delivered': // bright chime that rings out
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          this.tone(t + i * 0.1, { type: 'sine', f0: f, f1: f, dur: 2.4, gain: 0.14, attack: 0.008 });
          this.tone(t + i * 0.1, { type: 'sine', f0: f * 1.002, f1: f * 1.002, dur: 2.2, gain: 0.08, attack: 0.008 });
        });
        this.tone(t, { type: 'triangle', f0: 261.6, f1: 261.6, dur: 2.0, gain: 0.1, attack: 0.3, lowpass: 1500 });
        break;
      case 'complete': // fanfare over a warm chord
        [392, 523.25, 659.25, 783.99, 659.25, 1046.5].forEach((f, i) =>
          this.tone(t + i * 0.13, { type: 'triangle', f0: f, f1: f, dur: i === 5 ? 2.6 : 0.5, gain: 0.17, attack: 0.01, lowpass: 2800 }),
        );
        for (const f of [130.8, 196, 261.6, 329.6]) this.tone(t + 0.6, { type: 'sawtooth', f0: f, f1: f, dur: 2.8, gain: 0.05, attack: 0.4, lowpass: 900 });
        break;
      case 'gate': // heavy energy barrier powering up/down
        this.tone(t, { type: 'sawtooth', f0: 55, f1: 110, dur: 1.8, gain: 0.3, attack: 0.15, lowpass: 700 });
        this.tone(t, { type: 'sine', f0: 42, f1: 36, dur: 1.8, gain: 0.45, attack: 0.1 });
        this.noiseHit(t, { dur: 1.8, type: 'lowpass', f0: 400, f1: 120, gain: 0.5, attack: 0.2, brown: true });
        break;
      case 'land':
        this.tone(t, { type: 'sine', f0: 140, f1: 55, dur: 0.35, gain: 0.55 });
        this.noiseHit(t, { dur: 0.3, type: 'lowpass', f0: 400, f1: 100, gain: 0.45, brown: true });
        break;
      case 'liftoff':
        break;
    }
  }

  private tone(
    t: number,
    o: { type: OscillatorType; f0: number; f1: number; dur: number; gain: number; attack?: number; lowpass?: number; grit?: boolean; out?: AudioNode },
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 !== o.f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t + o.dur);
    const g = ctx.createGain();
    envelope(g.gain, t, o.attack ?? 0.005, o.dur, o.gain);
    let node: AudioNode = osc.connect(g);
    if (o.lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lowpass;
      node = node.connect(f);
    }
    node.connect(o.out ?? (o.grit ? this.gritIn : this.sfxIn));
    osc.start(t);
    osc.stop(t + o.dur + 0.1);
  }

  private noiseHit(
    t: number,
    o: { dur: number; type: BiquadFilterType; f0: number; f1: number; q?: number; gain: number; attack?: number; brown?: boolean; grit?: boolean; out?: AudioNode },
  ): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = o.brown ? this.brown : this.noise;
    src.loop = true;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const f = ctx.createBiquadFilter();
    f.type = o.type;
    f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    const g = ctx.createGain();
    envelope(g.gain, t, o.attack ?? 0.004, o.dur, o.gain);
    src.connect(f).connect(g).connect(o.out ?? (o.grit ? this.gritIn : this.sfxIn));
    src.start(t, Math.random() * 1.5);
    src.stop(t + o.dur + 0.1);
  }

  /**
   * A one-shot flanger for a sound starting at t and lasting dur: dry plus a copy through a very short
   * delay (with feedback) that sweeps up and back down, so notches swirl through the sound like a jet
   * going past. Returns its input; it tears itself down once the sound is over.
   */
  private flanger(t: number, dur: number): GainNode {
    const ctx = this.ctx!;
    const input = ctx.createGain();
    input.gain.value = 0.72; // dry + wet adds up: keep the overall level where it was
    const delay = ctx.createDelay(0.02);
    delay.delayTime.setValueAtTime(0.0006, t);
    delay.delayTime.linearRampToValueAtTime(0.007, t + dur * 0.6);
    delay.delayTime.linearRampToValueAtTime(0.0025, t + dur);
    const fb = ctx.createGain();
    fb.gain.value = 0.6;
    const wet = ctx.createGain();
    wet.gain.value = 0.8;
    input.connect(this.sfxIn);
    input.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(wet).connect(this.sfxIn);
    setTimeout(() => [input, delay, fb, wet].forEach((n) => n.disconnect()), (t - ctx.currentTime + dur + 1) * 1000);
    return input;
  }

  /** A struck-metal ring: noise through a very narrow band-pass. */
  private ring(t: number, freq: number, dur: number, gain: number): void {
    this.noiseHit(t, { dur, type: 'bandpass', f0: freq, f1: freq * 0.97, q: 18, gain: gain * 4, attack: 0.002 });
  }

  /**
   * Explosion, layered for weight: a short crack, a fiery body that darkens as it
   * decays, a long brown-noise rumble tail and a sub-bass drop. `size` ~0.3 (small) to 1.3 (huge).
   */
  /**
   * An explosion: fuel and metal, not a splash (owner, 2026-11-30: the old one's bright white-noise
   * body read as a water balloon). A dark, punchy crack; a fireball "whumpf" of brown noise that
   * swells in and darkens, distorted so it crunches; a growling low sawtooth through the same grit
   * (the weight you hear on laptop speakers); a sub drop; a long rumble; and a few fire crackles.
   */
  private boom(t: number, size: number, v: number): void {
    const s1 = Math.min(1, size);
    // crack: a crisp edge that's over almost at once (owner: the first all-dark version was a tad
    // muffled), then darkening fast, with a punchy low knock underneath
    this.noiseHit(t, { dur: 0.03, type: 'highpass', f0: 2600, f1: 1800, gain: 0.38 * v * Math.min(1, size + 0.3), attack: 0.0008 });
    this.noiseHit(t, { dur: 0.06, type: 'bandpass', f0: 1700, f1: 450, q: 0.9, gain: 0.42 * v * Math.min(1, size + 0.3), attack: 0.001 });
    this.tone(t, { type: 'square', f0: 150, f1: 55, dur: 0.12, gain: 0.16 * v * Math.min(1, size + 0.3), attack: 0.001, lowpass: 700, grit: true });
    // fireball: brown noise swelling in, closing down from a dull roar to a low smoulder, crunched
    this.noiseHit(t, { dur: 0.45 + 0.9 * size, type: 'lowpass', f0: 500 + 700 * s1, f1: 120, gain: 0.95 * v, attack: 0.018, brown: true, grit: true });
    // growl: the body you hear on small speakers
    this.tone(t, { type: 'sawtooth', f0: 105, f1: 36, dur: 0.35 + 0.7 * size, gain: 0.22 * v * Math.min(1, size + 0.2), attack: 0.006, lowpass: 480, grit: true });
    // long rumble and sub drop
    this.noiseHit(t, { dur: 0.8 + 1.8 * size, type: 'lowpass', f0: 380, f1: 45, gain: 0.85 * v * Math.min(1, size + 0.2), attack: 0.04, brown: true });
    this.tone(t, { type: 'sine', f0: 85, f1: 28, dur: 0.5 + 0.7 * size, gain: 0.55 * v * Math.min(1, size + 0.1), attack: 0.004 });
    // burning fuel: a few low crackles scattered through the fireball (big blasts only)
    const crackles = Math.round(6 * Math.max(0, size - 0.3));
    for (let i = 0; i < crackles; i++) {
      const at = t + 0.08 + Math.random() * (0.25 + 0.5 * size);
      this.noiseHit(at, { dur: 0.03, type: 'bandpass', f0: 700 + Math.random() * 500, f1: 400, q: 2, gain: (0.1 + Math.random() * 0.08) * v, attack: 0.001 });
    }
  }

  /**
   * Your burning wreck (your own crash only, owner's call 2026-11-30): fuel crackling and popping,
   * dense right after the blast and thinning out over ~1.5 s. Each pop is a tiny, sharp burst of
   * band-passed noise, mostly bright snaps with some lower, meatier pops among them.
   */
  private crackle(t: number, v: number): void {
    for (let i = 0; i < 34; i++) {
      const at = t + 0.12 + Math.pow(Math.random(), 1.8) * 1.5; // dense early, sparse late
      const fade = 1 - (at - t) / 1.75;
      const low = Math.random() < 0.3;
      const f = low ? 500 + Math.random() * 500 : 1500 + Math.random() * 2200;
      this.noiseHit(at, { dur: 0.008 + Math.random() * 0.02, type: 'bandpass', f0: f, f1: f * 0.8, q: 1.6, gain: (low ? 0.6 : 0.55) * (0.6 + Math.random() * 0.6) * fade * v, attack: 0.0005 });
    }
  }

  /**
   * Your own heli breaking up, on top of its explosion: brighter than an enemy's blast so it stands
   * apart (owner, 2026-11-30). The canopy shattering (a sizzle of glass and sheet metal), a few high
   * metal pangs, and a groaning shriek of the airframe tearing.
   */
  private tear(t: number, v: number): void {
    this.noiseHit(t, { dur: 0.4, type: 'highpass', f0: 3000, f1: 1600, gain: 0.5 * v, attack: 0.002 });
    this.noiseHit(t + 0.01, { dur: 0.22, type: 'bandpass', f0: 2600, f1: 1900, q: 1.5, gain: 0.4 * v, attack: 0.002 });
    for (let i = 0; i < 4; i++) this.ring(t + 0.03 + Math.random() * 0.35, 1100 + Math.random() * 900, 0.3, 0.1 * v);
    for (const [a, b] of [[420, 150], [447, 140]]) this.tone(t, { type: 'sawtooth', f0: a, f1: b, dur: 0.6, gain: 0.05 * v, attack: 0.015, lowpass: 2200, grit: true });
    this.noiseHit(t, { dur: 0.5, type: 'bandpass', f0: 1100, f1: 450, q: 3, gain: 0.2 * v, attack: 0.015 });
  }

  /**
   * Heavy metal debris crashing down after a big explosion: each piece lands with a dull thud and a
   * low, short clang (two inharmonic partials, like struck plate). The old high pings (600-2000 Hz)
   * sounded like drips.
   */
  private debris(t: number, n: number, v: number): void {
    for (let i = 0; i < n; i++) {
      const at = t + 0.2 + Math.random() * 0.9;
      const f = 170 + Math.random() * 330;
      const k = (0.7 + Math.random() * 0.6) * v;
      this.tone(at, { type: 'sine', f0: 150, f1: 60, dur: 0.12, gain: 0.25 * k, attack: 0.002 });
      this.noiseHit(at, { dur: 0.06, type: 'lowpass', f0: 900, f1: 300, gain: 0.18 * k, attack: 0.001 });
      this.noiseHit(at, { dur: 0.3, type: 'bandpass', f0: f, f1: f * 0.98, q: 9, gain: 0.5 * k, attack: 0.002 });
      this.noiseHit(at, { dur: 0.18, type: 'bandpass', f0: f * 2.76, f1: f * 2.7, q: 9, gain: 0.2 * k, attack: 0.002 });
    }
  }

  /** Call once per frame. */
  update(game: Game, paused: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const spin = game.rotorSpin;
    const audible = game.alive && !paused && !this.muted;
    const smooth = 0.06;

    this.master.gain.setTargetAtTime(audible ? config.volume : 0, t, game.alive ? 0.08 : 0.02);
    this.sfx.gain.setTargetAtTime(this.muted || paused ? 0 : config.volume * config.sfxVolume, t, 0.03);
    // tether beam hum
    const beamOn = game.beam && game.alive && !paused;
    const dt = Math.min(0.1, Math.max(0, t - this.lastT));
    this.lastT = t;
    this.beamTime = beamOn ? this.beamTime + dt : 0;
    // "boooeeee...": swoops from ~85 Hz up toward ~460 Hz over about 1.4 s, then keeps creeping up
    const k = Math.min(1, this.beamTime / 1.4);
    const bf = 85 * Math.pow(460 / 85, k * k * (3 - 2 * k)) + Math.max(0, this.beamTime - 1.4) * 40;
    this.beamGain.gain.setTargetAtTime(beamOn ? 0.26 : 0, t, beamOn ? 0.05 : 0.07);
    this.beamOsc.frequency.setTargetAtTime(bf, t, 0.03);
    this.beamOsc2.frequency.setTargetAtTime(bf * 2, t, 0.03);
    this.beamAir.frequency.setTargetAtTime(bf * 3, t, 0.03);

    // enemy rotor chop by distance to the nearest flying guard
    let near = Infinity;
    for (const e of game.enemies) if (e.state !== 'parked') near = Math.min(near, Math.hypot(e.pos.x - game.heli.pos.x, e.pos.y - game.heli.pos.y));
    const eLevel = paused || !game.alive ? 0 : Math.max(0, 1 - near / 1100) * 0.5;
    this.enemyRotor.gain.setTargetAtTime(eLevel, t, 0.1);

    // shield hum
    this.shieldGain.gain.setTargetAtTime(game.shield && !paused ? 0.2 : 0, t, 0.04);
    // refuel: soft blips rising in pitch as the tank fills
    if (game.refueling && !paused && game.alive && t >= this.nextBlip) {
      const k = game.fuel / config.fuelMax;
      this.tone(t, { type: 'sine', f0: 440 + k * 440, f1: 440 + k * 440, dur: 0.09, gain: 0.12, attack: 0.005 });
      this.nextBlip = t + 0.14;
    }
    // low fuel warning beep while flying
    if (game.alive && !paused && !game.heli.landed && game.fuel < config.fuelMax * 0.2 && t >= this.nextLowFuel) {
      this.tone(t, { type: 'triangle', f0: 660, f1: 640, dur: 0.16, gain: 0.14, attack: 0.005, lowpass: 2000 });
      this.tone(t + 0.18, { type: 'triangle', f0: 520, f1: 500, dur: 0.16, gain: 0.12, attack: 0.005, lowpass: 2000 });
      this.nextLowFuel = t + (game.fuel <= 0 ? 0.8 : 1.4);
    }
    // blade-pass rate: a brisk soft idle chop on the pad; once airborne the beat never
    // drops back to idle tempo (you can hear that you're flying), building to full at max throttle
    const minRate = game.heli.landed ? 8 : 11.5;
    this.chopLfo.frequency.setTargetAtTime(minRate + spin * (15 - minRate), t, game.heli.landed ? 0.35 : 0.25);
    // idle chop sits in an audible band (not just sub-bass) so it reads on any speakers
    this.chopDepth.gain.setTargetAtTime(0.4, t, smooth);
    this.rotorBus.gain.setTargetAtTime(0.7 + spin * 0.3, t, smooth);
    this.noiseFilter.frequency.setTargetAtTime(400 + spin * 235, t, smooth);
    this.body.frequency.setTargetAtTime(64 - spin * 2, t, smooth);
    this.rumbleGain.gain.setTargetAtTime(0.12 + spin * 0.68, t, smooth);
    this.rumbleFilter.frequency.setTargetAtTime(90 + spin * 70, t, smooth);
    // turbine whine: faint, rising with the rotor; at full thrust it swells and climbs into a
    // turbine scream (owner loves it, 2026-11-30: "bump up the whine just when it reaches maximum thrust")
    const top = Math.min(1, Math.max(0, (spin - 0.8) / 0.2));
    const scream = top * top * (3 - 2 * top);
    this.whine.frequency.setTargetAtTime(340 + spin * 230 + scream * 35, t, smooth);
    this.whineGain.gain.setTargetAtTime(0.008 + spin * 0.02 + scream * 0.02, t, smooth); // owner: halfway (by ear, in dB) between the original and a 3x scream
  }
}

/** Attack to `peak`, then a natural exponential decay that reaches silence by `dur`. */
function envelope(p: AudioParam, t: number, attack: number, dur: number, peak: number): void {
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  p.setTargetAtTime(0.0001, t + attack, Math.max(0.01, (dur - attack) / 4.5));
}

/** Brown (red) noise: deep, heavy rumble. */
function brownNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    d[i] = last * 3.5;
  }
  return buf;
}

/** Synthetic hall reverb: stereo decaying noise, darkened over time. */
function reverbImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const x = i / len;
      const k = 0.5 - 0.42 * x; // later reflections are duller
      lp += ((Math.random() * 2 - 1) - lp) * k;
      d[i] = lp * Math.pow(1 - x, 2.4) * (i < ctx.sampleRate * 0.01 ? i / (ctx.sampleRate * 0.01) : 1);
    }
  }
  return buf;
}

function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** One blade pass: a fast attack then exponential decay, as a periodic wave. */
function thwupWave(ctx: AudioContext): PeriodicWave {
  const N = 256;
  const H = 18; // fewer harmonics = rounder pulse, less click
  const shape = (x: number) => (x < 0.08 ? Math.sin((x / 0.08) * Math.PI * 0.5) : Math.exp(-(x - 0.08) * 5.5));
  const real = new Float32Array(H);
  const imag = new Float32Array(H);
  for (let k = 1; k < H; k++) {
    let a = 0;
    let b = 0;
    for (let n = 0; n < N; n++) {
      const x = n / N;
      const v = shape(x);
      a += v * Math.cos(2 * Math.PI * k * x);
      b += v * Math.sin(2 * Math.PI * k * x);
    }
    real[k] = (2 * a) / N;
    imag[k] = (2 * b) / N;
  }
  return ctx.createPeriodicWave(real, imag);
}
