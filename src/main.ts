import { ZXScreen } from "./zx/zxScreen.ts";
import { ZXBeeper } from "./zx/beeper.ts";
import { CLOCK_HZ, FRAME_T, Machine } from "./z80/machine.ts";
import { B } from "./z80/blocks.ts";
import { assist, FACING, FORM, FRAME, installPatches, jumping, type Attack } from "./game/patches.ts";
import { createMapView } from "./game/mapView.ts";
import { ITEM_FLAGS, ROOM } from "./game/worldMap.ts";
import "./style.css";

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = byId<HTMLCanvasElement>("zx-canvas");
const screen = new ZXScreen(canvas);
const beeper = new ZXBeeper();
const machine = new Machine();
const mem = machine.z.mem;

// Addresses in the game's RAM (see docs/memory-map.md)
const GLYPHS = 0xd400; // the font: 32 bytes a character, 16 rows of 2 bytes (16 x 16 pixels)
const CONTROL_OPTION = 0xed4d; // 0 keyboard, 1 Sinclair, 2 Kempston
const CONTROL_PORTS = 0xed30; // the high bytes of the 5 key ports (left, right, up, down, fire) of the current option
const CONTROL_MASKS = 0xed38; // and the bit masks inside the half-rows

// The game is "playing" while it keeps passing the end of its main loop pass ($F09A), every third frame.
let lastGamePass = -1e9;
const visitedRooms = new Set<number>(); // for the map: the rooms of this game
{
  const pass = B[0xf09a]!;
  B[0xf09a] = (z) => {
    lastGamePass = z.t;
    visitedRooms.add(z.mem[ROOM]);
    return pass(z);
  };
  const newGame = B[0xf341]!; // clears the score, the items etc. before a game
  B[0xf341] = (z) => {
    visitedRooms.clear();
    return newGame(z);
  };
}
// The phases, from where the game goes through them. A game is on from its first pass to the game over ($F0D2) or the way back to the
// title ($F003), however long it stands still in between. The title screens last from $C81C to the start ($C92C: the title scene's
// leaving animation; $C82A: start from its other screens). Between the two are the transitions, where there is no menu.
let gameOn = false;
let onTitle = false;
for (const [addr, enter] of [
  [0xf09a, () => { gameOn = true; }],
  [0xf0d2, () => { gameOn = false; lastGamePass = lastMessagePoll = -1e9; }],
  [0xf003, () => { gameOn = false; }],
  [0xc81c, () => { onTitle = true; }],
  [0xc92c, () => { onTitle = false; }],
  [0xc82a, () => { onTitle = false; }],
] as const) {
  const block = B[addr]!;
  B[addr] = (z) => {
    enter();
    return block(z);
  };
}
const playing = (): boolean => machine.z.t - lastGamePass < FRAME_T * 12;
/** Two screens wait for input outside the main loop; each is known by its polling loop. "message": the text after picking up a skill item
 *  ($F95D-$F96D, fire pressed then released; touch: CONTINUE). "entry": the high score name ($C753.., left/right choose a letter, fire takes it; touch: arrows and SELECT). */
let lastMessagePoll = -1e9;
let messageSince = 0;
let lastEntryPoll = -1e9;
for (const [addr, seen] of [
  [0xf960, (t: number) => { if (t - lastMessagePoll > FRAME_T * 12) messageSince = t; lastMessagePoll = t; }],
  [0xf969, (t: number) => { lastMessagePoll = t; }],
  [0xc77e, (t: number) => { lastEntryPoll = t; }],
  [0xc7f9, (t: number) => { lastEntryPoll = t; }],
] as const) {
  const poll = B[addr]!;
  B[addr] = (z) => {
    seen(z.t);
    return poll(z);
  };
}
/** What the touch controls are for now: the latest of the three loops seen. Patient (30 frames), as sounds hold up a pass now and then
 *  (10 frames seen); anything else (title, menus, game over) is "other". */
function screenMode(): "play" | "message" | "entry" | "other" {
  const latest = Math.max(lastGamePass, lastMessagePoll, lastEntryPoll);
  if (machine.z.t - latest >= FRAME_T * 30) return "other";
  return latest === lastGamePass ? "play" : latest === lastMessagePoll ? "message" : "entry";
}

installPatches(
  (a) => pendingAttack.delete(a),
  () => touchMode,
  () => (coarse.matches ? setOptionsOpen(true) : setPaused(true)), // the game's pause key (P)
);

const SVG_NS = "http://www.w3.org/2000/svg";
/** `text` in the game's font ($D400, 16 x 16) as a crisp SVG path, coloured by CSS. The CSS sizes assume 8 x 8 characters, hence `--w` = half the viewBox. */
function gameTextSvg(text: string, svg: SVGSVGElement): void {
  let d = "";
  Array.from(text).forEach((ch, i) => {
    const glyph = GLYPHS + ch.charCodeAt(0) * 32;
    for (let r = 0; r < 16; r++) {
      const v = (mem[glyph + r * 2] << 8) | mem[glyph + r * 2 + 1];
      for (let b = 0; b < 16; ) {
        if (!((v >> (15 - b)) & 1)) { b++; continue; }
        let e = b;
        while (e < 16 && (v >> (15 - e)) & 1) e++;
        d += `M${i * 16 + b} ${r}h${e - b}v1h${b - e}z`;
        b = e;
      }
    }
  });
  svg.setAttribute("viewBox", `0 0 ${text.length * 16} 16`);
  svg.style.setProperty("--w", String(text.length * 8));
  svg.replaceChildren(document.createElementNS(SVG_NS, "path"));
  svg.firstElementChild!.setAttribute("d", d);
}
/** Touch keys, MENU and the options panel (phones) show their labels in the game's font: each label gets an SVG twin, kept in step by `setLabel`. */
const gameLabels = new Map<Element, SVGSVGElement>();
function gameLabel(el: Element): void {
  let svg = gameLabels.get(el);
  if (!svg) {
    svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "gl");
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("aria-hidden", "true");
    el.after(svg);
    gameLabels.set(el, svg);
  }
  gameTextSvg(el.textContent ?? "", svg);
}
document.querySelectorAll(".top-bar .btn-label, .top-bar .brand-title, .top-bar .brand-paused, .ice-label, .opt-key-label, #map-title").forEach(gameLabel);
const setLabel = (id: string, text: string): void => {
  const el = byId(id);
  el.textContent = text;
  if (gameLabels.has(el)) gameLabel(el);
};

// ---- Keyboard: the Spectrum matrix (half-row i, bit 0 first), plus arrows as aliases for the game's own direction keys ----
const MATRIX = [
  ["ShiftLeft", "KeyZ", "KeyX", "KeyC", "KeyV"],
  ["KeyA", "KeyS", "KeyD", "KeyF", "KeyG"],
  ["KeyQ", "KeyW", "KeyE", "KeyR", "KeyT"],
  ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5"],
  ["Digit0", "Digit9", "Digit8", "Digit7", "Digit6"],
  ["KeyP", "KeyO", "KeyI", "KeyU", "KeyY"],
  ["Enter", "KeyL", "KeyK", "KeyJ", "KeyH"],
  ["Space", "ControlLeft", "KeyM", "KeyN", "KeyB"],
];
const CODES: Record<string, [number, number]> = {};
MATRIX.forEach((r, i) => r.forEach((code, bit) => (CODES[code] = [i, bit])));
CODES.ShiftRight = CODES.ShiftLeft;
CODES.AltLeft = CODES.ControlLeft;
CODES.ControlRight = CODES.ControlLeft; // Symbol Shift
const down = new Set<string>();

// ---- Game actions (arrows, touch): mapped onto whatever keys (or the Kempston stick) the game currently uses ----
type Basic = "left" | "right" | "up" | "down" | "fire";
/** The touch keys FLAME and SPELL press the combinations that the game wants for its attacks (see docs/memory-map.md). */
type Action = Basic | Attack;
const ATTACKS: Attack[] = ["flame", "spell", "punch"]; // when several are held, the first wins
/** The attack buttons work on their own: each presses the whole combination (fire + direction), so no movement key is needed.
 *  Keyboard (only while playing, and only if the game itself does not use the key): A punch, S flame breath, D spell. */
const ATTACK_KEYS: Record<string, Attack> = { KeyA: "punch", KeyS: "flame", KeyD: "spell" };
/** A tap is remembered until the game accepts the action (up to ATTACK_WAIT frames): while crouched the game first stands up. */
const ATTACK_WAIT = 45;
const pendingAttack = new Map<Attack, number>(); // attack -> frame it expires
const ACTIONS: Basic[] = ["left", "right", "up", "down", "fire"]; // the order of the game's control table at $ED30
const ARROWS: Record<string, Action> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
const active = new Set<Action>();
/** A key or touch shorter than a poll of the game would never be seen: it is held for MIN_HOLD frames at least. */
const MIN_HOLD = 4;
let frameCount = 0;
const pressedAt = new Map<string, number>(); // physical code or action -> frame
const lingering = new Map<string, number>(); // released, still held until this frame

/** Recompute the keyboard half-rows and the Kempston port the game reads from the keys, arrows and touch controls. */
/** Is the game's control `i` (left, right, up, down, fire) down on the keyboard matrix? */
function keyDown(i: number): boolean {
  const hi = mem[CONTROL_PORTS + i];
  for (let r = 0; r < 8; r++) if (!(hi & (1 << r)) && !(machine.keys[r] & mem[CONTROL_MASKS + i])) return true;
  return false;
}
function applyInput(): void {
  machine.keys.fill(0xff);
  machine.kempston = 0;
  for (const code of down) {
    const k = CODES[code];
    if (k) machine.keys[k[0]] &= ~(1 << k[1]);
  }
  const kempston = mem[CONTROL_OPTION] === 2;
  const eff = new Set<Action>(active);
  const attack = mem[FORM] === 0 ? ATTACKS.find((a) => active.has(a) || (pendingAttack.get(a) ?? 0) > frameCount) : undefined;
  const upHeld = eff.has("up") || (kempston ? (machine.kempston & mem[CONTROL_MASKS + 2]) !== 0 : keyDown(2));
  if (attack === "spell" && upHeld) {
    // Jump and spell held together: jump as steered, and add fire only in the air. (On the ground fire + up would be flame breath.)
    if (jumping(mem)) eff.add("fire");
  } else if (attack) {
    // fire + up is flame breath, fire + down the crouched (low) flame: both are spoiled by a side key. Fire + a side is a punch, + down a spell.
    // The side is the one held, else the facing. The flame is the low one while crouched or while DOWN is held.
    const low = active.has("down") || mem[FRAME] === 24 || mem[FRAME] === 25;
    const side = eff.has("left") ? "left" : eff.has("right") ? "right" : mem[FACING] ? "left" : "right";
    for (const d of ["left", "right", "up", "down"] as const) eff.delete(d);
    eff.add("fire");
    if (attack === "flame") eff.add(low ? "down" : "up");
    else {
      eff.add(side);
      if (attack === "spell") eff.add("down");
    }
  }
  ACTIONS.forEach((a, i) => {
    if (!eff.has(a)) return;
    const mask = mem[CONTROL_MASKS + i];
    if (kempston) machine.kempston |= mask;
    else {
      const hi = mem[CONTROL_PORTS + i]; // the half-row's address byte has one zero bit
      for (let r = 0; r < 8; r++) if (!(hi & (1 << r))) machine.keys[r] &= ~mask;
    }
  });
}
function press(id: string, set: Set<string> | Set<Action>): void {
  (set as Set<string>).add(id);
  lingering.delete(id);
  if (!pressedAt.has(id)) {
    pressedAt.set(id, frameCount);
    if (ATTACKS.includes(id as Attack)) pendingAttack.set(id as Attack, frameCount + ATTACK_WAIT);
  }
}
function release(id: string, set: Set<string> | Set<Action>): void {
  const since = frameCount - (pressedAt.get(id) ?? -MIN_HOLD);
  pressedAt.delete(id);
  if (since >= MIN_HOLD) (set as Set<string>).delete(id);
  else lingering.set(id, frameCount + (MIN_HOLD - since));
}
const setTouch = (a: Action, on: boolean): void => (on ? press(a, active) : release(a, active));

// ---- Options: pause, sound, CRT, fullscreen ----
let paused = false;
let crt = localStorage.getItem("draconus-crt") === "1";
const crtOverlay = byId<HTMLDivElement>("crt");
const pausedBanner = byId<HTMLDivElement>("paused");
const pauseBtn = byId<HTMLButtonElement>("btn-pause");
const muteBtn = byId<HTMLButtonElement>("btn-mute");
const crtBtn = byId<HTMLButtonElement>("btn-crt");
const introPill = byId<HTMLDivElement>("intro-pill");
const introText = byId<HTMLCanvasElement>("intro-text");
let last = performance.now();
/** Scanline overlay: lies exactly over the canvas, one dark line per ZX pixel row. */
function layoutCrt(): void {
  const c = canvas.getBoundingClientRect();
  const s = byId("stage").getBoundingClientRect();
  crtOverlay.style.left = c.left - s.left + "px";
  crtOverlay.style.top = c.top - s.top + "px";
  crtOverlay.style.width = c.width + "px";
  crtOverlay.style.height = c.height + "px";
  crtOverlay.style.setProperty("--row", String(c.height / 256));
  document.documentElement.style.setProperty("--crt-row", c.height / 256 + "px"); // scanlines on the touch keys and panel
}
const setCrt = (on: boolean): void => {
  crt = on;
  localStorage.setItem("draconus-crt", on ? "1" : "0");
  crtOverlay.hidden = !on;
  canvas.classList.toggle("crt", on);
  introText.classList.toggle("crt", on);
  document.body.classList.toggle("crt", on);
  crtBtn.classList.toggle("active", on);
  setLabel("btn-crt-label", on ? "CRT ON" : "CRT OFF");
  if (on) layoutCrt();
};
new ResizeObserver(() => crt && layoutCrt()).observe(canvas);
new ResizeObserver(() => byId("stage").style.setProperty("--screen-w", canvas.clientWidth + "px")).observe(canvas); // PAUSED is sized by it
addEventListener("resize", () => crt && layoutCrt());
const setPaused = (p: boolean): void => {
  paused = p;
  pausedBanner.hidden = !p;
  pauseBtn.classList.toggle("active", p);
  setLabel("btn-pause-label", p ? "RESUME" : "PAUSE");
  last = performance.now();
};
const toggleMute = (): void => {
  beeper.setMuted(!beeper.isMuted());
  muteBtn.classList.toggle("muted", beeper.isMuted());
  muteBtn.classList.toggle("active", !beeper.isMuted());
  setLabel("btn-mute-label", beeper.isMuted() ? "SOUND OFF" : "SOUND ON");
};

const coarse = matchMedia("(pointer: coarse)");
const portrait = matchMedia("(pointer: coarse) and (orientation: portrait)");

/** Touch or keyboard wording (loading hint): follows the last input used, starting from the device type. */
let touchMode = coarse.matches;
function setTouchMode(on: boolean): void {
  if (touchMode === on) return;
  touchMode = on;
  layoutIntro();
}

// ---- The loading picture: shown until a key or a tap, with a hint in the game's own font ----
let loading = true;
/** Paints `text` with the game's font ($D400, 16 x 16 per glyph) in white on a small black plate, one canvas pixel per font pixel.
 *  A bitmap like the picture's, so that the CRT effect (smooth enlarging) softens its edges the same way. */
function paintGameText(c: HTMLCanvasElement, text: string): void {
  const pad = 4;
  c.width = text.length * 16 + pad * 2;
  c.height = 16 + pad * 2;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#fff";
  Array.from(text).forEach((ch, i) => {
    const glyph = GLYPHS + ch.charCodeAt(0) * 32;
    for (let r = 0; r < 16; r++) {
      const bits = (mem[glyph + r * 2] << 8) | mem[glyph + r * 2 + 1];
      for (let b = 0; b < 16; b++) if ((bits >> (15 - b)) & 1) ctx.fillRect(pad + i * 16 + b, pad + r, 1, 1);
    }
  });
}
/** The loading hint: shown at half size (one font pixel = half a picture pixel), as the game draws it. */
function drawGameText(c: HTMLCanvasElement, text: string): void {
  paintGameText(c, text);
  const k = canvas.getBoundingClientRect().width / 640;
  c.style.width = c.width * k + "px";
  c.style.height = c.height * k + "px";
}
paintGameText(byId<HTMLCanvasElement>("paused-text"), "PAUSED"); // sized by CSS, with the picture
/** The hint sits in the bottom border; on phones (border cropped) in the 16 border rows left visible under the picture while it is up. */
function layoutIntro(): void {
  if (introPill.hidden) return;
  drawGameText(introText, touchMode ? "TAP TO START" : "PRESS ANY KEY");
  const c = canvas.getBoundingClientRect();
  const st = byId("stage").getBoundingClientRect();
  const cropped = getComputedStyle(canvas).clipPath !== "none";
  introPill.style.left = c.left - st.left + c.width / 2 + "px";
  introPill.style.top = c.top - st.top + (c.height * (cropped ? 32 + 192 + 8 : 32 + 192 + 16)) / 256 + "px";
}
const showIntro = (on: boolean): void => {
  introPill.hidden = !on;
  document.body.classList.toggle("intro", on);
  layoutIntro();
  if (crt) layoutCrt();
};
const dismissIntro = (): void => {
  if (!loading) return;
  loading = false;
  showIntro(false);
  last = performance.now();
};
new ResizeObserver(layoutIntro).observe(canvas);
addEventListener("resize", layoutIntro);
coarse.addEventListener("change", () => setTouchMode(coarse.matches));

addEventListener("keydown", (e) => {
  beeper.unlock();
  setTouchMode(false);
  if (e.code === "Tab") {
    e.preventDefault();
    if (!e.repeat) setMap(mapPanel.hidden);
    return;
  }
  if (!mapPanel.hidden) {
    // the map takes the keyboard
    e.preventDefault();
    if (e.code === "Escape") setMap(false);
    else if (e.key === "+" || e.key === "=") mapView.zoomIn();
    else if (e.key === "-") mapView.zoomOut();
    else if (e.key === "0") mapView.centre();
    return;
  }
  if (e.code === "Escape" && assistOpen() && !coarse.matches) {
    e.preventDefault();
    setAssistOpen(false);
    return;
  }
  if (e.code === "F1" || e.code === "Escape") {
    e.preventDefault();
    if (!e.repeat && (gameOn || paused)) setPaused(!paused);
    return;
  }
  if (e.code === "F2") {
    e.preventDefault();
    if (!e.repeat) toggleMute();
    return;
  }
  if (e.code === "F3") {
    e.preventDefault();
    if (!e.repeat) setCrt(!crt);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (paused && gameOn && isPauseKey(e.code)) {
    // the key that paused resumes, too; the game does not see this press
    e.preventDefault();
    if (!e.repeat) setPaused(false);
    return;
  }
  if (loading) {
    // any key leaves the picture; it is not passed on, so it cannot also act on the title
    if (!["ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight", "Tab"].includes(e.code)) {
      e.preventDefault();
      if (!e.repeat) dismissIntro();
    }
    return;
  }
  const arrow = ARROWS[e.code];
  if (arrow) {
    e.preventDefault();
    press(arrow, active);
    return;
  }
  const attack = ATTACK_KEYS[e.code];
  if (attack && playing() && !gameUsesKey(e.code)) {
    e.preventDefault();
    press(attack, active);
    return;
  }
  if (CODES[e.code]) {
    e.preventDefault();
    press(e.code, down);
  }
});
addEventListener("keyup", (e) => {
  const arrow = ARROWS[e.code];
  if (arrow) release(arrow, active);
  else if (ATTACK_KEYS[e.code] && pressedAt.has(ATTACK_KEYS[e.code])) release(ATTACK_KEYS[e.code], active);
  else if (down.has(e.code) || pressedAt.has(e.code)) release(e.code, down);
});
/** Is the physical key the game's pause key (the sixth entry of its key table, P)? */
function isPauseKey(code: string): boolean {
  const k = CODES[code];
  return !!k && !(mem[CONTROL_PORTS + 5] & (1 << k[0])) && (mem[CONTROL_MASKS + 5] & (1 << k[1])) !== 0;
}
/** Is the physical key one of the game's own five controls (they may have been redefined onto A, S or D)? */
function gameUsesKey(code: string): boolean {
  const k = CODES[code];
  if (!k || mem[CONTROL_OPTION] === 2) return false;
  return ACTIONS.some((_, i) => !(mem[CONTROL_PORTS + i] & (1 << k[0])) && (mem[CONTROL_MASKS + i] & (1 << k[1])) !== 0);
}
const clearAllInput = (): void => {
  pendingAttack.clear();
  down.clear();
  active.clear();
  pressedAt.clear();
  lingering.clear();
  clearTouch();
};
// leaving the window pauses (on a phone: opens the options panel, which pauses)
addEventListener("blur", () => {
  clearAllInput();
  if (!gameOn) return; // only a game can be paused
  if (coarse.matches) setOptionsOpen(true);
  else setPaused(true);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearAllInput();
    if (coarse.matches && gameOn) setOptionsOpen(true);
  }
});
addEventListener("pointerdown", (ev) => {
  beeper.unlock();
  if (ev.pointerType !== "mouse") setTouchMode(true);
}, { capture: true });
pauseBtn.addEventListener("click", () => setPaused(!paused));
muteBtn.addEventListener("click", toggleMute);
crtBtn.addEventListener("click", () => setCrt(!crt));

// ---- ASSIST MODE: switches for an easier game, remembered; outside a game only. A drop-down panel (desktop) or a page of the menu ----
function setAssistOpen(open: boolean): void {
  document.body.classList.toggle("assist-open", open);
  byId("btn-assist").setAttribute("aria-expanded", String(open));
  setLabel("menu-title", open && coarse.matches ? "ASSIST MODE" : "DRACONUS"); // the desktop panel has its own heading
}
/** The menu's key says whether any of the switches is on. */
function syncAssistKey(): void {
  const on = assist.lives || assist.flames;
  byId("btn-assist").classList.toggle("active", on);
  setLabel("btn-assist-label", on ? "ASSIST MODE ON" : "ASSIST MODE OFF");
}
for (const [key, name] of [["lives", "INFINITE LIVES"], ["flames", "INFINITE FLAMES"]] as const) {
  const btn = byId<HTMLButtonElement>(`btn-assist-${key}`);
  const set = (on: boolean): void => {
    assist[key] = on;
    localStorage.setItem(`draconus-assist-${key}`, on ? "1" : "0");
    btn.classList.toggle("active", on);
    setLabel(`btn-assist-${key}-label`, `${name} ${on ? "ON" : "OFF"}`);
    syncAssistKey();
  };
  set(localStorage.getItem(`draconus-assist-${key}`) === "1");
  btn.addEventListener("click", () => {
    btn.blur();
    set(!assist[key]);
  });
}
const assistOpen = (): boolean => document.body.classList.contains("assist-open");
byId("btn-assist").addEventListener("click", () => {
  byId("btn-assist").blur();
  setAssistOpen(!assistOpen());
});
byId("btn-assist-back").addEventListener("click", () => setAssistOpen(false));
// the desktop panel also goes with a click elsewhere (and with Escape, see the key handler)
addEventListener("pointerdown", (ev) => {
  if (assistOpen() && !coarse.matches && !(ev.target instanceof Element && ev.target.closest(".assist-wrap"))) setAssistOpen(false);
});

// ---- Fullscreen and landscape (phones) ----
const fsBtn = byId<HTMLButtonElement>("btn-full");
const forceLandscapeBtn = byId<HTMLButtonElement>("btn-force-landscape");
const standaloneQuery = matchMedia("(display-mode: standalone)");
const launchedInAppFullscreen = matchMedia("(display-mode: fullscreen)").matches && !document.fullscreenElement;
const isInstalledApp = (): boolean =>
  launchedInAppFullscreen || standaloneQuery.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const canUseFullscreen = (): boolean => {
  const d = document as Document & { webkitFullscreenEnabled?: boolean };
  return Boolean(d.fullscreenEnabled || d.webkitFullscreenEnabled);
};
async function tryLockLandscape(): Promise<void> {
  const o = window.screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  try {
    await o?.lock?.("landscape");
  } catch {
    // refused outside fullscreen / an installed app
  }
}
async function enterFullscreenLandscape(): Promise<void> {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
    await tryLockLandscape();
  } catch {
    // request denied
  }
}
const syncFsButtons = (): void => {
  const hide = isInstalledApp() || !canUseFullscreen();
  fsBtn.hidden = hide;
  forceLandscapeBtn.hidden = hide;
};
syncFsButtons();
standaloneQuery.addEventListener?.("change", syncFsButtons);
if (isInstalledApp()) void tryLockLandscape();
fsBtn.addEventListener("click", () => {
  fsBtn.blur();
  if (document.fullscreenElement) void document.exitFullscreen();
  else void enterFullscreenLandscape();
});
forceLandscapeBtn.addEventListener("click", () => {
  beeper.unlock();
  void enterFullscreenLandscape();
});
document.addEventListener("fullscreenchange", () => {
  const on = Boolean(document.fullscreenElement);
  fsBtn.classList.toggle("active", on);
  setLabel("btn-full-label", on ? "FULLSCREEN ON" : "FULLSCREEN OFF");
});

// ---- Options panel (phones): the toolbar lives behind a MENU key; opening it pauses the game ----
function setOptionsOpen(open: boolean): void {
  if (document.body.classList.contains("options-open") === open) return;
  document.body.classList.toggle("options-open", open);
  if (open) clearTouch();
  else {
    disarmExit();
    disarmQuit();
    setAssistOpen(false);
  }
  setPaused(open && gameOn); // only a game waits for the menu: the title plays on behind it
}
/** What Q + Symbol Shift do in the game ($F0B4): back to the title screen ($F003 resets the stack and starts the title). */
function exitToTitle(): void {
  const z = machine.z;
  machine.pc = 0xf003;
  z.sp = 0x6400;
  z.halted = false;
  z.iff1 = z.iff2 = 1;
  lastGamePass = lastMessagePoll = -1e9; // the game is over at once (see screenMode)
  gameOn = false;
}
// EXIT TO TITLE (only in an active game). On a phone it needs a second tap, so a stray touch cannot end the game.
const exitBtn = byId<HTMLButtonElement>("btn-exit");
let exitArmed: number | undefined;
function disarmExit(): void {
  clearTimeout(exitArmed);
  exitArmed = undefined;
  exitBtn.classList.remove("armed");
  setLabel("btn-exit-label", "EXIT TO TITLE");
}
exitBtn.addEventListener("click", () => {
  exitBtn.blur();
  if (coarse.matches && exitArmed === undefined) {
    exitBtn.classList.add("armed");
    setLabel("btn-exit-label", "TAP AGAIN TO CONFIRM");
    exitArmed = window.setTimeout(disarmExit, 3000);
    return;
  }
  disarmExit();
  clearAllInput();
  exitToTitle();
  setOptionsOpen(false);
  setPaused(false);
});
// QUIT: outside a game, in the installed app on a touch device (a browser tab has its own close). Two taps, like EXIT TO TITLE.
// window.close() works for installed apps on Android; iOS offers no way to close an app, so it says how to.
const quitBtn = byId<HTMLButtonElement>("btn-quit");
let quitArmed: number | undefined;
function disarmQuit(): void {
  clearTimeout(quitArmed);
  quitArmed = undefined;
  quitBtn.classList.remove("armed");
  setLabel("btn-quit-label", "QUIT");
}
quitBtn.addEventListener("click", () => {
  quitBtn.blur();
  if (quitArmed === undefined) {
    quitBtn.classList.add("armed");
    setLabel("btn-quit-label", "TAP AGAIN TO CONFIRM");
    quitArmed = window.setTimeout(disarmQuit, 3000);
    return;
  }
  disarmQuit();
  window.close();
  setTimeout(() => {
    setLabel("btn-quit-label", "SWIPE THE APP AWAY TO CLOSE");
    quitArmed = window.setTimeout(disarmQuit, 4000);
  }, 400);
});
/** The menu depends on whether a game is on: EXIT TO TITLE, RESUME and PAUSED there; QUIT and CLOSE elsewhere. The phone's MENU key
 *  is there in a game, on the title screens and on the loading picture. Called every frame, changes the page only on a difference. */
let menuState = "";
function syncMenu(): void {
  const inActiveGame = !loading && gameOn;
  const menuKey = loading || onTitle || gameOn;
  const canQuit = isInstalledApp() && coarse.matches;
  const state = `${inActiveGame} ${canQuit} ${menuKey}`;
  if (state === menuState) return;
  menuState = state;
  disarmExit();
  disarmQuit();
  byId("btn-options").hidden = !menuKey;
  byId("btn-map").hidden = !inActiveGame;
  pauseBtn.hidden = !inActiveGame;
  byId("btn-assist").hidden = inActiveGame;
  if (inActiveGame) setAssistOpen(false);
  exitBtn.hidden = !inActiveGame;
  quitBtn.hidden = inActiveGame || !canQuit;
  document.body.classList.toggle("in-game", inActiveGame);
  setLabel("btn-close-label", inActiveGame ? "RESUME" : "CLOSE");
}
// ---- Map: from the menu (or Tab), during a game only; the game waits while it is up ----
const mapPanel = byId<HTMLDivElement>("map");
const mapView = createMapView(byId<HTMLCanvasElement>("map-canvas"), {
  playerRoom: () => (document.body.classList.contains("in-game") ? mem[ROOM] : null),
  visited: (room) => visitedRooms.has(room),
  itemLeft: (index) => mem[ITEM_FLAGS + index] !== 0xff,
});
let pausedBeforeMap = false;
function setMap(open: boolean): void {
  if (mapPanel.hidden !== open || (open && !document.body.classList.contains("in-game"))) return;
  mapPanel.hidden = !open;
  if (open) {
    pausedBeforeMap = paused;
    setPaused(true);
    clearTouch();
    mapView.open();
  } else {
    mapView.close();
    setPaused(pausedBeforeMap);
  }
}
byId("btn-map").addEventListener("click", () => {
  byId("btn-map").blur();
  setMap(true);
});
byId("map-close").addEventListener("click", () => setMap(false));
byId("map-zoom-in").addEventListener("click", mapView.zoomIn);
byId("map-zoom-out").addEventListener("click", mapView.zoomOut);
byId("map-centre").addEventListener("click", mapView.centre);
byId("btn-options").addEventListener("click", () => {
  beeper.unlock();
  setOptionsOpen(true);
});
byId("btn-options-close").addEventListener("click", () => setOptionsOpen(false));
byId("options-backdrop").addEventListener("click", () => setOptionsOpen(false));

// ---- D-pad: one touch area made of key cells; the cell under the finger decides the keys, so the thumb can roll between them. ----
//   Dragon: top row = jump (up-left, up, up-right); bottom row = left, down (crouch while held), right.
//   Fish ($ED89 != 0): the game swims in 8 ways, so the keys give way to a joystick (the direction of the thumb from its centre).
const touchControls = byId<HTMLElement>("touch");
const dpad = byId<HTMLDivElement>("dpad");
type Dir = "left" | "right" | "up" | "down";
const DIRS: Dir[] = ["left", "right", "up", "down"];
const dpadCells: Record<string, HTMLElement> = {};
for (const id of ["ul", "up", "ur", "left", "right", "down"]) dpadCells[id] = byId("dpad-" + id);
const stickKnob = byId<HTMLElement>("stick-knob");
const STICK_DEAD = 0.22; // of the stick's radius: no swimming while the thumb rests in the middle
const STICK_TRAVEL = 0.55; // how far the knob is drawn from the centre at most, of the radius
let swimming = false;
/** Fingers on the pad: where they are and when they last moved (the latest one decides the keys). */
const dpadPointers = new Map<number, { x: number; y: number; t: number }>();
/** The finger's offset from the centre of the pad, in stick radii (y down). The pad is wider than the stick; its height is the diameter. */
function stickOffset(x: number, y: number): { dx: number; dy: number } {
  const r = dpad.getBoundingClientRect();
  return { dx: (x - (r.left + r.width / 2)) / (r.height / 2), dy: (y - (r.top + r.height / 2)) / (r.height / 2) };
}
/** The keys held by a finger at (x, y). Dragon: by its column and row (a finger beyond the edge counts as the nearest cell). Fish: by
 *  its direction from the centre, in eight sectors of 45 degrees. */
function dpadDirections(x: number, y: number): Record<Dir, boolean> {
  if (swimming) {
    const { dx, dy } = stickOffset(x, y);
    if (Math.hypot(dx, dy) < STICK_DEAD) return { left: false, right: false, up: false, down: false };
    const sector = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8; // 0 = right, then clockwise
    return { right: [7, 0, 1].includes(sector), down: [1, 2, 3].includes(sector), left: [3, 4, 5].includes(sector), up: [5, 6, 7].includes(sector) };
  }
  const r = dpad.getBoundingClientRect();
  const col = Math.min(2, Math.max(0, Math.floor(((x - r.left) / r.width) * 3)));
  const top = (y - r.top) / r.height < 0.5;
  const side = col - 1; // -1 left, 0 none, 1 right
  return { left: side < 0, right: side > 0, up: top, down: !top && side === 0 }; // bottom corners walk, only the middle crouches
}
/** The knob follows the thumb, as far as its travel; at rest it sits in the middle. */
function moveKnob(p: { x: number; y: number } | null): void {
  let dx = 0, dy = 0;
  if (p && swimming) {
    ({ dx, dy } = stickOffset(p.x, p.y));
    const k = STICK_TRAVEL / Math.max(STICK_TRAVEL, Math.hypot(dx, dy));
    dx *= k;
    dy *= k;
  }
  const radius = dpad.getBoundingClientRect().height / 2;
  stickKnob.style.transform = `translate(${dx * radius}px, ${dy * radius}px)`;
  stickKnob.classList.toggle("on", Boolean(p) && swimming);
}
function refreshDpad(): void {
  let best: { x: number; y: number; t: number } | null = null;
  for (const p of dpadPointers.values()) if (!best || p.t > best.t) best = p;
  const dirs = best ? dpadDirections(best.x, best.y) : { left: false, right: false, up: false, down: false };
  for (const k of DIRS) setTouch(k, dirs[k]);
  moveKnob(best);
  const on = (id: string, v: boolean): void => { dpadCells[id].classList.toggle("on", v); };
  on("ul", dirs.up && dirs.left);
  on("up", dirs.up && !dirs.left && !dirs.right);
  on("ur", dirs.up && dirs.right);
  on("left", dirs.left && !dirs.up && !dirs.down);
  on("right", dirs.right && !dirs.up && !dirs.down);
  on("down", dirs.down && !dirs.left && !dirs.right);
}
/** FLAME fades when the flames are used up ($ED4C, BCD); SPELL is hidden until the Staff is found (bit 4 of $ED54) and fades while no spell is held ($ED88 = 0). */
const flameKey = byId<HTMLElement>("touch-flame");
const spellKey = byId<HTMLElement>("touch-spell");
function syncAttackKeys(): void {
  flameKey.classList.toggle("empty", mem[0xed4c] === 0 && !assist.flames);
  spellKey.classList.toggle("locked", !(mem[0xed54] & 0x10));
  spellKey.classList.toggle("unpowered", mem[0xed88] === 0);
}
/** The pad follows the game's form (called every frame): the grid changes, a finger in place is read again. */
function syncDpadForm(): void {
  const swim = mem[FORM] !== 0;
  if (swim === swimming) return;
  swimming = swim;
  dpad.classList.toggle("swim", swim);
  touchControls.classList.toggle("swimming", swim); // the fish has no attacks: the game ignores fire, so the attack keys are disabled
  if (swim) {
    for (const release of [...buttonReleasers]) release();
    pendingAttack.clear();
  }
  refreshDpad();
}
dpad.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  beeper.unlock();
  dpad.setPointerCapture(ev.pointerId);
  dpadPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, t: ev.timeStamp });
  refreshDpad();
});
dpad.addEventListener("pointermove", (ev) => {
  const p = dpadPointers.get(ev.pointerId);
  if (!p) return;
  p.x = ev.clientX;
  p.y = ev.clientY;
  p.t = ev.timeStamp;
  refreshDpad();
});
for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
  dpad.addEventListener(t, (ev) => {
    if (dpadPointers.delete(ev.pointerId)) refreshDpad();
  });
}
const buttonReleasers = new Set<() => void>();
function clearTouch(): void {
  dpadPointers.clear();
  refreshDpad();
  for (const r of [...buttonReleasers]) r();
}
for (const el of document.querySelectorAll<HTMLElement>("#dpad, .key-cluster button, .entry-pad button, button.screen-key")) {
  for (const type of ["touchstart", "touchmove"] as const) el.addEventListener(type, (ev) => ev.preventDefault(), { passive: false });
}
if (coarse.matches) {
  addEventListener("contextmenu", (ev) => ev.preventDefault());
  document.addEventListener("selectstart", (ev) => ev.preventDefault());
}

// On-screen buttons use pointer events so several fingers can hold different buttons.
for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-action]")) {
  const action = b.dataset.action as Action;
  let held = false;
  const releaseBtn = (): void => {
    if (held) setTouch(action, false);
    held = false;
    b.classList.remove("on");
  };
  buttonReleasers.add(releaseBtn);
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    beeper.unlock();
    held = true;
    setTouch(action, true);
    b.classList.add("on");
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(t, releaseBtn);
}

// A tap on the picture while the title or a menu is up acts as the Space key ("press space to start").
canvas.addEventListener("pointerdown", (ev) => {
  if (loading || playing() || screenMode() !== "other" || ev.pointerType === "mouse") return;
  press("Space", down);
  setTimeout(() => release("Space", down), 120);
});

// A click or tap anywhere but on a button leaves the loading picture.
addEventListener("pointerdown", (ev) => {
  if (!(ev.target instanceof Element && ev.target.closest("button"))) dismissIntro();
});

// ---- Main loop: whole video frames of the virtual machine, paced by its own clock (a long sound blocks the game, as in the original) ----
setCrt(crt);
showIntro(true);
const FRAME_MS = (FRAME_T / CLOCK_HZ) * 1000;
// Test hook: ?script=<frames>:<Code>+<Code>,... plays key codes (KeyboardEvent.code) by frame count, e.g. for screenshots.
const scriptSteps = (new URLSearchParams(location.search).get("script") ?? "")
  .split(",")
  .filter(Boolean)
  .map((s) => { const [n, k] = s.split(":"); return { n: +n, keys: (k ?? "").split("+").filter(Boolean) }; });
let scriptIdx = -1, scriptLeft = 0;
if (scriptSteps.length) dismissIntro();
function runScript(): void {
  if (!scriptSteps.length || --scriptLeft > 0) return;
  scriptIdx = Math.min(scriptIdx + 1, scriptSteps.length - 1);
  scriptLeft = scriptIdx === scriptSteps.length - 1 && scriptLeft < 0 ? 1e9 : scriptSteps[scriptIdx].n;
  down.clear();
  active.clear();
  for (const k of scriptSteps[scriptIdx].keys) {
    const a = ARROWS[k];
    if (a) active.add(a);
    else down.add(k);
  }
}
let owed = 0;
let lastMode: ReturnType<typeof screenMode> = "other";
let failed = false;
const tick = (now: number): void => {
  requestAnimationFrame(tick);
  if (failed) return;
  try {
    frame(now);
  } catch (e) {
    failed = true;
    console.error(e);
    pausedBanner.textContent = "EMULATION ERROR (see console)";
    pausedBanner.hidden = false;
  }
};
const frame = (now: number): void => {
  if (paused || portrait.matches || loading) owed = 0;
  else owed += Math.min(now - last, 150);
  last = now;
  const z = machine.z;
  while (owed >= FRAME_MS) {
    runScript();
    applyInput();
    const t0 = z.t;
    const level0 = machine.speaker;
    machine.runFrame();
    frameCount++;
    const span = z.t - t0;
    owed -= (span / CLOCK_HZ) * 1000;
    const rel: number[] = [];
    for (let i = 0; i < machine.edges.length; i += 2) rel.push(machine.edges[i] - t0, machine.edges[i + 1]);
    machine.edges.length = 0;
    beeper.play(rel, span, level0);
    for (const [id, due] of lingering) {
      if (frameCount >= due) {
        lingering.delete(id);
        down.delete(id);
        active.delete(id as Action);
      }
    }
  }
  syncDpadForm();
  syncAttackKeys();
  // Which keys are up: the pad and attacks in the game; the two screens that wait for input have their own; none on the title, menus, game over, pause.
  const mode = screenMode();
  if (mode !== lastMode) {
    lastMode = mode;
    clearTouch(); // a finger on a vanishing key must not stay held
    pendingAttack.clear(); // ...nor an attack still waiting press fire on a message
  }
  const hidePads = paused || loading || mode === "other";
  touchControls.classList.toggle("entry", mode === "entry");
  touchControls.classList.toggle("message", mode === "message");
  // CONTINUE comes after half a second, so a thumb still busy attacking does not skip the text
  touchControls.classList.toggle("ready", mode === "message" && machine.z.t - messageSince >= FRAME_T * 25);
  touchControls.classList.toggle("pads-hidden", hidePads);
  const hint = mode === "message" || mode === "entry" ? mode : gameOn ? "play" : "title"; // the desktop's line of keys
  if (document.body.dataset.hint !== hint) document.body.dataset.hint = hint;
  syncMenu();
  screen.borderColour = machine.border;
  screen.tickFlash();
  screen.render(mem);
};
requestAnimationFrame(tick);

// PWA offline support (production builds)
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("./sw.js");
      const ready = await navigator.serviceWorker.ready;
      const urls = performance.getEntriesByType("resource").map((r) => r.name);
      (ready.active || reg.active)?.postMessage({ type: "CACHE_URLS", urls });
    } catch {
      // Service workers unavailable (e.g. non-HTTPS LAN dev): the game still runs.
    }
  });
}
