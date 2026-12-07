// Parse a .tap file and dump its data blocks to work/
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
mkdirSync("work", { recursive: true });
const d = readFileSync(process.argv[2] ?? "Underwurlde.tap");
let i = 0, n = 0;
while (i < d.length) {
  const len = d[i] | (d[i + 1] << 8);
  const b = d.subarray(i + 2, i + 2 + len);
  if (b[0] === 0) console.log("header", b[1], b.subarray(2, 12).toString(), "len", b[12] | (b[13] << 8), "p1", b[14] | (b[15] << 8));
  else { writeFileSync(`work/block${n}.bin`, b.subarray(1, len - 1)); console.log("data block", n, len - 2); }
  n++; i += 2 + len;
}
