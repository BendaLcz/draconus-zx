// Draws the PWA icons (public/icons): the hero breathing fire, cut out of the game's loading picture (the screen at $4000 in
// work/game.bin) and set on the mossy stone of the touch keys. `node tools/icons.mjs`
import { readFileSync, mkdirSync } from "node:fs";
import { writePng } from "./png.mjs";

const game = readFileSync("work/game.bin");
const PAL = [[0, 0, 0], [0, 0, 215], [215, 0, 0], [215, 0, 215], [0, 215, 0], [0, 215, 215], [215, 215, 0], [215, 215, 215],
  [0, 0, 0], [0, 0, 255], [255, 0, 0], [255, 0, 255], [0, 255, 0], [0, 255, 255], [255, 255, 0], [255, 255, 255]];
const STONE = [[0, 0, 0], [0, 38, 0]];

/** The loading picture's pixel, or null where it is not part of the hero or the fire. */
function art(x, y) {
  if (x < 0 || y < 50 || x > 255 || y > 191) return null; // above row 50 there are only torches
  const a = game[0x5800 + (y >> 3) * 32 + (x >> 3)];
  const bits = game[0x4000 | ((y & 0xc0) << 5) | ((y & 7) << 8) | ((y & 0x38) << 2) | (x >> 3)];
  const bright = (a & 64) >> 3;
  const colour = ((bits >> (7 - (x & 7))) & 1 ? a & 7 : (a >> 3) & 7) + bright;
  return [2, 4, 6, 7].includes(colour & 7) ? PAL[colour] : null; // red, green, yellow, white (not the pillars or the boss)
}

/** `n` x `n` picture pixels from (left, top), `size` pixels square: drawn large, then averaged down, so any size comes out even. */
function draw(size, left, top, n) {
  const big = n * 12;
  const cell = big / 32; // the stone's checker
  const at = (i, j) => art(left + Math.floor(i / 12), top + Math.floor(j / 12)) ?? STONE[(Math.floor(i / cell) + Math.floor(j / cell)) & 1];
  const px = new Uint8Array(size * size * 3);
  const f = big / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let count = 0;
      for (let j = Math.floor(y * f); j < Math.floor((y + 1) * f); j++) {
        for (let i = Math.floor(x * f); i < Math.floor((x + 1) * f); i++) {
          const c = at(i, j);
          sum[0] += c[0];
          sum[1] += c[1];
          sum[2] += c[2];
          count++;
        }
      }
      px.set(sum.map((s) => Math.round(s / count)), (y * size + x) * 3);
    }
  }
  return px;
}

mkdirSync("public/icons", { recursive: true });
const icon = (file, size, ...crop) => writePng("public/icons/" + file, size, size, draw(size, ...crop));
icon("icon-512.png", 512, 36, 40, 85);
icon("icon-192.png", 192, 36, 40, 85);
icon("apple-touch-icon.png", 180, 36, 40, 85);
icon("icon-maskable-512.png", 512, 31, 30, 95); // a little further out, for the launcher's mask
console.log("icons written");
