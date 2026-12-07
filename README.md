# Draconus (1988, Zeppelin Games) — TypeScript port

A browser port of the ZX Spectrum 48K game *Draconus*, for desktop and mobile (touch controls, installable PWA), in the
family of the other `zx` ports. The game code of the tape is **statically recompiled** into TypeScript (one function per
basic block, `src/z80/blocks.ts`) running on a 64 KB memory image, with the keyboard, the Kempston port, the speaker and
the interrupt timing of the Spectrum around it — there is no Z80 interpreter in the page. The result is checked against the
original running in a reference emulator (`tools/`): the screen, shadow buffer, entity table and game variables are
identical at every title, menu and game pass over tens of thousands of frames of random play (`npm test`). The comparison covers the
unmodified code; the browser version adds the changes listed below.

![Loading picture](docs/img/loading.png) ![Title](docs/img/title.png) ![Options](docs/img/options.png) ![A room](docs/img/room.png)

*Screens drawn by the port itself (`npm run screens`).*

## Play
`npm install`, `npm run dev` (or `npm run build` and `npm run preview`). The game opens on the tape's loading picture;
press any key (or tap) to go to the title.

| Key | Action |
|---|---|
| ← / → (or Z / X) | walk |
| ↑ (or J) | jump; with ← or →, jump sideways |
| ↓ (or N) | crouch while held |
| A, S, D | punch, flame breath (a low one when crouched), spell (needs the Staff and a spell picked up with it). Hold D with jump to cast while jumping |
| K + direction | the original attacks: K + side = punch, K + up = flame, K + down = low flame, K + down + side = spell |
| P (or F1 / Esc) | pause |
| Tab | map: the rooms you have visited, and the items still lying in them |
| F2, F3 | sound, CRT effect |
| Space (title) | start |
| Enter (title) | the game's options: 1 keyboard, 2 Sinclair, 3 Kempston, R redefine keys |
| Q + Symbol Shift | abandon the game |

**On a phone** (landscape): a six-key pad on the left (it becomes a joystick when swimming), FLAME, SPELL and PUNCH keys on the
right, and MENU with the map, sound, CRT and fullscreen. Tap the picture on the title to start. The page can be installed to the
home screen and then plays offline.

## Differences from the original
- One-button attacks, crouching only while DOWN is held, and a flame that can be breathed from the crouch.
- The map.
- **Assist mode** (title screen): infinite lives and infinite flames. A game played with it earns no high score.

## Development
The tape images are not part of the repository. `npm test` runs the differential tests and the BEEPER test (they need `work/game.bin`: put `Draconus.tap` in the project folder and run `npm run unpack`). `npm run rebuild` regenerates everything derived from
`Draconus.tap` (`work/`, `src/z80/blocks.ts`, `src/data/gameData.ts`). `CLAUDE.md` has the working notes and `docs/` the
memory map.
