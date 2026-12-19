import { FluidField } from '../fluid/fluid';
import { DungeonRenderer } from './dungeonRenderer';
import { PackedAtlas } from './textureLoader';
import * as THREE from "three";
/** Most bands a voxel fluid look may have; more are cut off with a warning. */
export declare const MAX_VOXEL_BANDS = 8;
/** Most flow frames a band may have; more are cut off with a warning. */
export declare const MAX_VOXEL_FRAMES = 8;
/** One level range of a voxel fluid's top texture. */
export interface VoxelFluidBand {
    /**
     * The lowest drawn level (see `fluidLevel`) that shows this band, a whole
     * number from 1. Bands are sorted by it, the first is forced to 1, and a
     * cell uses the last band whose `fromLevel` is at or below its level.
     */
    fromLevel: number;
    /** Foreground colour, 0-1 RGB, multiplied with the frames' texels (tints a glyph). Default white. */
    color?: [number, number, number];
    /**
     * `PackedAtlas` sprite names, cycled every `VoxelFluidLook.frameMs` (rotation
     * 0 only; rotated sprites are sampled unrotated). One frame = a still top.
     * A band with no frames is dropped.
     */
    frames: string[];
}
/** How one fluid type looks on the voxel surface. */
export interface VoxelFluidLook {
    /** Level ranges with their top frames. None = flat `shadeColor` blocks (flat grey without a shade). */
    bands?: VoxelFluidBand[];
    /**
     * Shade (background) colour, 0-1 RGB, drawn beneath the glyph where its
     * texels are transparent, and the flat colour without bands. Absent or null =
     * no background: transparent texels are cut out.
     */
    shadeColor?: [number, number, number] | null;
    /** The shade's opacity, 0-1. Default 1. */
    shadeOpacity?: number;
    /** Milliseconds per flow frame. 0 = still (first frame only). Default 400. */
    frameMs?: number;
}
export interface VoxelFluidSurfaceOptions {
    tileSize: number;
    /** cellType id (1..255) -> look. A type with no look draws flat grey. */
    looks: Record<number, VoxelFluidLook>;
    /** The atlas the renderer was built with; band frames are looked up by name. */
    packedAtlas?: PackedAtlas;
    /** Drawn levels per floor step. Default 7 (`DEFAULT_FLUID_LEVELS_PER_STEP`). */
    levelsPerStep?: number;
    /** World units per floor step (one unit of mass/elevation). Default `tileSize * 0.5`. */
    worldUnitsPerStep?: number;
    /**
     * Milliseconds, for the flow frames. Default `performance.now()`. Pass a
     * pausable clock (like the renderer's `effectClock`) to freeze the flow.
     */
    clock?: () => number;
    /** Fixed brightness multiplier, like the shaded floor's surface light. Default 0.85. */
    surfaceLight?: number;
    /** Side (cliff) colour multiplier, 0-1. Default 0.7. */
    sideShade?: number;
    fogColor?: THREE.ColorRepresentation;
    fogNear?: number;
    fogFar?: number;
    /** Offset each cell's flow frames by a fixed per-cell phase. Default true. */
    stagger?: boolean;
}
export interface VoxelFluidSurfaceHandle {
    mesh: THREE.Mesh;
    material: THREE.ShaderMaterial;
    /** Recomputes levels, tops, sides, bands and frames from the field. Call after `stepFluid` (or after changing `mass`). */
    sync(): void;
    /** Replaces a type's look live (`null` = flat grey). Redraws on the next `sync()`, which this calls. */
    setLook(typeId: number, look: VoxelFluidLook | null): void;
    /** Sets the surface's fog, normally the same values given to the renderer. */
    setFog(color: THREE.ColorRepresentation, near: number, far: number): void;
    /** Sets the fixed surface light multiplier. */
    setSurfaceLight(value: number): void;
    /** Removes the mesh and disposes its geometry, material and atlas texture. */
    remove(): void;
}
/**
 * Sorts bands by `fromLevel` (whole numbers, at least 1), forces the first to
 * 1, keeps a valid foreground `color`, drops bands with no frames and repeated `fromLevel`s, and caps bands at
 * `MAX_VOXEL_BANDS` and frames at `MAX_VOXEL_FRAMES` (`onTooMany` is called
 * once when anything is cut).
 */
export declare function normaliseVoxelBands(bands: readonly VoxelFluidBand[] | null | undefined, onTooMany?: () => void): VoxelFluidBand[];
/**
 * Adds a voxel fluid surface to `renderer.scene` for `field` (see the file
 * header). Cell (x, z) covers `[x*tileSize, (x+1)*tileSize] x
 * [z*tileSize, (z+1)*tileSize]`, matching the dungeon, and its top sits at
 * `(floorElevation + level / levelsPerStep) * worldUnitsPerStep`.
 */
export declare function createVoxelFluidSurface(renderer: DungeonRenderer, field: FluidField, options: VoxelFluidSurfaceOptions): VoxelFluidSurfaceHandle;
//# sourceMappingURL=fluidVoxels.d.ts.map