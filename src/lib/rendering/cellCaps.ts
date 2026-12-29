/**
 * Pure rules for cell top caps: which cells get a cap (a quad facing up,
 * seen from above), how high it sits, and which sides show between caps of
 * different heights. Used by the dungeon renderer's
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
 *   From straight down this lines up with the tops of its walls. A solid cell
 *   with its own `topHeight` sits there instead, whatever is beside it.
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
 * @param topHeight A solid cell's own cap height in offset steps, signed like
 *                  `CellData.ceilingHeightOffset` (0 = `ceilingH`, above 0 is
 *                  lower, below 0 higher), or null/undefined for the automatic
 *                  height. Never called for open cells.
 */
export function capCells(
  width: number,
  height: number,
  solid: ArrayLike<number>,
  ceilOff: ArrayLike<number> | undefined,
  hasTop: (cx: number, cz: number) => boolean,
  ceilingH: number,
  offsetStep: number,
  topHeight?: (cx: number, cz: number) => number | null | undefined,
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
      const own = topHeight?.(cx, cz);
      if (typeof own === "number" && Number.isFinite(own))
        y = ceilingTopY(128 + own, ceilingH, offsetStep);
      out.solid.push({ cx, cz, y, lightDx, lightDz });
    }
  }
  return out;
}

/** Which side of a cell a cap side is on. */
export type CapSideDir = "north" | "south" | "west" | "east";

/** One upright side under a cap's edge: the higher cell, the edge, and the span it covers. */
export type CapSide = {
  /** The higher cell, whose side this is. */
  cx: number;
  cz: number;
  dir: CapSideDir;
  /** Grid step to the lower cell; also the way the side faces. */
  dx: number;
  dz: number;
  /** World Y of the bottom and top edges, `y0 < y1`. */
  y0: number;
  y1: number;
};

const SIDES: readonly [CapSideDir, number, number][] = [
  ["north", 0, -1],
  ["south", 0, 1],
  ["west", -1, 0],
  ["east", 1, 0],
];

/**
 * The sides that show where a cap stands higher than what is beside it, like
 * the skirts of a floor step. Each faces the lower cell.
 *
 * - A solid cell has one toward every lower neighbour, from the top of what is
 *   already drawn there (`wallTopY` for an open cell: its walls and ceiling;
 *   the cap height for a solid one) up to its own cap.
 * - An open cell has one only toward a lower solid neighbour. Between two open
 *   cells the ceiling skirt is there already.
 * - At the grid's edge what is outside counts as `outsideY`.
 *
 * `capY` gives a cell's cap height whether or not it draws a cap (null = open
 * sky), and `hasSides` whether a cell draws its sides.
 */
export function capSides(
  width: number,
  height: number,
  solid: ArrayLike<number>,
  capY: (cx: number, cz: number) => number | null,
  wallTopY: (cx: number, cz: number) => number,
  hasSides: (cx: number, cz: number) => boolean,
  outsideY: number,
): { solid: CapSide[]; open: CapSide[] } {
  const out: { solid: CapSide[]; open: CapSide[] } = { solid: [], open: [] };
  const isSolid = (cx: number, cz: number) => (solid[cz * width + cx] ?? 0) > 0;
  for (let cz = 0; cz < height; cz++) {
    for (let cx = 0; cx < width; cx++) {
      if (!hasSides(cx, cz)) continue;
      const y1 = capY(cx, cz);
      if (y1 === null) continue;
      const own = isSolid(cx, cz);
      for (const [dir, dx, dz] of SIDES) {
        const nx = cx + dx;
        const nz = cz + dz;
        let y0 = outsideY;
        if (nx >= 0 && nz >= 0 && nx < width && nz < height) {
          if (isSolid(nx, nz)) y0 = capY(nx, nz) ?? outsideY;
          else if (own) y0 = wallTopY(nx, nz);
          else continue;
        }
        if (y1 - y0 > 0.001)
          (own ? out.solid : out.open).push({ cx, cz, dir, dx, dz, y0, y1 });
      }
    }
  }
  return out;
}
