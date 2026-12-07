# Draconus (Zeppelin Games, 1988) — memory map and notes

Everything below was found by tracing the original in the reference emulator (`tools/z80.mjs`) and by static descent
(`tools/transpile.mjs`). Addresses are those of the running game (48K, no ROM calls except BEEPER).

## Tape
`Draconus.tap`: BASIC loader, a 128-byte machine-code stub at 65408, the 6912-byte loading screen (to `$4000`) and one
39,936-byte block loaded at `$6400..$FFFF`. The stub's last act is `ret` to `$4010`, which holds `jp $6600` inside the
loading screen's bitmap. `$6600` then copies `$6700..$6F9F` (2208 bytes) to `$5B00..$639F` and jumps to `$F000`.
Nothing is encrypted or packed. `npm run unpack` writes `work/game.bin` (the RAM image after that move).

## Memory
| Range | Use |
|---|---|
| `$4000-$5AFF` | screen and attributes |
| `$5B00-$639F` | data moved from `$6700` (sprite/graphics tables) |
| `$63A0-$63C2` | title/intro variables (animation phase, state machine at `$C9A5`/`$C9BA`, saved SP at `$63C2`) |
| `$6400` | top of the stack (`ld sp,$6400` at `$F003`) |
| `$6500` | IX base used by the sprite compositor `$C299` |
| `$6600-$7AA0` | shadow screen buffer, 30 bytes wide, copied to the screen by `$D056` (unrolled 30 x LDI per pixel row) |
| `$7AA0` | title star table (28 bytes copied from `$C6AD`: the game uses its own *code* as random data) and the fast-clear stack of `$D169` |
| `$7E60/$7EB0/$7F10` | background save buffers used by the sprite compositor (`$C23B`..`$C41B`) |
| `$9420-$9880` | entity engine: entry points `$9420 $9423 $9426 $9429`, 8 slots of 16 bytes at `$B580` (`$80` in byte 0 = free) |
| `$C000-$C00F` | jump table to the sprite routines (`$C003 $C006 $C009 $C00C`) |
| `$C460-$C471` | trampolines: `$C460` -> title/intro `$C81C` (verified), `$C463` -> `$C6AD`, `$C466` -> `$CBB6`, `$C46F` -> `$CBD4` (called from the main program after a game; purpose not yet identified) |
| `$C4xx-$C6xx` | title text and tables |
| `$CE00-$CE80` | jump table of the drawing/utility API (glyph blit `$CE00`, text `$CE03`, clear `$CE06`, delay `$CE0F`, fill attrs `$CE1E`...) |
| `$D400-$DFFF` | font: 32 bytes a character (16 rows x 2 bytes), indexed by character code x 32 (`$D400 + ch*32`) |
| `$E400` | pointer to the room map (read at `$F3F4`) |
| `$ED00-$EDFF` | game variables. Verified: `$ED4D` control option, `$ED30-$ED3D` current key table, `$ED40-$ED45` polled inputs (0 = pressed), `$ED56` interrupt tick counter, `$EDAD` its copy at the start of a pass. By use only (not yet verified): `$ED7D` player action state, `$ED80/$ED81` player position, `$ED89` form/size flag, `$ED4B` lives |
| `$EDD0-$EDFF` | key tables for the three control options, 16 bytes each |
| `$EE58-$EEFF` | screen row address tables |
| `$F000-$F0DE` | main program: init, then the loop `$F023..$F09A` |
| `$F100-$F1FF` | tables (script opcode jump table `$F10A`, player action scripts) |
| `$F332-$FDFF` | game logic (by use: player action state machine `$F4B3`, action scripts `$F694` driven by the `$F10A` table) |
| `$FF00-$FF1A` | trampolines and IM 2 setup (`I = $FE`); `$FF1B` is the interrupt handler |

## Main loop
`$F023..$F09A` runs once per 3 interrupts: the loop waits until `$ED56` has advanced by 3 since the pass started
(`$EDAD`), so the game runs at 16.7 passes a second, slower only while a sound blocks it. The interrupt handler
increments `$ED56` and every 4th time services the sound/animation hooks selected by `$ED55`.

## Controls
`$ED4D` selects the option (0 keyboard, 1 Sinclair, 2 Kempston). Each option has 6 entries (left, right, up, down, fire,
pause): the high byte of the keyboard port and the bit mask inside the half-row (`$EDD0 + option*16`: ports, then masks
at +8). Defaults: Z X J N K and P for pause (the pause entry is always taken from option 0). Q + Symbol Shift abandons
the game (`$F0B4`).

## ROM
The only ROM routine used is BEEPER (`$03B5`, from `$D9EC`, the sound effect routine); it is reproduced natively in
`src/z80/machine.ts` instruction by instruction in time and checked by `tests/beeper.test.ts` against the ROM's pitch
and duration formulas.

## Attacks (verified in the port)
The game ANDs the five inputs into a 5-bit mask (bit 0 left, 1 right, 2 up, 3 down, 4 fire; `$F4C8`) and looks the action up in
`$F19C` (form flag `$ED89` = 0) or `$F173` (`$ED89` != 0). With `$ED89` = 0: fire alone = nothing; fire + right/left = actions
`$13`/`$14` (punch, no flame used); fire + up = `$0F` (flame breath: `$ED4C` counts down, projectile at `$ED90`); fire + down =
`$12` (the crouched flame: a low projectile, the way to hit small walkers; the game allows it from standing only, `src/main.ts` also lets it start from a resting crouch and skips the first 9 bytes of its script `$F20E`, the stand/crouch animation; and the stand-up that the original starts when the projectile ends, `$FB26` `ld a,$91`, is replaced by idle, so the player stays crouched); fire + down + left/right = `$0E` (spell: needs bit 4 of `$ED54`, set when the Staff is
collected, and `$ED88` != 0, the spell power 1-4 set at `$F903` when a floating spell is touched while holding the Staff).

In a jump (`$ED7D` 7-9) fire alone casts the spell (`$FD1F`), again as soon as the last one is gone. So with jump and the SPELL button both held the
port sends jump on the ground and adds fire only in the air (`applyInput`): one jump + cast after another.

The game's pause (`$D482`, input `$ED45`) is replaced by the host's pause, so P and the PAUSE button do the same.

## Crouch and the port's changes (`src/game/patches.ts`)
Crouching is frame `$ED82` = 25 with no action running (`$ED7D` = 0). The original makes any input while crouched action `$11` (stand up, `$F4F4`),
so a held DOWN bobbed up and down and a released one left the player crouched. The port keeps the crouch while a pure DOWN (mask `$08`) is held
and stands up on release (`crouchHold`, set when action `$0D` or `$12` is accepted at `$F4FC`). The crouched flame `$12` may start from a
resting crouch, skips its stand/crouch animation, and ends crouched while DOWN is still held (`$FB26`; otherwise the original stand-up `$91`).
Variables: `$ED83` facing (0 right, 255 left), `$ED43` polled DOWN (0 = pressed).

## Touch pad
Dragon (`$ED89` = 0): 2 x 3 cells (jump-left, jump, jump-right / left, crouch, right; the bottom corners walk). Fish (`$ED89` != 0, table `$F173`: the
game swims in 8 ways, 4-9): a joystick, eight sectors. `$ED89` is toggled (`xor 1`) at `$F892`; that it is the fish form is inferred from the
8-way table, not yet checked on the map.

## Items
21 entries of 4 bytes from `$D7A1` (room *type* `$ED58`, kind, byte column, pixel line), ended by a byte >= `$80`; each of those types is used by one
room. The room draw (`$D50F`) puts the current room's item in `$ED62` (index, `$FF` none), `$ED63-65`, unless its flag `$ED66+index` is set (pickup,
`$F96F`; all cleared by the new-game init `$F341`). Kinds: 0-3 spells of power 1-4, 4 energy, 5 flames, 6-9 skill items (bit of `$ED54` from
`$F147`; 9 is the Staff). Pictures: font character `$D7F6[kind]` (spells animate through 34-42), two attribute bytes at `$D738 + kind*2`.

## Title messages
Typed out from the pointer `$63A9` (starts at `$C5AD`; read at `$CAA6`): `$14-$1F` row, `$01-$13` column, `>= $20` a character, `0` next page,
`$FF` end. On touch screens the port writes "TAP TO PLAY" over the "SPACE TO PLAY" page (`$C601`) and jumps over "ENTER FOR OPTIONS" to `$C626`.
