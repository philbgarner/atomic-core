import { UvRect } from './textureLoader';
import * as THREE from "three";
export declare const HALF_PI: number;
/**
 * Compute per-corner AO for one face, returned as [tl, tr, bl, br] in [0,1].
 * Corners map to face-local UV space: tl=UV(0,1), tr=UV(1,1), bl=UV(0,0), br=UV(1,0).
 * For wall faces the top and bottom of each column share the same value.
 * UV orientation per direction is derived from the face rotation used in buildDungeon.
 */
export declare function computeFaceAO(isSol: (x: number, z: number) => boolean, cx: number, cz: number, dir: "floor" | "ceil" | "north" | "south" | "east" | "west"): [number, number, number, number];
/**
 * Per-corner values for `ambientOcclusionMode: "corners"`, returned as
 * [tl, tr, bl, br] in the same face-local UV order as `computeFaceAO`. Each is
 * exactly 0 (a real inner corner, where two walls meet) or 1 (anything else),
 * so flat walls, corridor floors and outward corners stay fully lit.
 *
 * Floors and ceilings: 0 where both side neighbours at that corner are solid;
 * the diagonal cell is ignored. Walls: 0 down the whole side whose neighbour
 * cell along the wall is solid. `(cx, cz)` is the open cell the face is seen
 * from. Pure; no THREE dependency.
 */
export declare function computeFaceCorners(isSol: (x: number, z: number) => boolean, cx: number, cz: number, dir: "floor" | "ceil" | "north" | "south" | "east" | "west"): [number, number, number, number];
/**
 * `computeFaceCorners` for a floor-step panel on the `dir` side of `(cx, cz)`.
 * The panel is seen from the lower neighbour on that side, where it is the wall
 * facing back to `(cx, cz)`, so the corners are that cell's.
 */
export declare function computeFloorSkirtCorners(isSol: (x: number, z: number) => boolean, cx: number, cz: number, dir: "north" | "south" | "east" | "west"): [number, number, number, number];
/**
 * Per-corner AO for a vertical skirt face (floor-step or ceiling-step panel).
 * Skirts face AWAY from the current cell toward the lower/higher neighbour,
 * so their UV x-axis is mirrored relative to the matching wall direction.
 * Returns [tl, tr, bl, br] in [0,1].
 */
export declare function computeSkirtFaceAO(isSol: (x: number, z: number) => boolean, cx: number, cz: number, dir: "north" | "south" | "east" | "west"): [number, number, number, number];
export declare function makeFaceMatrix(x: number, y: number, z: number, rx: number, ry: number, rz: number, w: number, h: number): THREE.Matrix4;
/**
 * Build a PlaneGeometry with the per-instance atlas attributes (aUvRect,
 * aSurface, aAoCorners, aCellFace, aRowIndex, aTileId) and an InstancedMesh
 * using either a ShaderMaterial (atlas) or a plain material. `aTileId` is
 * taken from each rect's optional `id`, and `aTint` (vec4: rgb 0..1 + strength
 * 0..1, multiply tint) from the optional trailing `tints` array (4 floats per
 * instance; zeros = untinted when omitted). Atlas meshes only.
 */
export declare function buildInstancedMesh(matrices: THREE.Matrix4[], uvRects: UvRect[], material: THREE.Material, useAtlas: boolean, heightOffsets?: Float32Array, uvRotations?: number[], uvHeightScales?: number[], cellX?: Float32Array, cellZ?: Float32Array, aoCorners?: Float32Array, faceNormals?: Float32Array, rowIndexes?: number[], uvOffsets?: number[], tints?: Float32Array): THREE.InstancedMesh;
/**
 * Parse a layer face tint into the packed `[r, g, b, strength]` (all 0..1) the
 * `aTint` attribute holds. `colour` is a `#rrggbb` / `#rgb` string or a
 * 0xRRGGBB number; anything malformed (or no colour) gives `[0, 0, 0, 0]`
 * (untinted). `strength` is clamped to 0..1; a missing or non-finite value is 1.
 * A strength of 0 also yields `[0, 0, 0, 0]`. Pure; no THREE dependency.
 */
export declare function packFaceTint(colour: string | number | undefined | null, strength?: number): [number, number, number, number];
//# sourceMappingURL=atlasGeometry.d.ts.map