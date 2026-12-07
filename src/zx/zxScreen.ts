export const ZX_WIDTH = 256;
export const ZX_HEIGHT = 192;
export const ZX_BORDER = 32;
export const CANVAS_WIDTH = ZX_WIDTH + ZX_BORDER * 2; // 320
export const CANVAS_HEIGHT = ZX_HEIGHT + ZX_BORDER * 2; // 256

// ZX Spectrum ULA palette: 8 normal + 8 bright colours.
const PALETTE_RGB: readonly [number, number, number][] = [
  [0x00, 0x00, 0x00], [0x00, 0x00, 0xd7], [0xd7, 0x00, 0x00], [0xd7, 0x00, 0xd7],
  [0x00, 0xd7, 0x00], [0x00, 0xd7, 0xd7], [0xd7, 0xd7, 0x00], [0xd7, 0xd7, 0xd7],
  [0x00, 0x00, 0x00], [0x00, 0x00, 0xff], [0xff, 0x00, 0x00], [0xff, 0x00, 0xff],
  [0x00, 0xff, 0x00], [0x00, 0xff, 0xff], [0xff, 0xff, 0x00], [0xff, 0xff, 0xff],
];
const PALETTE_U32 = new Uint32Array(
  PALETTE_RGB.map(([r, g, b]) => ((0xff << 24) | (b << 16) | (g << 8) | r) >>> 0),
);

/** Renders a real-layout ZX screen ($4000-$5AFF inside a 64K address space) plus border onto a canvas. */
export class ZXScreen {
  public borderColour = 0;
  public flashInverted = false;
  private frameCounter = 0;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly imageData: ImageData;
  private readonly buf32: Uint32Array;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = CANVAS_WIDTH;
    canvas.height = CANVAS_HEIGHT;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Could not initialize 2D canvas context");
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.imageData = ctx.createImageData(CANVAS_WIDTH, CANVAS_HEIGHT);
    this.buf32 = new Uint32Array(this.imageData.data.buffer);
  }

  public tickFlash(): void {
    this.frameCounter = (this.frameCounter + 1) & 0x1f;
    this.flashInverted = (this.frameCounter & 0x10) !== 0;
  }

  public render(mem: Uint8Array): void {
    const buf = this.buf32;
    buf.fill(PALETTE_U32[this.borderColour & 7]);
    for (let y = 0; y < ZX_HEIGHT; y++) {
      const lineAddr = 0x4000 | ((y & 0xc0) << 5) | ((y & 7) << 8) | ((y & 0x38) << 2);
      const attrRow = 0x5800 + (y >> 3) * 32;
      let out = (y + ZX_BORDER) * CANVAS_WIDTH + ZX_BORDER;
      for (let col = 0; col < 32; col++) {
        const bits = mem[lineAddr + col];
        const attr = mem[attrRow + col];
        const bright = (attr & 0x40) >> 3;
        let ink = (attr & 7) | bright;
        let paper = ((attr >> 3) & 7) | bright;
        if (attr & 0x80 && this.flashInverted) [ink, paper] = [paper, ink];
        const inkC = PALETTE_U32[ink];
        const paperC = PALETTE_U32[paper];
        for (let bit = 7; bit >= 0; bit--) buf[out++] = (bits >> bit) & 1 ? inkC : paperC;
      }
    }
    this.ctx.putImageData(this.imageData, 0, 0);
  }
}
