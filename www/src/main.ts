import { AGE_GRADIENT } from "./palette";
import { PRESETS, formatRule, parseRule, toMask, type Rule } from "./rules";
import { Sparkline } from "./sparkline";
import { SliceView } from "./views/slice-view";
import { ThreeView } from "./views/three-view";
import type { Shape, View } from "./views/view";
import { Universe, loadWasm, takeChanges } from "./wasm";

/** Generations per second for each position of the speed slider. */
const SPEEDS = [0.5, 1, 2, 3, 5, 8, 12, 20, 30, 60, 120, 240, 480, 960];
/** Upper bound on generations per frame, so huge speeds can't freeze the page. */
const MAX_TICKS_PER_FRAME = 32;
/** Milliseconds per frame the simulation may use, the rest is for rendering. */
const TICK_BUDGET_MS = 10;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`missing element #${id}`);
  }
  return element as T;
};

const ui = {
  playButton: $<HTMLButtonElement>("play-button"),
  stepButton: $<HTMLButtonElement>("step-button"),
  randomButton: $<HTMLButtonElement>("random-button"),
  clearButton: $<HTMLButtonElement>("clear-button"),
  speedSlider: $<HTMLInputElement>("speed-slider"),
  speedValue: $("speed-value"),
  sizeSlider: $<HTMLInputElement>("size-slider"),
  sizeValue: $("size-value"),
  densitySlider: $<HTMLInputElement>("density-slider"),
  densityValue: $("density-value"),
  ruleSelect: $<HTMLSelectElement>("rule-select"),
  ruleInput: $<HTMLInputElement>("rule-input"),
  ruleDescription: $("rule-description"),
  ruleLabel: $("rule-label"),
  layerSlider: $<HTMLInputElement>("layer-slider"),
  layerValue: $("layer-value"),
  layerBadge: $("layer-badge"),
  layerBadgeValue: $("layer-badge-value"),
  layerBadgeTotal: $("layer-badge-total"),
  rotateToggle: $<HTMLInputElement>("rotate-toggle"),
  boundsToggle: $<HTMLInputElement>("bounds-toggle"),
  cameraButton: $<HTMLButtonElement>("camera-button"),
  controls3d: $("controls-3d"),
  controls2d: $("controls-2d"),
  panel: $("panel"),
  panelButton: $<HTMLButtonElement>("panel-button"),
  helpButton: $<HTMLButtonElement>("help-button"),
  helpDialog: $<HTMLDialogElement>("help-dialog"),
  statGeneration: $("stat-generation"),
  statAlive: $("stat-alive"),
  statBorn: $("stat-born"),
  statDied: $("stat-died"),
  toast: $("toast"),
  loading: $("loading"),
};

const numberFormat = new Intl.NumberFormat("en-US");

const state = {
  size: Number(ui.sizeSlider.value),
  density: PRESETS[0].density,
  rule: PRESETS[0] as Pick<Rule, "survive" | "birth">,
  shape: "cube" as Shape,
  running: false,
  speed: SPEEDS[Number(ui.speedSlider.value)],
  pendingTicks: 0,
};

let universe: Universe;
let view: View;
let threeView: ThreeView;
let sliceView: SliceView;
const sparkline = new Sparkline($<HTMLCanvasElement>("sparkline"));

// Helpers

let toastTimer = 0;
function toast(message: string): void {
  ui.toast.textContent = message;
  ui.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ui.toast.classList.remove("visible"), 2600);
}

/** Keeps the filled part of a range slider's track in sync with its value. */
function updateRangeFill(input: HTMLInputElement): void {
  const min = Number(input.min);
  const max = Number(input.max);
  const fill = ((Number(input.value) - min) / (max - min)) * 100;
  input.style.setProperty("--fill", `${fill}%`);
}

function setChecked(buttons: NodeListOf<HTMLElement>, active: (button: HTMLElement) => boolean): void {
  buttons.forEach((button) => button.setAttribute("aria-checked", String(active(button))));
}

// Simulation

function applyRule(): void {
  universe.set_rule(toMask(state.rule.survive), toMask(state.rule.birth));
  const text = formatRule(state.rule);
  const preset = PRESETS.find((p) => formatRule(p) === text);
  ui.ruleLabel.textContent = `Rule ${text}${preset ? ` · ${preset.name}` : ""}`;
  ui.ruleSelect.value = preset ? preset.name : "custom";
  ui.ruleDescription.textContent = preset ? preset.description : "Your own rule.";
  ui.ruleInput.value = text;
  ui.ruleInput.classList.remove("invalid");
}

/** Updates the views and statistics after the universe changed, returns the number of changed cells. */
function refresh(): number {
  const { births, deaths } = takeChanges(universe);
  const born = births.length;
  const died = deaths.length;
  ui.statGeneration.textContent = numberFormat.format(universe.ticks());
  ui.statAlive.textContent = numberFormat.format(universe.alive_count());
  ui.statBorn.textContent = numberFormat.format(born);
  ui.statDied.textContent = numberFormat.format(died);
  sparkline.push(universe.alive_count());
  view.update();
  return born + died;
}

function step(generations: number): void {
  // Big universes at high speed may not fit the frame budget, then skip the rest.
  const start = performance.now();
  let done = 0;
  do {
    universe.tick();
    done++;
  } while (done < generations && performance.now() - start < TICK_BUDGET_MS);
  const changed = refresh();
  if (!state.running) {
    return;
  }
  if (universe.alive_count() === 0) {
    setRunning(false);
    toast(`Everything died after ${numberFormat.format(universe.ticks())} generations`);
  } else if (changed === 0) {
    setRunning(false);
    toast(`Stable after ${numberFormat.format(universe.ticks())} generations`);
  }
}

function setRunning(running: boolean): void {
  state.running = running;
  state.pendingTicks = 0;
  ui.playButton.classList.toggle("playing", running);
  ui.playButton.innerHTML = `<svg><use href="#i-${running ? "pause" : "play"}" /></svg>`;
  ui.playButton.title = running ? "Pause (Space)" : "Play (Space)";
  ui.playButton.setAttribute("aria-label", running ? "Pause" : "Play");
}

function newUniverse(random: boolean): void {
  if (universe === undefined || universe.width() !== state.size) {
    universe?.free();
    universe = new Universe(state.size, state.size, state.size);
    applyRule();
    view?.mount(universe, state.shape);
    ui.layerSlider.max = String(state.size - 1);
    ui.layerBadgeTotal.textContent = String(state.size);
    syncLayer(sliceView.currentLayer);
  }
  if (random) {
    universe.randomize(state.density);
  } else {
    universe.reset();
  }
  sparkline.clear();
  refresh();
}

function syncLayer(layer: number): void {
  sliceView.setLayer(Math.max(0, Math.min(state.size - 1, layer)));
  const current = sliceView.currentLayer;
  ui.layerSlider.value = String(current);
  updateRangeFill(ui.layerSlider);
  ui.layerValue.textContent = String(current + 1);
  ui.layerBadgeValue.textContent = String(current + 1);
}

/** Tells the views which parts of the screen the overlays cover, ignoring transitions. */
function updateInsets(): void {
  const gap = 12;
  const panelOpen = !ui.panel.classList.contains("collapsed");
  const panelIsSheet = ui.panel.offsetLeft < window.innerWidth / 2;
  const topbar = $("topbar");
  const dock = $("dock");
  let bottom = window.innerHeight - dock.offsetTop;
  let right = 0;
  if (panelOpen && panelIsSheet) {
    bottom = Math.max(bottom, window.innerHeight - ui.panel.offsetTop);
  } else if (panelOpen) {
    right = window.innerWidth - ui.panel.offsetLeft;
  }
  const insets = {
    top: topbar.offsetTop + topbar.offsetHeight + gap,
    right: right && right + gap,
    bottom: bottom + gap,
    left: 0,
  };
  threeView.setInsets(insets);
  sliceView.setInsets(insets);
}

function setView(next: "3d" | "2d"): void {
  const target = next === "3d" ? threeView : sliceView;
  if (target === view) {
    return;
  }
  view.unmount();
  view = target;
  view.mount(universe, state.shape);
  setChecked(document.querySelectorAll("[data-view]"), (b) => b.dataset.view === next);
  ui.controls3d.hidden = next !== "3d";
  ui.controls2d.hidden = next !== "2d";
  ui.layerBadge.hidden = next !== "2d";
}

function setShape(shape: Shape): void {
  state.shape = shape;
  view.setShape(shape);
  setChecked(document.querySelectorAll("[data-shape]"), (b) => b.dataset.shape === shape);
}

function setSpeed(index: number): void {
  const clamped = Math.max(0, Math.min(SPEEDS.length - 1, index));
  ui.speedSlider.value = String(clamped);
  updateRangeFill(ui.speedSlider);
  state.speed = SPEEDS[clamped];
  ui.speedValue.textContent = `${state.speed}/s`;
}

let lastFrame = performance.now();
function loop(now: number): void {
  const elapsed = Math.min(now - lastFrame, 250);
  lastFrame = now;
  if (state.running) {
    state.pendingTicks += (elapsed / 1000) * state.speed;
    const ticks = Math.floor(state.pendingTicks);
    if (ticks > 0) {
      state.pendingTicks = ticks > MAX_TICKS_PER_FRAME ? 0 : state.pendingTicks - ticks;
      step(Math.min(ticks, MAX_TICKS_PER_FRAME));
    }
  }
  view.frame(now);
  requestAnimationFrame(loop);
}

// Wiring

function bindControls(): void {
  ui.playButton.addEventListener("click", () => setRunning(!state.running));
  ui.stepButton.addEventListener("click", () => step(1));
  ui.randomButton.addEventListener("click", () => newUniverse(true));
  ui.clearButton.addEventListener("click", () => {
    setRunning(false);
    newUniverse(false);
  });

  ui.speedSlider.addEventListener("input", () => setSpeed(Number(ui.speedSlider.value)));

  ui.sizeSlider.addEventListener("input", () => {
    ui.sizeValue.textContent = `${ui.sizeSlider.value}³`;
  });
  ui.sizeSlider.addEventListener("change", () => {
    state.size = Number(ui.sizeSlider.value);
    newUniverse(true);
  });

  ui.densitySlider.addEventListener("input", () => {
    state.density = Number(ui.densitySlider.value) / 100;
    ui.densityValue.textContent = `${Number(ui.densitySlider.value)}%`;
  });
  ui.densitySlider.addEventListener("change", () => newUniverse(true));

  for (const preset of PRESETS) {
    ui.ruleSelect.add(new Option(`${preset.name}  (${formatRule(preset)})`, preset.name));
  }
  ui.ruleSelect.add(new Option("Custom", "custom"));
  ui.ruleSelect.addEventListener("change", () => {
    const preset = PRESETS.find((p) => p.name === ui.ruleSelect.value);
    if (preset === undefined) {
      ui.ruleInput.focus();
      return;
    }
    state.rule = preset;
    ui.densitySlider.value = String(Math.round(preset.density * 1000) / 10);
    ui.densitySlider.dispatchEvent(new Event("input"));
    applyRule();
    newUniverse(true);
  });

  ui.ruleInput.addEventListener("input", () => {
    ui.ruleInput.classList.toggle("invalid", parseRule(ui.ruleInput.value) === null);
  });
  ui.ruleInput.addEventListener("change", () => {
    const rule = parseRule(ui.ruleInput.value);
    if (rule === null) {
      toast("Use survive/birth counts from 0 to 26, like 5-7/6");
      return;
    }
    state.rule = rule;
    applyRule();
  });

  ui.layerSlider.addEventListener("input", () => syncLayer(Number(ui.layerSlider.value)));

  ui.rotateToggle.addEventListener("change", () => (threeView.autoRotate = ui.rotateToggle.checked));
  ui.boundsToggle.addEventListener("change", () => (threeView.showBounds = ui.boundsToggle.checked));
  ui.cameraButton.addEventListener("click", () => threeView.resetCamera());

  document
    .querySelectorAll<HTMLElement>("[data-view]")
    .forEach((button) => button.addEventListener("click", () => setView(button.dataset.view as "3d" | "2d")));
  document
    .querySelectorAll<HTMLElement>("[data-shape]")
    .forEach((button) => button.addEventListener("click", () => setShape(button.dataset.shape as Shape)));

  const setPanel = (open: boolean) => {
    ui.panel.classList.toggle("collapsed", !open);
    ui.panelButton.setAttribute("aria-expanded", String(open));
    updateInsets();
  };
  window.addEventListener("resize", updateInsets);
  setPanel(window.innerWidth > 760);
  ui.panelButton.addEventListener("click", () => setPanel(ui.panel.classList.contains("collapsed")));

  ui.helpButton.addEventListener("click", () => ui.helpDialog.showModal());
  ui.helpDialog.addEventListener("click", (event) => {
    if (event.target === ui.helpDialog) {
      ui.helpDialog.close();
    }
  });

  document.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((input) => {
    updateRangeFill(input);
    input.addEventListener("input", () => updateRangeFill(input));
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      ui.helpDialog.open ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLInputElement && target.type === "text") ||
      (target instanceof HTMLInputElement && target.type === "range" && event.key.startsWith("Arrow"))
    ) {
      return;
    }
    const inSlice = view === sliceView;
    const handlers: Record<string, () => void> = {
      " ": () => setRunning(!state.running),
      ArrowRight: () => step(1),
      n: () => step(1),
      r: () => newUniverse(true),
      c: () => ui.clearButton.click(),
      v: () => setView(inSlice ? "3d" : "2d"),
      s: () => setShape(state.shape === "cube" ? "sphere" : "cube"),
      "+": () => setSpeed(Number(ui.speedSlider.value) + 1),
      "=": () => setSpeed(Number(ui.speedSlider.value) + 1),
      "-": () => setSpeed(Number(ui.speedSlider.value) - 1),
      "?": () => ui.helpDialog.showModal(),
      ArrowUp: () => inSlice && syncLayer(sliceView.currentLayer - 1),
      ArrowDown: () => inSlice && syncLayer(sliceView.currentLayer + 1),
    };
    const handler =
      handlers[event.key.length === 1 ? event.key.toLowerCase() : event.key] ?? handlers[event.key];
    if (handler !== undefined) {
      event.preventDefault();
      // Don't let Space also "click" a focused button.
      (document.activeElement as HTMLElement | null)?.blur();
      handler();
    }
  });
}

async function main(): Promise<void> {
  $("legend-bar").style.background = AGE_GRADIENT;
  ui.sizeValue.textContent = `${state.size}³`;
  setSpeed(Number(ui.speedSlider.value));

  await loadWasm();

  threeView = new ThreeView($("view-3d"));
  sliceView = new SliceView($("view-2d"), {
    onEdit: () => void refresh(),
    onLayerChange: syncLayer,
  });
  sliceView.unmount();
  view = threeView;

  bindControls();
  ui.densitySlider.value = String(Math.round(state.density * 1000) / 10);
  ui.densitySlider.dispatchEvent(new Event("input"));
  newUniverse(true);
  ui.loading.classList.add("done");
  requestAnimationFrame(loop);
}

main().catch((error: unknown) => {
  console.error(error);
  ui.loading.innerHTML = "";
  ui.loading.textContent =
    "Sorry, this browser could not start the simulation (WebAssembly and WebGL are needed).";
});
