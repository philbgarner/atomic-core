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
export declare function computeCellLighting(out: Float32Array, width: number, height: number, lights: readonly CellLight[], kindAt: (x: number, z: number) => CellLightKind): void;
/**
 * The light at a point, from a map filled by `computeCellLighting`. `x` and `z`
 * are in cells (2.5 is the middle of cell 2). Blends the cell's own four
 * corners only; in a closed door, only those on the point's side of the pane.
 * Outside the grid gives `[0, 0, 0]`.
 */
export declare function sampleCellLighting(map: Float32Array, width: number, height: number, x: number, z: number): [number, number, number];
/**
 * GLSL: `vec3 cellLightRgb(vec2 uv)` reads the light map at a UV that stays
 * inside one cell's four texels. Closed doors (see `DOOR_NS_ALPHA`) are read a
 * second time, snapped to the fragment's side of the pane.
 * Needs `uCellLight` and `uCellLightGrid`.
 */
export declare const CELL_LIGHT_GLSL = "\nvec3 cellLightRgb(vec2 uv) {\n  vec4 lit = texture2D(uCellLight, uv);\n  if (lit.a > 0.5) return lit.rgb;\n  vec2 size = 2.0 * uCellLightGrid;\n  vec2 p    = uv * size - 0.5;             // 2 * cell + place in the cell (0..1)\n  vec2 base = 2.0 * floor(p * 0.5 + 0.25);\n  vec2 at   = p - base;\n  if (lit.a > -0.5) at.y = step(0.5, at.y);\n  else              at.x = step(0.5, at.x);\n  return texture2D(uCellLight, (base + at + 0.5) / size).rgb;\n}\n";
//# sourceMappingURL=cellLighting.d.ts.map