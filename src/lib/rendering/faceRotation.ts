/**
 * Pure helpers for per-cell texture rotation read from surface paint.
 *
 * A cell's `SurfacePaintTarget` may carry `floorRotation`, `wallRotation`,
 * `ceilRotation` and `topRotation` (each a {@link FaceRotation}: counter-clockwise quarter turns
 * as seen looking at the face, the same convention as `FaceTileSpec.rotation`).
 * The renderer feeds these into the base floor, ceiling, wall and top cap
 * instances, so the whole texture stack of that face (base tile, paint
 * overlays and base overrides) turns together.
 */
import type { SurfacePaintTarget } from "../api/createGame";
import type { FaceRotation } from "./tileAtlas";

/** Surface whose rotation {@link paintRotation} reads. */
export type RotatableSurface = "floor" | "wall" | "ceil" | "top";

/**
 * Read the quarter-turn rotation of one surface from a cell's paint.
 * Returns 0 when the paint or the field is missing. Any other number is
 * masked to 0–3 with `& 3`.
 */
export function paintRotation(
  paint: SurfacePaintTarget | undefined,
  surface: RotatableSurface,
): FaceRotation {
  if (!paint) return 0;
  const v =
    surface === "floor"
      ? paint.floorRotation
      : surface === "wall"
        ? paint.wallRotation
        : surface === "ceil"
          ? paint.ceilRotation
          : paint.topRotation;
  return ((v ?? 0) & 3) as FaceRotation;
}

/** Add two quarter-turn rotations, wrapping to 0–3: `(a + b) & 3`. */
export function addRotation(a: number, b: number): FaceRotation {
  return ((a + b) & 3) as FaceRotation;
}
