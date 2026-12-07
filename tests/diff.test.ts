// Differential test: the recompiled game (Machine) against the original Z80 code in the reference emulator (tools/z80.mjs),
// driven by the same key script. Both sides are snapshotted whenever they reach one of the CHECKPOINT addresses (where a title
// pass, a menu poll or a game pass starts) and the snapshots must be identical. The key script advances at checkpoint visits,
// not at frame boundaries, so a poll that falls a few T-states earlier or later in one side still sees the same keys.
//
//   node tests/diff.test.ts                 scripted run through title, menus and the first room
//   node tests/diff.test.ts bot:6000:3      random play for 6000 frames with seed 3
import { readFileSync } from "node:fs";
import { Z80 } from "../tools/z80.mjs";
import { Machine, FRAME_T, beeper } from "../src/z80/machine.ts";
import { Cpu } from "../src/z80/cpu.ts";
import { B } from "../src/z80/blocks.ts";

const ROWS = [["caps", "z", "x", "c", "v"], ["a", "s", "d", "f", "g"], ["q", "w", "e", "r", "t"], ["1", "2", "3", "4", "5"], ["0", "9", "8", "7", "6"], ["p", "o", "i", "u", "y"], ["enter", "l", "k", "j", "h"], ["space", "sym", "m", "n", "b"]];

type Script = [number, string][]; // [checkpoint visits, keys]

const botScript = (frames: number, seed: number): Script => {
  let s = seed >>> 0;
  const rnd = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const GAME = ["z", "x", "j", "n", "k"];
  const out: Script = [[8, ""], [2, "enter"], [8, ""], [2, "space"], [40, ""]];
  let f = 0;
  while (f < frames) {
    const keys = new Set<string>();
    const r = rnd();
    {
      const k = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < k; i++) keys.add(GAME[Math.floor(rnd() * 5)]);
      if (rnd() < 0.0003) { keys.add("q"); keys.add("sym"); }
      if (rnd() < 0.004) keys.add("space");
      if (rnd() < 0.004) keys.add("enter");
    }
    const n = 1 + Math.floor(rnd() * 8);
    out.push([n, [...keys].join("+")]);
    f += n;
    if (rnd() < 0.004) { out.push([3, "p"], [3, ""], [3, "p"], [3, ""]); f += 12; } // pause and resume
  }
  return out;
};
const arg = process.argv[2] ?? "";
const FRAMES = arg.startsWith("bot:") ? +arg.split(":")[1] : 1500;
const script: Script = arg.startsWith("bot:")
  ? botScript(FRAMES / 8, +(arg.split(":")[2] ?? 1))
  : [[8, ""], [2, "enter"], [8, ""], [2, "space"], [60, ""], [10, "x"], [10, "z"], [10, "j"], [10, "k"], [10, "n"], [10, "x+k"], [10, "z+j"], [10, ""]];

/** Key state of one side; the script advances at checkpoint visits. */
class Keys {
  down = new Set<string>();
  idx = -1;
  left = 0;
  visit(): void {
    if (--this.left > 0) return;
    this.idx++;
    const [n, k] = script[Math.min(this.idx, script.length - 1)];
    this.left = n;
    this.down = new Set(k.split("+").filter(Boolean));
  }
  half(r: number): number { let v = 0xff; ROWS[r].forEach((k, i) => { if (this.down.has(k)) v &= ~(1 << i); }); return v; }
  portIn = (p: number): number => {
    if ((p & 0xff) === 0x1f) return 0;
    if (p & 1) return 0xff;
    let v = 0xff;
    for (let r = 0; r < 8; r++) if (!(p & (0x100 << r))) v &= this.half(r);
    return v;
  };
}
const refKeys = new Keys(), portKeys = new Keys();

// regions compared: screen + attributes, the title/menu variables, the shadow buffer, entity tables and the game variables
const REGIONS: [string, number, number][] = [["screen", 0x4000, 0x5b00], ["vars63", 0x63a0, 0x63c3], ["buffer", 0x6600, 0x7aa0], ["ents", 0xb580, 0xb600], ["varsED", 0xed00, 0xee00]];
const IGNORE = new Set([0xed56, 0xed57, 0xedad]); // the interrupt tick counter and its copy legitimately differ by timing
const CHECK = new Set([0xf09a, 0xc88e, 0xc991, 0xca08, 0xcb43, 0xf023, 0xf017, 0xf01a, 0xd49e, 0xd4af, 0xf95d, 0xf966]); // game and title passes, menu polls, the pause loops
const snap = (mem: Uint8Array): Map<string, Uint8Array> => {
  const out = new Map<string, Uint8Array>();
  for (const [n, a, b] of REGIONS) { const c = mem.slice(a, b); for (let i = 0; i < c.length; i++) if (IGNORE.has(a + i)) c[i] = 0; out.set(n, c); }
  return out;
};

const ref = new Z80();
ref.mem.set(readFileSync("work/game.bin"));
ref.pc = 0xf000; ref.sp = 0x5fff; ref.mem[0x38] = 0xfb; ref.mem[0x39] = 0xc9;
ref.portIn = refKeys.portIn; ref.portOut = () => {};
const m = new Machine();
m.z.onIn = portKeys.portIn;

type Snap = { pc: number; s: Map<string, Uint8Array>; frame: number };
const refSnaps: Snap[] = [], portSnaps: Snap[] = [];
let frame = 0;
for (const a of CHECK) {
  const orig = B[a]!;
  B[a] = (z) => { portKeys.visit(); portSnaps.push({ pc: a, s: snap(z.mem), frame }); return orig(z); };
}

// the reference has no ROM: its BEEPER call ($03B5) goes through the same native routine as the port's
let refNext = FRAME_T;
const tmp = new Cpu();
const refBeeper = (): void => {
  tmp.mem = ref.mem; tmp.h = ref.h; tmp.l = ref.l; tmp.d = ref.d; tmp.e = ref.e; tmp.sp = ref.sp; tmp.t = ref.t; tmp.nextInt = refNext;
  tmp.iff1 = ref.iff1; tmp.iff2 = ref.iff2;
  ref.pc = beeper(tmp);
  ref.sp = tmp.sp; ref.t = tmp.t; refNext = tmp.nextInt; ref.iff1 = tmp.iff1; ref.iff2 = tmp.iff2;
  ref.h = tmp.h; ref.l = tmp.l; ref.d = tmp.d; ref.e = tmp.e; ref.a = tmp.a; ref.b = tmp.b; ref.c = tmp.c;
};

for (let i = 0; i < FRAMES; i++) {
  frame++;
  if (ref.t >= refNext) { while (refNext <= ref.t) refNext += FRAME_T; if (ref.iff1) ref.interrupt(); }
  while (ref.t < refNext) {
    if (CHECK.has(ref.pc)) { refKeys.visit(); refSnaps.push({ pc: ref.pc, s: snap(ref.mem), frame }); }
    if (ref.pc === 0x3b5) refBeeper(); else ref.step();
  }
  m.runFrame();
}

let bad = 0;
const n = Math.min(refSnaps.length, portSnaps.length);
for (let i = 0; i < n && !bad; i++) {
  const a = refSnaps[i], b = portSnaps[i];
  if (a.pc !== b.pc) { console.log(`checkpoint ${i}: ref at $${a.pc.toString(16)} (frame ${a.frame}) but port at $${b.pc.toString(16)} (frame ${b.frame})`); bad++; break; }
  for (const [name, base] of REGIONS) {
    const x = a.s.get(name)!, y = b.s.get(name)!;
    const list: string[] = [];
    let d = 0;
    for (let j = 0; j < x.length; j++) if (x[j] !== y[j]) { d++; if (list.length < 6) list.push(`$${(base + j).toString(16)}:${x[j].toString(16)}/${y[j].toString(16)}`); }
    if (d) { console.log(`checkpoint ${i} at $${a.pc.toString(16)} frame ${a.frame}: ${name} differs in ${d} bytes (ref/port): ${list.join(" ")}`); bad++; }
  }
}
if (Math.abs(refSnaps.length - portSnaps.length) > Math.max(6, refSnaps.length / 100)) { console.log(`checkpoint count differs: ref ${refSnaps.length}, port ${portSnaps.length}`); bad++; }
if (process.env.DEBUG_BOT) {
  const cnt = new Map<number, number>();
  for (const s of portSnaps) cnt.set(s.pc, (cnt.get(s.pc) ?? 0) + 1);
  console.log("port checkpoint visits:", [...cnt].map(([a, c]) => a.toString(16) + ":" + c).join(" "), "last frames:", portSnaps.slice(-3).map((s) => s.pc.toString(16) + "@" + s.frame).join(" "), "pc", m.pc.toString(16));
}
console.log(bad ? "FAIL" : `OK: ${n} checkpoints identical over ${frame} frames`);
process.exit(bad ? 1 : 0);
