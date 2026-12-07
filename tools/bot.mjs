// node tools/bot.mjs [frames] [seed] : plays the original (reference emulator) with random input and records every
// executed instruction address in work/exec.bin (merged with earlier runs). tools/transpile.mjs adds the instructions
// that static descent missed as extra roots, so rarely used code is covered as well.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Z80 } from "./z80.mjs";
const FRAMES = +(process.argv[2] ?? 20000), SEED = +(process.argv[3] ?? 1);
let s = SEED >>> 0; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
const ROWS = [["caps", "z", "x", "c", "v"], ["a", "s", "d", "f", "g"], ["q", "w", "e", "r", "t"], ["1", "2", "3", "4", "5"], ["0", "9", "8", "7", "6"], ["p", "o", "i", "u", "y"], ["enter", "l", "k", "j", "h"], ["space", "sym", "m", "n", "b"]];
const down = new Set();
const half = (r) => { let v = 0xff; ROWS[r].forEach((k, i) => { if (down.has(k)) v &= ~(1 << i); }); return v; };
const m = new Z80(); m.mem.set(readFileSync("work/game.bin")); m.pc = 0xf000; m.sp = 0x5fff; m.mem[0x38] = 0xfb; m.mem[0x39] = 0xc9;
m.portIn = (p) => { if ((p & 0xff) === 0x1f) return 0; if (p & 1) return 0xff; let v = 0xff; for (let r = 0; r < 8; r++) if (!(p & (0x100 << r))) v &= half(r); return v; };
m.portOut = () => {};
const ex = existsSync("work/exec.bin") ? readFileSync("work/exec.bin") : Buffer.alloc(65536);
const step = m.step.bind(m);
m.step = () => { if (m.pc === 0x3b5) { m.pc = m.pop(); m.t += 20000; return; } ex[m.pc] = 1; step(); };
const GAME = ["z", "x", "j", "n", "k"]; // keyboard option: left right up down fire
let next = 69888;
let held = [], until = 0;
for (let f = 0; f < FRAMES; f++) {
  if (f >= until) {
    down.clear();
    const r = rnd();
    if (f < 400) { if (r < 0.3) down.add("enter"); else if (r < 0.6) down.add("space"); else if (r < 0.7) down.add("1"); }
    else {
      // mostly play: a direction plus maybe fire; sometimes weird keys (pause, abort combos, menu keys)
      const k = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < k; i++) down.add(GAME[Math.floor(rnd() * 5)]);
      if (rnd() < 0.02) down.add("p");
      if (rnd() < 0.004) { down.add("q"); down.add("sym"); }
      if (rnd() < 0.01) down.add("space");
      if (rnd() < 0.01) down.add("enter");
    }
    until = f + 1 + Math.floor(rnd() * 25);
  }
  if (m.t >= next) { while (next <= m.t) next += 69888; if (m.iff1) m.interrupt(); }
  while (m.t < next) m.step();
}
writeFileSync("work/exec.bin", ex);
let c = 0; for (const v of ex) c += v;
console.log("executed instruction starts:", c, "pc now", m.pc.toString(16));
