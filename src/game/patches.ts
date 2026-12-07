// Small changes to the game's player action machine (see docs/memory-map.md, "Attacks" and "Crouch").
// They are applied to the recompiled blocks (`B`), so the original stays untouched in tools/ and tests/.
import { B } from "../z80/blocks.ts";

export type Attack = "punch" | "flame" | "spell";
export const FACING = 0xed83; // 0 = facing right, 255 = left
export const FORM = 0xed89; // 0 = the form that has the attacks
export const FRAME = 0xed82; // the player's animation frame: 24-25 = crouched
const ACTION = 0xed7d; // the running action ($80 = start it, run its script)
const DOWN_INPUT = 0xed43; // polled input, 0 = pressed
/** In a jump (actions 7-9): there the game casts the spell for fire alone ($FD1F). */
export const jumping = (mem: Uint8Array): boolean => (mem[ACTION] & 0x7f) >= 0x07 && (mem[ACTION] & 0x7f) <= 0x09;
/** Action numbers the machine accepts at $F4FC (D = action), and the attack button each one answers. */
const ATTACK_OF: Record<number, Attack> = { 0x0f: "flame", 0x12: "flame", 0x13: "punch", 0x14: "punch", 0x0e: "spell" };

/** The ASSIST menu's switches, for an easier game. */
export const assist = { lives: false, flames: false };
const PAUSE_INPUT = 0xed45; // polled, 0 = pressed
const LIVES = 0xed4b;
const FLAMES = 0xed4c; // BCD

// The title screen's messages, typed out page by page from the pointer at $63A9: row ($14-$1F), column ($01-$13), text, 0 = next page.
const PLAY_PAGE = 0xc601; // "SPACE TO PLAY", followed by "ENTER FOR OPTIONS"
const PAGE_AFTER = 0xc626; // "TODAYS GREAT SCORES"
const page = (column: number, text: string): number[] => [0x15, column, ...Array.from(text, (c) => c.charCodeAt(0)), 0];
const SPACE_TO_PLAY = page(4, "SPACE TO PLAY");
const TAP_TO_PLAY = page(5, "TAP TO PLAY");

/** `onAttack` is told when the game accepts or launches an attack (the button's pending request is then done); `touch` says
 *  whether the player is on a touch screen; `onPause` is told of a press of the game's pause key. */
export function installPatches(onAttack: (a: Attack) => void, touch: () => boolean = () => false, onPause: () => void = () => {}): void {
  // The game's own pause ($D482: flash, then loop until the key is pressed again) gives way to the host's, as the PAUSE button does it.
  // Once per press: a key still down when the game goes on must not pause it again.
  let pauseHeld = false;
  const pauseCheck = B[0xd482]!;
  B[0xd482] = (z) => {
    if (z.mem[PAUSE_INPUT] !== 0) {
      pauseHeld = false;
      return pauseCheck(z);
    }
    if (!pauseHeld) onPause();
    pauseHeld = true;
    z.t += 40;
    return z.pop();
  };
  // On a touch screen the title says TAP TO PLAY and leaves out the page about ENTER and the options.
  const type = B[0xcaa6]!; // takes the next byte of the messages
  B[0xcaa6] = (z) => {
    const at = z.rw(0x63a9);
    if (at === PLAY_PAGE) z.mem.set(touch() ? TAP_TO_PLAY : SPACE_TO_PLAY, PLAY_PAGE);
    else if (at === PLAY_PAGE + TAP_TO_PLAY.length && z.mem[at - 1] === 0) z.ww(0x63a9, PAGE_AFTER);
    return type(z);
  };
  // An assisted game earns no high score: $C6AD (rank the score, take the name) just returns. A game counts as assisted if a switch
  // was on at its start ($F341) or acted during it, so switching off on the game over screen changes nothing.
  let assisted = false;
  const newGame = B[0xf341]!;
  B[0xf341] = (z) => {
    assisted = assist.lives || assist.flames;
    return newGame(z);
  };
  const highScore = B[0xc6ad]!;
  B[0xc6ad] = (z) => {
    if (!assisted) return highScore(z);
    z.t += 10;
    return z.pop();
  };
  // Infinite lives: a death plays as ever, but its life is given back just before it is taken ($FAD4: dec ($ED4B)).
  const loseLife = B[0xfad4]!;
  B[0xfad4] = (z) => {
    if (assist.lives) {
      z.mem[LIVES]++;
      assisted = true;
    }
    return loseLife(z);
  };
  // Infinite flames: the count stays as it is ($F591 takes one, then redraws it). An empty one is first filled with a new game's 10,
  // before the game checks it ($F586).
  const flameCheck = B[0xf586]!;
  B[0xf586] = (z) => {
    if (assist.flames && z.mem[FLAMES] === 0) z.mem[FLAMES] = 0x10;
    return flameCheck(z);
  };
  const useFlame = B[0xf591]!;
  B[0xf591] = (z) => {
    const count = z.mem[FLAMES];
    const next = useFlame(z);
    if (assist.flames) {
      z.mem[FLAMES] = count;
      assisted = true;
    }
    return next;
  };
  // Crouching lasts as long as DOWN is held. The original makes any input while crouched ($ED82 = 25, $F4EB) mean "stand up", so a
  // held DOWN bobbed up and down, and a released one left the player crouched for good. `crouchHold` is set when a crouch (action $0D,
  // or the crouched flame $12) was accepted: while it is set, a pure DOWN keeps the crouch and no input at all stands up.
  let crouchHold = false;
  const resting = B[0xf4f4]!; // crouched, an action wanted: C = input mask (bit 3 down), D = the action the table gives
  B[0xf4f4] = (z) => {
    // The crouched flame (fire + down, $12) is allowed from a resting crouch, too.
    if (z.d === 0x12) return 0xf4f9;
    if (crouchHold) {
      if (z.c === 0x08) { z.t += 19; return z.pop(); }
      if (z.c === 0) { z.d = 17; z.t += 13; return 0xf4f9; } // DOWN released: stand up (action $11)
    }
    return resting(z);
  };
  // From a resting crouch the flame skips its script's own stand-up/crouch animation ($F20E: frames $62 $18 $18 $19, then the
  // projectile opcode at $F217): it starts at once, still crouched.
  const script = B[0xf6ba]!;
  B[0xf6ba] = (z) => {
    if (z.mem[ACTION] === 0x12 && z.rw(0xed7e) === 0xf20e && z.mem[FRAME] === 25) z.ww(0xed7e, 0xf217);
    return script(z);
  };
  // When the crouched flame's projectile is spent the original starts the stand-up ($FB26: action $91). Stay crouched while DOWN is held.
  B[0xfb26] = (z) => {
    if (z.mem[DOWN_INPUT] === 0) z.a = 0;
    else {
      z.a = 0x91;
      crouchHold = false;
    }
    z.t += 19;
    return 0xfb2b;
  };
  // A spell was launched ($F543). Mid-jump the game casts it for any press of fire ($FD1F), not through $F4FC: whatever button asked is
  // served, or its remembered tap would attack again on landing.
  const launch = B[0xf543]!;
  B[0xf543] = (z) => {
    for (const a of ["punch", "flame", "spell"] as const) onAttack(a);
    return launch(z);
  };
  // An action was accepted.
  const accept = B[0xf4fc]!;
  B[0xf4fc] = (z) => {
    crouchHold = z.d === 0x0d || z.d === 0x12;
    const a = ATTACK_OF[z.d];
    if (a) onAttack(a);
    return accept(z);
  };
}
