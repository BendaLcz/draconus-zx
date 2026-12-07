// Static recompiler: Draconus Z80 code (work/game.bin) -> src/z80/blocks.ts (one TypeScript function per basic block)
// and src/data/gameData.ts (the data image with every instruction byte zeroed).
//
//   node tools/transpile.mjs [extra-root-hex,...]
//
// Roots: $F000 (main), $FF1B (interrupt), $FF01/$FDFD, the $CE00 jump table, the $F10A script-opcode table and
// whatever is in work/roots.txt (addresses found by tracing). Every block reads/writes the shared 64 KB `mem` through
// the Cpu object (src/z80/cpu.ts); T-states are measured per instruction with the reference emulator (tools/z80.mjs)
// so the sound timing and frame pacing stay exact.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Z80 } from "./z80.mjs";

const mem = new Uint8Array(65536);
mem.set(readFileSync("work/game.bin"));
const hex4 = (v) => "0x" + v.toString(16).toUpperCase().padStart(4, "0");
const LO = 0x6400; // everything below is data (screen, font, variables) or ROM

// ---------------------------------------------------------------- instruction decoder / emitter
const CONDS = ["(z.f & 0x40) === 0", "(z.f & 0x40) !== 0", "(z.f & 1) === 0", "(z.f & 1) !== 0", "(z.f & 4) === 0", "(z.f & 4) !== 0", "(z.f & 0x80) === 0", "(z.f & 0x80) !== 0"];
const RPN = ["bc", "de", "hl", "sp"];
const s8 = (v) => (v << 24) >> 24;

/** Decode the instruction at `a`. Returns {len, lines, kind, target?, cond?, io?} ; kind: null (falls through) | jp | jpcc | call | callcc | ret | retcc | jphl | rst | halt | jr | jrcc | djnz */
function decode(a) {
  let pc = a;
  const fetch = () => mem[pc++ & 0xffff];
  const fetch16 = () => { const l = fetch(); return l | (fetch() << 8); };
  let idx = null, op = fetch();
  if (op === 0xdd || op === 0xfd) { idx = op === 0xdd ? "ix" : "iy"; op = fetch(); }
  const res = { len: 0, lines: [], kind: null };
  const L = (s) => res.lines.push(s);
  const ih = idx ? `z.${idx}h` : "z.h", il = idx ? `z.${idx}l` : "z.l";
  const HLR = idx ? `z.${idx}` : "z.hl";
  const setHL = (v) => `${HLR} = ${v};`;
  // register read / write with IXH/IXL substitution (only when no memory operand is involved)
  const rd = (n) => ["z.b", "z.c", "z.d", "z.e", ih, il, null, "z.a"][n];
  const rdPlain = (n) => ["z.b", "z.c", "z.d", "z.e", "z.h", "z.l", null, "z.a"][n];
  const wr = (n, v) => `${["z.b", "z.c", "z.d", "z.e", ih, il, null, "z.a"][n]} = ${v};`;
  const wrPlain = (n, v) => `${["z.b", "z.c", "z.d", "z.e", "z.h", "z.l", null, "z.a"][n]} = ${v};`;
  let ea = null; // address expression for (HL)/(IX+d)
  const memAddr = () => { if (idx) { const d = s8(fetch()); ea = `((z.${idx} + ${d}) & 0xffff)`; } else ea = "z.hl"; return ea; };
  const rp = (n) => (n === 2 ? HLR : `z.${RPN[n]}`);
  const setRp = (n, v) => (n === 2 ? `${HLR} = ${v};` : `z.${RPN[n]} = ${v};`);
  const done = () => { res.len = (pc - a) & 0xffff; return res; };

  if (op === 0xed) {
    const o = fetch(), x = o >> 6, y = (o >> 3) & 7, zz = o & 7, p = y >> 1, q = y & 1;
    if (x === 1) {
      switch (zz) {
        case 0: L(`{ const v = z.inp(z.bc); ${y !== 6 ? wrPlain(y, "v") : ""} z.f = (z.f & 1) | z.szp(v); }`); res.io = true; break;
        case 1: L(`z.outp(z.bc, ${y === 6 ? "0" : rdPlain(y)});`); res.io = true; break;
        case 2: L(q ? `z.adc16(z.${RPN[p]});` : `z.sbc16(z.${RPN[p]});`); break;
        case 3: { const n = fetch16(); L(q ? `z.${RPN[p]} = z.rw(${hex4(n)});` : `z.ww(${hex4(n)}, z.${RPN[p]});`); break; }
        case 4: L("{ const v = z.a; z.a = 0; z.alu(2, v); }"); break;
        case 5: res.kind = "ret"; L("z.iff1 = z.iff2;"); break;
        case 6: L(`z.im = ${[0, 0, 1, 2][y & 3]};`); break;
        case 7:
          switch (y) {
            case 0: L("z.i = z.a;"); break;
            case 1: L("z.r = z.a;"); break;
            case 2: L("z.a = z.i; z.f = (z.f & 1) | (z.szp(z.a) & 0xe8) | (z.iff2 ? 4 : 0);"); break;
            case 3: L("z.a = z.r; z.f = (z.f & 1) | (z.szp(z.a) & 0xe8) | (z.iff2 ? 4 : 0);"); break;
            case 4: L("z.rrd();"); break;
            case 5: L("z.rld();"); break;
          }
          break;
      }
    } else if (x === 2 && zz < 4 && y >= 4) {
      const rep = y >= 6, dir = y & 1 ? -1 : 1;
      if (zz === 0) L(rep ? `z.ldr(${dir});` : `z.ldi(${dir});`);
      else if (zz === 1) L(rep ? `z.cpr(${dir});` : `z.cpi(${dir});`);
      else throw new Error("ini/outi at " + a.toString(16));
      res.rep = rep;
    } else throw new Error("unsupported ED " + o.toString(16) + " at " + a.toString(16));
    return done();
  }
  if (op === 0xcb) {
    let d = 0; if (idx) d = s8(fetch());
    const o = fetch(), cx = o >> 6, cy = (o >> 3) & 7, cz = o & 7;
    const addr = idx ? `((z.${idx} + ${d}) & 0xffff)` : "z.hl";
    const mrd = idx || cz === 6;
    const get = mrd ? `z.mem[${addr}]` : rdPlain(cz);
    const put = (v) => (mrd ? `z.wb(${addr}, ${v});` + (idx && cz !== 6 ? ` ${wrPlain(cz, v)}` : "") : wrPlain(cz, v));
    if (cx === 0) L(`{ const r = z.rot(${cy}, ${get}); ${mrd ? `z.wb(${addr}, r);` + (idx && cz !== 6 ? ` ${wrPlain(cz, "r")}` : "") : wrPlain(cz, "r")} }`);
    else if (cx === 1) L(`z.bit(${cy}, ${get});`);
    else if (cx === 2) L(put(`${get} & ${(~(1 << cy)) & 255}`));
    else L(put(`${get} | ${1 << cy}`));
    return done();
  }
  const x = op >> 6, y = (op >> 3) & 7, zz = op & 7, p = y >> 1, q = y & 1;
  switch (x) {
    case 0:
      switch (zz) {
        case 0:
          if (y === 0) { /* nop */ }
          else if (y === 1) L("z.exAf();");
          else {
            const d = s8(fetch()); res.target = (pc + d) & 0xffff;
            res.kind = y === 2 ? "djnz" : y === 3 ? "jr" : "jrcc"; if (y >= 4) res.cond = CONDS[y - 4];
          }
          break;
        case 1: if (q === 0) L(setRp(p, hex4(fetch16()))); else L(`${HLR} = z.add16(${HLR}, ${rp(p)});`); break;
        case 2:
          switch (y) {
            case 0: L("z.wb(z.bc, z.a);"); break;
            case 1: L("z.a = z.mem[z.bc];"); break;
            case 2: L("z.wb(z.de, z.a);"); break;
            case 3: L("z.a = z.mem[z.de];"); break;
            case 4: L(`z.ww(${hex4(fetch16())}, ${HLR});`); break;
            case 5: L(`${HLR} = z.rw(${hex4(fetch16())});`); break;
            case 6: L(`z.wb(${hex4(fetch16())}, z.a);`); break;
            case 7: L(`z.a = z.mem[${hex4(fetch16())}];`); break;
          }
          break;
        case 3: L(setRp(p, `(${rp(p)} ${q ? "-" : "+"} 1) & 0xffff`)); break;
        case 4: if (y === 6) { const ad = memAddr(); L(`z.wb(${ad}, z.inc8(z.mem[${ad}]));`); } else L(wr(y, `z.inc8(${rd(y)})`)); break;
        case 5: if (y === 6) { const ad = memAddr(); L(`z.wb(${ad}, z.dec8(z.mem[${ad}]));`); } else L(wr(y, `z.dec8(${rd(y)})`)); break;
        case 6:
          if (y === 6) { const ad = memAddr(); L(`z.wb(${ad}, ${fetch()});`); } else L(wr(y, fetch()));
          break;
        case 7:
          L(["z.rlca();", "z.rrca();", "z.rla();", "z.rra();", "z.daa();", "z.cpl();", "z.scf();", "z.ccf();"][y]);
          break;
      }
      break;
    case 1:
      if (op === 0x76) { res.kind = "halt"; break; }
      if (y === 6) { const ad = memAddr(); L(`z.wb(${ad}, ${rdPlain(zz)});`); }
      else if (zz === 6) { const ad = memAddr(); L(wrPlain(y, `z.mem[${ad}]`)); }
      else L(wr(y, rd(zz)));
      break;
    case 2:
      if (zz === 6) { const ad = memAddr(); L(`z.alu(${y}, z.mem[${ad}]);`); } else L(`z.alu(${y}, ${rd(zz)});`);
      break;
    case 3:
      switch (zz) {
        case 0: res.kind = "retcc"; res.cond = CONDS[y]; break;
        case 1:
          if (q === 0) { if (p === 3) L("z.af = z.pop();"); else L(setRp(p, "z.pop()")); }
          else if (p === 0) res.kind = "ret";
          else if (p === 1) L("z.exx();");
          else if (p === 2) { res.kind = "jphl"; res.reg = HLR; }
          else L("z.sp = " + HLR + ";");
          break;
        case 2: res.target = fetch16(); res.kind = "jpcc"; res.cond = CONDS[y]; break;
        case 3:
          switch (y) {
            case 0: res.target = fetch16(); res.kind = "jp"; break;
            case 2: L(`z.outp((z.a << 8) | ${fetch()}, z.a);`); res.io = true; break;
            case 3: L(`z.a = z.inp((z.a << 8) | ${fetch()});`); res.io = true; break;
            case 4: L(`{ const t = z.rw(z.sp); z.ww(z.sp, ${HLR}); ${HLR} = t; }`); break;
            case 5: L("{ const t = z.de; z.de = z.hl; z.hl = t; }"); break;
            case 6: L("z.iff1 = z.iff2 = 0;"); break;
            case 7: L("z.iff1 = z.iff2 = 1;"); break;
          }
          break;
        case 4: res.target = fetch16(); res.kind = "callcc"; res.cond = CONDS[y]; break;
        case 5:
          if (q === 0) L(`z.push(${p === 3 ? "z.af" : rp(p)});`);
          else if (p === 0) { res.target = fetch16(); res.kind = "call"; }
          else throw new Error("bad prefix at " + a.toString(16));
          break;
        case 6: L(`z.alu(${y}, ${fetch()});`); break;
        case 7: res.target = y * 8; res.kind = "rst"; break;
      }
      break;
  }
  return done();
}

// ---------------------------------------------------------------- timing measurement with the reference emulator
function measure(a, d) {
  const bytes = mem.subarray(a, a + d.len);
  const run = (f, b) => {
    const m = new Z80(); m.mem.set(bytes, 0x8000); m.pc = 0x8000; m.sp = 0xc000; m.a = 1; m.f = f; m.b = b; m.c = 1; m.h = 0x90; m.l = 0; m.d = 0x90; m.e = 0x10;
    m.step(); return m.t;
  };
  if (d.rep) return { t0: 0, t1: 0 }; // ldir & co. add their own T-states at run time
  if (!["jpcc", "callcc", "retcc", "jrcc", "djnz"].includes(d.kind)) return { t0: run(0, 2), t1: 0 };
  const ts = [run(0, 2), run(0xff, 2), run(0, 1), run(0xff, 1)];
  return { t0: Math.min(...ts), t1: Math.max(...ts) };
}

// ---------------------------------------------------------------- discovery of code
const roots = new Set([0xf000, 0xff1b, 0xfdfd, 0xff01, 0xf009]);
for (let a = 0xce00; a < 0xce80; a += 3) if (mem[a] === 0xc3) roots.add(a);
for (let a = 0xc000; a < 0xc00f; a += 3) if (mem[a] === 0xc3) roots.add(a);
for (let a = 0xc460; a < 0xc472; a += 3) if (mem[a] === 0xc3) roots.add(a);
for (let a = 0xfd00; a < 0xfe00; a++) if (mem[a] === 0xc3 && mem[a - 3] === 0xc3 && mem[a + 3] === 0xc3) roots.add(a);
roots.add(0xff04); roots.add(0xff16); roots.add(0xfada); // IM 1 helper and a tiny routine reached only through data
for (let a = 0xf10a; a < 0xf116; a += 2) roots.add(mem[a] | (mem[a + 1] << 8)); // script opcode jump table (jp (ix) at $F6D8)
if (existsSync("work/roots.txt")) for (const t of readFileSync("work/roots.txt", "utf8").split(/\s+/).filter(Boolean)) roots.add(parseInt(t, 16));
for (const t of (process.argv[2] ?? "").split(",").filter(Boolean)) roots.add(parseInt(t, 16));

const instr = new Map(); // addr -> decoded
const leaders = new Set(roots);
function descend(start) {
  const work = [start];
  while (work.length) {
    let a = work.pop();
    while (a >= LO && a < 0x10000 && !instr.has(a)) {
      let d;
      try { d = decode(a); } catch (e) { console.warn("stop at", a.toString(16), e.message); break; }
      instr.set(a, d);
      if (d.rep) leaders.add(a); // LDIR & co. are interruptible: the block returns to its own start when an interrupt is due
      const next = (a + d.len) & 0xffff;
      if (d.target !== undefined && d.kind !== "rst") { if (d.target >= LO) { leaders.add(d.target); work.push(d.target); } }
      if (["jpcc", "jrcc", "djnz", "callcc", "retcc", "call"].includes(d.kind) || d.kind === "halt") { leaders.add(next); }
      if (["jp", "jr", "ret", "jphl", "rst"].includes(d.kind)) break;
      a = next;
    }
  }
}
for (const r of roots) descend(r);
// code that was actually executed by the bot (tools/bot.mjs) but not found statically (data-driven dispatch)
let extra = 0;
if (existsSync("work/exec.bin")) {
  const ex = readFileSync("work/exec.bin");
  for (let a = LO; a < 0x10000; a++) if (ex[a] && !instr.has(a)) { leaders.add(a); descend(a); extra++; }
}
console.log("roots", roots.size, "extra roots from traces", extra);

// ---------------------------------------------------------------- emission
const out = [];
out.push("// GENERATED by tools/transpile.mjs from the tape's Z80 code. Do not edit.");
out.push('import type { Cpu } from "./cpu.ts";');
out.push("export type Block = (z: Cpu) => number;");
out.push("export const B: (Block | undefined)[] = new Array(0x10000);");
let nBlocks = 0, nInstr = 0;
const codeMask = new Uint8Array(65536);
for (const lead of [...leaders].sort((x, y) => x - y)) {
  if (!instr.has(lead)) { console.warn("leader without code", lead.toString(16)); continue; }
  const body = []; let a = lead, acc = 0, ended = false;
  const flush = () => { if (acc) { body.push(`z.t += ${acc};`); acc = 0; } };
  while (!ended) {
    const d = instr.get(a);
    if (!d) { body.push(`throw new Error("fell into unknown code at ${hex4(a)}");`); break; }
    nInstr++; codeMask[a] = 1; for (let i = 1; i < d.len; i++) codeMask[a + i] = 2;
    const { t0, t1 } = measure(a, d);
    const next = (a + d.len) & 0xffff;
    const tag = `/* ${hex4(a).slice(2)} */`;
    if (d.io) { acc += t0; flush(); }
    else acc += d.rep ? 0 : t0;
    if (d.rep) { body.push(`${tag} if (!${d.lines[0].replace(/;$/, "")}) return ${hex4(a)};`); } // ldir etc. add their own T-states and report whether an interrupt cut them short
    else if (d.lines.length) body.push(`${tag} ${d.lines.join(" ")}`);
    switch (d.kind) {
      case null: break;
      case "jp": case "jr": flush(); body.push(`return ${hex4(d.target)};`); ended = true; break;
      case "jpcc": case "jrcc": {
        body.push(`if (${d.cond}) { z.t += ${acc + (t1 - t0)}; return ${hex4(d.target)}; }`);
        flush(); body.push(`return ${hex4(next)};`); ended = true; break;
      }
      case "djnz": {
        body.push(`z.b = (z.b - 1) & 255;`);
        body.push(`if (z.b !== 0) { z.t += ${acc + (t1 - t0)}; return ${hex4(d.target)}; }`);
        flush(); body.push(`return ${hex4(next)};`); ended = true; break;
      }
      case "call": flush(); body.push(`z.push(${hex4(next)}); return ${hex4(d.target)};`); ended = true; break;
      case "callcc":
        body.push(`if (${d.cond}) { z.t += ${acc + (t1 - t0)}; z.push(${hex4(next)}); return ${hex4(d.target)}; }`);
        flush(); body.push(`return ${hex4(next)};`); ended = true; break;
      case "ret": flush(); body.push("return z.pop();"); ended = true; break;
      case "retcc":
        body.push(`if (${d.cond}) { z.t += ${acc + (t1 - t0)}; return z.pop(); }`);
        flush(); body.push(`return ${hex4(next)};`); ended = true; break;
      case "jphl": flush(); body.push(`return ${d.lines.length ? "" : ""}${/dd|fd/.test(mem[a].toString(16)) ? (mem[a] === 0xdd ? "z.ix" : "z.iy") : "z.hl"};`); ended = true; break;
      case "rst": flush(); body.push(`z.push(${hex4(next)}); return ${hex4(d.target)};`); ended = true; break;
      case "halt": flush(); body.push(`z.halted = true; return ${hex4(next)};`); ended = true; break;
    }
    if (ended) break;
    a = next;
    if (leaders.has(a)) { flush(); body.push(`return ${hex4(a)};`); break; }
  }
  out.push(`B[${hex4(lead)}] = (z) => {\n  ${body.join("\n  ")}\n};`);
  nBlocks++;
}
writeFileSync("src/z80/blocks.ts", out.join("\n") + "\n");
writeFileSync("work/code_mask.bin", codeMask);

// ---------------------------------------------------------------- data image (including the code bytes, which the game also reads as data), $5B00..$FFFF
const BASE = 0x5b00;
const img = Buffer.from(mem.subarray(BASE));
// NOTE: instruction bytes are kept: the title copies 28 bytes of its own code ($C6AD) as pseudo-random star data.
// also keep the loading screen ($4000..$5AFF) for the intro picture
const scr = Buffer.from(mem.subarray(0x4000, 0x5b00));
// the tape's screen bytes $4010.. hold the loader's `jp $6600`; they are scrubbed by the title's first clear anyway
const b64 = (b) => b.toString("base64");
writeFileSync("src/data/gameData.ts", `// GENERATED by tools/transpile.mjs: RAM image $${BASE.toString(16)}..$FFFF after the tape loader, including the code bytes, which the game also reads as data.\nexport const DATA_BASE = 0x${BASE.toString(16)};\nexport const DATA_B64 = "${b64(img)}";\nexport const SCREEN_B64 = "${b64(scr)}";\n`);
console.log("blocks", nBlocks, "instructions", nInstr, "code bytes", codeMask.reduce((s, v) => s + (v ? 1 : 0), 0));
