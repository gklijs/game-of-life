//! A 3D version of Conway's game of life, compiled to WebAssembly.
//!
//! The universe is a `width × height × depth` grid with periodic boundary
//! conditions (it wraps around on every axis), so every cell has exactly 26
//! neighbours. Which cells survive and which are born is configurable with
//! two bitmasks, see [`Universe::set_rule`]. The default is Carter Bays'
//! 5766 rule: a live cell survives with 5 to 7 live neighbours, a dead cell
//! comes alive with exactly 6.
//!
//! Cell state is stored as a bitset of `u32` words, so JavaScript can read it
//! without copying through a `Uint32Array` view on the wasm memory.

use wasm_bindgen::prelude::*;

/// Number of neighbours a cell has in a 3D Moore neighbourhood.
const NEIGHBOURS: u32 = 26;
/// Mask with a bit set for every possible neighbour count (0..=26).
const VALID_COUNTS: u32 = (1 << (NEIGHBOURS + 1)) - 1;

/// Bitmask with the bits from `from` up to and including `to` set.
const fn range_mask(from: u32, to: u32) -> u32 {
    ((1 << (to + 1)) - 1) & !((1 << from) - 1)
}

const DEFAULT_SURVIVE: u32 = range_mask(5, 7);
const DEFAULT_BIRTH: u32 = range_mask(6, 6);

#[wasm_bindgen]
pub struct Universe {
    width: u32,
    height: u32,
    depth: u32,
    /// Current generation, one bit per cell.
    cells: Vec<u32>,
    /// Scratch buffer for the next generation.
    next: Vec<u32>,
    /// The state JavaScript last saw, used to compute births and deaths.
    synced: Vec<u32>,
    /// Number of generations each cell has been alive, saturating at 255.
    ages: Vec<u8>,
    /// Scratch buffer with the live neighbour count of every cell.
    counts: Vec<u8>,
    births: Vec<u32>,
    deaths: Vec<u32>,
    ticks: u32,
    alive: u32,
    survive: u32,
    birth: u32,
    rng: u64,
}

/// Public methods, exported to JavaScript.
#[wasm_bindgen]
impl Universe {
    /// Creates an empty universe of the given dimensions.
    #[wasm_bindgen(constructor)]
    pub fn new(width: u32, height: u32, depth: u32) -> Universe {
        assert!(
            width > 0 && height > 0 && depth > 0,
            "dimensions must be positive"
        );
        let size = (width * height * depth) as usize;
        let words = size.div_ceil(32);
        Universe {
            width,
            height,
            depth,
            cells: vec![0; words],
            next: vec![0; words],
            synced: vec![0; words],
            ages: vec![0; size],
            counts: vec![0; size],
            births: Vec::new(),
            deaths: Vec::new(),
            ticks: 0,
            alive: 0,
            survive: DEFAULT_SURVIVE,
            birth: DEFAULT_BIRTH,
            rng: initial_seed(),
        }
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn depth(&self) -> u32 {
        self.depth
    }

    /// Total number of cells.
    pub fn size(&self) -> u32 {
        self.width * self.height * self.depth
    }

    /// Number of generations since the last reset.
    pub fn ticks(&self) -> u32 {
        self.ticks
    }

    /// Number of live cells.
    pub fn alive_count(&self) -> u32 {
        self.alive
    }

    /// Pointer to the cell bitset: `ceil(size / 32)` little-endian `u32` words.
    pub fn cells(&self) -> *const u32 {
        self.cells.as_ptr()
    }

    /// Pointer to the age of each cell: `size` bytes, 0 for dead cells.
    pub fn ages(&self) -> *const u8 {
        self.ages.as_ptr()
    }

    pub fn is_alive(&self, idx: u32) -> bool {
        bit(&self.cells, idx as usize)
    }

    /// Sets the rule. Bit `n` of `survive` means a live cell with `n` live
    /// neighbours stays alive; bit `n` of `birth` means a dead cell with `n`
    /// live neighbours comes alive.
    pub fn set_rule(&mut self, survive: u32, birth: u32) {
        self.survive = survive & VALID_COUNTS;
        self.birth = birth & VALID_COUNTS;
    }

    pub fn survive_rule(&self) -> u32 {
        self.survive
    }

    pub fn birth_rule(&self) -> u32 {
        self.birth
    }

    /// Advances the universe by one generation.
    pub fn tick(&mut self) {
        self.count_neighbours();
        let size = self.size() as usize;
        let mut alive = 0;
        for (word_idx, word) in self.next.iter_mut().enumerate() {
            let start = word_idx * 32;
            let end = (start + 32).min(size);
            let current = self.cells[word_idx];
            let mut out = 0u32;
            for idx in start..end {
                let mask = if current & (1 << (idx - start)) != 0 {
                    self.survive
                } else {
                    self.birth
                };
                if mask & (1 << self.counts[idx]) != 0 {
                    out |= 1 << (idx - start);
                    self.ages[idx] = self.ages[idx].saturating_add(1);
                } else {
                    self.ages[idx] = 0;
                }
            }
            alive += out.count_ones();
            *word = out;
        }
        std::mem::swap(&mut self.cells, &mut self.next);
        self.alive = alive;
        self.ticks += 1;
    }

    /// Advances the universe by several generations at once.
    pub fn multi_tick(&mut self, ticks: u32) {
        for _ in 0..ticks {
            self.tick();
        }
    }

    /// Compares the current state with the state of the previous call, and
    /// collects the cells that were born or died in between. Read them with
    /// [`births`](Self::births) and [`deaths`](Self::deaths).
    pub fn update_changes(&mut self) {
        self.births.clear();
        self.deaths.clear();
        for (word_idx, (current, synced)) in
            self.cells.iter().zip(self.synced.iter_mut()).enumerate()
        {
            let mut changed = current ^ *synced;
            while changed != 0 {
                let offset = changed.trailing_zeros();
                let idx = word_idx as u32 * 32 + offset;
                if current & (1 << offset) != 0 {
                    self.births.push(idx);
                } else {
                    self.deaths.push(idx);
                }
                changed &= changed - 1;
            }
            *synced = *current;
        }
    }

    pub fn nr_of_births(&self) -> u32 {
        self.births.len() as u32
    }

    pub fn nr_of_deaths(&self) -> u32 {
        self.deaths.len() as u32
    }

    /// Pointer to the indexes of the cells born since the previous
    /// [`update_changes`](Self::update_changes).
    pub fn births(&self) -> *const u32 {
        self.births.as_ptr()
    }

    /// Pointer to the indexes of the cells that died since the previous
    /// [`update_changes`](Self::update_changes).
    pub fn deaths(&self) -> *const u32 {
        self.deaths.as_ptr()
    }

    /// Flips a single cell.
    pub fn toggle_cell(&mut self, column: u32, row: u32, layer: u32) {
        let idx = self.index(column, row, layer);
        let alive = !bit(&self.cells, idx);
        self.set_cell(idx, alive);
    }

    pub fn set_alive(&mut self, column: u32, row: u32, layer: u32, alive: bool) {
        let idx = self.index(column, row, layer);
        self.set_cell(idx, alive);
    }

    /// Kills all cells and resets the generation counter.
    pub fn reset(&mut self) {
        self.cells.fill(0);
        self.ages.fill(0);
        self.alive = 0;
        self.ticks = 0;
    }

    /// Replaces the state with random cells, each alive with a probability of `density`.
    pub fn randomize(&mut self, density: f64) {
        self.reset();
        let size = self.size() as usize;
        let threshold = (density.clamp(0.0, 1.0) * u32::MAX as f64) as u32;
        for idx in 0..size {
            if self.next_random() < threshold {
                self.cells[idx / 32] |= 1 << (idx % 32);
                self.ages[idx] = 1;
                self.alive += 1;
            }
        }
    }

    /// Draws a 3D glider around the given cell.
    pub fn glider(&mut self, column: u32, row: u32, layer: u32) {
        self.stamp(column, row, layer, [&CLEAN, &GLIDER, &GLIDER, &CLEAN]);
    }

    /// Draws a 3D oscillator around the given cell.
    pub fn pulse(&mut self, column: u32, row: u32, layer: u32) {
        self.stamp(column, row, layer, [&CLEAN, &PULSE_ONE, &PULSE_TWO, &CLEAN]);
    }
}

impl Universe {
    fn index(&self, column: u32, row: u32, layer: u32) -> usize {
        (column + row * self.width + layer * self.width * self.height) as usize
    }

    fn set_cell(&mut self, idx: usize, alive: bool) {
        let was_alive = bit(&self.cells, idx);
        if alive == was_alive {
            return;
        }
        if alive {
            self.cells[idx / 32] |= 1 << (idx % 32);
            self.ages[idx] = 1;
            self.alive += 1;
        } else {
            self.cells[idx / 32] &= !(1 << (idx % 32));
            self.ages[idx] = 0;
            self.alive -= 1;
        }
    }

    /// Counts the live neighbours of every cell, by visiting each live cell
    /// and incrementing its neighbours. This is fast for sparse universes.
    fn count_neighbours(&mut self) {
        self.counts.fill(0);
        let (w, h, d) = (self.width, self.height, self.depth);
        let layer_size = w * h;
        for (word_idx, &word) in self.cells.iter().enumerate() {
            let mut bits = word;
            while bits != 0 {
                let idx = word_idx as u32 * 32 + bits.trailing_zeros();
                bits &= bits - 1;
                let (x, y, z) = (idx % w, (idx / w) % h, idx / layer_size);
                let xs = [wrap_dec(x, w), x, wrap_inc(x, w)];
                let ys = [wrap_dec(y, h) * w, y * w, wrap_inc(y, h) * w];
                let zs = [
                    wrap_dec(z, d) * layer_size,
                    z * layer_size,
                    wrap_inc(z, d) * layer_size,
                ];
                for &zo in &zs {
                    for &yo in &ys {
                        for &xo in &xs {
                            let n = (xo + yo + zo) as usize;
                            self.counts[n] = self.counts[n].saturating_add(1);
                        }
                    }
                }
                // The loops above also counted the cell itself.
                self.counts[idx as usize] -= 1;
            }
        }
    }

    /// Draws four 5×5 patterns on the layers `layer - 2 ..= layer + 1`,
    /// centred on the given column and row.
    fn stamp(&mut self, column: u32, row: u32, layer: u32, patterns: [&Pattern; 4]) {
        for (i, pattern) in patterns.iter().enumerate() {
            let z = wrap_offset(layer, i as i64 - 2, self.depth);
            for (j, &cell) in pattern.iter().enumerate() {
                let x = wrap_offset(column, j as i64 / 5 - 2, self.width);
                let y = wrap_offset(row, j as i64 % 5 - 2, self.height);
                let idx = self.index(x, y, z);
                self.set_cell(idx, cell == 1);
            }
        }
    }

    /// xorshift64*, plenty random for seeding a game of life.
    fn next_random(&mut self) -> u32 {
        self.rng ^= self.rng >> 12;
        self.rng ^= self.rng << 25;
        self.rng ^= self.rng >> 27;
        (self.rng.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 32) as u32
    }
}

fn bit(words: &[u32], idx: usize) -> bool {
    words[idx / 32] & (1 << (idx % 32)) != 0
}

fn wrap_dec(v: u32, n: u32) -> u32 {
    if v == 0 {
        n - 1
    } else {
        v - 1
    }
}

fn wrap_inc(v: u32, n: u32) -> u32 {
    if v + 1 == n {
        0
    } else {
        v + 1
    }
}

fn wrap_offset(v: u32, delta: i64, n: u32) -> u32 {
    (v as i64 + delta).rem_euclid(n as i64) as u32
}

#[cfg(target_arch = "wasm32")]
fn initial_seed() -> u64 {
    ((js_sys::Math::random() * u64::MAX as f64) as u64) | 1
}

#[cfg(not(target_arch = "wasm32"))]
fn initial_seed() -> u64 {
    0x9e37_79b9_7f4a_7c15
}

/// 5×5 pattern, column-major, 1 is a live cell.
type Pattern = [u8; 25];

#[rustfmt::skip]
const GLIDER: Pattern = [
    0, 0, 0, 0, 0,
    0, 0, 1, 0, 0,
    0, 0, 0, 1, 0,
    0, 1, 1, 1, 0,
    0, 0, 0, 0, 0,
];

#[rustfmt::skip]
const PULSE_ONE: Pattern = [
    0, 0, 0, 0, 0,
    0, 1, 1, 0, 0,
    0, 1, 0, 1, 0,
    0, 1, 1, 0, 0,
    0, 0, 0, 0, 0,
];

#[rustfmt::skip]
const PULSE_TWO: Pattern = [
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
    0, 1, 1, 0, 0,
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
];

const CLEAN: Pattern = [0; 25];

#[cfg(test)]
mod tests {
    use super::*;

    fn alive_cells(universe: &Universe) -> Vec<u32> {
        (0..universe.size())
            .filter(|&i| universe.is_alive(i))
            .collect()
    }

    /// Straightforward reference implementation to check the optimised tick against.
    fn naive_tick(universe: &Universe) -> Vec<u32> {
        let (w, h, d) = (universe.width, universe.height, universe.depth);
        let mut alive = Vec::new();
        for z in 0..d {
            for y in 0..h {
                for x in 0..w {
                    let mut count = 0;
                    for dz in -1..=1 {
                        for dy in -1..=1 {
                            for dx in -1..=1 {
                                if (dx, dy, dz) == (0, 0, 0) {
                                    continue;
                                }
                                let idx = universe.index(
                                    wrap_offset(x, dx, w),
                                    wrap_offset(y, dy, h),
                                    wrap_offset(z, dz, d),
                                );
                                count += bit(&universe.cells, idx) as u32;
                            }
                        }
                    }
                    let idx = universe.index(x, y, z);
                    let mask = if bit(&universe.cells, idx) {
                        universe.survive
                    } else {
                        universe.birth
                    };
                    if mask & (1 << count) != 0 {
                        alive.push(idx as u32);
                    }
                }
            }
        }
        alive
    }

    #[test]
    fn range_mask_sets_inclusive_bits() {
        assert_eq!(range_mask(5, 7), 0b1110_0000);
        assert_eq!(range_mask(6, 6), 0b0100_0000);
        assert_eq!(range_mask(0, 26), VALID_COUNTS);
    }

    #[test]
    fn tick_matches_naive_implementation() {
        for &(w, h, d) in &[(10, 10, 10), (7, 9, 5), (4, 4, 4), (33, 3, 3)] {
            let mut universe = Universe::new(w, h, d);
            universe.randomize(0.25);
            for _ in 0..8 {
                let expected = naive_tick(&universe);
                universe.tick();
                assert_eq!(alive_cells(&universe), expected, "size {w}x{h}x{d}");
                assert_eq!(universe.alive_count() as usize, expected.len());
            }
        }
    }

    #[test]
    fn other_rules_match_naive_implementation() {
        let mut universe = Universe::new(12, 12, 12);
        universe.set_rule(range_mask(13, 26), range_mask(13, 14) | range_mask(17, 19));
        universe.randomize(0.5);
        for _ in 0..5 {
            let expected = naive_tick(&universe);
            universe.tick();
            assert_eq!(alive_cells(&universe), expected);
        }
    }

    #[test]
    fn update_changes_reports_births_and_deaths() {
        let mut universe = Universe::new(5, 5, 5);
        universe.toggle_cell(1, 2, 3);
        universe.update_changes();
        assert_eq!(universe.births, vec![universe.index(1, 2, 3) as u32]);
        assert!(universe.deaths.is_empty());

        universe.toggle_cell(1, 2, 3);
        universe.toggle_cell(4, 4, 4);
        universe.update_changes();
        assert_eq!(universe.births, vec![124]);
        assert_eq!(universe.deaths, vec![universe.index(1, 2, 3) as u32]);

        universe.update_changes();
        assert!(universe.births.is_empty() && universe.deaths.is_empty());
    }

    #[test]
    fn ages_count_generations_alive() {
        let mut universe = Universe::new(6, 6, 6);
        // A 2×2×2 block: every cell has 7 neighbours, so it is stable under 5766.
        for &(x, y, z) in &[
            (1, 1, 1),
            (2, 1, 1),
            (1, 2, 1),
            (2, 2, 1),
            (1, 1, 2),
            (2, 1, 2),
            (1, 2, 2),
            (2, 2, 2),
        ] {
            universe.toggle_cell(x, y, z);
        }
        universe.multi_tick(3);
        assert_eq!(universe.alive_count(), 8);
        assert_eq!(universe.ages[universe.index(1, 1, 1)], 4);
        assert_eq!(universe.ages[universe.index(0, 0, 0)], 0);
    }

    #[test]
    fn randomize_respects_density_and_reset_clears() {
        let mut universe = Universe::new(20, 20, 20);
        universe.randomize(0.2);
        let alive = universe.alive_count();
        assert!((1200..2000).contains(&alive), "alive {alive}");
        assert_eq!(alive as usize, alive_cells(&universe).len());

        universe.tick();
        universe.reset();
        assert_eq!(universe.alive_count(), 0);
        assert_eq!(universe.ticks(), 0);
        assert!(alive_cells(&universe).is_empty());
    }

    #[test]
    fn stamps_wrap_around_the_edges() {
        let mut universe = Universe::new(6, 6, 6);
        universe.glider(0, 0, 0);
        assert_eq!(universe.alive_count(), 10);
        universe.pulse(5, 5, 5);
        assert_eq!(alive_cells(&universe).len() as u32, universe.alive_count());
    }
}
