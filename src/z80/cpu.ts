/**
 * Register file, flag arithmetic and memory of the Z80 as used by the recompiled blocks (blocks.ts).
 * The flag formulas (including the undocumented bits 3 and 5) are the ones of tools/z80.mjs, which the port was
 * verified against; memory is the Spectrum's 64 KB with the 16 KB ROM area read-only (and empty: the game only
 * calls one ROM routine, BEEPER at $03B5, which is implemented natively in machine.ts).
 */
const PARITY = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let p = 1, v = i;
  while (v) { p ^= v & 1; v >>= 1; }
  PARITY[i] = p;
}

export class Cpu {
  mem = new Uint8Array(0x10000);
  a = 0xff; f = 0xff; b = 0; c = 0; d = 0; e = 0; h = 0; l = 0;
  a2 = 0; f2 = 0; b2 = 0; c2 = 0; d2 = 0; e2 = 0; h2 = 0; l2 = 0;
  ix = 0; iy = 0; sp = 0xffff; i = 0; r = 0;
  iff1 = 0; iff2 = 0; im = 0; halted = false;
  /** T-states since power-on (the virtual clock). */
  t = 0;
  /** Time of the next maskable interrupt (every 69888 T-states, once per video frame). */
  nextInt = 69888;
  /** Port hooks: set by the machine. */
  onIn: (port: number) => number = () => 0xff;
  onOut: (port: number, v: number, t: number) => void = () => {};

  get bc(): number { return (this.b << 8) | this.c; }
  set bc(v: number) { this.b = (v >> 8) & 255; this.c = v & 255; }
  get de(): number { return (this.d << 8) | this.e; }
  set de(v: number) { this.d = (v >> 8) & 255; this.e = v & 255; }
  get hl(): number { return (this.h << 8) | this.l; }
  set hl(v: number) { this.h = (v >> 8) & 255; this.l = v & 255; }
  get af(): number { return (this.a << 8) | this.f; }
  set af(v: number) { this.a = (v >> 8) & 255; this.f = v & 255; }
  get ixh(): number { return this.ix >> 8; }
  set ixh(v: number) { this.ix = ((v & 255) << 8) | (this.ix & 255); }
  get ixl(): number { return this.ix & 255; }
  set ixl(v: number) { this.ix = (this.ix & 0xff00) | (v & 255); }
  get iyh(): number { return this.iy >> 8; }
  set iyh(v: number) { this.iy = ((v & 255) << 8) | (this.iy & 255); }
  get iyl(): number { return this.iy & 255; }
  set iyl(v: number) { this.iy = (this.iy & 0xff00) | (v & 255); }

  wb(a: number, v: number): void { if (a >= 0x4000) this.mem[a] = v; }
  rw(a: number): number { return this.mem[a] | (this.mem[(a + 1) & 0xffff] << 8); }
  ww(a: number, v: number): void { this.wb(a, v & 255); this.wb((a + 1) & 0xffff, (v >> 8) & 255); }
  push(v: number): void { this.sp = (this.sp - 2) & 0xffff; this.ww(this.sp, v); }
  pop(): number { const v = this.rw(this.sp); this.sp = (this.sp + 2) & 0xffff; return v; }
  inp(port: number): number { return this.onIn(port); }
  outp(port: number, v: number): void { this.onOut(port, v, this.t); }

  szp(v: number): number { return (v & 0xa8) | (v === 0 ? 0x40 : 0) | (PARITY[v] ? 4 : 0); }

  alu(op: number, v: number): void {
    const a = this.a;
    let r: number;
    switch (op) {
      case 0: r = a + v; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) + (v & 15)) & 16) | ((~(a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | ((r >> 8) & 1); this.a = r & 255; break;
      case 1: { const c = this.f & 1; r = a + v + c; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) + (v & 15) + c) & 16) | ((~(a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | ((r >> 8) & 1); this.a = r & 255; break; }
      case 2: r = a - v; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) - (v & 15)) & 16) | (((a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | 2 | ((r >> 8) & 1); this.a = r & 255; break;
      case 3: { const c = this.f & 1; r = a - v - c; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) - (v & 15) - c) & 16) | (((a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | 2 | ((r >> 8) & 1); this.a = r & 255; break; }
      case 4: this.a = a & v; this.f = this.szp(this.a) | 16; break;
      case 5: this.a = a ^ v; this.f = this.szp(this.a); break;
      case 6: this.a = a | v; this.f = this.szp(this.a); break;
      default: r = a - v; this.f = (v & 0x28) | (r & 0x80) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) - (v & 15)) & 16) | (((a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | 2 | ((r >> 8) & 1); break;
    }
  }
  inc8(v: number): number { const r = (v + 1) & 255; this.f = (this.f & 1) | (r & 0xa8) | (r === 0 ? 0x40 : 0) | (((v & 15) + 1) & 16) | (v === 0x7f ? 4 : 0); return r; }
  dec8(v: number): number { const r = (v - 1) & 255; this.f = (this.f & 1) | (r & 0xa8) | (r === 0 ? 0x40 : 0) | (((v & 15) - 1) & 16) | (v === 0x80 ? 4 : 0) | 2; return r; }
  add16(a: number, b: number): number { const r = a + b; this.f = (this.f & 0xc4) | ((r >> 8) & 0x28) | ((((a & 0xfff) + (b & 0xfff)) & 0x1000) ? 16 : 0) | ((r >> 16) & 1); return r & 0xffff; }
  adc16(b: number): void { const a = this.hl, c = this.f & 1, r = a + b + c; this.f = ((r >> 8) & 0xa8) | ((r & 0xffff) === 0 ? 0x40 : 0) | ((((a & 0xfff) + (b & 0xfff) + c) & 0x1000) ? 16 : 0) | ((~(a ^ b) & (a ^ r) & 0x8000) ? 4 : 0) | ((r >> 16) & 1); this.hl = r & 0xffff; }
  sbc16(b: number): void { const a = this.hl, c = this.f & 1, r = a - b - c; this.f = ((r >> 8) & 0xa8) | ((r & 0xffff) === 0 ? 0x40 : 0) | ((((a & 0xfff) - (b & 0xfff) - c) & 0x1000) ? 16 : 0) | (((a ^ b) & (a ^ r) & 0x8000) ? 4 : 0) | 2 | ((r >> 16) & 1); this.hl = r & 0xffff; }

  /** CB-prefix rotates and shifts (0 RLC, 1 RRC, 2 RL, 3 RR, 4 SLA, 5 SRA, 6 SLL, 7 SRL). */
  rot(k: number, v: number): number {
    let r: number, c: number;
    switch (k) {
      case 0: c = v >> 7; r = ((v << 1) | c) & 255; break;
      case 1: c = v & 1; r = (v >> 1) | (c << 7); break;
      case 2: c = v >> 7; r = ((v << 1) | (this.f & 1)) & 255; break;
      case 3: c = v & 1; r = (v >> 1) | ((this.f & 1) << 7); break;
      case 4: c = v >> 7; r = (v << 1) & 255; break;
      case 5: c = v & 1; r = (v >> 1) | (v & 0x80); break;
      case 6: c = v >> 7; r = ((v << 1) | 1) & 255; break;
      default: c = v & 1; r = v >> 1; break;
    }
    this.f = this.szp(r) | c;
    return r;
  }
  bit(n: number, v: number): void { const m = v & (1 << n); this.f = (this.f & 1) | 16 | (m ? 0 : 0x44) | (n === 7 && m ? 0x80 : 0) | (v & 0x28); }

  rlca(): void { const c = this.a >> 7; this.a = ((this.a << 1) | c) & 255; this.f = (this.f & 0xc4) | (this.a & 0x28) | c; }
  rrca(): void { const c = this.a & 1; this.a = (this.a >> 1) | (c << 7); this.f = (this.f & 0xc4) | (this.a & 0x28) | c; }
  rla(): void { const c = this.a >> 7; this.a = ((this.a << 1) | (this.f & 1)) & 255; this.f = (this.f & 0xc4) | (this.a & 0x28) | c; }
  rra(): void { const c = this.a & 1; this.a = (this.a >> 1) | ((this.f & 1) << 7); this.f = (this.f & 0xc4) | (this.a & 0x28) | c; }
  daa(): void {
    const a = this.a;
    let c = this.f & 1, adj = 0;
    if ((this.f & 16) || (a & 15) > 9) adj |= 6;
    if (c || a > 0x99) { adj |= 0x60; c = 1; }
    let r: number, h: number;
    if (this.f & 2) { r = (a - adj) & 255; h = ((this.f & 16) && (a & 15) < 6) ? 16 : 0; }
    else { r = (a + adj) & 255; h = (a & 15) > 9 ? 16 : 0; }
    this.a = r;
    this.f = this.szp(r) | (this.f & 2) | h | c;
  }
  cpl(): void { this.a ^= 255; this.f = (this.f & 0xc5) | (this.a & 0x28) | 0x12; }
  scf(): void { this.f = (this.f & 0xc4) | (this.a & 0x28) | 1; }
  ccf(): void { this.f = (this.f & 0xc4) | (this.a & 0x28) | ((this.f & 1) ? 16 : 0) | ((this.f & 1) ^ 1); }
  rrd(): void { const m = this.mem[this.hl]; this.wb(this.hl, ((this.a << 4) | (m >> 4)) & 255); this.a = (this.a & 0xf0) | (m & 15); this.f = (this.f & 1) | this.szp(this.a); }
  rld(): void { const m = this.mem[this.hl]; this.wb(this.hl, ((m << 4) | (this.a & 15)) & 255); this.a = (this.a & 0xf0) | (m >> 4); this.f = (this.f & 1) | this.szp(this.a); }

  exAf(): void { let t = this.a2; this.a2 = this.a; this.a = t; t = this.f2; this.f2 = this.f; this.f = t; }
  exx(): void {
    let t = this.b; this.b = this.b2; this.b2 = t;
    t = this.c; this.c = this.c2; this.c2 = t;
    t = this.d; this.d = this.d2; this.d2 = t;
    t = this.e; this.e = this.e2; this.e2 = t;
    t = this.h; this.h = this.h2; this.h2 = t;
    t = this.l; this.l = this.l2; this.l2 = t;
  }

  /** LDI (dir = 1) / LDD (dir = -1). The 16 T-states are added by the block (measured), not here. */
  ldi(dir: number): void {
    const v = this.mem[this.hl];
    this.wb(this.de, v);
    this.hl = (this.hl + dir) & 0xffff;
    this.de = (this.de + dir) & 0xffff;
    this.bc = (this.bc - 1) & 0xffff;
    const n = v + this.a;
    this.f = (this.f & 0xc1) | (this.bc ? 4 : 0) | (n & 8) | ((n & 2) << 4);
  }
  /**
   * LDIR / LDDR: 21 T-states per repeated iteration, 16 for the last. Returns false when it stopped early because an
   * interrupt is due (the real instruction is re-executed after the interrupt: the caller returns to its own address).
   */
  ldr(dir: number): boolean {
    for (;;) {
      this.ldi(dir);
      this.t += 16;
      if (!this.bc) return true;
      this.t += 5;
      if (this.iff1 && this.t >= this.nextInt) return false;
    }
  }
  cpi(dir: number): void {
    const v = this.mem[this.hl];
    const r = (this.a - v) & 255;
    this.hl = (this.hl + dir) & 0xffff;
    this.bc = (this.bc - 1) & 0xffff;
    const h = ((this.a & 15) - (v & 15)) & 16;
    this.f = (this.f & 1) | 2 | (r & 0x80) | (r === 0 ? 0x40 : 0) | h | (this.bc ? 4 : 0);
  }
  cpr(dir: number): boolean {
    for (;;) {
      this.cpi(dir);
      this.t += 16;
      if (!this.bc || (this.f & 0x40)) return true;
      this.t += 5;
      if (this.iff1 && this.t >= this.nextInt) return false;
    }
  }
}
