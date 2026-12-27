const HISTORY = 240;

/** A small population-over-time chart. */
export class Sparkline {
  private readonly ctx: CanvasRenderingContext2D;
  private values: number[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  clear(): void {
    this.values = [];
    this.draw();
  }

  push(value: number): void {
    this.values.push(value);
    if (this.values.length > HISTORY) {
      this.values.shift();
    }
    this.draw();
  }

  private draw(): void {
    const dpr = Math.min(window.devicePixelRatio, 2);
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) {
      return;
    }
    if (this.canvas.width !== Math.round(width * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (this.values.length < 2) {
      return;
    }
    const max = Math.max(...this.values, 1);
    const min = Math.min(...this.values);
    const span = Math.max(max - min, max * 0.1, 1);
    const pad = 3;
    const x = (i: number) => (i / (HISTORY - 1)) * width;
    const y = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
    const offset = HISTORY - this.values.length;

    ctx.beginPath();
    this.values.forEach((v, i) =>
      i === 0 ? ctx.moveTo(x(i + offset), y(v)) : ctx.lineTo(x(i + offset), y(v)),
    );

    ctx.strokeStyle = "#ff8a5c";
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.stroke();

    ctx.lineTo(x(HISTORY - 1), height);
    ctx.lineTo(x(offset), height);
    ctx.closePath();
    const fill = ctx.createLinearGradient(0, 0, 0, height);
    fill.addColorStop(0, "rgba(255, 138, 92, 0.35)");
    fill.addColorStop(1, "rgba(255, 138, 92, 0)");
    ctx.fillStyle = fill;
    ctx.fill();
  }
}
