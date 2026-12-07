import { CLOCK_HZ } from "../z80/machine.ts";

/**
 * 1-bit beeper. Each game step hands over the speaker edges it produced (see game/sound.ts) together with the T-states it
 * took; they are rendered into one audio buffer (every sample is the average level over its span, so edges between samples
 * keep their exact position) and queued right after the previous one.
 *
 * The speaker is AC-coupled here, as on the real machine: a level held high (the jump sweep, for one, ends high) is silence.
 * The DC blocker runs in code with its state kept from buffer to buffer, and the part of the last sample a step does not
 * cover is carried into the next step, so consecutive buffers join without a step or a dip. (Before, every quiet pass after
 * a jump was rendered as a full-scale buffer ending in a partly filled sample: a ~24 Hz click train heard as noise.)
 */
export class ZXBeeper {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private nextStart = 0;
  private muted = false;
  private volume = 0.25;

  /** Must be called from a user gesture before any sound is heard. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      const lp = this.ctx.createBiquadFilter(); // softens the harshest aliasing
      lp.type = "lowpass";
      lp.frequency.value = 9000;
      this.gain = this.ctx.createGain();
      lp.connect(this.gain);
      this.gain.connect(this.ctx.destination);
      this.input = lp;
      this.dcR = Math.exp((-2 * Math.PI * 30) / this.ctx.sampleRate); // DC blocker corner: 30 Hz
      this.applyGain();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }
  private input: AudioNode | null = null;
  /** DC blocker y[n] = x[n] - x[n-1] + R * y[n-1]: its pole, last input and last output. */
  private dcR = 0.996;
  private dcX = 0;
  private dcY = 0;
  /** T-states of the previous step not yet in a sample (its last, partial sample), and their summed level. */
  private carryT = 0;
  private carrySum = 0;

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGain();
  }

  isMuted(): boolean {
    return this.muted;
  }

  private applyGain(): void {
    if (this.gain) this.gain.gain.value = this.muted ? 0 : this.volume;
  }

  /** Play `events` ([t, level, ...] in T-states) over a span of `totalT` T-states that starts at level `startLevel`. */
  play(events: number[], totalT: number, startLevel: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.input) return;
    const rate = ctx.sampleRate;
    const perSample = CLOCK_HZ / rate; // T-states per sample
    const now = ctx.currentTime;
    if (this.nextStart < now + 0.01 || this.nextStart > now + 0.5) {
      // starting, or fallen behind (or far ahead of) real time: begin afresh a little ahead, from a settled speaker
      this.nextStart = now + 0.03;
      this.carryT = 0;
      this.carrySum = 0;
      this.dcX = startLevel;
      this.dcY = 0;
    }
    // the step's span, with the carried part of the previous step's last sample in front of it
    const span = this.carryT + totalT;
    const n = Math.floor(span / perSample);
    const settled = Math.abs(this.dcY) < 1e-4 && Math.abs(this.dcX - startLevel) < 1e-6;
    if (this.muted || (events.length === 0 && settled)) {
      // nothing audible: let the time pass (the speaker stays where it is, so the blocker state stays valid)
      this.carryT = span - n * perSample;
      this.carrySum = this.carryT * startLevel;
      this.dcX = startLevel;
      this.dcY = 0;
      this.nextStart += n / rate;
      return;
    }
    const sums = new Float32Array(n + 1); // level x T-states per sample; the last one is the new carry
    sums[0] = this.carrySum;
    let level = startLevel;
    let from = this.carryT; // position (T-states from the start of sample 0) where the current level began
    const fill = (to: number): void => {
      if (!level || to <= from) return;
      let i = Math.floor(from / perSample);
      while (i <= n && i * perSample < to) {
        const lo = Math.max(from, i * perSample), hi = Math.min(to, (i + 1) * perSample);
        if (hi > lo) sums[i] += hi - lo;
        i++;
      }
    };
    for (let i = 0; i < events.length; i += 2) {
      const t = this.carryT + events[i];
      fill(t);
      from = t;
      level = events[i + 1];
    }
    fill(span);
    this.carryT = span - n * perSample;
    this.carrySum = sums[n];
    if (n === 0) return;
    const data = new Float32Array(n);
    let x0 = this.dcX, y = this.dcY;
    const r = this.dcR;
    for (let i = 0; i < n; i++) {
      const x = sums[i] / perSample;
      y = x - x0 + r * y;
      x0 = x;
      data[i] = y;
    }
    this.dcX = x0;
    this.dcY = y;
    const buf = ctx.createBuffer(1, n, rate);
    buf.copyToChannel(data, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.input);
    src.start(this.nextStart);
    this.nextStart += n / rate;
  }
}
