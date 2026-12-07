// The map window: the world (worldMap.ts) in a canvas of the window's size; drag to move, pinch or wheel to zoom, the player's room framed.
// Only the rooms already visited are shown; with a marker on each item there not yet picked up.
import { MAP_COLS, MAP_ROWS, ROOM_H, ROOM_W, renderWorld } from "./worldMap.ts";

const MAX_ZOOM = 4; // CSS pixels per map pixel
const MARKER = 18; // the smallest size of an item's picture on screen, CSS pixels

export interface MapState {
  playerRoom(): number | null; // null outside a game
  visited(room: number): boolean;
  itemLeft(index: number): boolean;
}

export function createMapView(canvas: HTMLCanvasElement, state: MapState) {
  const ctx = canvas.getContext("2d")!;
  const width = MAP_COLS * ROOM_W;
  const height = MAP_ROWS * ROOM_H;
  let world: HTMLCanvasElement | null = null; // all rooms, drawn on first use
  let items: { index: number; kind: number; x: number; y: number; icon: HTMLCanvasElement }[] = [];
  const shown = document.createElement("canvas"); // the visited part of the world, made on every opening
  shown.width = width;
  shown.height = height;
  let zoom = 1;
  let ox = 0; // map position of the viewport's top left
  let oy = 0;
  let w = 0;
  let h = 0;
  let timer: number | undefined;

  function toCanvas(w: number, h: number, rgba: Uint8ClampedArray): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const data = new ImageData(w, h);
    data.data.set(rgba);
    c.getContext("2d")!.putImageData(data, 0, 0);
    return c;
  }
  function buildWorld(): HTMLCanvasElement {
    const img = renderWorld();
    items = img.items.map((i) => ({ ...i, icon: toCanvas(16, 16, i.icon) }));
    return toCanvas(img.width, img.height, img.rgba);
  }
  /** Black out the rooms not yet visited. (The game waits while the map is up, so once is enough.) */
  function reveal(from: HTMLCanvasElement): void {
    const c = shown.getContext("2d")!;
    c.fillStyle = "#000";
    c.fillRect(0, 0, width, height);
    for (let room = 0; room < MAP_COLS * MAP_ROWS; room++) {
      if (!state.visited(room)) continue;
      const x = (room % MAP_COLS) * ROOM_W;
      const y = Math.floor(room / MAP_COLS) * ROOM_H;
      c.drawImage(from, x, y, ROOM_W, ROOM_H, x, y, ROOM_W, ROOM_H);
    }
  }
  /** With the CRT effect on, enlarged pixels are smoothed, as the game picture's are. */
  const crt = (): boolean => document.body.classList.contains("crt");
  function drawItems(): void {
    const size = Math.max(MARKER, 16 * zoom);
    ctx.imageSmoothingEnabled = crt();
    ctx.lineWidth = 2;
    for (const item of items) {
      const room = Math.floor(item.y / ROOM_H) * MAP_COLS + Math.floor(item.x / ROOM_W);
      if (!state.visited(room) || !state.itemLeft(item.index)) continue;
      const x = (item.x - ox) * zoom - size / 2;
      const y = (item.y - oy) * zoom - size / 2;
      ctx.fillStyle = "#000";
      ctx.fillRect(x - 3, y - 3, size + 6, size + 6);
      ctx.strokeStyle = item.kind >= 6 ? "#ffff00" : "#00d700"; // the skill items stand out
      ctx.strokeRect(x - 3, y - 3, size + 6, size + 6);
      ctx.drawImage(item.icon, x, y, size, size);
    }
  }
  const clamp = (): void => {
    zoom = Math.min(MAX_ZOOM, Math.max(Math.min(w / width, h / height), zoom));
    const vw = w / zoom;
    const vh = h / zoom;
    // keep the map covering the viewport, or centred where it is smaller
    ox = vw >= width ? (width - vw) / 2 : Math.min(width - vw, Math.max(0, ox));
    oy = vh >= height ? (height - vh) / 2 : Math.min(height - vh, Math.max(0, oy));
  };
  function draw(): void {
    if (!world || !w || !h) return;
    const dpr = canvas.width / w;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = crt() || zoom * dpr < 1; // crisp when enlarged (unless CRT), smoothed when the whole world is squeezed in
    ctx.drawImage(shown, -ox * zoom, -oy * zoom, width * zoom, height * zoom);
    drawItems();
    const room = state.playerRoom();
    if (room === null) return;
    ctx.strokeStyle = Math.floor(performance.now() / 400) % 2 ? "#ffff00" : "#ffffff";
    ctx.lineWidth = 3;
    ctx.strokeRect(((room % MAP_COLS) * ROOM_W - ox) * zoom, (Math.floor(room / MAP_COLS) * ROOM_H - oy) * zoom, ROOM_W * zoom, ROOM_H * zoom);
  }
  function resize(): void {
    const dpr = window.devicePixelRatio || 1;
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
  }
  /** Centre on the player's room (the middle of the world outside a game). */
  function centre(): void {
    const room = state.playerRoom();
    ox = (room === null ? width / 2 : ((room % MAP_COLS) + 0.5) * ROOM_W) - w / zoom / 2;
    oy = (room === null ? height / 2 : (Math.floor(room / MAP_COLS) + 0.5) * ROOM_H) - h / zoom / 2;
    clamp();
    draw();
  }
  const zoomAt = (factor: number, sx = w / 2, sy = h / 2): void => {
    const x = ox + sx / zoom;
    const y = oy + sy / zoom;
    zoom *= factor;
    clamp(); // may limit the zoom: then keep the point under the finger where it is
    ox = x - sx / zoom;
    oy = y - sy / zoom;
    clamp();
    draw();
  };

  const fingers = new Map<number, { x: number; y: number }>();
  const spread = (): { d: number; x: number; y: number } => {
    const [a, b] = [...fingers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = fingers.get(e.pointerId);
    if (!p) return;
    const before = fingers.size === 2 ? spread() : null;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    ox -= dx / zoom / fingers.size;
    oy -= dy / zoom / fingers.size;
    clamp();
    if (before && before.d > 0) {
      const r = canvas.getBoundingClientRect();
      zoomAt(spread().d / before.d, spread().x - r.left, spread().y - r.top);
    } else draw();
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const) canvas.addEventListener(t, (e) => fingers.delete(e.pointerId));
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  new ResizeObserver(() => {
    if (timer === undefined) return;
    resize();
    clamp();
    draw();
  }).observe(canvas);

  return {
    open(): void {
      world ??= buildWorld();
      reveal(world);
      resize();
      zoom = w / (ROOM_W * 4); // about four rooms across
      centre();
      clearInterval(timer);
      timer = window.setInterval(draw, 400); // the blinking frame
    },
    close(): void {
      clearInterval(timer);
      timer = undefined;
      fingers.clear();
    },
    zoomIn: (): void => zoomAt(1.4),
    zoomOut: (): void => zoomAt(1 / 1.4),
    centre,
  };
}
