import { readFileSync } from "node:fs";
import { Z80 } from "./z80.mjs";
const m = new Z80(); m.mem.set(readFileSync("work/game.bin"));
m.mem[0x38]=0xfb; m.mem[0x39]=0xc9;
const roms = new Map(), ports = new Map();
m.portIn = (p) => { const k = p.toString(16); ports.set(k, (ports.get(k)||0)+1); return 0xff; };
m.portOut = (p,v) => { const k = "o"+(p&0xff).toString(16); ports.set(k,(ports.get(k)||0)+1); };
m.pc = 0x6600; m.sp = 0x5fff;
let n=0; const fr = Number(process.argv[2]||50);
for (let f=0; f<fr; f++){ const end=m.t+69888; m.interrupt(); while(m.t<end){ if(m.pc<0x4000&&m.pc!==0x38&&m.pc!==0x39) roms.set(m.pc,(roms.get(m.pc)||0)+1); m.step(); } }
console.log("pc",m.pc.toString(16),"sp",m.sp.toString(16),"im",m.im,"iff",m.iff1);
console.log("rom pcs",[...roms].slice(0,20).map(([a,c])=>a.toString(16)+":"+c).join(" "));
console.log("ports",[...ports].join(" "));
