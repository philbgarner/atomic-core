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
export type CapCells = {
    solid: CapCell[];
    open: CapCell[];
};
/**
 * World Y of an open cell's ceiling (and of its cap) for a raw
 * `ceilingHeightOffset` byte. Open sky (`0`) has no ceiling; this still
 * returns the formula's value, so check for `0` first.
 */
export declare function ceilingTopY(ceilVal: number, ceilingH: number, offsetStep: number): number;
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
export declare function capCells(width: number, height: number, solid: ArrayLike<number>, ceilOff: ArrayLike<number> | undefined, hasTop: (cx: number, cz: number) => boolean, ceilingH: number, offsetStep: number): CapCells;
//# sourceMappingURL=cellCaps.d.ts.map