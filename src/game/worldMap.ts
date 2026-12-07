// The whole world, drawn by the game's own room routine on a scratch machine (the running game is not touched).
// The world is a grid of 20 x 11 rooms (room number = row * 20 + column, $ED59); $F3EF draws the current room into the shadow
// buffer at $6600 (30 bytes x 176 lines) and sets its colours in the attributes of character rows 2-23, columns 0-29.
import { Machine } from "../z80/machine.ts";
import { B } from "../z80/blocks.ts";

export const MAP_COLS = 20;
export const MAP_ROWS = 11;
export const ROOM_W = 240;
export const ROOM_H = 176;
export const ROOM = 0xed59; // the room the player is in
const DRAW_ROOM = 0xf3ef;
const SHADOW = 0x6600;
const ROOM_GRID = 0xe400; // pointer to the room types, one byte per room
const FILLER = 0x58; // the type of the places outside the world (it is all water)
const WATER_ROOM = 136; // ...except this room of that type, which is part of the world (east of the shield; cf. the community map)
const ROOMS = 212; // the game refuses to go to a room of this number or above ($F491)

// The items ($D50F): 4 bytes each (room type, kind, byte column, pixel line), one flag each at $ED66 (set once picked up).
// Kinds: 0-3 spells, 4 energy, 5 flames, 6-9 the skill items (9 is the Staff).
const ITEM_TABLE = 0xd7a1; // ends with a byte >= $80
export const ITEM_FLAGS = 0xed66;
const ITEM_GLYPHS = 0xd7f6; // per kind: the character of the font at $D400
const ITEM_ATTRS = 0xd738; // per kind: the colours of the top and bottom halves
const FONT = 0xd400;

export interface MapItem {
  index: number; // of its flag
  kind: number;
  x: number; // of its middle, map pixels
  y: number;
  icon: Uint8ClampedArray; // 16 x 16 RGBA, on black
}

const PALETTE = [0x000000, 0x0000d7, 0xd70000, 0xd700d7, 0x00d700, 0x00d7d7, 0xd7d700, 0xd7d7d7, 0x000000, 0x0000ff, 0xff0000, 0xff00ff, 0x00ff00, 0x00ffff, 0xffff00, 0xffffff];

/** Where every item of the world lies, with its picture. */
function worldItems(mem: Uint8Array, grid: number): MapItem[] {
  const items: MapItem[] = [];
  for (let index = 0, a = ITEM_TABLE; !(mem[a] & 0x80); index++, a += 4) {
    const [type, kind, col, line] = mem.subarray(a, a + 4);
    const room = mem.subarray(grid, grid + ROOMS).indexOf(type); // each type with an item is used by one room
    if (room < 0) continue;
    // the spells (kinds 0-3) pulse through nine characters from a mere spark: show the fullest, the fifth
    const glyph = FONT + (mem[ITEM_GLYPHS + kind] + (kind < 4 ? 4 : 0)) * 32;
    const icon = new Uint8ClampedArray(16 * 16 * 4);
    for (let y = 0; y < 16; y++) {
      const attr = mem[ITEM_ATTRS + kind * 2 + (y >> 3)];
      const ink = PALETTE[(attr & 7) + (attr & 0x40 ? 8 : 0)];
      for (let x = 0; x < 16; x++) {
        const c = mem[glyph + y * 2 + (x >> 3)] & (0x80 >> (x & 7)) ? ink : 0;
        icon.set([c >> 16, (c >> 8) & 255, c & 255, 255], (y * 16 + x) * 4);
      }
    }
    items.push({ index, kind, x: (room % MAP_COLS) * ROOM_W + col * 8 + 8, y: Math.floor(room / MAP_COLS) * ROOM_H + line + 8, icon });
  }
  return items;
}

/** The map as RGBA pixels, MAP_COLS * ROOM_W by MAP_ROWS * ROOM_H, drawn without the items, which come separately. */
export function renderWorld(): { width: number; height: number; rgba: Uint8ClampedArray; items: MapItem[] } {
  const z = new Machine().z;
  const width = MAP_COLS * ROOM_W;
  const height = MAP_ROWS * ROOM_H;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const grid = z.mem[ROOM_GRID] | (z.mem[ROOM_GRID + 1] << 8);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255; // black where there is no room
  const items = worldItems(z.mem, grid);
  z.mem.fill(0xff, ITEM_FLAGS, ITEM_FLAGS + items.length); // "all picked up": the rooms are drawn bare
  for (let room = 0; room < ROOMS; room++) {
    if (z.mem[grid + room] === FILLER && room !== WATER_ROOM) continue;
    z.mem[ROOM] = room;
    // call the routine: a return address of 0 ends it
    z.sp = 0x6400;
    z.push(0);
    for (let pc = DRAW_ROOM, n = 0; pc !== 0; n++) {
      const block = B[pc];
      if (!block || n > 1_000_000) throw new Error("room " + room + ": lost at $" + pc.toString(16));
      z.halted = false;
      pc = block(z);
    }
    const left = (room % MAP_COLS) * ROOM_W;
    const top = Math.floor(room / MAP_COLS) * ROOM_H;
    for (let y = 0; y < ROOM_H; y++) {
      for (let col = 0; col < ROOM_W / 8; col++) {
        const bits = z.mem[SHADOW + y * 30 + col];
        const attr = z.mem[0x5800 + (2 + (y >> 3)) * 32 + col];
        const bright = attr & 0x40 ? 8 : 0;
        const ink = PALETTE[(attr & 7) + bright];
        const paper = PALETTE[((attr >> 3) & 7) + bright];
        for (let b = 0; b < 8; b++) {
          const c = bits & (0x80 >> b) ? ink : paper;
          const i = ((top + y) * width + left + col * 8 + b) * 4;
          rgba[i] = c >> 16;
          rgba[i + 1] = (c >> 8) & 255;
          rgba[i + 2] = c & 255;
          rgba[i + 3] = 255;
        }
      }
    }
  }
  return { width, height, rgba, items };
}
