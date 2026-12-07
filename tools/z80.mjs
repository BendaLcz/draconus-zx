// Compact Z80 emulator (documented + common undocumented IXH/IXL ops). Analysis aid only.
export class Z80 {
  constructor() {
    this.mem = new Uint8Array(65536);
    this.a = 0xff; this.f = 0xff; this.b = 0; this.c = 0; this.d = 0; this.e = 0; this.h = 0; this.l = 0;
    this.a2 = 0; this.f2 = 0; this.b2 = 0; this.c2 = 0; this.d2 = 0; this.e2 = 0; this.h2 = 0; this.l2 = 0;
    this.ix = 0; this.iy = 0; this.sp = 0xffff; this.pc = 0; this.i = 0; this.r = 0;
    this.iff1 = 0; this.iff2 = 0; this.im = 0; this.halted = false; this.t = 0;
    this.keys = new Uint8Array(8).fill(0xff); // half-row bits, 0 = pressed
    this.portOut = null; // (port,val,t)
    this.portIn = null;
    this.parity = new Uint8Array(256);
    for (let i = 0; i < 256; i++) { let p = 1, v = i; while (v) { p ^= v & 1; v >>= 1; } this.parity[i] = p; }
  }
  get bc() { return (this.b << 8) | this.c; } set bc(v) { this.b = (v >> 8) & 255; this.c = v & 255; }
  get de() { return (this.d << 8) | this.e; } set de(v) { this.d = (v >> 8) & 255; this.e = v & 255; }
  get hl() { return (this.h << 8) | this.l; } set hl(v) { this.h = (v >> 8) & 255; this.l = v & 255; }
  get af() { return (this.a << 8) | this.f; } set af(v) { this.a = (v >> 8) & 255; this.f = v & 255; }
  rb(a) { return this.mem[a & 0xffff]; }
  wb(a, v) { a &= 0xffff; if (a >= 0x4000) this.mem[a] = v; else if (this.romWrite) this.mem[a] = v; }
  rw(a) { return this.rb(a) | (this.rb(a + 1) << 8); }
  ww(a, v) { this.wb(a, v & 255); this.wb(a + 1, v >> 8); }
  fetch() { const v = this.mem[this.pc]; this.pc = (this.pc + 1) & 0xffff; return v; }
  fetch16() { const l = this.fetch(); return l | (this.fetch() << 8); }
  push(v) { this.sp = (this.sp - 2) & 0xffff; this.ww(this.sp, v); }
  pop() { const v = this.rw(this.sp); this.sp = (this.sp + 2) & 0xffff; return v; }
  inPort(p) {
    if (this.portIn) { const r = this.portIn(p); if (r !== undefined) return r; }
    if ((p & 1) === 0) { let v = 0xff; for (let r = 0; r < 8; r++) if (!(p & (0x100 << r))) v &= this.keys[r]; return v; }
    return 0xff;
  }
  outPort(p, v) { if (this.portOut) this.portOut(p, v, this.t); }
  // flags: S Z Y H X P N C = 7..0
  szp(v) { return (v & 0xa8) | (v === 0 ? 0x40 : 0) | (this.parity[v] ? 4 : 0); }
  reg(n) { switch (n) { case 0: return this.b; case 1: return this.c; case 2: return this.d; case 3: return this.e; case 4: return this.h; case 5: return this.l; case 7: return this.a; } }
  setReg(n, v) { switch (n) { case 0: this.b = v; break; case 1: this.c = v; break; case 2: this.d = v; break; case 3: this.e = v; break; case 4: this.h = v; break; case 5: this.l = v; break; case 7: this.a = v; break; } }
  alu(op, v) {
    const a = this.a; let r;
    switch (op) {
      case 0: r = a + v; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) + (v & 15)) & 16) | ((~(a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | (r >> 8 & 1); this.a = r & 255; break;
      case 1: { const c = this.f & 1; r = a + v + c; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) + (v & 15) + c) & 16) | ((~(a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | (r >> 8 & 1); this.a = r & 255; break; }
      case 2: r = a - v; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) - (v & 15)) & 16) | (((a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | 2 | (r >> 8 & 1); this.a = r & 255; break;
      case 3: { const c = this.f & 1; r = a - v - c; this.f = (r & 0xa8) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) - (v & 15) - c) & 16) | (((a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | 2 | (r >> 8 & 1); this.a = r & 255; break; }
      case 4: this.a = a & v; this.f = this.szp(this.a) | 16; break;
      case 5: this.a = a ^ v; this.f = this.szp(this.a); break;
      case 6: this.a = a | v; this.f = this.szp(this.a); break;
      case 7: r = a - v; this.f = (v & 0x28) | (r & 0x80) | ((r & 255) === 0 ? 0x40 : 0) | (((a & 15) - (v & 15)) & 16) | (((a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | 2 | (r >> 8 & 1); break;
    }
  }
  inc8(v) { const r = (v + 1) & 255; this.f = (this.f & 1) | (r & 0xa8) | (r === 0 ? 0x40 : 0) | (((v & 15) + 1) & 16) | (v === 0x7f ? 4 : 0); return r; }
  dec8(v) { const r = (v - 1) & 255; this.f = (this.f & 1) | (r & 0xa8) | (r === 0 ? 0x40 : 0) | (((v & 15) - 1) & 16) | (v === 0x80 ? 4 : 0) | 2; return r; }
  add16(a, b) { const r = a + b; this.f = (this.f & 0xc4) | ((r >> 8) & 0x28) | (((a & 0xfff) + (b & 0xfff)) & 0x1000 ? 16 : 0) | (r >> 16 & 1); return r & 0xffff; }
  adc16(b) { const a = this.hl, c = this.f & 1, r = a + b + c; this.f = ((r >> 8) & 0xa8) | ((r & 0xffff) === 0 ? 0x40 : 0) | (((a & 0xfff) + (b & 0xfff) + c) & 0x1000 ? 16 : 0) | ((~(a ^ b) & (a ^ r) & 0x8000) ? 4 : 0) | (r >> 16 & 1); this.hl = r & 0xffff; }
  sbc16(b) { const a = this.hl, c = this.f & 1, r = a - b - c; this.f = ((r >> 8) & 0xa8) | ((r & 0xffff) === 0 ? 0x40 : 0) | (((a & 0xfff) - (b & 0xfff) - c) & 0x1000 ? 16 : 0) | (((a ^ b) & (a ^ r) & 0x8000) ? 4 : 0) | 2 | (r >> 16 & 1); this.hl = r & 0xffff; }
  cond(n) { const f = this.f; switch (n) { case 0: return !(f & 0x40); case 1: return !!(f & 0x40); case 2: return !(f & 1); case 3: return !!(f & 1); case 4: return !(f & 4); case 5: return !!(f & 4); case 6: return !(f & 0x80); case 7: return !!(f & 0x80); } }
  rp(n) { switch (n) { case 0: return this.bc; case 1: return this.de; case 2: return this.hl; case 3: return this.sp; } }
  setRp(n, v) { switch (n) { case 0: this.bc = v; break; case 1: this.de = v; break; case 2: this.hl = v; break; case 3: this.sp = v; break; } }
  rot(k, v) {
    let r, c;
    switch (k) {
      case 0: c = v >> 7; r = ((v << 1) | c) & 255; break; // RLC
      case 1: c = v & 1; r = (v >> 1) | (c << 7); break; // RRC
      case 2: c = v >> 7; r = ((v << 1) | (this.f & 1)) & 255; break; // RL
      case 3: c = v & 1; r = (v >> 1) | ((this.f & 1) << 7); break; // RR
      case 4: c = v >> 7; r = (v << 1) & 255; break; // SLA
      case 5: c = v & 1; r = (v >> 1) | (v & 0x80); break; // SRA
      case 6: c = v >> 7; r = ((v << 1) | 1) & 255; break; // SLL
      case 7: c = v & 1; r = v >> 1; break; // SRL
    }
    this.f = this.szp(r) | c; return r;
  }
  interrupt() {
    if (!this.iff1) return false;
    if (this.halted) this.pc = (this.pc + 1) & 0xffff; this.halted = false; this.iff1 = this.iff2 = 0;
    this.push(this.pc);
    if (this.im === 2) this.pc = this.rw((this.i << 8) | 0xff); else this.pc = 0x38;
    this.t += 13; return true;
  }
  step() {
    if (this.halted) { this.t += 4; return; }
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
    const op = this.fetch();
    this.exec(op);
  }
  // index-register helpers
  exec(op, idx) {
    // idx: undefined | 'ix' | 'iy'
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
    const getIdx = () => idx === 'ix' ? this.ix : this.iy;
    const setIdx = (v) => { if (idx === 'ix') this.ix = v & 0xffff; else this.iy = v & 0xffff; };
    const rr = (n) => (idx && n === 2) ? getIdx() : this.rp(n);
    const srr = (n, v) => { if (idx && n === 2) setIdx(v); else this.setRp(n, v); };
    // read reg r with IXH/IXL substitution (only when no memory operand)
    const r8 = (n) => { if (idx && n === 4) return getIdx() >> 8; if (idx && n === 5) return getIdx() & 255; return this.reg(n); };
    const sr8 = (n, v) => { if (idx && n === 4) setIdx((getIdx() & 255) | (v << 8)); else if (idx && n === 5) setIdx((getIdx() & 0xff00) | v); else this.setReg(n, v); };
    let ea = 0;
    const mem = () => { // address of (HL) / (IX+d)
      if (idx) { const d = this.fetch(); ea = (getIdx() + (d << 24 >> 24)) & 0xffff; return ea; }
      return this.hl;
    };
    if (op === 0xdd || op === 0xfd) { // prefix
      this.t += 4; this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
      const n = this.fetch(); return this.exec(n, op === 0xdd ? 'ix' : 'iy');
    }
    if (op === 0xed) {
      this.t += 4; this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
      return this.execED(this.fetch());
    }
    if (op === 0xcb) {
      this.t += 4; this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
      let addr = 0;
      if (idx) { const d = this.fetch(); addr = (getIdx() + (d << 24 >> 24)) & 0xffff; }
      const o = this.fetch(); const cx = o >> 6, cy = (o >> 3) & 7, cz = o & 7;
      const get = () => idx ? this.rb(addr) : (cz === 6 ? this.rb(this.hl) : this.reg(cz));
      const put = (v) => { if (idx) { this.wb(addr, v); if (cz !== 6) this.setReg(cz, v); } else if (cz === 6) this.wb(this.hl, v); else this.setReg(cz, v); };
      const v = get();
      if (cx === 0) put(this.rot(cy, v));
      else if (cx === 1) { const m = v & (1 << cy); this.f = (this.f & 1) | 16 | (m ? 0 : 0x44) | (cy === 7 && m ? 0x80 : 0) | (v & 0x28); }
      else if (cx === 2) put(v & ~(1 << cy));
      else put(v | (1 << cy));
      this.t += (idx || cz === 6) ? 12 : 4; return;
    }
    this.t += 4;
    switch (x) {
      case 0:
        switch (z) {
          case 0:
            if (y === 0) break;
            if (y === 1) { let t = this.a2; this.a2 = this.a; this.a = t; t = this.f2; this.f2 = this.f; this.f = t; break; }
            if (y === 2) { const d = this.fetch() << 24 >> 24; this.b = (this.b - 1) & 255; if (this.b) { this.pc = (this.pc + d) & 0xffff; this.t += 5; } this.t += 4; break; }
            if (y === 3) { const d = this.fetch() << 24 >> 24; this.pc = (this.pc + d) & 0xffff; this.t += 8; break; }
            { const d = this.fetch() << 24 >> 24; if (this.cond(y - 4)) { this.pc = (this.pc + d) & 0xffff; this.t += 5; } this.t += 3; } break;
          case 1:
            if (q === 0) { srr(p, this.fetch16()); this.t += 6; }
            else { const r = this.add16(rr(2), rr(p)); srr(2, r); this.t += 7; }
            break;
          case 2:
            switch (y) {
              case 0: this.wb(this.bc, this.a); this.t += 3; break;
              case 1: this.a = this.rb(this.bc); this.t += 3; break;
              case 2: this.wb(this.de, this.a); this.t += 3; break;
              case 3: this.a = this.rb(this.de); this.t += 3; break;
              case 4: { const a = this.fetch16(); this.ww(a, rr(2)); this.t += 12; break; }
              case 5: { const a = this.fetch16(); srr(2, this.rw(a)); this.t += 12; break; }
              case 6: { const a = this.fetch16(); this.wb(a, this.a); this.t += 9; break; }
              case 7: { const a = this.fetch16(); this.a = this.rb(a); this.t += 9; break; }
            } break;
          case 3: srr(p, ((q ? -1 : 1) + rr(p)) & 0xffff); this.t += 2; break;
          case 4:
            if (y === 6) { const a = mem(); this.wb(a, this.inc8(this.rb(a))); this.t += idx ? 11 : 7; }
            else sr8(y, this.inc8(r8(y)));
            break;
          case 5:
            if (y === 6) { const a = mem(); this.wb(a, this.dec8(this.rb(a))); this.t += idx ? 11 : 7; }
            else sr8(y, this.dec8(r8(y)));
            break;
          case 6:
            if (y === 6) { const a = mem(); this.wb(a, this.fetch()); this.t += idx ? 8 : 6; }
            else { sr8(y, this.fetch()); this.t += 3; }
            break;
          case 7:
            switch (y) {
              case 0: { const c = this.a >> 7; this.a = ((this.a << 1) | c) & 255; this.f = (this.f & 0xc4) | (this.a & 0x28) | c; break; }
              case 1: { const c = this.a & 1; this.a = (this.a >> 1) | (c << 7); this.f = (this.f & 0xc4) | (this.a & 0x28) | c; break; }
              case 2: { const c = this.a >> 7; this.a = ((this.a << 1) | (this.f & 1)) & 255; this.f = (this.f & 0xc4) | (this.a & 0x28) | c; break; }
              case 3: { const c = this.a & 1; this.a = (this.a >> 1) | ((this.f & 1) << 7); this.f = (this.f & 0xc4) | (this.a & 0x28) | c; break; }
              case 4: { // DAA
                let a = this.a, c = this.f & 1, adj = 0;
                if ((this.f & 16) || (a & 15) > 9) adj |= 6;
                if (c || a > 0x99) { adj |= 0x60; c = 1; }
                let r; let h;
                if (this.f & 2) { r = (a - adj) & 255; h = ((this.f & 16) && (a & 15) < 6) ? 16 : 0; }
                else { r = (a + adj) & 255; h = (a & 15) > 9 ? 16 : 0; }
                this.a = r; this.f = this.szp(r) | (this.f & 2) | h | c; break; }
              case 5: this.a ^= 255; this.f = (this.f & 0xc5) | (this.a & 0x28) | 0x12; break;
              case 6: this.f = (this.f & 0xc4) | (this.a & 0x28) | 1; break;
              case 7: this.f = (this.f & 0xc4) | (this.a & 0x28) | ((this.f & 1) ? 16 : 0) | ((this.f & 1) ^ 1); break;
            } break;
        } break;
      case 1:
        if (op === 0x76) { this.halted = true; this.pc = (this.pc - 1) & 0xffff; break; }
        if (y === 6) { const a = mem(); this.wb(a, this.reg(z)); this.t += idx ? 8 : 3; }
        else if (z === 6) { const a = mem(); this.setReg(y, this.rb(a)); this.t += idx ? 8 : 3; }
        else sr8(y, r8(z));
        break;
      case 2:
        if (z === 6) { const a = mem(); this.alu(y, this.rb(a)); this.t += idx ? 8 : 3; }
        else this.alu(y, r8(z));
        break;
      case 3:
        switch (z) {
          case 0: this.t++; if (this.cond(y)) { this.pc = this.pop(); this.t += 6; } break;
          case 1:
            if (q === 0) {
              const v = this.pop(); this.t += 6;
              if (p === 3) this.af = v; else srr(p, v);
            } else {
              switch (p) {
                case 0: this.pc = this.pop(); this.t += 6; break;
                case 1: { let t = this.b; this.b = this.b2; this.b2 = t; t = this.c; this.c = this.c2; this.c2 = t; t = this.d; this.d = this.d2; this.d2 = t; t = this.e; this.e = this.e2; this.e2 = t; t = this.h; this.h = this.h2; this.h2 = t; t = this.l; this.l = this.l2; this.l2 = t; break; }
                case 2: this.pc = rr(2); break;
                case 3: this.sp = rr(2); this.t += 2; break;
              }
            } break;
          case 2: { const a = this.fetch16(); if (this.cond(y)) this.pc = a; this.t += 6; break; }
          case 3:
            switch (y) {
              case 0: this.pc = this.fetch16(); this.t += 6; break;
              case 2: { const n = this.fetch(); this.outPort((this.a << 8) | n, this.a); this.t += 7; break; }
              case 3: { const n = this.fetch(); this.a = this.inPort((this.a << 8) | n); this.t += 7; break; }
              case 4: { const t = this.rw(this.sp); this.ww(this.sp, rr(2)); srr(2, t); this.t += 15; break; }
              case 5: { const t = this.de; this.de = this.hl; this.hl = t; break; }
              case 6: this.iff1 = this.iff2 = 0; break;
              case 7: this.iff1 = this.iff2 = 1; break;
            } break;
          case 4: { const a = this.fetch16(); if (this.cond(y)) { this.push(this.pc); this.pc = a; this.t += 7; } this.t += 6; break; }
          case 5:
            if (q === 0) { this.push(p === 3 ? this.af : rr(p)); this.t += 7; }
            else if (p === 0) { const a = this.fetch16(); this.push(this.pc); this.pc = a; this.t += 13; }
            break;
          case 6: this.alu(y, this.fetch()); this.t += 3; break;
          case 7: this.push(this.pc); this.pc = y * 8; this.t += 7; break;
        } break;
    }
  }
  execED(op) {
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
    this.t += 4;
    if (x === 1) {
      switch (z) {
        case 0: { const v = this.inPort(this.bc); if (y !== 6) this.setReg(y, v); this.f = (this.f & 1) | this.szp(v); this.t += 4; break; }
        case 1: this.outPort(this.bc, y === 6 ? 0 : this.reg(y)); this.t += 4; break;
        case 2: if (q) this.adc16(this.rp(p)); else this.sbc16(this.rp(p)); this.t += 7; break;
        case 3: { const a = this.fetch16(); if (q) this.setRp(p, this.rw(a)); else this.ww(a, this.rp(p)); this.t += 12; break; }
        case 4: { const v = this.a; this.a = 0; this.alu(2, v); break; }
        case 5: this.pc = this.pop(); this.iff1 = this.iff2; this.t += 6; break;
        case 6: this.im = [0, 0, 1, 2][y & 3]; break;
        case 7:
          switch (y) {
            case 0: this.i = this.a; break; case 1: this.r = this.a; break;
            case 2: this.a = this.i; this.f = (this.f & 1) | this.szp(this.a) & 0xe8 | (this.iff2 ? 4 : 0); break;
            case 3: this.a = this.r; this.f = (this.f & 1) | this.szp(this.a) & 0xe8 | (this.iff2 ? 4 : 0); break;
            case 4: { const m = this.rb(this.hl); this.wb(this.hl, ((this.a << 4) | (m >> 4)) & 255); this.a = (this.a & 0xf0) | (m & 15); this.f = (this.f & 1) | this.szp(this.a); break; }
            case 5: { const m = this.rb(this.hl); this.wb(this.hl, ((m << 4) | (this.a & 15)) & 255); this.a = (this.a & 0xf0) | (m >> 4); this.f = (this.f & 1) | this.szp(this.a); break; }
          }
          break;
      }
      return;
    }
    if (x === 2 && z < 4 && y >= 4) {
      const rep = y >= 6;
      switch (z) {
        case 0: { // LDI/LDD
          const v = this.rb(this.hl); this.wb(this.de, v);
          const d = y & 1 ? -1 : 1; this.hl = (this.hl + d) & 0xffff; this.de = (this.de + d) & 0xffff; this.bc = (this.bc - 1) & 0xffff;
          const n = v + this.a; this.f = (this.f & 0xc1) | (this.bc ? 4 : 0) | (n & 8) | ((n & 2) << 4);
          this.t += 8;
          if (rep && this.bc) { this.pc = (this.pc - 2) & 0xffff; this.t += 5; }
          break; }
        case 1: { // CPI/CPD
          const v = this.rb(this.hl); const r = (this.a - v) & 255;
          const d = y & 1 ? -1 : 1; this.hl = (this.hl + d) & 0xffff; this.bc = (this.bc - 1) & 0xffff;
          const h = ((this.a & 15) - (v & 15)) & 16;
          this.f = (this.f & 1) | 2 | (r & 0x80) | (r === 0 ? 0x40 : 0) | h | (this.bc ? 4 : 0);
          this.t += 8;
          if (rep && this.bc && r !== 0) { this.pc = (this.pc - 2) & 0xffff; this.t += 5; }
          break; }
        case 2: { const v = this.inPort(this.bc); this.wb(this.hl, v); this.b = (this.b - 1) & 255; const d = y & 1 ? -1 : 1; this.hl = (this.hl + d) & 0xffff; this.f = (this.f & 0x01) | (this.b === 0 ? 0x40 : 0) | 2 | (this.b & 0x80); this.t += 8; if (rep && this.b) { this.pc = (this.pc - 2) & 0xffff; this.t += 5; } break; }
        case 3: { const v = this.rb(this.hl); this.b = (this.b - 1) & 255; this.outPort(this.bc, v); const d = y & 1 ? -1 : 1; this.hl = (this.hl + d) & 0xffff; this.f = (this.f & 0x01) | (this.b === 0 ? 0x40 : 0) | 2 | (this.b & 0x80); this.t += 8; if (rep && this.b) { this.pc = (this.pc - 2) & 0xffff; this.t += 5; } break; }
      }
    }
  }
}
