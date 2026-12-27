/**
 * Cells are coloured by how many generations they have been alive: newborns
 * glow warm orange, then shift through coral and magenta to violet, blue and
 * finally teal as they age.
 */
const STOPS: [age: number, color: string][] = [
  [1, "#ffb15e"],
  [2, "#ff6a6a"],
  [4, "#ff3d9a"],
  [8, "#b44dff"],
  [16, "#5b6bff"],
  [48, "#22c8f0"],
  [255, "#2ef0c8"],
];

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** sRGB colour (0-255 per channel) for every age from 0 to 255. */
export const AGE_RGB: Uint8Array = (() => {
  const lut = new Uint8Array(256 * 3);
  const stops = STOPS.map(([age, hex]) => [age, ...hexToRgb(hex)] as const);
  for (let age = 0; age < 256; age++) {
    const upper = stops.findIndex(([a]) => a >= age);
    const hi = stops[Math.max(upper, 0)];
    const lo = stops[Math.max(upper - 1, 0)];
    const t = hi[0] === lo[0] ? 0 : (age - lo[0]) / (hi[0] - lo[0]);
    for (let c = 0; c < 3; c++) {
      lut[age * 3 + c] = Math.round(lo[c + 1] + (hi[c + 1] - lo[c + 1]) * t);
    }
  }
  return lut;
})();

/** CSS colour strings for every age, for the 2D canvas. */
export const AGE_CSS: string[] = Array.from(
  { length: 256 },
  (_, age) => `rgb(${AGE_RGB[age * 3]}, ${AGE_RGB[age * 3 + 1]}, ${AGE_RGB[age * 3 + 2]})`,
);

/** CSS gradient matching the age colours, for the legend. */
export const AGE_GRADIENT = `linear-gradient(90deg, ${STOPS.slice(0, -1)
  .map(([, color], i) => `${color} ${Math.round((i / (STOPS.length - 2)) * 100)}%`)
  .join(", ")})`;

const srgbToLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};

/** Linear RGB (0-1) for every age, for three.js instance colours. */
export const AGE_LINEAR: Float32Array = Float32Array.from(AGE_RGB, srgbToLinear);
