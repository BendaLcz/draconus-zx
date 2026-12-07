// node tools/shot_port.ts "<script>" <prefix> : run the recompiled game on a key script; 'shot' steps write work/shots/<prefix>_<n>.png
import { Machine } from "../src/z80/machine.ts";
import { png } from "./machine.mjs";
const ROWS = [["caps", "z", "x", "c", "v"], ["a", "s", "d", "f", "g"], ["q", "w", "e", "r", "t"], ["1", "2", "3", "4", "5"], ["0", "9", "8", "7", "6"], ["p", "o", "i", "u", "y"], ["enter", "l", "k", "j", "h"], ["space", "sym", "m", "n", "b"]];
const m = new Machine();
let n = 0;
for (const step of (process.argv[2] ?? "").split(",")) {
  if (step === "shot") { png({ mem: m.z.mem }, `work/shots/${process.argv[3] ?? "port"}_${n++}.png`, 2); continue; }
  const [f, k] = step.split(":");
  m.keys.fill(0xff);
  for (const key of (k ?? "").split("+").filter(Boolean)) ROWS.forEach((row, r) => { const i = row.indexOf(key); if (i >= 0) m.keys[r] &= ~(1 << i); });
  for (let i = 0; i < +f; i++) m.runFrame();
}
console.log("frames t", m.z.t, "pc", m.pc.toString(16), "edges", m.edges.length / 2);
