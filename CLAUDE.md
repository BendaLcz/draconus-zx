# Draconus remake — working notes

TypeScript version of the 1988 Zeppelin Games ZX Spectrum game, in the family of ../frost-byte-zx, ../underwurlde-zx and
../sabre-wulf-zx (same shell: `src/main.ts`, `src/style.css`, `index.html`, PWA, beeper audio, touch controls).

## Method (differs from the siblings: read this first)
The siblings are hand ports of the disassembly, routine by routine. Draconus has ~8.6 KB of intertwined Z80 (player action
state machine, scripted entity engine, tile/sprite compositor, title and menus), so the first milestone is a **static
recompilation** that is complete and exact from day one; readable hand ports can then replace it piece by piece, each
checked against the baseline.

- `tools/transpile.mjs` decodes the tape's Z80 code (recursive descent from the roots + every instruction executed by the
  bot, `work/exec.bin`), splits it into basic blocks and writes `src/z80/blocks.ts` (`B[addr] = (z) => nextPc`) and
  `src/data/gameData.ts` (the RAM image after loading, **including code bytes**: the title copies 28 bytes of its own code
  from `$C6AD` as random star data). Per-instruction T-states are measured by single-stepping `tools/z80.mjs`.
- `src/z80/cpu.ts`: registers, flags (same formulas as `tools/z80.mjs`), 64 KB memory with a read-only ROM area.
- `src/z80/machine.ts`: interrupt schedule (IM 2, every 69888 T, `HALT` sleeps to the next one, interrupts that fall in a
  DI period are lost, `LDIR`/`CPIR` are interruptible and re-enter their own block), ports (keyboard half-rows, Kempston
  `$1F`, `OUT ($FE)` -> border + speaker edges) and a **native ROM BEEPER ($03B5)** (the only ROM routine the game calls).
- Host (`src/main.ts`): runs whole video frames (`runFrame`: take the interrupt, run to the next one), paced by the virtual
  clock, so a long blocking sound slows the game exactly as in the original; speaker edges go to `ZXBeeper`.

## Regenerating
`npm run rebuild` = `unpack` (`work/game.bin` from `Draconus.tap`: screen at `$4000`, main block at `$6400`, the `$6700 ->
$5B00` move done by the code at `$6600`), `bot` (random play in the reference emulator -> `work/exec.bin`), `transpile`.
`work/` is git-ignored; `blocks.ts` and `gameData.ts` are committed.

## Verification
- `tests/diff.test.ts`: reference emulator vs the port, same keys, same interrupt schedule. Snapshots at checkpoints
  (`$F09A` game pass, `$C88E` title pass, menu polls, pause loops): screen + attributes, shadow buffer `$6600-$7AA0`, entity
  table `$B580`, title vars, `$ED00-$EDFF` (minus the tick counter `$ED56/57/AD`). The key script advances at checkpoint
  visits, not at frame boundaries (a poll a few T-states earlier/later must see the same keys). `bot:N:seed` = random play.
  Passed: scripted run and bot seeds 1,2,5,7,9 x 20000 frames (10-13k checkpoints each, incl. game over -> title).
- The reference emulator has no ROM, so its BEEPER call goes through the same native routine (shared logic, so the sound
  itself is checked separately: `tests/beeper.test.ts` vs the ROM's pitch/duration formulas).
- Block granularity: interrupts are taken at block ends, so exact lockstep is only possible until the first interrupt; hence the
  checkpoint comparison. Counts of checkpoints agree within ~0.2 % over 20000 frames (timing of ldir/interrupt edges).
- `tools/play.mjs`, `tools/shot.mjs`, `tools/shot_port.ts` take screenshots of the reference / the port from key scripts.
- Emulator fix worth remembering: `tools/z80.mjs` returned to the HALT itself after an interrupt (Frost Byte never uses HALT).

## Status
- Playable end to end: loading picture -> title/intro animation -> options (keyboard/Sinclair/Kempston/redefine) -> game ->
  game over -> title. Sound (beeper) plays; border colour effects from `OUT ($FE)` are rendered.
- UI/PWA: desktop toolbar, phone layout (6-key d-pad that turns into an 8-way joystick for the fish form; shown only while a game runs, PUNCH/FLAME/SPELL keys, MENU panel), CRT effect,
  fullscreen, offline service worker. The attack keys (and A/S/D on the keyboard) press whole fire + direction combinations (`applyInput`), so no
  direction is needed; the touch keys follow the game's *current* key table (`$ED30` ports, `$ED38` masks) or Kempston bits. Visual theme: mossy
  green stone (dithered dark-green rounded square keys, ZX-green frames; attacks in red/magenta/yellow). `src/game/patches.ts` holds the changes made to
  the recompiled game (crouch while DOWN is held, crouched flame, see docs/memory-map.md).
  `?script=<frames>:<Code>+<Code>,...` plays KeyboardEvent codes (test hook for screenshots).
- ASSIST MODE (desktop: a drop-down panel; phone: a page of the menu; outside a game only, kept in localStorage): infinite lives and infinite flames, patches at `$FAD4` and
  `$F586`/`$F591`. An assisted game gets no high score (`$C6AD` returns at once).
- Phases (main.ts, `gameOn`/`onTitle`): the phone's MENU key is hidden in the transitions (game start, game over, high score name); the
  menu pauses only a running game.
- Screens that wait for input outside the main loop (`screenMode` in main.ts): the message after a skill item (`$F95D-$F96D`, fire pressed and
  released; touch: a CONTINUE key) and the high score name (`$C753..`, left/right/fire; touch: two arrows and SELECT). Space does neither.
- Map (menu or Tab, only during a game): `src/game/worldMap.ts` draws all rooms with the game's own routine `$F3EF` on a scratch machine (20 x 11 grid, room `$ED59`,
  types via `$E400`; type `$58` and rooms >= 212 are outside the world), `mapView.ts` shows it with the player's room framed. Only visited rooms are shown
  (collected at `$F09A`, cleared at the new-game init `$F341`); items not yet picked up have a marker, in visited rooms only (table `$D7A1`,
  flags `$ED66+i`, see docs/memory-map.md).
- Not done / ideas: hand-port the engine routine by routine (see `docs/memory-map.md` for the map; the entry points are
  `$9420-$9429` entity engine, `$F4B3` player action machine, `$C23B-$C41B` sprite compositor, `$CE00` drawing API);
  name the game variables.
- Headless Chrome cannot be driven here (DevTools disabled by policy); `chrome --headless=new --screenshot` works for static
  checks (the touch layout was checked by rewriting `(pointer: coarse)` to always match in a copy of `dist/`).
- `Draconus128.tap` (the 128K version, AY music) is present but not used.
- `Draconus.png` is the community map (Pavero 2002), a layout reference; walking off the edge of a room changes room (seen in the port).
