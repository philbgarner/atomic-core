import { GameHandle } from '../api/createGame';
import { EntityBase, ObjectPlacement } from '../entities/types';
import { DirectionFaceMap } from './tileAtlas';
import { PackedAtlas } from './textureLoader';
import { CellLight } from './cellLighting';
import { LightingMode, LightSource, PaletteBandsOptions, PaletteCheckResult } from './paletteBands';
import { EmitterHandle, ParticleEmitterSpec } from './particles';
import { PaletteCheckOptions } from './paletteCheck';
import { UnderwaterOptions } from './underwater';
import { SkyboxOptions } from './skybox';
import { DoorRecord } from '../dungeon/doors';
import { EasingName, EasingFn } from '../animations/easing';
/**
 * dungeonRenderer.ts
 *
 * Plain Three.js first-person dungeon renderer — no React or R3F required.
 * Designed for script-tag usage: create it after `game.generate()` is wired
 * up, and it will visualise the dungeon and player/entity positions.
 *
 * Usage (plain colours):
 *   const renderer = createDungeonRenderer(document.getElementById('viewport'), game);
 *
 * Usage (tile atlas):
 *   const packed = await loadTextureAtlas('sprites.png', atlasJson);
 *   const resolver = packedAtlasResolver(packed);
 *   const renderer = createDungeonRenderer(el, game, {
 *     packedAtlas: packed,
 *     tileNameResolver: resolver,
 *     floorTile: 'stone_floor',
 *     ceilTile:  'ceiling_stone',
 *     wallTile:  'brick_wall',
 *   });
 *
 *   // Pass live entity list on every turn:
 *   game.events.on('turn', () => renderer.setEntities(enemies));
 */
import * as THREE from "three";
export type { FaceTileSpec, DirectionFaceMap } from './tileAtlas';
export type { LightingMode, LightSource, LightDistanceMetric, PaletteBandsOptions, PaletteCheckResult, } from './paletteBands';
export type { SpriteMap } from './billboardSprites';
export type { EmitterHandle, ParticleEmitterSpec } from './particles';
export type { PaletteCheckOptions } from './paletteCheck';
export type { UnderwaterOptions, UnderwaterState } from './underwater';
export type { SkyboxFaces, SkyboxOptions } from './skybox';
/**
 * Information about a dungeon cell returned by mouse interaction callbacks.
 */
export type CellInfo = {
    /** Grid column (0-based). */
    cx: number;
    /** Grid row (0-based). */
    cz: number;
    /** Region/room ID from the dungeon's regionId texture (0 = unassigned). */
    regionId: number;
    /** entity id, if we clicked on one */
    entityId?: string;
};
/**
 * Camera behavior mode.
 * - `'firstPerson'` (default): camera tracks the player's cell/facing exactly
 *   as before — a fixed pullback and downward pitch, driven by the `'turn'`
 *   event.
 * - `'thirdPerson'`: camera sits at `cameraOffset` relative to the target
 *   cell (defaults to the player's cell; see `setCameraTarget`/`followPlayer`)
 *   and always looks at it.
 * - `'topDown'`: like `'thirdPerson'`, but the horizontal offset is forced to
 *   zero and the camera sits `topDownHeight` world units directly above the
 *   target, looking straight down.
 * - `'free'`: mouse-driven orbit/pan/zoom (via three.js `OrbitControls`) for
 *   inspecting the level. Not tied to the player at all.
 */
export type CameraMode = "firstPerson" | "thirdPerson" | "topDown" | "free";
/** World-space camera offset (world units) relative to a target cell's tile-center, used by `'thirdPerson'` mode. */
export type CameraOffset = {
    x: number;
    y: number;
    z: number;
};
/** Grid-cell camera target, using the same coordinate convention as `game.player.x/z`. */
export type CameraTarget = {
    x: number;
    z: number;
};
export type DungeonRendererOptions = {
    /**
     * Fixed drawing-buffer size in CSS pixels (multiplied by `pixelRatio`). By
     * default the buffer follows the container element's size. When set, the
     * buffer stays this size whatever the element's size, and the canvas gets no
     * inline width/height, so the host sizes it with CSS. For example, render a
     * retro 320x200 view and show it at 3x with `image-rendering: pixelated`.
     */
    renderSize?: {
        width: number;
        height: number;
    };
    /** Drawing-buffer pixel ratio. Default: `window.devicePixelRatio`. */
    pixelRatio?: number;
    /**
     * Render into this existing canvas instead of creating one. The host owns
     * it: the renderer doesn't append it to `element`, doesn't change its inline
     * styles, and doesn't remove it on `destroy()`, so the same canvas can be
     * handed to a later renderer (e.g. when the next level is built). Without
     * `renderSize`, the buffer still follows `element`'s size.
     */
    canvas?: HTMLCanvasElement;
    /** Camera field of view in degrees. Default: 75. */
    fov?: number;
    /** World units per grid cell. Default: 3. */
    tileSize?: number;
    /** World-unit height of each corridor/room. Default: 3. */
    ceilingHeight?: number;
    /** Distance at which fog begins. Default: 5. */
    fogNear?: number;
    /** Distance at which fog is fully opaque (== background colour). Default: 24. */
    fogFar?: number;
    /** CSS colour string for fog / background. Default: '#000000'. */
    fogColor?: string;
    /**
     * Smoothing factor for camera animation (0 = instant, 1 = never arrives). Default: 0.18.
     * Applies to `cameraMotion: 'exponential'` and always to thirdPerson/topDown/free modes.
     */
    lerpFactor?: number;
    /**
     * Camera motion style in firstPerson mode. 'exponential' (default) eases out
     * per frame using `lerpFactor` and never exactly arrives; 'linear' runs a
     * fixed-duration, time-based tween (see `cameraMoveMs`/`cameraTurnMs`) that
     * snaps exactly to the target at its end.
     */
    cameraMotion?: "exponential" | "linear";
    /** Duration (ms) of a one-tile camera move in linear mode (scaled by distance for constant speed). Default: 130. */
    cameraMoveMs?: number;
    /** Duration (ms) of a quarter-turn (90 degrees) in linear mode (scaled by angle for constant speed). Default: 130. */
    cameraTurnMs?: number;
    /** Easing applied to the linear camera tween. Default: 'linear'. */
    cameraEasing?: EasingName | EasingFn;
    /** Duration (ms) of the visual glide when an entity's logical x/z changes. Default: 130. Set 0 to disable. */
    moveAnimMs?: number;
    /** Easing for the entity move glide. Default: 'easeOutQuad'. */
    moveAnimEasing?: EasingName | EasingFn;
    /** When provided the dungeon geometry uses the packed atlas shader instead of plain MeshStandardMaterial. */
    packedAtlas?: PackedAtlas;
    /**
     * Converts a string tile name to a numeric atlas tile ID.
     * Required when any tile option is specified as a string name.
     * Use `packedAtlasResolver(packed)` for baked-texture atlases,
     * or provide a custom function wrapping AtlasIndex.someCategory.idByName().
     */
    tileNameResolver?: (name: string) => number;
    /** Floor tile: string name (resolved via tileNameResolver) or numeric tile index. Default: 0. */
    floorTile?: string | number;
    /** Ceiling tile: string name or numeric tile index. Default: 0. */
    ceilTile?: string | number;
    /** Wall tile: string name or numeric tile index. Default: 0. */
    wallTile?: string | number;
    /**
     * Default tile for cell top caps: a quad facing up, drawn on each cell's
     * highest surface so the level looks covered from above (on top of a solid
     * cell's walls, on the outside of an open cell's ceiling; open-sky cells
     * get none). String name or numeric tile index. Default: none, so only
     * cells with `top` paint (`SurfacePaintTarget.top`) get a cap. When set,
     * every solid and non-sky open cell gets a cap. A cell's `top` paint
     * stacks over it (its first tile replaces the default as the base). Caps
     * are one-sided, so they are never seen from inside the level.
     *
     * Where a cap stands higher than what is beside it, its upright sides are
     * drawn in the cell's wall texture. Solid cells with a `topHeight` of their
     * own have sides with or without a cap.
     */
    topTile?: string | number;
    /**
     * Also draw the sides of solid cells that have neither a cap nor a
     * `topHeight`, for a host that covers them itself (an editor's lids).
     * Default: `false`.
     */
    allTopSides?: boolean;
    /**
     * Which top caps are drawn: `solid` (caps on solid cells) and `open`
     * (caps over open cells' ceilings), each with their sides. Both default to `true`. Change at
     * runtime with `setTopVisibility()`; the setting survives rebuilds.
     */
    topVisibility?: TopVisibility;
    /**
     * Per-direction tile overrides for wall faces.
     * Each entry may specify a different tile and/or UV rotation (0–3 × 90°).
     * Falls back to `wallTile` for any direction not specified.
     */
    wallTiles?: DirectionFaceMap;
    /**
     * Per-direction tile overrides for floor skirt (edge) faces.
     * Falls back to `floorTile` for any direction not specified.
     */
    floorSkirtTiles?: DirectionFaceMap;
    /**
     * Per-direction tile overrides for ceiling skirt (edge) faces.
     * Falls back to `ceilTile` for any direction not specified.
     */
    ceilSkirtTiles?: DirectionFaceMap;
    /**
     * Fraction of tileSize used as the height step per offset unit.
     * Controls how tall each floor/ceiling height level is. Default: 0.5.
     */
    offsetFactor?: number;
    /**
     * Camera eye height as a fraction of ceilingHeight.
     * 0 = floor level, 1 = ceiling level. Default: 0.66 (~5 ft in a 7.5 ft room).
     */
    eyeHeightFactor?: number;
    /**
     * `'firstPerson'` camera pitch in radians; negative looks down. A little
     * downward pitch keeps the floor in view and the ceiling from feeling too
     * close. Default: -0.1 (about 6° down). See `setCameraPitch()`.
     */
    cameraPitch?: number;
    /**
     * `'firstPerson'` camera offset in world units, in the camera's own frame
     * (x right, y up, z back), added to the default first-person camera
     * position (eye height plus the half-cell pullback). Rotates with the
     * party's yaw. Ignored in the other camera modes. Non-finite fields are
     * treated as 0. Default: `{ x: 0, y: 0, z: 0 }`. See `setFirstPersonOffset()`.
     */
    firstPersonOffset?: {
        x: number;
        y: number;
        z: number;
    };
    /**
     * When true, the camera Y position tracks the floor height offset at the
     * player's current cell (in addition to the normal eyeHeightFactor offset).
     * Transitions are smoothed by the same lerpFactor used for X/Z movement.
     * Default: false.
     */
    snapCameraToFloor?: boolean;
    /** Initial camera mode. Default: `'firstPerson'` (unchanged first-person tracking). */
    cameraMode?: CameraMode;
    /**
     * Initial camera offset for `'thirdPerson'` mode, in world units relative
     * to the target cell's tile-center (`y` is height). Ignored in other modes.
     * Default: `{ x: 0, y: tileSize, z: tileSize * 1.5 }`.
     */
    cameraOffset?: CameraOffset;
    /**
     * Initial camera height (world units above the target's floor) for
     * `'topDown'` mode. Ignored in other modes. Default: `tileSize * 6`.
     */
    topDownHeight?: number;
    /**
     * Initial explicit camera target cell for `'thirdPerson'`/`'topDown'`
     * modes. Omit to auto-follow `game.player.x/z` (see `followPlayer`).
     */
    cameraTarget?: CameraTarget;
    /**
     * Per-entity-type (or per-kind) visual overrides for the cube renderer.
     * Keys are matched against `entity.type` first, then `entity.kind`.
     * Unmatched entities use built-in defaults (0.35×0.55×0.35 tileSize fractions, red).
     */
    entityAppearances?: Record<string, EntityAppearanceSpec>;
    /**
     * Called when the user clicks on a floor cell in the dungeon.
     * The click is resolved by casting a ray from the camera through the
     * mouse position and intersecting it with the floor plane (y = 0).
     */
    onCellClick?: (e: MouseEvent, info: CellInfo) => void;
    /**
     * Called whenever the hovered cell changes (including when the cursor
     * leaves the dungeon surface, in which case `info` is `null`).
     * Throttled: only fires when the cell actually changes.
     */
    onCellHover?: (info: CellInfo | null) => void;
    /**
     * Vertex ambient occlusion intensity. Darkens where walls, floors, and
     * ceilings meet by sampling the solid map at each face's four corners at
     * dungeon-build time and storing the result in the `aAoCorners` attribute.
     *
     * Pass `true` for the default intensity of 0.75, a number in [0, 1] for a
     * custom value, or omit / `false` to disable (default). Has no effect when
     * no atlas is provided.
     */
    ambientOcclusion?: boolean | number;
    /**
     * What `ambientOcclusion` darkens. Fixed at creation.
     *
     * - `"soft"` (default) — every edge where a face meets a solid cell, so flat
     *   walls and corridor floors get darker too.
     * - `"corners"` — only real inner corners: where two walls meet, and the
     *   floor and ceiling at that same corner. The shade fades out over half a
     *   cell; flat walls, corridor floors and outward corners are unchanged.
     *
     * In `"corners"` mode, passing `ambientOcclusion: 0` still builds the corner
     * data, so `setAmbientOcclusion()` works later without a rebuild.
     * `openSkyLighting` has no effect in this mode.
     */
    ambientOcclusionMode?: "soft" | "corners";
    /**
     * Tune the directional surface lighting multipliers.
     * All fields are optional; omit the whole object to use defaults.
     *
     * - `floor`   — flat multiplier for floor faces. Default: `0.85`.
     * - `ceiling` — flat multiplier for ceiling faces. Default: `0.95`.
     * - `top`     — flat multiplier for top caps (`topTile` / `top` paint). Default: `1`.
     * - `wallMin` — brightness for walls whose normal is perpendicular to the
     *               camera (side walls, dot product = 0). Default: `0.9`.
     * - `wallMax` — brightness for walls whose normal is parallel to the camera
     *               forward vector (facing walls, dot product = ±1). Default: `1.1`.
     *
     * Wall brightness at any angle: `wallMin + abs(dot(normal, camFwd)) * (wallMax - wallMin)`.
     */
    surfaceLighting?: {
        floor?: number;
        ceiling?: number;
        top?: number;
        wallMin?: number;
        wallMax?: number;
    };
    /**
     * Ambient brightness boost for floor tiles directly below open-sky ceiling cells
     * (`ceilingHeightOffset === 0`) and their immediate neighbours. Blends the
     * pre-baked AO corner values toward fully lit (`1.0`), simulating diffuse
     * daylight falling through the opening. The current cell receives the full boost;
     * cardinal neighbours receive half. Value in `[0, 1]`; default `0` (no effect).
     * Requires `ambientOcclusion` to be enabled — has no visible effect without AO.
     */
    openSkyLighting?: number;
    /**
     * Lighting applied to sky-panel faces — the vertical panels that appear on
     * walls adjacent to open-sky (no-ceiling) cells, simulating a view of the
     * outside. Setting this makes sky panels appear naturally brighter (and
     * optionally tinted) as if they are receiving daylight from above, without
     * requiring a placed scene light.
     *
     * - `brightness` — flat surface-light multiplier for sky-panel faces.
     *   Values above 1.0 make panels brighter than regular walls.
     *   Default: `1.3`.
     * - `color` — RGB light added to sky-panel faces and open-sky floor/skirt
     *   cells after surface lighting, simulating sky illumination cast onto the
     *   surface (additive blend). Keep values small — `[0.15, 0.2, 0.35]` for
     *   a subtle cool daylight, `[0.3, 0.2, 0.1]` for warm torchlight.
     *   Default: `[0, 0, 0]` (no addition — no visible effect).
     */
    outsideLight?: {
        brightness?: number;
        color?: [number, number, number];
    };
    /**
     * Optional 6-texture cube-map skybox. When provided the plain fog-colour
     * scene background is replaced by the cube map. Fog still applies to dungeon
     * geometry as normal. Supply either six image URL strings via `faces`, or a
     * pre-loaded `THREE.CubeTexture`. An optional `rotationY` (radians) aligns
     * the front face to the dungeon's north axis.
     *
     * Can also be attached or swapped at runtime via `renderer.setSkybox()`.
     */
    skybox?: SkyboxOptions;
    /**
     * Lighting mode. Default: `'shaded'` (AO, surface lighting, scene lights,
     * smooth fog).
     *
     * `'paletteBands'` is a palette-safe "distance-banded texture lookup" mode
     * for art drawn in a fixed palette: every colour-altering effect (AO,
     * surface/sky/scene lighting, smooth fog, overlay alpha blending) is
     * switched off, and each tile is instead swapped for a pre-drawn
     * light-level variant chosen from the light level of its grid cell. Cells
     * past the last band are drawn flat in `fogColor`. Configure with
     * `paletteBands`; switch at runtime with `setLightingMode()`. Requires
     * `packedAtlas`.
     */
    lightingMode?: LightingMode;
    /** Settings for `lightingMode: 'paletteBands'`. See {@link PaletteBandsOptions}. */
    paletteBands?: PaletteBandsOptions;
    /**
     * Palette check (art QA): after each frame is drawn, every pixel whose
     * colour isn't in `palette` (within `tolerance`) is redrawn magenta
     * (`#ff00ff`). It checks the final screen pixels, after lighting, fog,
     * sprites and particles. Objects in `renderer.overlayScene` are drawn after
     * the check and are never checked. Off when omitted or `null`; change at
     * runtime with `setPaletteCheck()`. Throws on an invalid palette (see
     * {@link PaletteCheckOptions}).
     */
    paletteCheck?: PaletteCheckOptions | null;
    /**
     * Tangent-space normal atlas for bump lighting, in exactly the layout of
     * `packedAtlas.texture` (same size, same sprite rects). Encoding:
     * R = 128 + round(x·127), G = 128 + round(y·127), where +x is texture right
     * and +y is texture up (the image's −y). B and A are ignored; (128,128) is
     * flat. Every atlas-shader surface (walls, floors, ceilings, skirts, cell
     * tops, doors, layer decals) is then shaded by a torch `bumpLightRise`
     * above the camera: `color *= clamp(1 + dot(n, L) - dot(face, L), 0, 2)`.
     * Absent or `null` means no normal mapping: the shaders are the same as
     * without the option. Requires `packedAtlas`. Ignored in `'paletteBands'`
     * mode. Swap at runtime with `setNormalAtlas()`.
     */
    normalAtlas?: HTMLCanvasElement | OffscreenCanvas | null;
    /**
     * Scales every normal's tilt for `normalAtlas`: 0 = flat (off), 1 (default)
     * = as encoded. Clamped to ≥ 0; non-finite counts as 1. Change at runtime
     * with `setBumpAmount()`.
     */
    bumpAmount?: number;
    /**
     * World units the bump light sits above the camera, in the camera's own up
     * direction. Default `tileSize * 0.5`.
     */
    bumpLightRise?: number;
    /**
     * Sample walls, floors, ceilings, doors and layers (and their normals) from
     * two smaller averaged levels at distance, blended between texels and
     * levels, with up to 4 samples along the squashed direction of a surface:
     * less shimmer, softer distant detail, in-between colours (so not for
     * `lightingMode: 'paletteBands'`). Near texels stay nearest. Billboards and
     * fluid are unaffected. Requires `packedAtlas`. Default: false. Change at
     * runtime with `setMipmaps()`.
     */
    mipmaps?: boolean;
    /**
     * Clock for billboard effect stacks (`ObjectPlacement.effects`), in
     * milliseconds; exposed to effect GLSL as `$time` seconds. Read once per
     * frame. Pass a pausable clock to freeze animated effects. Default
     * `performance.now`.
     */
    effectClock?: () => number;
};
/**
 * Which cell top caps are drawn (see `DungeonRendererOptions.topTile`).
 * An omitted field keeps its current value (`true` initially).
 */
export type TopVisibility = {
    /** Caps on solid cells (on top of their walls). */
    solid?: boolean;
    /** Caps on open cells (on the outside of their ceilings). */
    open?: boolean;
};
/** Which class of dungeon geometry a layer targets. */
export type LayerTarget = "floor" | "ceil" | "wall" | "floorSkirt" | "ceilSkirt";
/**
 * Return value from a `LayerSpec.filter` callback.
 * Return an object (optionally overriding `tile`/`rotation`) to include the
 * face, or a falsy value to exclude it.
 */
export type LayerFaceResult = {
    tile?: string | number;
    rotation?: number;
    /**
     * Multiply tint for this face: `#rrggbb` string or 0xRRGGBB number.
     * Applied to the face's own texel in the atlas shader as
     * `mix(texel, texel * tint, tintStrength)`, before overlays, lighting,
     * AO and fog. Malformed = untinted. Per instance, so overlapping layer
     * faces tint independently. Needs an atlas layer (`useAtlas`).
     */
    tint?: string | number;
    /** Tint strength 0..1; default 1 when a tint is given, non-finite = 1. */
    tintStrength?: number;
} | null | false | undefined;
export type LayerSpec = {
    /** Which geometry class to add the layer on top of. */
    target: LayerTarget;
    /** Three.js material for this layer's instanced mesh. */
    material: THREE.Material;
    /**
     * Called for each candidate face.  Return an object to include the face
     * (optionally overriding `tile` and `rotation`), or a falsy value to skip.
     * `direction` is provided for 'wall', 'floorSkirt', and 'ceilSkirt' targets.
     * Default: include every face with tileId 0, rotation 0.
     */
    filter?: (cx: number, cz: number, direction?: "north" | "south" | "east" | "west") => LayerFaceResult;
    /**
     * Whether to attach atlas shader attributes (aUvRect, aSurface, etc.)
     * to the instanced geometry.  Defaults to `true` when an atlas was passed
     * to `createDungeonRenderer`, `false` otherwise.
     */
    useAtlas?: boolean;
    /**
     * Enable `THREE.Material.polygonOffset` on the layer material so it
     * renders on top of the base geometry without z-fighting.  Default: `true`.
     */
    polygonOffset?: boolean;
};
export type LayerHandle = {
    /** Remove this layer from the scene and release its geometry. */
    remove(): void;
};
/**
 * Visual appearance for a specific entity type or kind used by the cube renderer.
 * Keys in `DungeonRendererOptions.entityAppearances` are matched against
 * `entity.type` first, then `entity.kind` as a fallback.
 */
export type EntityAppearanceSpec = {
    /** Hex colour number or CSS colour string. Default: 0xcc2222. */
    color?: number | string;
    /** Width as a fraction of tileSize. Default: 0.35. */
    widthFactor?: number;
    /** Height as a fraction of ceilingHeight. Default: 0.55. */
    heightFactor?: number;
    /** Depth as a fraction of tileSize. Defaults to widthFactor when omitted. */
    depthFactor?: number;
};
export type DungeonRenderer = {
    /** The canvas being drawn into (created by the renderer, or `options.canvas`). */
    canvas: HTMLCanvasElement;
    /**
     * The Three.js Scene used by the renderer.
     * Add PointLights, DirectionalLights, or any other Three.js objects directly.
     * Attach a PointLight to `camera` for a player-locked torch:
     *   `renderer.camera.add(new THREE.PointLight(0xffaa44, 5, 20))`
     */
    scene: THREE.Scene;
    /**
     * A second scene drawn with the same camera after `scene` (and after the
     * palette check pass), on top of the finished frame. Use it for editor or
     * debug overlays (selection highlights, placement ghosts, markers) that must
     * not be palette-checked. It is depth-tested against the level geometry
     * (the depth buffer is kept), shares `scene.fog`, has no background and no
     * lights of its own (add lights here if overlay materials need them; lights
     * in `scene` don't reach it). Objects must be added to this scene itself,
     * not parented under objects in `scene`. Nothing is drawn while it is empty.
     * The renderer doesn't dispose objects added here.
     */
    overlayScene: THREE.Scene;
    /**
     * The PerspectiveCamera tracking the player.
     * Attach lights as children for player-relative effects:
     *   `renderer.camera.add(torch)` — torch follows the player automatically.
     */
    camera: THREE.PerspectiveCamera;
    /**
     * Add a Three.js light to the renderer scene.
     * Returns the same light object so you can modify it at any time —
     * changes to position, intensity, or color take effect on the next frame.
     * Lights added here are automatically removed when `destroy()` is called.
     *
     * @example
     * // Player torch — attach to camera so it follows the player:
     * const torch = renderer.addLight(new THREE.PointLight(0xffaa44, 4, 20, 2));
     * renderer.camera.add(torch);
     *
     * // Fixed wall sconce:
     * const sconce = renderer.addLight(new THREE.PointLight(0xff6622, 2, 12, 2));
     * sconce.position.set(wx, wy, wz);
     */
    addLight<T extends THREE.Light>(light: T): T;
    /**
     * Remove a light previously added with `addLight`.
     * Has no effect if the light was not added through this API.
     */
    removeLight(light: THREE.Light): void;
    /**
     * Update the renderer's entity list. Call this on every 'turn' event
     * (or whenever entity positions change) to keep the scene in sync.
     */
    setEntities(entities: EntityBase[]): void;
    /**
     * edit a (billboard) entity sprite, for animations
     */
    editEntity(entity: EntityBase, layerIndex: number, tile: string): void;
    /**
     * Register stationary billboard objects derived from `ObjectPlacement` records.
     * Call once after `game.generate()` (or pass `game.dungeon.objects` directly).
     * Objects with a `spriteMap` are rendered as camera-facing billboard sprites;
     * objects without one are ignored by the renderer.
     */
    setObjects(objects: ObjectPlacement[]): void;
    /**
     * Register doors to render. Call once after `game.generate()` (or pass
     * `game.dungeon.doors.list` directly), and again whenever a door is added
     * or removed via `game.dungeon.doors`. Open/closed/locked state changes are
     * picked up automatically each frame — no need to call this again for those.
     *
     * Each door renders as a double-sided frame/pane/frame sandwich using the
     * same atlas shader as wall geometry, so lighting/AO/fog match adjacent
     * walls exactly. Requires `packedAtlas` to have been passed to
     * `createDungeonRenderer` — a no-op otherwise.
     */
    setDoors(doors: DoorRecord[]): void;
    /**
     * Project a dungeon grid cell to 2D pixel coordinates relative to the
     * renderer's container element, using the current camera state.
     *
     * Returns `{ x, y }` in pixels (suitable for `left`/`top` on an absolutely-
     * positioned child of the container), or `null` when the point is behind
     * the camera or outside the viewport.
     *
     * `worldY` is the vertical world-space position to project; defaults to
     * mid-entity height (~40% of ceiling height).
     */
    worldToScreen(gridX: number, gridZ: number, worldY?: number): {
        x: number;
        y: number;
    } | null;
    /**
     * Add an instanced geometry layer on top of existing walls, ceilings, or
     * floors.  May be called before or after the dungeon is generated; layers
     * added before generation are deferred and applied automatically.
     *
     * Returns a handle whose `remove()` method tears the layer down.
     */
    addLayer(spec: LayerSpec): LayerHandle;
    /**
     * Tear down all existing dungeon geometry and rebuild it from the current
     * dungeon outputs. Call this after `game.regenerate()` to keep the renderer
     * in sync when the dungeon layout has changed (e.g. a new seed).
     */
    rebuild(): void;
    /**
     * Create a new atlas `ShaderMaterial` using the same texture, fog, and
     * shader settings as the renderer's own geometry.  Useful when building a
     * layer material that should display tiles from the configured atlas.
     * Returns `null` when no atlas was passed to `createDungeonRenderer`.
     */
    createAtlasMaterial(): THREE.ShaderMaterial | null;
    /**
     * Overlay coloured floor highlights on a subset of cells.
     *
     * The `filter` is called for every non-solid floor cell and should return a
     * CSS colour string to highlight that cell, or a falsy value to skip it.
     * The `regionId` argument lets callers colour-code cells by room/corridor
     * without extra bookkeeping.
     *
     * Returns a `LayerHandle` whose `remove()` tears the overlay down.
     * May be called before or after `game.generate()`.
     *
     * Example — highlight all cells in room 3 red, corridor cells yellow:
     * ```ts
     * const handle = renderer.highlightCells((cx, cz, regionId) => {
     *   if (regionId === 3) return 'red';
     *   if (regionId > 100) return 'rgba(255,255,0,0.3)';
     *   return null;
     * });
     * // later:
     * handle.remove();
     * ```
     */
    highlightCells(filter: (cx: number, cz: number, regionId: number) => string | null | false | undefined): LayerHandle;
    /**
     * Update the ambient occlusion intensity at runtime. `intensity` is clamped
     * to [0, 1]. Takes effect on the next rendered frame.
     */
    setAmbientOcclusion(intensity: number): void;
    /**
     * Update directional surface lighting values at runtime. All fields are
     * optional — omit any field to leave its current value unchanged.
     * Takes effect on the next rendered frame; no geometry rebuild required.
     */
    setSurfaceLighting(opts: {
        floor?: number;
        ceiling?: number;
        top?: number;
        wallMin?: number;
        wallMax?: number;
    }): void;
    /**
     * Show or hide the cell top caps (see `DungeonRendererOptions.topTile`):
     * `solid` for caps on solid cells, `open` for caps over open cells, each with their sides.
     * Omitted fields keep their current value. Stored, so rebuilds keep it; no
     * rebuild needed. Hidden caps are not pickable.
     */
    setTopVisibility(v: TopVisibility): void;
    /**
     * Update outside / sky-panel lighting at runtime. All fields are optional —
     * omit any field to leave its current value unchanged.
     * Takes effect on the next rendered frame; no geometry rebuild required.
     */
    setOutsideLight(opts: {
        brightness?: number;
        color?: [number, number, number];
    }): void;
    /**
     * Enable or disable floor-height camera tracking at runtime without
     * rebuilding the renderer. When enabled, the camera Y lerps to
     * `tileSize * eyeHeightFactor + floorOffset` at the player's cell.
     * Takes effect immediately on the next rendered frame.
     */
    setSnapCameraToFloor(enabled: boolean): void;
    /**
     * Switch camera mode at runtime. Optionally set the offset/height/target
     * for the new mode in the same call, to avoid a one-frame flash of a
     * stale value. Switching away from `'free'` disposes its OrbitControls
     * instance; switching into any non-`'free'` mode snaps `cur*`/`tgt*`
     * state to the live target so there's no snap-then-slide artifact.
     */
    setCameraMode(mode: CameraMode, params?: {
        offset?: CameraOffset;
        topDownHeight?: number;
        target?: CameraTarget;
    }): void;
    /**
     * Update the `'thirdPerson'` camera offset at runtime. Fields are merged —
     * omit any to leave it unchanged. Stored regardless of the active mode, so
     * it can be pre-configured before switching into `'thirdPerson'`.
     */
    setCameraOffset(offset: Partial<CameraOffset>): void;
    /**
     * Update the `'topDown'` camera height at runtime. Stored regardless of
     * the active mode, so it can be pre-configured before switching into
     * `'topDown'`.
     */
    setTopDownHeight(height: number): void;
    /**
     * Update the `'firstPerson'` camera pitch at runtime (radians, negative
     * looks down). Takes effect on the next rendered frame.
     */
    setCameraPitch(radians: number): void;
    /**
     * Update the `'firstPerson'` camera offset at runtime (world units, camera
     * frame: x right, y up, z back). Fields are merged — omit any to leave it
     * unchanged; a non-finite value becomes 0. Stored regardless of the active
     * mode. Takes effect on the next rendered frame.
     */
    setFirstPersonOffset(offset: Partial<{
        x: number;
        y: number;
        z: number;
    }>): void;
    /**
     * The camera's current tweened base position and yaw, as used by the
     * `'firstPerson'` camera before the pullback and `firstPersonOffset`: the
     * party's moving position in world units (`x`, `z`) and its yaw in radians.
     * Follows the move and turn tweens frame by frame, so something placed from
     * it each frame stays in step with the camera. Returns a fresh object.
     */
    getCameraPosition(): {
        x: number;
        z: number;
        yaw: number;
    };
    /**
     * Set an explicit camera target cell for `'thirdPerson'`/`'topDown'`
     * modes, overriding auto-follow of the player. Call `followPlayer()` to
     * resume auto-following. No effect in `'firstPerson'` or `'free'` modes.
     */
    setCameraTarget(x: number, z: number): void;
    /**
     * Resume auto-following `game.player.x/z` as the camera target for
     * `'thirdPerson'`/`'topDown'` modes. Undoes `setCameraTarget`.
     */
    followPlayer(): void;
    /**
     * Attach or replace the skybox cube map at runtime.
     * Pass `null` to remove the skybox and revert to the plain fog colour.
     * Resolves after all six face images have loaded (instant when a pre-loaded
     * `THREE.CubeTexture` is supplied or when `null` is passed).
     *
     * Note: when a pre-loaded `THREE.CubeTexture` is supplied, ownership stays
     * with the caller — the renderer will not dispose it on `destroy()` or on a
     * subsequent `setSkybox()` call.
     */
    setSkybox(opts: SkyboxOptions | null): Promise<void>;
    /**
     * True while the camera is still gliding/turning toward the player's
     * current tile/facing, or any entity/object move tween is in flight.
     * Does not account for door slide animations. Useful for gating input so a
     * new `game.turns.commit()` isn't issued mid-glide.
     */
    isAnimating(): boolean;
    /**
     * Register a callback fired once each time `isAnimating()` transitions from
     * `true` to `false` (i.e. the moment all movement animation finishes).
     * Returns an unsubscribe function.
     */
    onIdle(callback: () => void): () => void;
    /**
     * Switch lighting mode at runtime (`'shaded'` ↔ `'paletteBands'`).
     * Recompiles the atlas shaders on the next frame; no geometry rebuild.
     */
    setLightingMode(mode: LightingMode): void;
    /**
     * Update `'paletteBands'` settings at runtime. Fields are merged with the
     * current settings. Changing `variantPattern`, `brushes`, `bands` or
     * `levels` rebuilds the brush lookup; light levels are recomputed
     * immediately.
     */
    setPaletteBands(opts: PaletteBandsOptions): void;
    /**
     * Replace the extra `'paletteBands'` light sources (in addition to the
     * player and any entity/object whose `spriteMap.lightBands` is set).
     */
    setLightSources(sources: LightSource[]): void;
    /**
     * Current `'paletteBands'` light level of a cell: `0` = brightest variant,
     * the number of bands = dark. Returns `null` in `'shaded'` mode.
     */
    getLightLevel(x: number, z: number): number | null;
    /**
     * Dev tool: render a frame and count pixels whose colour isn't in
     * `palette` (CSS colour strings or `0xRRGGBB` numbers). Useful for
     * checking that `'paletteBands'` output obeys the art palette. Reads back
     * the frame without `overlayScene` and the underwater pass. While the palette check pass is on it
     * reads the checked image, so its magenta pixels count as off-palette
     * (unless `palette` contains `#ff00ff`).
     */
    validatePalette(palette: (string | number)[]): PaletteCheckResult;
    /**
     * Turn the palette check pass on, update it, or (with `null`) turn it off.
     * While on, every final screen pixel whose colour isn't in `palette` (CSS
     * colour strings or `0xRRGGBB` numbers, 1-256 entries) is drawn magenta
     * (`#ff00ff`). `tolerance` (default `0`, exact match) is how many 0-255
     * steps any one channel may differ from a palette colour; it is rounded and
     * clamped to 0-255. `overlayScene` is drawn after the pass and is never
     * checked. Turning it off releases the pass's GPU resources, so an
     * unchecked frame costs nothing extra; updating while on only rewrites the
     * palette texture and uniforms. Throws an `Error` for an invalid palette (the current setting
     * is left unchanged). See {@link PaletteCheckOptions}.
     */
    setPaletteCheck(palette: (string | number)[] | null, tolerance?: number): void;
    /**
     * Draw the part of the picture below `surfaceY` as if seen from under water
     * (tint, murk with distance, slow sway, a water line where the surface cuts
     * the view), or stop with `null` or a `strength` of 0. Runs after the palette
     * check and before `overlayScene`; its colours aren't checked, and
     * `validatePalette()` reads the frame without it. The sway runs on
     * `effectClock`. While any pixel is under, the scene is drawn a second time
     * for its depth; otherwise an idle pass costs nothing, and off releases its
     * GPU resources. Clicks and picking ignore the sway. Works out nothing about
     * fluid by itself: give it the surface's height at the camera, and set the
     * voxel fluid surface's `setLensCut(UNDERWATER_LENS)` meanwhile. Throws an
     * `Error` for a `surfaceY` that isn't finite or a `murkDistance` that isn't
     * above 0 (the current setting stays).
     */
    setUnderwater(options: UnderwaterOptions | null): void;
    /**
     * Replace the bump normal atlas (see `DungeonRendererOptions.normalAtlas`),
     * or pass `null` to turn normal mapping off. Updates every atlas material;
     * no geometry rebuild. A no-op without `packedAtlas`.
     */
    setNormalAtlas(atlas: HTMLCanvasElement | OffscreenCanvas | null): void;
    /**
     * Set the bump amount (see `DungeonRendererOptions.bumpAmount`): 0 = flat,
     * 1 = as encoded. Clamped to ≥ 0; non-finite counts as 1. Takes effect on
     * the next frame.
     */
    setBumpAmount(amount: number): void;
    /** The bump amount in effect (after clamping). */
    getBumpAmount(): number;
    /**
     * Turn the smaller texture levels on or off (see
     * `DungeonRendererOptions.mipmaps`). Takes effect on the next frame; the
     * surface shaders recompile, no geometry rebuild.
     */
    setMipmaps(on: boolean): void;
    /** Whether the smaller texture levels are on. */
    getMipmaps(): boolean;
    /**
     * Placed lights for shaded lighting. `ambient` (0..1, default 1) scales the
     * scene's ambient light; `lights` then fill in the darkness, up to full
     * brightness per channel, so at ambient 1 they show nothing. Solid cells
     * and closed doors block light; a door that opens or closes updates it. Replaces the previous lights; `null` turns it off. Lights are
     * kept across `rebuild()`. Ignored in `'paletteBands'` mode.
     */
    setCellLighting(opts: {
        ambient?: number;
        lights: readonly CellLight[];
    } | null): void;
    /**
     * The light at a point, per channel 0..1: ambient plus placed lights, capped.
     * `x` and `z` are in cells (2.5 is the middle of cell 2).
     */
    cellLightAt(x: number, z: number): [number, number, number];
    /**
     * The live placed-light uniforms, shared by every atlas material. Assign
     * these same objects to a custom material to light it with them.
     */
    readonly cellLightUniforms: Record<"uCellLight" | "uCellLightGrid" | "uCellTileSize" | "uCellAmbient", {
        value: unknown;
    }>;
    /**
     * Start a particle emitter (gas, flames, sparks, projectiles, …). Particles
     * are palette-safe square points stepped every frame, so they animate in
     * real time between turns. See {@link ParticleEmitterSpec}.
     */
    addEmitter(spec: ParticleEmitterSpec): EmitterHandle;
    /** Remove every particle emitter and particle. */
    clearEmitters(): void;
    /** Unmount the canvas and release all Three.js resources. */
    destroy(): void;
};
/**
 * Mount a Three.js first-person dungeon renderer into `element`.
 *
 * Call after `game.generate()` is wired up. The renderer reads dungeon geometry
 * from the game handle and re-renders whenever the player moves. Pass an
 * `options.packedAtlas` + `options.tileNameResolver` pair to enable textured
 * walls/floors/ceilings; omit them for flat-colour geometry.
 *
 * @param element  Container element — the renderer fills it entirely.
 * @param game     Live `GameHandle` returned by `createGame()`.
 * @param options  Optional renderer configuration (fog, atlas, skirt tiles, etc.).
 * @returns        A `DungeonRenderer` handle with `setEntities`, `addLayer`, etc.
 *
 * @example
 * const packed = await loadTextureAtlas('sprites.png', atlasJson);
 * const renderer = createDungeonRenderer(document.getElementById('viewport'), game, {
 *   packedAtlas: packed,
 *   tileNameResolver: packedAtlasResolver(packed),
 *   floorTile: 'stone_floor',
 *   wallTile:  'brick_wall',
 *   ceilTile:  'ceiling_stone',
 * });
 * game.events.on('turn', () => renderer.setEntities([...enemies]));
 */
export declare function createDungeonRenderer(element: HTMLElement, game: GameHandle, options?: DungeonRendererOptions): DungeonRenderer;
//# sourceMappingURL=dungeonRenderer.d.ts.map