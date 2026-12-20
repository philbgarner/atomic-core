import { SurfacePaintTarget } from '../api/createGame';
import { FaceRotation } from './tileAtlas';
/** Surface whose rotation {@link paintRotation} reads. */
export type RotatableSurface = "floor" | "wall" | "ceil" | "top";
/**
 * Read the quarter-turn rotation of one surface from a cell's paint.
 * Returns 0 when the paint or the field is missing. Any other number is
 * masked to 0–3 with `& 3`.
 */
export declare function paintRotation(paint: SurfacePaintTarget | undefined, surface: RotatableSurface): FaceRotation;
/** Add two quarter-turn rotations, wrapping to 0–3: `(a + b) & 3`. */
export declare function addRotation(a: number, b: number): FaceRotation;
//# sourceMappingURL=faceRotation.d.ts.map