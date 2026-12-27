# Life 3D

Conway's game of life in three dimensions. The simulation is written in Rust and compiled to WebAssembly, and the
front end renders it with [three.js](https://threejs.org/). See it running at
[gameoflife3d.gklijs.tech](https://gameoflife3d.gklijs.tech).

It started as a 3D take on [the Rust and WebAssembly book](https://rustwasm.github.io/book/).

## Features

- A 3D universe of 4³ to 64³ cells that wraps around on every axis (periodic boundary conditions), so every cell has
  26 neighbours.
- Configurable rules in `survive/birth` notation, with presets. The classic is Carter Bays' 5766 (`5-7/6`); the default
  is the livelier _Coral_ (`5-8/6,7,9,12`).
- Cells are coloured by how many generations they have been alive.
- An orbiting 3D view, drawn with a single instanced mesh so even 64³ universes stay smooth.
- A 2D slice view to look at one layer at a time and draw on it: click or drag to toggle cells, <kbd>Shift</kbd>-click
  for a glider, <kbd>Alt</kbd>-click for a pulse.
- Population statistics with a chart, and keyboard shortcuts (press <kbd>?</kbd> in the app).

## Development

You need [Rust](https://rustup.rs/) with the WebAssembly target,
[wasm-pack](https://rustwasm.github.io/wasm-pack/), and Node.js 22 or newer:

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
cd www
npm install
npm run dev      # builds the wasm and starts a dev server on http://localhost:5173
```

`npm run dev` and `npm run build` use wasm-pack to compile the crate into `www/pkg`. When you change the Rust code, run `npm run wasm` and the dev
server reloads.

| Command                      | What it does                                              |
| ---------------------------- | --------------------------------------------------------- |
| `npm run build` (in `www`)   | Production build in `www/dist`                            |
| `npm run preview` (in `www`) | Serves the production build                               |
| `npm run lint` (in `www`)    | ESLint                                                    |
| `npm run format` (in `www`)  | Prettier                                                  |
| `cargo test`                 | Rust tests, including a check against a naive simulation  |
| `cargo clippy`, `cargo fmt`  | Rust lints and formatting                                 |

Netlify builds the site with the settings in [`netlify.toml`](netlify.toml).

## Using the crate

`wasm-pack build --target web` generates an ES module. The universe exposes its state as pointers into wasm memory,
so you can read it without copying:

```typescript
import init, { Universe } from "./pkg/game_of_life_3d.js";

const { memory } = await init();
const universe = new Universe(20, 20, 20);

universe.set_rule(0b1110_0000, 0b100_0000); // bitmasks of neighbour counts: survive 5-7, birth 6
universe.randomize(0.2); // each cell alive with a probability of 20%
universe.tick(); // or universe.multi_tick(5)

// One bit per cell, cell index = column + row * width + layer * width * height.
const cells = new Uint32Array(memory.buffer, universe.cells(), Math.ceil(universe.size() / 32));
const isAlive = (idx: number) => (cells[idx >>> 5] & (1 << (idx & 31))) !== 0;

// How many generations each cell has been alive, 0 for dead cells.
const ages = new Uint8Array(memory.buffer, universe.ages(), universe.size());

// The cells born and died since the previous call.
universe.update_changes();
const births = new Uint32Array(memory.buffer, universe.births(), universe.nr_of_births());
const deaths = new Uint32Array(memory.buffer, universe.deaths(), universe.nr_of_deaths());

universe.toggle_cell(column, row, layer);
universe.glider(column, row, layer); // draw a 3D glider around a cell
universe.pulse(column, row, layer); // draw an oscillator around a cell
universe.reset();
```

Create the typed array views right before you use them: wasm memory can move when it grows.

## License

Licensed under either of [Apache License, Version 2.0](LICENSE_APACHE) or [MIT license](LICENSE_MIT), at your option.
