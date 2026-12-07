// Builds work/game.bin: the tape's RAM image after the loader (screen @ $4000, main block @ $6400..$FFFF)
// and the stage-1 move done by the code at $6600 ($6700.. -> $5B00.., $08A0 bytes).
import { readFileSync, writeFileSync } from "node:fs";
const ram = Buffer.alloc(65536);
readFileSync("work/block4.bin").copy(ram, 0x4000);
readFileSync("work/block5.bin").copy(ram, 0x6400);
ram.copyWithin(0x5b00, 0x6700, 0x6700 + 0x08a0);
writeFileSync("work/game.bin", ram);
console.log("work/game.bin written");
