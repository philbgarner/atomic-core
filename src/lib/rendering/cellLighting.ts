// src/lib/rendering/cellLighting.ts
//
// Per-cell light map for placed lights in shaded lighting: how much light each
// open cell gets at its four corners. Solid cells and closed doors block it.
// Pure: no THREE dependency. dungeonRenderer.ts uploads the result as a texture
// that the atlas shader reads with a linear filter, never across cells.

import { computeFov } from "../ai/fov";

/** A light placed in a grid cell. It shines from the middle of the cell. */
export interface CellLight {
  /** Grid column. */
  x: number;
  /** Grid row. */
  z: number;
  /** 0..1 per channel, as displayed (no colour-space conversion). */
  color: [number, number, number];
  /** Multiplier, >= 0. */
  brightness: number;
  /** Reach in cells, > 0; the light is 0 at this distance. */
  radius: number;
}

/**
 * What a cell does to light. `"open"` lets it through. `"solid"` blocks it and
 * is never lit itself. A closed door also blocks it, but its pane stands in the
 * middle of the cell, so each half of the cell's own faces (floor, ceiling and
 * side walls) is lit from the side it opens to: `"doorNS"` is a door you pass
 * going north or south, `"doorEW"` one you pass going east or west.
 */
export type CellLightKind = "open" | "solid" | "doorNS" | "doorEW";

/**
 * Alpha of a closed door cell's texels, which tells the shader (and
 * `sampleCellLighting`) to switch sides at the middle of the cell instead of
 * blending across the pane. Every other texel has alpha 1.
 */
const DOOR_NS_ALPHA = 0;
const DOOR_EW_ALPHA = -1;

// Corner k of a cell, in texel order: 0 = NW, 1 = NE, 2 = SW, 3 = SE.
const CORNER_DX = [-1, 1, -1, 1] as const;
const CORNER_DZ = [-1, -1, 1, 1] as const;

/**
 * Fill `out` (RGBA floats, `2*width` by `2*height` texels) with the light at
 * each open cell's four corners. Cell (x, z) owns texels (2x, 2z) north-west,
 * (2x+1, 2z) north-east, (2x, 2z+1) south-west and (2x+1, 2z+1) south-east.
 * Solid cells get 0. Alpha is 1, except in closed doors (see `CellLightKind`).
 *
 * A corner is shared by up to four cells. Its light is the falloff at that
 * point, scaled by how many of the cells there can see the light, counting only
 * cells joined to this one by a shared side. So neighbouring open cells agree
 * on their shared corners (no seams), and two cells that touch only diagonally
 * between two blocking ones stay apart (no leaks). A closed door's
 * corners are those of the open cell on that side of it.
 *
 * Lights outside the grid, or whose brightness or radius isn't a finite number
 * above 0, are skipped. A light's own cell never blocks it. `kindAt` is only
 * called for cells inside the grid.
 */
export function computeCellLighting(
  out: Float32Array,
  width: number,
  height: number,
  lights: readonly CellLight[],
  kindAt: (x: number, z: number) => CellLightKind,
): void {
  out.fill(0);
  for (let i = 3; i < out.length; i += 4) out[i] = 1;
  const usable = lights.filter(
    (l) =>
      l.x >= 0 && l.z >= 0 && l.x < width && l.z < height &&
      Number.isFinite(l.brightness) && l.brightness > 0 &&
      Number.isFinite(l.radius) && l.radius > 0,
  );
  if (usable.length === 0) return;

  // Everything below runs on a grid padded by one solid cell on each side.
  const W = width + 2;
  const blocks = new Uint8Array(W * (height + 2)).fill(1);
  const doors: { x: number; z: number; ns: boolean }[] = [];
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++) {
      const kind = kindAt(x, z);
      blocks[(z + 1) * W + x + 1] = kind === "open" ? 0 : 1;
      if (kind === "doorNS" || kind === "doorEW") doors.push({ x, z, ns: kind === "doorNS" });
    }
  // Per light n: seen = in line of sight, lit = seen and joined to the light by
  // shared sides (sight alone slips diagonally between two blocking cells).
  const seen = new Int32Array(blocks.length);
  const lit = new Int32Array(blocks.length);
  const queue: number[] = [];

  usable.forEach((light, index) => {
    const n = index + 1;
    const lx = Math.floor(light.x);
    const lz = Math.floor(light.z);
    const reach = Math.ceil(light.radius) + 1;
    computeFov(lx, lz, {
      radius: Math.min(reach, width + height),
      isOpaque: (x, z) =>
        x < 0 || z < 0 || x >= width || z >= height || blocks[(z + 1) * W + x + 1] === 1,
      visit: (x, z) => {
        if (x >= 0 && z >= 0 && x < width && z < height) seen[(z + 1) * W + x + 1] = n;
      },
    });
    const start = (lz + 1) * W + lx + 1;
    lit[start] = n;
    queue.length = 0;
    queue.push(start);
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q]!;
      for (const next of [c - 1, c + 1, c - W, c + W]) {
        if (seen[next] !== n || lit[next] === n || blocks[next]) continue;
        lit[next] = n;
        queue.push(next);
      }
    }

    const [r, g, b] = light.color.map((c) =>
      Number.isFinite(c) ? Math.max(0, c) * light.brightness : 0,
    ) as [number, number, number];
    const x0 = Math.max(0, lx - reach), x1 = Math.min(width - 1, lx + reach);
    const z0 = Math.max(0, lz - reach), z1 = Math.min(height - 1, lz + reach);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const c = (z + 1) * W + x + 1;
        if (blocks[c]) continue;
        for (let k = 0; k < 4; k++) {
          const dx = CORNER_DX[k]!;
          const dz = CORNER_DZ[k]! * W;
          // The corner's group: this cell, the open cells beside it, and the
          // diagonal one when either of those joins it.
          const sideX = blocks[c + dx] === 0;
          const sideZ = blocks[c + dz] === 0;
          const diag = (sideX || sideZ) && blocks[c + dx + dz] === 0;
          let cells = 1;
          let count = lit[c] === n ? 1 : 0;
          if (sideX) { cells++; if (lit[c + dx] === n) count++; }
          if (sideZ) { cells++; if (lit[c + dz] === n) count++; }
          if (diag) { cells++; if (lit[c + dx + dz] === n) count++; }
          if (count === 0) continue;
          const px = x + (k & 1) - (lx + 0.5);
          const pz = z + (k >> 1) - (lz + 0.5);
          const t = 1 - Math.sqrt(px * px + pz * pz) / light.radius;
          if (t <= 0) continue;
          const f = (t * t * (3 - 2 * t) * count) / cells;
          const o = ((2 * z + (k >> 1)) * 2 * width + 2 * x + (k & 1)) * 4;
          out[o] = out[o]! + r * f;
          out[o + 1] = out[o + 1]! + g * f;
          out[o + 2] = out[o + 2]! + b * f;
        }
      }
    }
  });

  // Closed doors: each corner is the one it shares with the open cell on that
  // side (0 against anything else, which has no light of its own).
  const texel = (x: number, z: number) => (z * 2 * width + x) * 4;
  for (const { x, z, ns } of doors) {
    for (let k = 0; k < 4; k++) {
      const tx = 2 * x + (k & 1);
      const tz = 2 * z + (k >> 1);
      const to = texel(tx, tz);
      out[to + 3] = ns ? DOOR_NS_ALPHA : DOOR_EW_ALPHA;
      const fx = ns ? tx : tx + CORNER_DX[k]!;
      const fz = ns ? tz + CORNER_DZ[k]! : tz;
      if (blocks[((fz >> 1) + 1) * W + (fx >> 1) + 1]) continue;
      const from = texel(fx, fz);
      for (let ch = 0; ch < 3; ch++) out[to + ch] = out[from + ch]!;
    }
  }
}

/**
 * The light at a point, from a map filled by `computeCellLighting`. `x` and `z`
 * are in cells (2.5 is the middle of cell 2). Blends the cell's own four
 * corners only; in a closed door, only those on the point's side of the pane.
 * Outside the grid gives `[0, 0, 0]`.
 */
export function sampleCellLighting(
  map: Float32Array,
  width: number,
  height: number,
  x: number,
  z: number,
): [number, number, number] {
  if (!(x >= 0 && z >= 0 && x < width && z < height)) return [0, 0, 0];
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  let u = x - cx;
  let v = z - cz;
  const nw = (2 * cz * 2 * width + 2 * cx) * 4;
  const sw = nw + 2 * width * 4;
  const alpha = map[nw + 3]!;
  if (alpha === DOOR_NS_ALPHA) v = v < 0.5 ? 0 : 1;
  else if (alpha === DOOR_EW_ALPHA) u = u < 0.5 ? 0 : 1;
  const at = (ch: number) =>
    (map[nw + ch]! * (1 - u) + map[nw + 4 + ch]! * u) * (1 - v) +
    (map[sw + ch]! * (1 - u) + map[sw + 4 + ch]! * u) * v;
  return [at(0), at(1), at(2)];
}

/**
 * GLSL: `vec3 cellLightRgb(vec2 uv)` reads the light map at a UV that stays
 * inside one cell's four texels. Closed doors (see `DOOR_NS_ALPHA`) are read a
 * second time, snapped to the fragment's side of the pane.
 * Needs `uCellLight` and `uCellLightGrid`.
 */
export const CELL_LIGHT_GLSL = /* glsl */ `
vec3 cellLightRgb(vec2 uv) {
  vec4 lit = texture2D(uCellLight, uv);
  if (lit.a > 0.5) return lit.rgb;
  vec2 size = 2.0 * uCellLightGrid;
  vec2 p    = uv * size - 0.5;             // 2 * cell + place in the cell (0..1)
  vec2 base = 2.0 * floor(p * 0.5 + 0.25);
  vec2 at   = p - base;
  if (lit.a > -0.5) at.y = step(0.5, at.y);
  else              at.x = step(0.5, at.x);
  return texture2D(uCellLight, (base + at + 0.5) / size).rgb;
}
`;
