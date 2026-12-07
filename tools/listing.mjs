// Trace-driven listing: disassemble only addresses that were actually executed (work/exec.bin).
import { readFileSync, writeFileSync } from "node:fs"; import { dis } from "./dis.mjs";
const mem = new Uint8Array(65536); mem.set(readFileSync("work/game.bin"));
const ex = readFileSync("work/exec.bin");
const targets = new Set(); const lines = [];
for (let a = 0; a < 65536; a++) if (ex[a]) { const d = dis(mem, a); const m = /(?:call|jp|jr|djnz)[^$]*\$([0-9A-F]{4})/.exec(d.text); if (m) targets.add(parseInt(m[1], 16)); }
let prevEnd = -1;
for (let a = 0; a < 65536; a++) if (ex[a]) {
  const d = dis(mem, a); if (a !== prevEnd) lines.push("");
  if (targets.has(a)) lines.push(`L${a.toString(16).toUpperCase()}:`);
  lines.push(`  ${a.toString(16).toUpperCase().padStart(4, "0")}  ${[...mem.subarray(a, a + d.len)].map((v) => v.toString(16).padStart(2, "0")).join(" ").padEnd(11)} ${d.text}`);
  prevEnd = a + d.len;
}
writeFileSync("work/listing.txt", lines.join("\n")); console.log(lines.length, "lines");
