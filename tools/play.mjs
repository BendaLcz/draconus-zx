// node tools/play.mjs "<script>" out-prefix   script: "frames:keys,frames:keys,...|shot" e.g. "100:,5:space,200:,shot"
// keys: names joined by '+'. Writes work/shots/<prefix>_<n>.png for each 'shot'.
import { boot, frame, png } from "./machine.mjs";
const ROWS = [["caps","z","x","c","v"],["a","s","d","f","g"],["q","w","e","r","t"],["1","2","3","4","5"],["0","9","8","7","6"],["p","o","i","u","y"],["enter","l","k","j","h"],["space","sym","m","n","b"]];
export const down = new Set();
export function attach(m) {
  m.portIn = (p) => {
    if ((p & 0xff) === 0x1f) return 0; // kempston: none
    if ((p & 0xff) !== 0xfe) return 0xff;
    let v = 0xff;
    for (let r = 0; r < 8; r++) if (!(p & (0x100 << r))) ROWS[r].forEach((k, i) => { if (down.has(k)) v &= ~(1 << i); });
    return v;
  };
}
if (process.argv[1].endsWith("play.mjs")) {
  const m = boot(); attach(m); let n = 0; const pre = process.argv[3] ?? "play";
  for (const step of process.argv[2].split(",")) {
    if (step === "shot") { png(m, `work/shots/${pre}_${n++}.png`, 2); continue; }
    const [f, k] = step.split(":"); down.clear(); (k ?? "").split("+").filter(Boolean).forEach((x) => down.add(x)); frame(m, +f);
  }
  console.log("pc", m.pc.toString(16), "frames", m.frames);
}
