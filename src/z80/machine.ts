import { Cpu } from "./cpu.ts";
import { B } from "./blocks.ts";
import { DATA_B64, DATA_BASE, SCREEN_B64 } from "../data/gameData.ts";

/** The Spectrum 48K's clock and frame, in T-states. */
export const CLOCK_HZ = 3500000;
export const FRAME_T = 69888;

const decode = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const dataImage = decode(DATA_B64);
const screenImage = decode(SCREEN_B64);

/** Where the tape's loader hands over: the code at $6600 moves the data (already done in the image) and jumps to $F000. */
export const ENTRY = 0xf000;
const ISR_VECTOR_HIGH = 0xff; // the data bus value during the interrupt acknowledge: $FF on a 48K

/**
 * ROM BEEPER ($03B5): HL = tone period, DE = number of cycles, called from the sound effect code at $D9EC. The original
 * routine is reproduced instruction by instruction in time: border colour and speaker are written with OUT ($FE), the
 * border bits come from $5C48 (the system variable BORDCR, which in this game's image is just data), interrupts are
 * off for the duration and the interrupt requests that fall into it are lost, as on the real machine.
 */
export function beeper(z: Cpu): number {
  z.iff1 = z.iff2 = 0;
  let t = 4 + 4 + 8 + 8 + 4 + 7 + 4 + 7 + 14 + 15 + 13 + 7 + 12 + 7; // up to the first NOP
  const hl = z.hl;
  let h = hl >> 8, l = hl & 255, d = z.d, e = z.e;
  const nopsLater = 3 - ((~l) & 3); // IX = $03D1 + ((~L) & 3): `JP (IX)` enters later and skips NOPs
  let nops = 3; // the first pass falls through all three
  l >>= 2;
  let bb = 0, cc = (~(hl & 255)) & 3; // LD C,A / LD B,0
  let a = (((z.mem[0x5c48] & 0x38) >> 3) | 8);
  const ts = z.t;
  for (;;) {
    // NOPs, INC B, INC C, then the DEC C / JR NZ delay loop
    t += nops * 4 + 4 + 4;
    nops = nopsLater;
    bb = (bb + 1) & 255;
    cc = (cc + 1) & 255;
    const b1 = bb === 0 ? 256 : bb;
    let c1 = cc === 0 ? 256 : cc;
    const decs = c1 + 63 * (b1 - 1);
    t += 16 * decs - 5 * b1 + 21 * b1;
    a ^= 0x10;
    t += 7;
    z.onOut(0xfe, a, ts + t + 4);
    t += 11;
    bb = h; // LD B,H
    cc = a; // LD C,A
    t += 4 + 4 + 8;
    if (a & 0x10) {
      t += 12 + 4 + 4 + 8; // JR NZ taken; LD C,L; INC C; JP (IX)
      cc = (l + 1) & 255;
    } else {
      t += 7 + 4 + 4;
      if ((d | e) === 0) { t += 12; break; } // JR Z taken
      t += 7 + 4 + 4 + 6 + 8; // not taken; LD A,C; LD C,L; DEC DE; JP (IX)
      a = cc;
      cc = l;
      const de = (((d << 8) | e) - 1) & 0xffff;
      d = de >> 8; e = de & 255;
    }
  }
  t += 4 + 10; // EI; RET
  z.t = ts + t;
  z.h = h; z.l = hl & 255; z.d = d; z.e = e; z.a = a; z.b = bb; z.c = cc;
  while (z.nextInt <= z.t) z.nextInt += FRAME_T; // interrupts during DI are lost
  z.iff1 = z.iff2 = 1;
  return z.pop();
}
B[0x03b5] = beeper;

/** A running Draconus: the recompiled game code on a 64 KB Spectrum with keyboard, Kempston port and speaker. */
export class Machine {
  readonly z = new Cpu();
  pc = ENTRY;
  /** Keyboard half-rows (bit clear = pressed): index 0 = $FEFE (Caps..V) ... 7 = $7FFE (Space..B). */
  readonly keys = new Uint8Array(8).fill(0xff);
  /** Kempston joystick bits: 0 right, 1 left, 2 down, 3 up, 4 fire. */
  kempston = 0;
  border = 0;
  /** Speaker level now, and the edges ([t, level, ...], absolute T-states) not yet taken. */
  speaker = 0;
  edges: number[] = [];

  constructor() {
    const z = this.z;
    z.onIn = (port) => this.portIn(port);
    z.onOut = (port, v, t) => this.portOut(port, v, t);
    this.reset();
  }

  reset(): void {
    const z = this.z;
    z.mem.fill(0);
    z.mem.set(screenImage, 0x4000);
    z.mem.set(dataImage, DATA_BASE);
    z.sp = 0x5fff;
    z.iff1 = z.iff2 = 0;
    z.halted = false;
    z.im = 0;
    z.t = 0;
    z.nextInt = FRAME_T;
    this.pc = ENTRY;
    this.speaker = 0;
    this.edges = [];
  }

  private portIn(port: number): number {
    if ((port & 1) === 0) {
      let v = 0xff;
      for (let r = 0; r < 8; r++) if (!(port & (0x100 << r))) v &= this.keys[r];
      return v;
    }
    if ((port & 0xff) === 0x1f) return this.kempston;
    return 0xff;
  }

  private portOut(port: number, v: number, t: number): void {
    if (port & 1) return;
    this.border = v & 7;
    const level = (v >> 4) & 1;
    if (level !== this.speaker) {
      this.speaker = level;
      this.edges.push(t, level);
    }
  }

  /** Take the interrupt that is due: lost if interrupts are disabled (the request is only a short pulse). */
  private serviceInterrupt(): void {
    const z = this.z;
    while (z.nextInt <= z.t) z.nextInt += FRAME_T;
    if (z.iff1) {
      z.halted = false;
      z.iff1 = z.iff2 = 0;
      z.push(this.pc);
      this.pc = z.rw((z.i << 8) | ISR_VECTOR_HIGH);
      z.t += 13;
    }
  }

  /** Run until the virtual clock reaches `limit` T-states (interrupts every FRAME_T). */
  runUntil(limit: number): void {
    const z = this.z;
    let pc = this.pc;
    while (z.t < limit) {
      if (z.t >= z.nextInt) {
        this.pc = pc;
        this.serviceInterrupt();
        pc = this.pc;
      } else if (z.halted) {
        // HALT: nothing happens until the next interrupt
        if (!z.iff1) throw new Error("HALT with interrupts disabled at $" + pc.toString(16));
        z.t = z.nextInt;
        continue;
      }
      const b = B[pc];
      if (!b) throw new Error("no code at $" + pc.toString(16).toUpperCase());
      pc = b(z);
    }
    this.pc = pc;
  }

  /** Run one video frame: take the interrupt that is due, then run up to the next one (which stays pending). */
  runFrame(): void {
    const z = this.z;
    if (z.t >= z.nextInt) this.serviceInterrupt();
    this.runUntil(z.nextInt);
  }
}
