// Z80 disassembler (library + CLI: node dis.mjs start end [image])
const R = ["b","c","d","e","h","l","(hl)","a"], RP = ["bc","de","hl","sp"], RP2 = ["bc","de","hl","af"], CC = ["nz","z","nc","c","po","pe","p","m"], AL = ["add a,","adc a,","sub ","sbc a,","and ","xor ","or ","cp "], ROT = ["rlc","rrc","rl","rr","sla","sra","sll","srl"];
const h2 = (v) => "$" + v.toString(16).toUpperCase().padStart(2, "0"), h4 = (v) => "$" + v.toString(16).toUpperCase().padStart(4, "0");
export function dis(mem, pc) {
  const s = pc; const b = () => mem[pc++ & 0xffff]; const w = () => { const l = b(); return l | (b() << 8); }; const sd = () => { const d = b() << 24 >> 24; return d; };
  let idx = "", op = b();
  const ix = () => idx; 
  if (op === 0xdd || op === 0xfd) { idx = op === 0xdd ? "ix" : "iy"; op = b(); }
  const hl = idx || "hl"; const r = (n) => n === 6 ? (idx ? `(${idx}${(() => { const d = sd(); return (d < 0 ? "-" : "+") + h2(Math.abs(d)); })()})` : "(hl)") : (idx && n === 4 ? idx + "h" : idx && n === 5 ? idx + "l" : R[n]);
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
  let t;
  if (op === 0xcb && !idx) { const o = b(); const cx = o >> 6, cy = (o >> 3) & 7, cz = o & 7; t = cx === 0 ? `${ROT[cy]} ${R[cz]}` : `${["", "bit", "res", "set"][cx]} ${cy},${R[cz]}`; }
  else if (op === 0xcb) { const d = sd(); const o = b(); const cx = o >> 6, cy = (o >> 3) & 7, cz = o & 7; const m = `(${idx}${d < 0 ? "-" : "+"}${h2(Math.abs(d))})`; t = (cx === 0 ? `${ROT[cy]} ${m}` : `${["", "bit", "res", "set"][cx]} ${cy},${m}`) + (cz !== 6 && cx !== 1 ? "," + R[cz] : ""); }
  else if (op === 0xed) {
    const o = b(), ex = o >> 6, ey = (o >> 3) & 7, ez = o & 7, ep = ey >> 1, eq = ey & 1;
    if (ex === 1) t = [() => `in ${ey === 6 ? "f" : R[ey]},(c)`, () => `out (c),${ey === 6 ? "0" : R[ey]}`, () => eq ? `adc hl,${RP[ep]}` : `sbc hl,${RP[ep]}`, () => eq ? `ld ${RP[ep]},(${h4(w())})` : `ld (${h4(w())}),${RP[ep]}`, () => "neg", () => eq ? "reti" : "retn", () => `im ${[0, 0, 1, 2][ey & 3]}`, () => ["ld i,a", "ld r,a", "ld a,i", "ld a,r", "rrd", "rld", "nop", "nop"][ey]][ez]();
    else if (ex === 2 && ez < 4 && ey >= 4) t = [["ldi", "ldd", "ldir", "lddr"], ["cpi", "cpd", "cpir", "cpdr"], ["ini", "ind", "inir", "indr"], ["outi", "outd", "otir", "otdr"]][ez][ey - 4];
    else t = "db $ED," + h2(o);
  }
  else if (x === 0) {
    t = [() => y === 0 ? "nop" : y === 1 ? "ex af,af'" : y === 2 ? (() => { const d = sd(); return `djnz ${h4((pc + d) & 0xffff)}`; })() : y === 3 ? (() => { const d = sd(); return `jr ${h4((pc + d) & 0xffff)}`; })() : (() => { const d = sd(); return `jr ${CC[y - 4]},${h4((pc + d) & 0xffff)}`; })(),
      () => q ? `add ${hl},${p === 2 ? hl : RP[p]}` : `ld ${p === 2 ? hl : RP[p]},${h4(w())}`,
      () => [() => `ld (bc),a`, () => `ld a,(bc)`, () => `ld (de),a`, () => `ld a,(de)`, () => `ld (${h4(w())}),${hl}`, () => `ld ${hl},(${h4(w())})`, () => `ld (${h4(w())}),a`, () => `ld a,(${h4(w())})`][y](),
      () => `${q ? "dec" : "inc"} ${p === 2 ? hl : RP[p]}`, () => `inc ${r(y)}`, () => `dec ${r(y)}`, () => { const rr = r(y); return `ld ${rr},${h2(b())}`; },
      () => ["rlca", "rrca", "rla", "rra", "daa", "cpl", "scf", "ccf"][y]][z]();
  }
  else if (x === 1) { if (op === 0x76) t = "halt"; else if (z === 6) { const c = r(6); t = `ld ${R[y]},${c}`; } else if (y === 6) { const a = r(6); t = `ld ${a},${R[z]}`; } else { t = `ld ${r(y)},${r(z)}`; } }
  else if (x === 2) t = AL[y] + r(z);
  else t = [() => `ret ${CC[y]}`, () => q ? ["ret", "exx", `jp (${hl})`, `ld sp,${hl}`][p] : `pop ${p === 2 ? hl : RP2[p]}`, () => `jp ${CC[y]},${h4(w())}`,
    () => [() => `jp ${h4(w())}`, () => "", () => `out (${h2(b())}),a`, () => `in a,(${h2(b())})`, () => `ex (sp),${hl}`, () => "ex de,hl", () => "di", () => "ei"][y](), () => `call ${CC[y]},${h4(w())}`,
    () => q ? (p === 0 ? `call ${h4(w())}` : "db " + h2(op)) : `push ${p === 2 ? hl : RP2[p]}`, () => AL[y] + h2(b()), () => `rst ${h2(y * 8)}`][z]();
  return { len: (pc - s) & 0xffff, text: t };
}
if (process.argv[1].endsWith("dis.mjs") && process.argv[2]) {
  const fs = await import("node:fs");
  const mem = new Uint8Array(65536); mem.set(fs.readFileSync(process.argv[4] ?? "work/ram.bin"));
  let a = parseInt(process.argv[2], 16); const e = parseInt(process.argv[3], 16);
  while (a < e) { const d = dis(mem, a); const bytes = [...mem.subarray(a, a + d.len)].map((v) => v.toString(16).padStart(2, "0")).join(" "); console.log(`${h4(a)}  ${bytes.padEnd(12)} ${d.text}`); a += d.len; }
}
