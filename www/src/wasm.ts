import init, { Universe } from "../pkg/game_of_life_3d.js";

export { Universe };

let memory: WebAssembly.Memory | null = null;

/** Loads and instantiates the wasm module. Must finish before creating a universe. */
export async function loadWasm(): Promise<void> {
  const exports = await init();
  memory = exports.memory;
}

function buffer(): ArrayBuffer {
  if (memory === null) {
    throw new Error("wasm not loaded yet");
  }
  return memory.buffer as ArrayBuffer;
}

// The views below point straight into wasm memory. Memory can move when wasm
// allocates, so create them right before use and don't keep them around.

/** The cells as a bitset: bit `idx % 32` of word `idx / 32` is cell `idx`. */
export function cellsView(universe: Universe): Uint32Array {
  return new Uint32Array(buffer(), universe.cells(), Math.ceil(universe.size() / 32));
}

/** Number of generations each cell has been alive, 0 for dead cells. */
export function agesView(universe: Universe): Uint8Array {
  return new Uint8Array(buffer(), universe.ages(), universe.size());
}

export interface Changes {
  births: Uint32Array;
  deaths: Uint32Array;
}

/** The indexes of the cells that were born or died since the previous call. */
export function takeChanges(universe: Universe): Changes {
  universe.update_changes();
  return {
    births: new Uint32Array(buffer(), universe.births(), universe.nr_of_births()),
    deaths: new Uint32Array(buffer(), universe.deaths(), universe.nr_of_deaths()),
  };
}

export function isAlive(cells: Uint32Array, idx: number): boolean {
  return (cells[idx >>> 5] & (1 << (idx & 31))) !== 0;
}
