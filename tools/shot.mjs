// node tools/shot.mjs <frames> <out.png>  : boot the original and screenshot after N frames
import { boot, frame, png } from "./machine.mjs";
const m = boot(); frame(m, +(process.argv[2] ?? 100));
png(m, process.argv[3] ?? "work/shot.png", 2);
console.log("pc", m.pc.toString(16), "rom pcs", [...m.romCalls.keys()].map((v) => v.toString(16)).join(" "));
