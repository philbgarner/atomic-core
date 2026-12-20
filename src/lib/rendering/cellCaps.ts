/**
 * Pure rules for cell top caps: which cells get a cap (a quad facing up,
 * seen from above) and how high it sits. Used by the dungeon renderer's
 * "top" surface; exported so hosts (e.g. an editor) can mirror and test the
 * same rules.
 *
 * Heights use the renderer's conventions: an open cell's ceiling sits at
 * `ceilingH - (ceilVal - 128) * offsetStep`, where `ceilVal` is the cell's
 * raw `ceilingHeightOffset` byte (128 = no offset, below 128 raises the
 * ceiling, above lowers it, 0 = open sky with no ceiling).
 */

/** One cap: grid cell, world Y of the cap, and the cell it is lit from. */
export type CapCell = {
  cx: number;
  cz: number;
  /** World-space Y of the cap quad. */
  y: number;
  /**
   * Grid step (-1/0/1) to the open neighbour whose ceiling set a solid cell's
   * `y` (the first of N, S, W, E with the highest ceiling). `0, 0` for open
   * cells and for solid cells with no open neighbour. The renderer lights a
   * solid cap from that neighbour in `'paletteBands'` mode.
   */
  lightDx: number;
  lightDz: number;
};

/** Caps split by the kind of cell they sit on. */
export type CapCells = { solid: CapCell[]; open: CapCell[] };

/**
 * World Y of an open cell's ceiling (and of its cap) for a raw
 * `ceilingHeightOffset` byte. Open sky (`0`) has no ceiling; this still
 * returns the formula's value, so check for `0` first.
 */
export function ceilingTopY(
  ceilVal: number,
  ceilingH: number,
  offsetStep: number,
): number {
  return -(ceilVal - 128) * offsetStep + ceilingH;
}

/**
 * Work out every cap of a level.
 *
 * - An open cell gets a cap at its own ceiling (`ceilingTopY`), except an
 *   open-sky cell (`ceilVal === 0`), which gets none.
 * - A solid cell gets a cap at the highest ceiling among its in-bounds open
 *   N/S/W/E neighbours (an open-sky neighbour counts as `ceilingH`: its wall
 *   still rises to the rim), or at `ceilingH` when it has no open neighbour.
 *   From straight down this lines up with the tops of its walls.
 * - Only cells where `hasTop(cx, cz)` is true are returned.
 *
 * @param width     Grid width in cells.
 * @param height    Grid height in cells.
 * @param solid     Row-major solid flags (`> 0` = solid), `width * height`.
 * @param ceilOff   Row-major raw `ceilingHeightOffset` bytes, or `undefined`
 *                  (every cell 128).
 * @param hasTop    Whether a cell draws a cap at all.
 * @param ceilingH  Base ceiling height (world units).
 * @param offsetStep World units per offset step.
 */
export function capCells(
  width: number,
  height: number,
  solid: ArrayLike<number>,
  ceilOff: ArrayLike<number> | undefined,
  hasTop: (cx: number, cz: number) => boolean,
  ceilingH: number,
  offsetStep: number,
): CapCells {
  const out: CapCells = { solid: [], open: [] };
  const isSolid = (cx: number, cz: number) =>
    (solid[cz * width + cx] ?? 0) > 0;
  const ceilVal = (cx: number, cz: number) =>
    ceilOff ? (ceilOff[cz * width + cx] ?? 128) : 128;
  const NEIGHBOURS: [number, number][] = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ];

  for (let cz = 0; cz < height; cz++) {
    for (let cx = 0; cx < width; cx++) {
      if (!hasTop(cx, cz)) continue;
      if (!isSolid(cx, cz)) {
        const v = ceilVal(cx, cz);
        if (v === 0) continue; // open sky: no ceiling, no cap
        out.open.push({
          cx,
          cz,
          y: ceilingTopY(v, ceilingH, offsetStep),
          lightDx: 0,
          lightDz: 0,
        });
        continue;
      }
      let y = -Infinity;
      let lightDx = 0;
      let lightDz = 0;
      for (const [dx, dz] of NEIGHBOURS) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
        if (isSolid(nx, nz)) continue;
        const v = ceilVal(nx, nz);
        const ny = v === 0 ? ceilingH : ceilingTopY(v, ceilingH, offsetStep);
        if (ny > y) {
          y = ny;
          lightDx = dx;
          lightDz = dz;
        }
      }
      if (y === -Infinity) y = ceilingH;
      out.solid.push({ cx, cz, y, lightDx, lightDz });
    }
  }
  return out;
}
