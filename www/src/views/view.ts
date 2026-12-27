import type { Universe } from "../wasm";

export type Shape = "cube" | "sphere";

/** Space in CSS pixels covered by overlays on each side of the view. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface View {
  /** Shows the view for a (new) universe. */
  mount(universe: Universe, shape: Shape): void;
  /** Re-reads the cells after the universe changed. */
  update(): void;
  /** Called every animation frame. */
  frame(now: number): void;
  setShape(shape: Shape): void;
  /** Tells the view which parts are covered by overlays, to centre the content in the rest. */
  setInsets(insets: Insets): void;
  /** Hides the view. */
  unmount(): void;
}
