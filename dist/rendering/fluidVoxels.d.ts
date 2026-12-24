import { FluidField } from '../fluid/fluid';
import { DungeonRenderer } from './dungeonRenderer';
import { PackedAtlas } from './textureLoader';
import * as THREE from "three";
/** Most bands a voxel fluid look may have; more are cut off with a warning. */
export declare const MAX_VOXEL_BANDS = 8;
/** Most flow frames a band may have; more are cut off with a warning. */
export declare const MAX_VOXEL_FRAMES = 8;
/** Default `VoxelFluidSurfaceOptions.foamFadeMs`: how long foam takes to fade once fluid stops falling. */
export declare const DEFAULT_VOXEL_FOAM_FADE_MS = 600;
/** A falling sheet scrolls one tile height every `SHEET_SCROLL_FRAMES x` the foam's `frameMs`. */
export declare const SHEET_SCROLL_FRAMES = 4;
/** `setFoam` mask bit: fluid falls into this cell from its north neighbour (z - 1). */
export declare const FALL_FROM_N = 1;
/** `setFoam` mask bit: fluid falls into this cell from its south neighbour (z + 1). */
export declare const FALL_FROM_S = 2;
/** `setFoam` mask bit: fluid falls into this cell from its west neighbour (x - 1). */
export declare const FALL_FROM_W = 4;
/** `setFoam` mask bit: fluid falls into this cell from its east neighbour (x + 1). */
export declare const FALL_FROM_E = 8;
/** Width of a source pour's stream, as a fraction of `tileSize`. */
export declare const VOXEL_POUR_WIDTH = 0.3;
/** A stream of fluid falling inside one cell (see `VoxelFluidSurfaceHandle.setPours`). */
export interface VoxelPour {
    /** Field cell index, `z * width + x`. */
    cell: number;
    /** Core fluid type id whose foam look the stream uses. */
    type: number;
    /** Where the stream starts, in fluid levels above the cell's `floorElevation`. */
    height: number;
    /** One `FALL_FROM_*` bit: the stream runs down that edge of the cell. 0 or absent = the middle. */
    edge?: number;
}
/** How a fluid type's foam looks where it falls (see `VoxelFluidSurfaceHandle.setFoam`). */
export interface VoxelFluidFoam {
    /**
     * `PackedAtlas` sprite names, cycled every `frameMs` on the foam top and the
     * falling sheet (texels under 0.5 alpha are not foam). None = a flat colour
     * wash at `opacity`. At most `MAX_VOXEL_FRAMES`.
     */
    frames?: string[];
    /** 0-1 RGB: tints the frames' texels, or is the wash colour. Default white. */
    color?: [number, number, number];
    /** 0-1, foam over the fluid top and the sheet's alpha. Default 0.7. */
    opacity?: number;
    /** Milliseconds per foam frame; also sets the sheet's scroll speed. 0 = still (first frame, no scroll). Default 400. */
    frameMs?: number;
}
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
    /** Foam where this type falls (see `setFoam`). Absent or null = this type never foams. */
    foam?: VoxelFluidFoam | null;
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
    /** Milliseconds (on `clock`) foam and sheets take to fade out once a cell stops being marked in `setFoam`. Default 600. */
    foamFadeMs?: number;
}
export interface VoxelFluidSurfaceHandle {
    mesh: THREE.Mesh;
    material: THREE.ShaderMaterial;
    /** Recomputes levels, tops, sides, bands, frames, falling sheets and foam from the field. Call after `stepFluid` (or after changing `mass`). */
    sync(): void;
    /** Replaces a type's look live (`null` = flat grey). Redraws on the next `sync()`, which this calls. */
    setLook(typeId: number, look: VoxelFluidLook | null): void;
    /**
     * Marks where fluid falls: one entry per field cell (`width x height`, index
     * `z * width + x`), a bitmask of `FALL_FROM_N/S/W/E` (the directions fluid
     * falls into that cell from); 0 = none, `null` = clear all. A marked cell
     * whose type's look has foam (the landing cell's type, or the upper cell's
     * when the landing cell is dry) shows foam on its top and a falling sheet on
     * each marked edge at once; a cell that stops being marked fades out over
     * `foamFadeMs`, keeping its last mask so the sheets fade with it. Calls
     * `sync()`. Not kept by the field: pass the masks again after changing it.
     */
    setFoam(falls: ArrayLike<number> | null): void;
    /**
     * Draws a stream from each pour's height down to the cell's fluid top (its
     * floor when dry), with foam on that top. A type without a foam look draws
     * nothing. Entries off the grid, on a solid cell or without a finite height
     * above 0 are ignored; of two on one cell the taller wins. A cell no longer
     * listed fades over `foamFadeMs`; `null` = none. Calls `sync()`. `setFoam`
     * is independent of it.
     */
    setPours(pours: readonly VoxelPour[] | null): void;
    /** Sets the surface's fog, normally the same values given to the renderer. */
    setFog(color: THREE.ColorRepresentation, near: number, far: number): void;
    /**
     * Leaves out the parts of the surface nearer to the camera than `distance`
     * (measured straight ahead, world units; 0 = nothing, the default). Set it to
     * `UNDERWATER_LENS` while `renderer.setUnderwater()` is on, so no surface
     * stands between the eye and the lens the water line is cut on. While it is
     * above 0, the sides against solid cells are left out too: they are only seen
     * from inside the fluid, where they would hide the walls.
     */
    setLensCut(distance: number): void;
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
 * Cleans a foam look: null/undefined (or a non-object) -> null; frames kept
 * when they are non-blank strings and capped at `MAX_VOXEL_FRAMES`
 * (`onTooMany` is called when any are cut); `color` kept when it is three
 * finite numbers; `opacity` clamped 0..1 (default 0.7); `frameMs` at least 0
 * (default 400). Returns a new object with every field filled.
 */
export declare function normaliseVoxelFoam(foam: VoxelFluidFoam | null | undefined, onTooMany?: () => void): Required<VoxelFluidFoam> | null;
/**
 * Adds a voxel fluid surface to `renderer.scene` for `field` (see the file
 * header). Cell (x, z) covers `[x*tileSize, (x+1)*tileSize] x
 * [z*tileSize, (z+1)*tileSize]`, matching the dungeon, and its top sits at
 * `(floorElevation + level / levelsPerStep) * worldUnitsPerStep`.
 */
export declare function createVoxelFluidSurface(renderer: DungeonRenderer, field: FluidField, options: VoxelFluidSurfaceOptions): VoxelFluidSurfaceHandle;
//# sourceMappingURL=fluidVoxels.d.ts.map