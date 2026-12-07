// Recursive-descent listing. Roots: $F000 (main), ISR $FF1B, jump table $CE00.., plus any given on the command line (hex, comma separated).
// Output: work/static.txt (listing), work/code_mask.bin (1 = instruction start, 2 = operand byte), prints stats.
import { readFileSync, writeFileSync } from "node:fs"; import { dis } from "./dis.mjs";
const mem = new Uint8Array(65536); mem.set(readFileSync("work/game.bin"));
const seen = new Uint8Array(65536), starts = new Set(), labels = new Map();
const q = [0xf000, 0xff1b, 0xfdfd, 0xff01];
for (let a = 0xce00; a < 0xce80; a += 3) if (mem[a] === 0xc3) q.push(a);
for (let a = 0xfd00; a < 0xfe00; a += 1) if (mem[a] === 0xc3 && mem[a + 2] > 0x60 && mem[a - 3] === 0xc3) q.push(a);
q.push(...(process.argv[2] ?? "").split(",").filter(Boolean).map((x) => parseInt(x, 16)));
const LO = 0x6400;
while (q.length) {
  let a = q.pop();
  while (a >= LO && a < 0x10000 && !seen[a]) {
    const d = dis(mem, a); if (d.text.startsWith("db")) break;
    seen[a] = 1; starts.add(a); for (let i = 1; i < d.len; i++) seen[a + i] = 2;
    const t = d.text, mt = /\$([0-9A-F]{4})$/.exec(t);
    if (/^(call|jp|jr|djnz)/.test(t) && mt) { const tg = parseInt(mt[1], 16); q.push(tg); labels.set(tg, (labels.get(tg) || 0) + 1); }
    if (/^(jp \$|jr \$|ret$|reti|retn|jp \(|rst)/.test(t)) break;
    a += d.len;
  }
}
const hex = (v) => v.toString(16).toUpperCase().padStart(4, "0"), out = []; let prev = -1;
for (let a = LO; a < 0x10000; a++) if (starts.has(a)) {
  const d = dis(mem, a); if (a !== prev) out.push("");
  if (labels.has(a)) out.push(`L${hex(a)}:`);
  out.push(`  ${hex(a)}  ${[...mem.subarray(a, a + d.len)].map((v) => v.toString(16).padStart(2, "0")).join(" ").padEnd(11)} ${d.text}`);
  prev = a + d.len;
}
writeFileSync("work/static.txt", out.join("\n")); writeFileSync("work/code_mask.bin", seen);
let code = 0; const ranges = []; let s = -1;
for (let a = LO; a <= 0x10000; a++) { const c = a < 0x10000 && seen[a]; if (c && s < 0) s = a; if (!c && s >= 0) { ranges.push([s, a - 1]); s = -1; } }
for (let a = LO; a < 0x10000; a++) if (seen[a]) code++;
console.log("code bytes", code, "labels", labels.size);
// merge ranges closer than 16 bytes for a coarse map
const merged = []; for (const r of ranges) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] < 24) l[1] = r[1]; else merged.push([...r]); }
console.log(merged.map(([a, b]) => hex(a) + "-" + hex(b)).join(" "));
