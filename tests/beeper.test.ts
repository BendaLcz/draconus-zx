// The native ROM BEEPER ($03B5): HL = 437500/f - 30.125, DE = f * seconds (Complete Spectrum ROM Disassembly).
import { Cpu } from "../src/z80/cpu.ts";
import { beeper } from "../src/z80/machine.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string): void => { console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`); if (!ok) fail++; };

for (const [f, secs] of [[440, 0.5], [1000, 0.2], [110, 0.3]] as const) {
  const z = new Cpu();
  const hl = Math.round(437500 / f - 30.125), de = Math.round(f * secs);
  z.hl = hl; z.de = de; z.sp = 0x7000; z.ww(0x7000, 0x1234); z.mem[0x5c48] = 0x38; z.iff1 = 1;
  const edges: number[] = [];
  z.onOut = (_p, v, t) => edges.push(t, (v >> 4) & 1);
  const ret = beeper(z);
  const n = edges.length / 2;
  const span = edges[edges.length - 2] - edges[0];
  const measured = (n - 1) / 2 / (span / 3.5e6); // cycles per second between first and last edge
  check(`${f} Hz x ${secs} s`, ret === 0x1234 && Math.abs(measured - f) / f < 0.01 && Math.abs((z.t / 3.5e6) - secs) / secs < 0.02 && z.iff1 === 1,
    `returned $${ret.toString(16)}, ${n} edges, ${measured.toFixed(1)} Hz, ${(z.t / 3.5e6).toFixed(3)} s, border ${(z.mem[0x5c48] & 0x38) >> 3}`);
}
console.log(fail ? "FAIL" : "OK");
process.exit(fail ? 1 : 0);
