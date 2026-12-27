import { AGE_CSS } from "../palette";
import { agesView, cellsView, isAlive, type Universe } from "../wasm";
import type { Insets, Shape, View } from "./view";

export interface SliceCallbacks {
  /** The user changed cells. */
  onEdit(): void;
  /** The user scrolled to another layer. */
  onLayerChange(layer: number): void;
}

/**
 * Shows one layer of the universe as a 2D grid. Cells can be toggled by
 * clicking or painted by dragging. Shift-click draws a glider, Alt-click a pulse.
 */
export class SliceView implements View {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private universe: Universe | null = null;
  private shape: Shape = "cube";
  private layer = 0;
  private visible = false;
  private dirty = true;

  private cellSize = 10;
  private originX = 0;
  private originY = 0;
  private hover: { column: number; row: number } | null = null;
  /** While dragging: whether cells are being made alive or dead. */
  private paint: boolean | null = null;
  private wheelDelta = 0;
  private inset: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: SliceCallbacks,
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "slice-canvas";
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(container);

    this.canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    this.canvas.addEventListener("pointermove", (e) => this.onPointerMove(e));
    this.canvas.addEventListener("pointerup", () => (this.paint = null));
    this.canvas.addEventListener("pointercancel", () => (this.paint = null));
    this.canvas.addEventListener("pointerleave", () => {
      this.hover = null;
      this.dirty = true;
    });
    this.canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
  }

  get currentLayer(): number {
    return this.layer;
  }

  setLayer(layer: number): void {
    // While hidden there is no universe to clamp to, mount clamps it later.
    const max = this.universe === null ? Infinity : this.universe.width() - 1;
    this.layer = Math.max(0, Math.min(max, layer));
    this.dirty = true;
  }

  setInsets(inset: Insets): void {
    this.inset = inset;
    this.resize();
  }

  mount(universe: Universe, shape: Shape): void {
    this.universe = universe;
    this.shape = shape;
    this.visible = true;
    this.container.hidden = false;
    this.setLayer(this.layer);
    this.resize();
  }

  unmount(): void {
    this.visible = false;
    this.container.hidden = true;
    this.paint = null;
    // The universe may be freed while hidden, so don't hold on to it.
    this.universe = null;
  }

  setShape(shape: Shape): void {
    this.shape = shape;
    this.dirty = true;
  }

  update(): void {
    this.dirty = true;
  }

  frame(): void {
    if (this.visible && this.dirty) {
      this.draw();
      this.dirty = false;
    }
  }

  private resize(): void {
    if (this.universe === null) {
      return;
    }
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) {
      return;
    }
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const size = this.universe.width();
    const { top, right, bottom, left } = this.inset;
    const freeWidth = width - left - right;
    const freeHeight = height - top - bottom;
    const board = Math.max(Math.min(freeWidth, freeHeight) - 32, 40);
    this.cellSize = board / size;
    this.originX = left + (freeWidth - this.cellSize * size) / 2;
    this.originY = top + (freeHeight - this.cellSize * size) / 2;
    this.dirty = true;
    this.frame();
  }

  private draw(): void {
    const universe = this.universe;
    if (universe === null) {
      return;
    }
    const ctx = this.ctx;
    const size = universe.width();
    const cs = this.cellSize;
    const gap = Math.max(1, cs * 0.12);
    const inner = cs - gap;
    const radius = Math.min(inner * 0.25, 6);
    const boardSize = cs * size;

    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // Board.
    ctx.fillStyle = "rgba(14, 17, 34, 0.75)";
    ctx.strokeStyle = "rgba(120, 135, 255, 0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(this.originX - 10, this.originY - 10, boardSize + 20, boardSize + 20, 14);
    ctx.fill();
    ctx.stroke();

    const cells = cellsView(universe);
    const ages = agesView(universe);
    const layerStart = this.layer * size * size;

    // Dead cells as faint tiles, in a single path.
    ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
    ctx.beginPath();
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        if (!isAlive(cells, layerStart + row * size + column)) {
          ctx.roundRect(
            this.originX + column * cs + gap / 2,
            this.originY + row * cs + gap / 2,
            inner,
            inner,
            radius,
          );
        }
      }
    }
    ctx.fill();

    // Live cells, coloured by age, with a soft glow when there is room for it.
    ctx.shadowBlur = cs >= 14 ? cs * 0.6 : 0;
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        const idx = layerStart + row * size + column;
        if (!isAlive(cells, idx)) {
          continue;
        }
        const color = AGE_CSS[ages[idx]];
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        const x = this.originX + column * cs + gap / 2;
        const y = this.originY + row * cs + gap / 2;
        ctx.beginPath();
        if (this.shape === "sphere") {
          ctx.arc(x + inner / 2, y + inner / 2, inner / 2, 0, Math.PI * 2);
        } else {
          ctx.roundRect(x, y, inner, inner, radius);
        }
        ctx.fill();
      }
    }
    ctx.shadowBlur = 0;

    if (this.hover !== null) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(
        this.originX + this.hover.column * cs + gap / 2 - 1,
        this.originY + this.hover.row * cs + gap / 2 - 1,
        inner + 2,
        inner + 2,
        radius + 1,
      );
      ctx.stroke();
    }
  }

  private cellAt(event: PointerEvent): { column: number; row: number } | null {
    if (this.universe === null) {
      return null;
    }
    const rect = this.canvas.getBoundingClientRect();
    const column = Math.floor((event.clientX - rect.left - this.originX) / this.cellSize);
    const row = Math.floor((event.clientY - rect.top - this.originY) / this.cellSize);
    const size = this.universe.width();
    if (column < 0 || row < 0 || column >= size || row >= size) {
      return null;
    }
    return { column, row };
  }

  private onPointerDown(event: PointerEvent): void {
    const cell = this.cellAt(event);
    const universe = this.universe;
    if (cell === null || universe === null) {
      return;
    }
    const { column, row } = cell;
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      universe.glider(column, row, this.layer);
    } else if (event.altKey) {
      universe.pulse(column, row, this.layer);
    } else {
      const idx = this.layer * universe.width() ** 2 + row * universe.width() + column;
      this.paint = !universe.is_alive(idx);
      universe.set_alive(column, row, this.layer, this.paint);
      this.canvas.setPointerCapture(event.pointerId);
    }
    this.callbacks.onEdit();
  }

  private onPointerMove(event: PointerEvent): void {
    const cell = this.cellAt(event);
    const changed = cell?.column !== this.hover?.column || cell?.row !== this.hover?.row;
    if (!changed) {
      return;
    }
    this.hover = cell;
    this.dirty = true;
    if (cell !== null && this.paint !== null && this.universe !== null) {
      this.universe.set_alive(cell.column, cell.row, this.layer, this.paint);
      this.callbacks.onEdit();
    }
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    // Trackpads send many small deltas, so step one layer per notch's worth.
    this.wheelDelta += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 40;
    if (Math.abs(this.wheelDelta) < 40) {
      return;
    }
    this.setLayer(this.layer + Math.sign(this.wheelDelta));
    this.wheelDelta = 0;
    this.callbacks.onLayerChange(this.layer);
  }
}
