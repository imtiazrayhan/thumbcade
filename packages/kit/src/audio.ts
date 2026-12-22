/**
 * Sound without sound files. Every effect is a short oscillator or noise burst,
 * so a game ships no audio assets and stays inside its size budget.
 */

export interface ToneOptions {
  /** Start frequency in Hz. */
  f: number;
  /** End frequency in Hz, for a slide. */
  to?: number;
  /** Duration in seconds. */
  d?: number;
  type?: OscillatorType;
  /** Volume from 0 to 1. */
  v?: number;
  /** Delay before the tone starts, in seconds. */
  at?: number;
}

export interface NoiseOptions {
  d?: number;
  v?: number;
  /** Low-pass cutoff in Hz. */
  f?: number;
  at?: number;
}

// C major pentatonic, two octaves: rising notes always sound good together.
const SCALE = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];

export class Sfx {
  muted = false;
  /** False in demo mode, so a preview never makes a sound. */
  enabled = true;

  private ac: AudioContext | null = null;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  /** Call inside a touch handler. Browsers keep audio off until a touch. */
  unlock(): void {
    if (!this.enabled) return;
    try {
      if (!this.ac) {
        const AC: typeof AudioContext | undefined =
          window.AudioContext || (window as any).webkitAudioContext;
        if (!AC) return;
        this.ac = new AC();
        this.out = this.ac.createGain();
        this.out.gain.value = this.muted ? 0 : 1;
        this.out.connect(this.ac.destination);
      }
      if (this.ac.state === 'suspended') void this.ac.resume();
    } catch {
      this.ac = null;
    }
  }

  suspend(): void {
    if (this.ac && this.ac.state === 'running') void this.ac.suspend();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.out && this.ac) this.out.gain.setTargetAtTime(muted ? 0 : 1, this.ac.currentTime, 0.01);
  }

  private get live(): boolean {
    return this.enabled && !this.muted && !!this.ac && this.ac.state === 'running';
  }

  tone(o: ToneOptions): void {
    if (!this.live) return;
    const ac = this.ac!;
    const d = o.d ?? 0.1;
    const t0 = ac.currentTime + (o.at ?? 0);
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t0 + d);
    const v = (o.v ?? 0.2) * 0.6;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(v, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    osc.connect(gain).connect(this.out!);
    osc.start(t0);
    osc.stop(t0 + d + 0.02);
  }

  noise(o: NoiseOptions = {}): void {
    if (!this.live) return;
    const ac = this.ac!;
    if (!this.noiseBuf) {
      const buf = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }
    const d = o.d ?? 0.15;
    const t0 = ac.currentTime + (o.at ?? 0);
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = o.f ?? 1800;
    const gain = ac.createGain();
    gain.gain.setValueAtTime((o.v ?? 0.2) * 0.6, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    src.connect(filter).connect(gain).connect(this.out!);
    src.start(t0);
    src.stop(t0 + d + 0.02);
  }

  /** Frequency of step `i` on a pentatonic scale. Use it for combo chains. */
  note(i: number): number {
    const n = SCALE.length;
    const idx = Math.max(0, Math.floor(i));
    return SCALE[idx % n]! * Math.pow(2, Math.floor(idx / n));
  }

  // ---- Presets. A game can use these or build its own with tone() and noise(). ----

  /** Neutral input feedback. */
  tap(): void {
    this.tone({ f: 420, to: 300, d: 0.06, type: 'triangle', v: 0.25 });
  }

  /** A point scored. `step` raises the pitch along the scale for streaks. */
  blip(step = 0): void {
    const f = this.note(step + 2);
    this.tone({ f, d: 0.12, type: 'triangle', v: 0.3 });
    this.tone({ f: f * 2, d: 0.08, type: 'sine', v: 0.12, at: 0.02 });
  }

  /** A clearly good event: perfect hit, level clear. */
  good(): void {
    this.tone({ f: 523.25, d: 0.1, type: 'triangle', v: 0.28 });
    this.tone({ f: 659.25, d: 0.1, type: 'triangle', v: 0.28, at: 0.07 });
    this.tone({ f: 783.99, d: 0.16, type: 'triangle', v: 0.28, at: 0.14 });
  }

  /** A mistake that does not end the round. */
  bad(): void {
    this.tone({ f: 190, to: 110, d: 0.18, type: 'sawtooth', v: 0.22 });
  }

  /** The round ended by a failure. */
  lose(): void {
    this.tone({ f: 320, to: 70, d: 0.45, type: 'sawtooth', v: 0.26 });
    this.noise({ d: 0.3, v: 0.25, f: 900 });
  }

  /** The round ended by the clock. */
  timeup(): void {
    this.tone({ f: 660, d: 0.12, type: 'square', v: 0.16 });
    this.tone({ f: 495, d: 0.12, type: 'square', v: 0.16, at: 0.13 });
    this.tone({ f: 330, d: 0.3, type: 'square', v: 0.16, at: 0.26 });
  }

  pop(): void {
    this.tone({ f: 520, to: 1100, d: 0.07, type: 'sine', v: 0.3 });
    this.noise({ d: 0.04, v: 0.12, f: 4000 });
  }

  coin(): void {
    this.tone({ f: 988, d: 0.07, type: 'square', v: 0.14 });
    this.tone({ f: 1319, d: 0.2, type: 'square', v: 0.14, at: 0.07 });
  }

  tick(): void {
    this.tone({ f: 900, d: 0.03, type: 'square', v: 0.1 });
  }

  whoosh(): void {
    this.noise({ d: 0.18, v: 0.18, f: 1200 });
  }

  thud(): void {
    this.tone({ f: 140, to: 60, d: 0.12, type: 'sine', v: 0.4 });
    this.noise({ d: 0.06, v: 0.15, f: 500 });
  }
}
