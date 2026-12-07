// node --experimental-strip-types tools/screens.ts : README screenshots rendered by the port itself (docs/img/*.png)
import { Machine } from "../src/z80/machine.ts";
import { png } from "./machine.mjs";

const ROWS = [["caps", "z", "x", "c", "v"], ["a", "s", "d", "f", "g"], ["q", "w", "e", "r", "t"], ["1", "2", "3", "4", "5"], ["0", "9", "8", "7", "6"], ["p", "o", "i", "u", "y"], ["enter", "l", "k", "j", "h"], ["space", "sym", "m", "n", "b"]];
const m = new Machine();
const shot = (name: string): void => png({ mem: m.z.mem }, `docs/img/${name}.png`, 2);
const play = (frames: number, keys = ""): void => {
  m.keys.fill(0xff);
  for (const key of keys.split("+").filter(Boolean)) ROWS.forEach((row, r) => { const i = row.indexOf(key); if (i >= 0) m.keys[r] &= ~(1 << i); });
  for (let i = 0; i < frames; i++) m.runFrame();
};
shot("loading");
play(55);
shot("title");
play(10, "enter");
play(40);
shot("options");
play(10, "space");
play(150);
shot("room");
// walk right to the next room
play(120, "x");
shot("room2");
console.log("screens written to docs/img");
