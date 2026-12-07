// node tools/cover.mjs "<play script>" : records executed addresses into work/exec.bin (OR-ed into existing) and prints the call targets
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { boot, frame } from "./machine.mjs";
import { attach, down } from "./play.mjs";
const m = boot(); attach(m);
const ex = existsSync("work/exec.bin") ? readFileSync("work/exec.bin") : Buffer.alloc(65536);
const step = m.step.bind(m);
m.step = () => { ex[m.pc] = 1; step(); };
for (const s of process.argv[2].split(",")) { const [f, k] = s.split(":"); down.clear(); (k ?? "").split("+").filter(Boolean).forEach((x) => down.add(x)); frame(m, +f); }
writeFileSync("work/exec.bin", ex);
let c = 0; for (const v of ex) c += v; console.log("covered bytes", c);
