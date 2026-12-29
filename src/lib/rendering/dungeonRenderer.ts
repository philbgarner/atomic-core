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
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { GameHandle } from "../api/createGame";
import type { EntityBase, ObjectPlacement } from "../entities/types";
import {
  BASIC_ATLAS_VERT,
  BASIC_ATLAS_FRAG,
  makeBasicAtlasUniforms,
  makeFlatNormalTex,
} from "./basicLighting";
import type { FaceTileSpec, DirectionFaceMap } from "./tileAtlas";
import { resolveTile } from "./tileAtlas";
import { paintRotation, addRotation } from "./faceRotation";
import { capCells, capSides, ceilingTopY, type CapSide } from "./cellCaps";
export type { FaceTileSpec, DirectionFaceMap } from "./tileAtlas";
import type { PackedAtlas, UvRect } from "./textureLoader";
import { spriteToUvRect } from "./textureLoader";
import { createBillboard } from "./billboardSprites";
import type { BillboardHandle, BillboardPalette, SpriteMap } from "./billboardSprites";
import {
  resolvePaletteBands,
  buildVariantTable,
  variantFor,
  computeLightLevels,
  makeLightLevelTexture,
  uploadLightLevels,
  makeVariantTexture,
  findOffPaletteColors,
} from "./paletteBands";
import { computeCellLighting, sampleCellLighting } from "./cellLighting";
import type { CellLight, CellLightKind } from "./cellLighting";
import type {
  LightingMode,
  LightSource,
  PaletteBandsOptions,
  PaletteCheckResult,
} from "./paletteBands";
export type {
  LightingMode,
  LightSource,
  LightDistanceMetric,
  PaletteBandsOptions,
  PaletteCheckResult,
} from "./paletteBands";
export type { SpriteMap } from "./billboardSprites";
import { createParticleLayer } from "./particles";
import type { EmitterHandle, ParticleEmitterSpec } from "./particles";
export type { EmitterHandle, ParticleEmitterSpec } from "./particles";
import { loadSkybox } from "./skybox";
import {
  createPaletteCheckPass,
  parsePaletteColors,
  clampPaletteTolerance,
} from "./paletteCheck";
import type { PaletteCheckOptions, PaletteCheckPass } from "./paletteCheck";
export type { PaletteCheckOptions } from "./paletteCheck";
import { createUnderwaterPass, normaliseUnderwater } from "./underwater";
import type { UnderwaterOptions, UnderwaterPass } from "./underwater";
export type { UnderwaterOptions, UnderwaterState } from "./underwater";
import type { SkyboxOptions } from "./skybox";
export type { SkyboxFaces, SkyboxOptions } from "./skybox";
import {
  HALF_PI,
  computeFaceAO,
  computeFaceCorners,
  computeFloorSkirtCorners,
  computeSkirtFaceAO,
  makeFaceMatrix,
  buildInstancedMesh,
  packFaceTint,
} from "./atlasGeometry";
import type { DoorRecord } from "../dungeon/doors";
import { createDoorMesh, doorFacesZ } from "./doorRenderer";
import type { DoorHandle } from "./doorRenderer";
import { buildMipLevel } from "./mipLevels";
import { computeEntityMovePosition } from "../entities/moveAnim";
import type { EntityMoveAnimState } from "../entities/moveAnim";
import { resolveEasing } from "../animations/easing";
import type { EasingName, EasingFn } from "../animations/easing";
import type { AnimationEventMap } from "../animations/types";
import type { GameEventMap } from "../events/eventEmitter";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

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
export type CameraOffset = { x: number; y: number; z: number };

/** Grid-cell camera target, using the same coordinate convention as `game.player.x/z`. */
export type CameraTarget = { x: number; z: number };

export type DungeonRendererOptions = {
  /**
   * Fixed drawing-buffer size in CSS pixels (multiplied by `pixelRatio`). By
   * default the buffer follows the container element's size. When set, the
   * buffer stays this size whatever the element's size, and the canvas gets no
   * inline width/height, so the host sizes it with CSS. For example, render a
   * retro 320x200 view and show it at 3x with `image-rendering: pixelated`.
   */
  renderSize?: { width: number; height: number };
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
  firstPersonOffset?: { x: number; y: number; z: number };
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

// ---------------------------------------------------------------------------
// Layer API types
// ---------------------------------------------------------------------------

/** Which class of dungeon geometry a layer targets. */
export type LayerTarget =
  | "floor"
  | "ceil"
  | "wall"
  | "floorSkirt"
  | "ceilSkirt";

/**
 * Return value from a `LayerSpec.filter` callback.
 * Return an object (optionally overriding `tile`/`rotation`) to include the
 * face, or a falsy value to exclude it.
 */
export type LayerFaceResult =
  | {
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
    }
  | null
  | false
  | undefined;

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
  filter?: (
    cx: number,
    cz: number,
    direction?: "north" | "south" | "east" | "west",
  ) => LayerFaceResult;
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

  /**TODO: Billboarding texture. */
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
  worldToScreen(
    gridX: number,
    gridZ: number,
    worldY?: number,
  ): { x: number; y: number } | null;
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
  highlightCells(
    filter: (
      cx: number,
      cz: number,
      regionId: number,
    ) => string | null | false | undefined,
  ): LayerHandle;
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
  setCameraMode(
    mode: CameraMode,
    params?: {
      offset?: CameraOffset;
      topDownHeight?: number;
      target?: CameraTarget;
    },
  ): void;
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
  setFirstPersonOffset(offset: Partial<{ x: number; y: number; z: number }>): void;
  /**
   * The camera's current tweened base position and yaw, as used by the
   * `'firstPerson'` camera before the pullback and `firstPersonOffset`: the
   * party's moving position in world units (`x`, `z`) and its yaw in radians.
   * Follows the move and turn tweens frame by frame, so something placed from
   * it each frame stays in step with the camera. Returns a fresh object.
   */
  getCameraPosition(): { x: number; z: number; yaw: number };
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
  setCellLighting(
    opts: { ambient?: number; lights: readonly CellLight[] } | null,
  ): void;
  /**
   * The light at a point, per channel 0..1: ambient plus placed lights, capped.
   * `x` and `z` are in cells (2.5 is the middle of cell 2).
   */
  cellLightAt(x: number, z: number): [number, number, number];
  /**
   * The live placed-light uniforms, shared by every atlas material. Assign
   * these same objects to a custom material to light it with them.
   */
  readonly cellLightUniforms: Record<
    "uCellLight" | "uCellLightGrid" | "uCellTileSize" | "uCellAmbient",
    { value: unknown }
  >;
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

// ---------------------------------------------------------------------------
// Tile atlas shaders (imported from basicLighting.ts)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Eye height as a fraction of ceiling height (same as PerspectiveDungeonView). */
// using the d&d standard of 7.5ft shrinking cubes, 0.66x gives eye level for a medium creature at about 5ft which is what we expect.
const EYE_HEIGHT_FACTOR = 0.66;

// ---------------------------------------------------------------------------
// createDungeonRenderer
// ---------------------------------------------------------------------------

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
export function createDungeonRenderer(
  element: HTMLElement,
  game: GameHandle,
  options: DungeonRendererOptions = {},
): DungeonRenderer {
  const tileSize = options.tileSize ?? 3;
  const ceilingH = options.ceilingHeight ?? 3;
  const eyeHeightFactor = options.eyeHeightFactor ?? EYE_HEIGHT_FACTOR;
  const fov = options.fov ?? 75;
  const fogNear = options.fogNear ?? 5;
  const fogFar = options.fogFar ?? 24;
  const effectClock = options.effectClock ?? (() => performance.now());
  const fogHex = options.fogColor ?? "#000000";
  const lerpFactor = options.lerpFactor ?? 0.18;
  const moveAnimMs = options.moveAnimMs ?? 130;
  const cameraMotion = options.cameraMotion ?? "exponential";
  const cameraMoveMs = Math.max(1, options.cameraMoveMs ?? 130);
  const cameraTurnMs = Math.max(1, options.cameraTurnMs ?? 130);
  const cameraEase = resolveEasing(options.cameraEasing ?? "linear");
  const moveAnimEasing = options.moveAnimEasing ?? "easeOutQuad";
  const offsetStep = tileSize * (options.offsetFactor ?? 0.5);
  let snapToFloor = options.snapCameraToFloor ?? false;
  const fogColor = new THREE.Color(fogHex);
  const packedAtlas = options.packedAtlas;
  const resolver = options.tileNameResolver;
  let aoIntensity =
    options.ambientOcclusion === true
      ? 0.75
      : typeof options.ambientOcclusion === "number"
        ? Math.max(0, Math.min(1, options.ambientOcclusion))
        : 0;
  const aoMode = options.ambientOcclusionMode ?? "soft";
  // Corner mode keeps its data at strength 0, for a later setAmbientOcclusion().
  const aoEnabled =
    aoIntensity > 0 ||
    (aoMode === "corners" &&
      options.ambientOcclusion !== undefined &&
      options.ambientOcclusion !== false);
  const faceAO = aoMode === "corners" ? computeFaceCorners : computeFaceAO;
  const sl = options.surfaceLighting ?? {};
  const floorLight = sl.floor ?? 0.85;
  const ceilLight = sl.ceiling ?? 0.95;
  const topLight = sl.top ?? 1;
  const wallLightMin = sl.wallMin ?? 0.9;
  const wallLightMax = sl.wallMax ?? 1.1;
  const outsideLight = options.outsideLight ?? {};
  const skyPanelBrightness = outsideLight.brightness ?? 1.3;
  const skyPanelLightColor = new THREE.Color(
    ...(outsideLight.color ?? ([0, 0, 0] as [number, number, number])),
  );
  const atlasMaterials: THREE.ShaderMaterial[] = [];

  function getUvRect(id: number): UvRect {
    const sprite = packedAtlas?.getById(id);
    return sprite ? { ...spriteToUvRect(sprite), id } : { x: 0, y: 0, w: 0, h: 0 };
  }
  const floorId = resolveTile(options.floorTile ?? 0, resolver);
  const ceilId = resolveTile(options.ceilTile ?? 0, resolver);
  const wallId = resolveTile(options.wallTile ?? 0, resolver);
  // Top caps have no default unless topTile is given (null = none; distinct
  // from tile id 0).
  const topId: number | null =
    options.topTile !== undefined ? resolveTile(options.topTile, resolver) : null;
  const topVis = {
    solid: options.topVisibility?.solid ?? true,
    open: options.topVisibility?.open ?? true,
  };
  const wallTiles = options.wallTiles;
  const floorSkirtTiles = options.floorSkirtTiles;
  const ceilSkirtTiles = options.ceilSkirtTiles;

  // ── WebGL renderer ────────────────────────────────────────────────────────
  const ownCanvas = !options.canvas;
  const glRenderer = new THREE.WebGLRenderer({ antialias: false, canvas: options.canvas });
  const renderSize = options.renderSize;
  glRenderer.setPixelRatio(options.pixelRatio ?? window.devicePixelRatio);
  glRenderer.setClearColor(fogColor);
  const canvas = glRenderer.domElement;
  if (ownCanvas) {
    // With a fixed renderSize the host sizes the canvas with CSS.
    canvas.style.cssText = renderSize ? "display:block;" : "width:100%;height:100%;display:block;";
    element.appendChild(canvas);
  }

  // ── Scene ─────────────────────────────────────────────────────────────────
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(fogColor, fogNear, fogFar);
  // Editor/debug overlays, drawn after the palette check (see overlayScene).
  const overlayScene = new THREE.Scene();
  overlayScene.fog = scene.fog;

  // ── Palette check pass ────────────────────────────────────────────────────
  // Off: no resources, renderFrame() is a plain render. On: the frame is drawn
  // to the screen as usual, then copied and re-drawn through the check shader
  // (paletteCheck.ts), so on-palette pixels keep their exact bytes.
  let paletteCheckPass: PaletteCheckPass | null = null;
  function setPaletteCheckImpl(
    palette: (string | number)[] | null,
    tolerance?: number,
  ): void {
    if (palette === null) {
      paletteCheckPass?.dispose();
      paletteCheckPass = null;
      return;
    }
    const colors = parsePaletteColors(palette);
    const tol = clampPaletteTolerance(tolerance);
    if (paletteCheckPass) paletteCheckPass.setPalette(colors, tol);
    else paletteCheckPass = createPaletteCheckPass(colors, tol);
  }
  if (options.paletteCheck) {
    setPaletteCheckImpl(options.paletteCheck.palette, options.paletteCheck.tolerance);
  }
  const paletteBufSize = new THREE.Vector2();

  // Underwater pass (underwater.ts): null = off, no resources.
  let underwaterPass: UnderwaterPass | null = null;
  function setUnderwaterImpl(o: UnderwaterOptions | null): void {
    const next = o === null ? null : normaliseUnderwater(o);
    if (!next || next.strength === 0) {
      underwaterPass?.dispose();
      underwaterPass = null;
    } else if (underwaterPass) underwaterPass.set(next);
    else underwaterPass = createUnderwaterPass(next);
  }

  /**
   * Draw one frame: the level scene and the palette check pass (when on), then,
   * when `live`, the underwater pass (when on) and `overlayScene` (when it has anything).
   */
  function renderFrame(live: boolean): void {
    glRenderer.render(scene, camera);
    if (paletteCheckPass) {
      glRenderer.getDrawingBufferSize(paletteBufSize);
      paletteCheckPass.apply(glRenderer, paletteBufSize.x, paletteBufSize.y);
    }
    if (live && underwaterPass) {
      glRenderer.getDrawingBufferSize(paletteBufSize);
      underwaterPass.apply(glRenderer, scene, camera, paletteBufSize.x, paletteBufSize.y, effectClock());
    }
    if (live && overlayScene.children.length > 0) {
      const prevAutoClear = glRenderer.autoClear;
      glRenderer.autoClear = false;
      glRenderer.render(overlayScene, camera);
      glRenderer.autoClear = prevAutoClear;
    }
  }

  // ── Skybox ────────────────────────────────────────────────────────────────
  // Tracks the active cube texture so we can dispose URL-loaded textures on
  // swap or destroy. Textures supplied as pre-loaded CubeTextures are NOT
  // owned by the renderer and will not be disposed.
  let skyboxTex: THREE.CubeTexture | null = null;
  let skyboxOwned = false; // true when we loaded it from URLs (we own disposal)

  function applySkybox(tex: THREE.CubeTexture, owned: boolean): void {
    if (skyboxTex && skyboxOwned) skyboxTex.dispose();
    skyboxTex = tex;
    skyboxOwned = owned;
    scene.background = tex;
  }

  function clearSkybox(): void {
    if (skyboxTex && skyboxOwned) skyboxTex.dispose();
    skyboxTex = null;
    skyboxOwned = false;
    scene.background = fogColor;
  }

  if (options.skybox) {
    const opts = options.skybox;
    if (opts.faces instanceof THREE.CubeTexture) {
      if (opts.rotationY) opts.faces.rotation = opts.rotationY;
      applySkybox(opts.faces, false);
    } else {
      loadSkybox(opts)
        .then((tex) => applySkybox(tex, true))
        .catch(console.error);
    }
  }

  // ── Camera ────────────────────────────────────────────────────────────────
  // Added to scene so that children (e.g. a PointLight parented to the camera
  // for a player torch) are included in Three.js's scene-graph light collection.
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.05, fogFar * 2);
  scene.add(camera);

  // ── Free camera mode (mouse orbit/pan/zoom via three.js OrbitControls) ─────
  let orbitControls: OrbitControls | null = null;

  function enterFreeMode(): void {
    if (orbitControls) return;
    orbitControls = new OrbitControls(camera, canvas);
    orbitControls.enableDamping = true;
    const t = effectiveTargetCell();
    orbitControls.target.set(
      (t.x + 0.5) * tileSize,
      tileSize * eyeHeightFactor + getFloorOffset(t.x, t.z),
      (t.z + 0.5) * tileSize,
    );
    orbitControls.update();
  }

  function exitFreeMode(): void {
    orbitControls?.dispose();
    orbitControls = null;
  }

  // ── Lighting ──────────────────────────────────────────────────────────────
  scene.add(new THREE.AmbientLight(0xffffff, 1.0));
  const dirLight = new THREE.DirectionalLight(0xffffff, 0.6);
  dirLight.position.set(0.5, 1, 0.75);
  scene.add(dirLight);

  // ── Surface textures (atlas and normals), optionally mipmapped ───────────
  let mipmaps = options.mipmaps === true;
  let mipmapsWarned = false;
  /** Levels 1 and 2 of each canvas, built once. */
  const mipLevelCache = new WeakMap<object, ImageData[]>();

  /** The two smaller levels of an atlas-layout canvas, or null (with one warning) when it can't have any. */
  function mipLevelsOf(
    src: HTMLCanvasElement | OffscreenCanvas,
    kind: "colour" | "normal",
  ): ImageData[] | null {
    const cached = mipLevelCache.get(src);
    if (cached) return cached;
    const w = src.width;
    const h = src.height;
    const ctx =
      w % 4 === 0 && h % 4 === 0
        ? (src.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null)
        : null;
    if (!ctx) {
      if (!mipmapsWarned) console.warn("atomic-core: mipmaps need an atlas canvas with a 2d context and a size divisible by 4; drawing without them");
      mipmapsWarned = true;
      return null;
    }
    const base = ctx.getImageData(0, 0, w, h).data;
    const rects = [...packedAtlas!.sprites.values()].map((s) => ({
      x: Math.round(s.uvX * w),
      y: Math.round(s.uvY * h),
      w: Math.round(s.uvW * w),
      h: Math.round(s.uvH * h),
    }));
    const levels = ([1, 2] as const).map((level) => {
      const l = buildMipLevel(base, w, h, rects, level, kind);
      const img = new ImageData(l.width, l.height);
      img.data.set(l.data);
      return img;
    });
    mipLevelCache.set(src, levels);
    return levels;
  }

  function makeSurfaceTex(
    src: HTMLCanvasElement | OffscreenCanvas,
    kind: "colour" | "normal",
  ): THREE.Texture {
    const tex = new THREE.Texture(src as HTMLCanvasElement);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    if (kind === "normal") tex.colorSpace = THREE.NoColorSpace; // linear data
    // The normals follow the colours: the shader samples both one way.
    const levels =
      mipmaps && packedAtlas && (kind === "colour" || atlasHasLevels()) ? mipLevelsOf(src, kind) : null;
    if (levels) {
      // Exactly three levels: three allocates as many as `mipmaps` holds, so
      // the GPU never samples a smaller one.
      tex.mipmaps = [src as HTMLCanvasElement, ...levels] as unknown as typeof tex.mipmaps;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearMipmapLinearFilter; // near texels stay nearest (magFilter)
      // Blending with clear texels must not darken; the shader divides it out.
      if (kind === "colour") tex.premultiplyAlpha = true;
    }
    tex.needsUpdate = true;
    return tex;
  }

  /** True when the shared atlas has smaller levels, so materials need MIPMAPS. */
  function atlasHasLevels(): boolean {
    return (sharedAtlasTex?.mipmaps?.length ?? 0) > 0;
  }

  /** Point a material at the shared atlas and compile MIPMAPS in or out. */
  function applyAtlasToMaterial(mat: THREE.ShaderMaterial): void {
    mat.uniforms["uAtlas"]!.value = sharedAtlasTex;
    const want = atlasHasLevels();
    if (want === (mat.defines?.["MIPMAPS"] !== undefined)) return;
    const defines = { ...mat.defines };
    if (want) defines["MIPMAPS"] = "";
    else delete defines["MIPMAPS"];
    mat.defines = defines;
    mat.needsUpdate = true;
  }

  // Shared atlas texture — reused across all materials, by reference
  // (assigned after the uniform merge, which would clone it).
  let sharedAtlasTex: THREE.Texture | null = packedAtlas
    ? makeSurfaceTex(packedAtlas.texture, "colour")
    : null;

  // ── Bump (normal-mapped) lighting ────────────────────────────────────────
  // The normal texture is shared by reference with every atlas material too.
  let normalSource: HTMLCanvasElement | OffscreenCanvas | null =
    options.normalAtlas ?? null;
  const sanitizeBump = (v: number): number =>
    Number.isFinite(v) ? Math.max(0, v) : 1;
  let normalTex: THREE.Texture | null =
    normalSource && packedAtlas ? makeSurfaceTex(normalSource, "normal") : null;
  const flatNormalTex = makeFlatNormalTex();
  let bumpAmount = sanitizeBump(options.bumpAmount ?? 1);
  const bumpLightRise = options.bumpLightRise ?? tileSize * 0.5;

  // ── Placed lights ─────────────────────────────────────────────────────────
  // One set of uniform objects shared by every atlas material (assigned after
  // the uniform merge, which copies), so one update reaches them all.
  const noCellLightTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
  noCellLightTex.needsUpdate = true;
  const cellLightUniforms = {
    uCellLight: { value: noCellLightTex as THREE.Texture },
    uCellLightGrid: { value: new THREE.Vector2(1, 1) },
    uCellTileSize: { value: tileSize },
    uCellAmbient: { value: 1 },
  };
  let cellAmbient = 1;
  let cellLights: readonly CellLight[] = [];
  let cellLightsChanged = false;
  let cellLightMap: Float32Array | null = null; // null = no lights
  let cellLightTex: THREE.DataTexture | null = null;
  // What each cell did to light when the map was last computed.
  let cellLightKinds: CellLightKind[] = [];

  /** Solid cells and closed doors, row by row. */
  function readCellLightKinds(width: number, height: number): CellLightKind[] {
    const isSolid = makeIsSolid();
    const kinds: CellLightKind[] = [];
    for (let z = 0; z < height; z++)
      for (let x = 0; x < width; x++) kinds.push(isSolid(x, z) ? "solid" : "open");
    for (const d of game.dungeon.doors.list) {
      if (d.open || d.x < 0 || d.z < 0 || d.x >= width || d.z >= height) continue;
      const i = d.z * width + d.x;
      if (kinds[i] === "open") kinds[i] = doorFacesZ(d.yaw) ? "doorNS" : "doorEW";
    }
    return kinds;
  }

  /**
   * Recompute and upload the light map. Does nothing when the lights, the
   * solid cells and the doors are as they were last time. Off in
   * 'paletteBands' mode.
   */
  function refreshCellLighting(): void {
    const outputs = game.dungeon.outputs;
    const off = lightingMode === "paletteBands";
    cellLightUniforms.uCellAmbient.value = off ? 1 : cellAmbient;
    if (off || !outputs || cellLights.length === 0) {
      cellLightMap = null;
      cellLightUniforms.uCellLight.value = noCellLightTex;
      return;
    }
    const { width, height } = outputs;
    const kinds = readCellLightKinds(width, height);
    const grid = cellLightUniforms.uCellLightGrid.value;
    if (
      cellLightMap && !cellLightsChanged &&
      grid.x === width && grid.y === height &&
      kinds.every((k, i) => k === cellLightKinds[i])
    ) return;
    cellLightKinds = kinds;
    cellLightsChanged = false;
    const size = width * height * 16;
    if (cellLightMap?.length !== size) cellLightMap = new Float32Array(size);
    computeCellLighting(cellLightMap, width, height, cellLights, (x, z) => kinds[z * width + x]!);
    if (cellLightTex?.image.width !== width * 2 || cellLightTex.image.height !== height * 2) {
      cellLightTex?.dispose();
      cellLightTex = new THREE.DataTexture(
        new Uint16Array(size), width * 2, height * 2, THREE.RGBAFormat, THREE.HalfFloatType,
      );
      cellLightTex.magFilter = THREE.LinearFilter;
      cellLightTex.minFilter = THREE.LinearFilter;
      cellLightTex.colorSpace = THREE.NoColorSpace;
    }
    const half = cellLightTex.image.data as unknown as Uint16Array;
    for (let i = 0; i < size; i++) half[i] = THREE.DataUtils.toHalfFloat(cellLightMap[i]!);
    cellLightTex.needsUpdate = true;
    cellLightUniforms.uCellLight.value = cellLightTex;
    grid.set(width, height);
  }

  /** The light at a point in cells, per channel 0..1: ambient plus placed lights, capped. */
  function cellLightAt(x: number, z: number): [number, number, number] {
    const ambient = cellLightUniforms.uCellAmbient.value;
    const grid = cellLightUniforms.uCellLightGrid.value;
    const light = cellLightMap
      ? sampleCellLighting(cellLightMap, grid.x, grid.y, x, z)
      : [0, 0, 0];
    return light.map((v) => Math.min(1, ambient + v)) as [number, number, number];
  }

  /** Toggle the NORMAL_MAP define and push bump uniforms into one atlas material. */
  function applyNormalsToMaterial(mat: THREE.ShaderMaterial): void {
    const want = normalTex !== null;
    const has = mat.defines?.["NORMAL_MAP"] !== undefined;
    if (want !== has) {
      const defines = { ...mat.defines };
      if (want) defines["NORMAL_MAP"] = "";
      else delete defines["NORMAL_MAP"];
      mat.defines = defines;
      mat.needsUpdate = true;
    }
    const u = mat.uniforms;
    if (u["uNormalAtlas"]) u["uNormalAtlas"].value = normalTex ?? flatNormalTex;
    if (u["uBumpAmount"]) u["uBumpAmount"].value = bumpAmount;
    if (u["uBumpLightRise"]) u["uBumpLightRise"].value = bumpLightRise;
  }

  // ── Overlay / surface-painter textures ───────────────────────────────────
  // 1-D float texture mapping tile ID → (uvX, uvY, uvW, uvH). Built from atlas once.
  let tileUvLookupTex: THREE.DataTexture | null = null;
  let tileUvCount = 1;

  if (packedAtlas) {
    let maxId = 0;
    for (const sp of packedAtlas.sprites.values())
      if (sp.id > maxId) maxId = sp.id;
    tileUvCount = maxId + 1;
    const uvData = new Float32Array(tileUvCount * 4);
    for (const sp of packedAtlas.sprites.values()) {
      const uv = spriteToUvRect(sp);
      const i = sp.id * 4;
      uvData[i] = uv.x;
      uvData[i + 1] = uv.y;
      uvData[i + 2] = uv.w;
      uvData[i + 3] = uv.h;
    }
    tileUvLookupTex = new THREE.DataTexture(
      uvData,
      tileUvCount,
      1,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    tileUvLookupTex.magFilter = THREE.NearestFilter;
    tileUvLookupTex.minFilter = THREE.NearestFilter;
    tileUvLookupTex.needsUpdate = true;
  }

  // ── Palette-band lighting state ──────────────────────────────────────────
  // See paletteBands.ts. The light-level texture is shared by reference with
  // every atlas material (assigned after uniform merge, which would clone it).
  let lightingMode: LightingMode = options.lightingMode ?? "shaded";
  let paletteOpts: PaletteBandsOptions = { ...options.paletteBands };
  let paletteCfg = resolvePaletteBands(paletteOpts, fogNear, fogFar, tileSize);
  let variantTable: Float32Array = new Float32Array(0);
  let variantTex: THREE.DataTexture | null = null;
  let lightGrid = makeLightLevelTexture(1, 1);
  let lightW = 1;
  let lightH = 1;
  let extraLightSources: LightSource[] = [];

  function rebuildVariantTable(): void {
    if (!packedAtlas) return;
    variantTex?.dispose();
    const levels = paletteCfg.bands.length;
    variantTable = buildVariantTable(packedAtlas, tileUvCount, levels, paletteCfg, resolver);
    variantTex = makeVariantTexture(variantTable, tileUvCount, levels);
  }
  rebuildVariantTable();

  /** Toggle the PALETTE_BANDS define and push palette uniforms into one atlas material. */
  function applyPaletteToMaterial(mat: THREE.ShaderMaterial): void {
    const want = lightingMode === "paletteBands";
    const has = mat.defines?.["PALETTE_BANDS"] !== undefined;
    if (want !== has) {
      const defines = { ...mat.defines };
      if (want) defines["PALETTE_BANDS"] = "";
      else delete defines["PALETTE_BANDS"];
      mat.defines = defines;
      mat.needsUpdate = true;
    }
    const u = mat.uniforms;
    if (u["uLightLevel"]) u["uLightLevel"].value = lightGrid.tex;
    if (u["uLightGridSize"])
      (u["uLightGridSize"].value as THREE.Vector2).set(lightW, lightH);
    if (u["uVariantLookup"] && variantTex) u["uVariantLookup"].value = variantTex;
    if (u["uLevelCount"]) u["uLevelCount"].value = paletteCfg.bands.length;
  }

  function syncPaletteMaterials(): void {
    for (const mat of atlasMaterials) applyPaletteToMaterial(mat);
  }

  /** Every light source for the current frame: player, sprite lights, extras. */
  function collectLightSources(): LightSource[] {
    const sources: LightSource[] = [];
    if (paletteCfg.playerLight)
      sources.push({ x: game.player.x, z: game.player.z });
    for (const e of currentEntities)
      if (e.alive && e.spriteMap?.lightBands)
        sources.push({ x: e.x, z: e.z, bands: e.spriteMap.lightBands });
    for (const o of currentObjects)
      if (o.spriteMap?.lightBands)
        sources.push({ x: o.x, z: o.z, bands: o.spriteMap.lightBands });
    sources.push(...extraLightSources);
    return sources;
  }

  /** Recompute the per-cell light grid (palette mode only) and upload it. */
  function recomputeLightLevels(): void {
    const outputs = game.dungeon.outputs;
    if (!outputs) return;
    const { width, height } = outputs;
    if (width !== lightW || height !== lightH) {
      lightGrid.tex.dispose();
      lightGrid = makeLightLevelTexture(width, height);
      lightW = width;
      lightH = height;
      syncPaletteMaterials();
    }
    if (lightingMode !== "paletteBands") return;
    computeLightLevels(
      lightGrid.levels,
      width,
      height,
      collectLightSources(),
      paletteCfg.bands,
      paletteCfg.metric,
      paletteCfg.occlusion ? makeIsSolid() : undefined,
      lightGrid.wallLevels,
      paletteCfg.wallDistanceOffset,
    );
    uploadLightLevels(lightGrid.levels, lightGrid.rgba, lightGrid.tex, lightGrid.wallLevels);
  }

  /** Light level at a cell in palette mode (`levelCount` = dark), else null. */
  function paletteLevelAt(x: number, z: number): number | null {
    if (lightingMode !== "paletteBands") return null;
    if (x < 0 || z < 0 || x >= lightW || z >= lightH)
      return paletteCfg.bands.length;
    return lightGrid.levels[z * lightW + x] ?? paletteCfg.bands.length;
  }

  const billboardPalette: BillboardPalette = {
    lightAt: cellLightAt,
    levelAt: paletteLevelAt,
    levelCount: () => paletteCfg.bands.length,
    variant: (id, level) => variantFor(variantTable, tileUvCount, id, level),
  };

  // Per-surface W×H Float32 RGBA overlay textures. Rebuilt after each generate().
  // Each channel = one overlay slot tile ID (0 = none). No upper limit on sprite count.
  const _defaultOverlayTex = new THREE.DataTexture(
    new Float32Array(4),
    1,
    1,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  _defaultOverlayTex.magFilter = THREE.NearestFilter;
  _defaultOverlayTex.minFilter = THREE.NearestFilter;
  _defaultOverlayTex.needsUpdate = true;

  type OverlaySurface = { tex: THREE.DataTexture; data: Float32Array };
  const defSurf: OverlaySurface = {
    tex: _defaultOverlayTex,
    data: new Float32Array(4),
  };

  let overlayFloor: OverlaySurface = defSurf;
  let overlayWall: OverlaySurface = defSurf;
  let overlayCeil: OverlaySurface = defSurf;
  let overlayTop: OverlaySurface = defSurf;
  let overrideCeilSkirt: OverlaySurface = defSurf;
  let overrideFloorSkirt: OverlaySurface = defSurf;
  let overrideSkyPanels: OverlaySurface = defSurf;
  let overrideCeilPanels: OverlaySurface = defSurf;

  function makeOverlayTex(
    data: Float32Array,
    width: number,
    height: number,
  ): THREE.DataTexture {
    const t = new THREE.DataTexture(
      data,
      width,
      height,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  }

  /** Rebuild all per-surface overlay and base-override textures from the current paintMap. */
  function rebuildOverlayTexture(width: number, height: number): void {
    if (!resolver) return;
    const n = width * height * 4;
    const fd = new Float32Array(n);
    const wd = new Float32Array(n);
    const cd = new Float32Array(n);
    const td = new Float32Array(n);
    const csd = new Float32Array(n);
    const fsd = new Float32Array(n);
    const spd = new Float32Array(n);
    const cpd = new Float32Array(n);

    for (const [key, paint] of game.dungeon.paintMap) {
      const comma = key.indexOf(",");
      const x = parseInt(key.slice(0, comma), 10);
      const z = parseInt(key.slice(comma + 1), 10);
      if (x < 0 || z < 0 || x >= width || z >= height) continue;
      const idx = (z * width + x) * 4;
      const write = (arr: Float32Array, layers: string[] | undefined) => {
        if (!layers) return;
        for (let i = 0; i < Math.min(layers.length, 4); i++)
          arr[idx + i] = resolver!(layers[i]!);
      };
      const writeNullable = (
        arr: Float32Array,
        layers: (string | null)[] | undefined,
      ) => {
        if (!layers) return;
        for (let i = 0; i < Math.min(layers.length, 4); i++) {
          const name = layers[i];
          arr[idx + i] = name != null ? resolver!(name) : 0;
        }
      };
      write(fd, paint.floor);
      write(wd, paint.wall);
      write(cd, paint.ceil);
      write(td, paint.top);
      writeNullable(csd, paint.ceilSkirtBase);
      writeNullable(fsd, paint.floorSkirtBase);
      writeNullable(spd, paint.skyPanels);
      writeNullable(cpd, paint.ceilingPanels);
    }

    if (overlayFloor !== defSurf) overlayFloor.tex.dispose();
    if (overlayWall !== defSurf) overlayWall.tex.dispose();
    if (overlayCeil !== defSurf) overlayCeil.tex.dispose();
    if (overlayTop !== defSurf) overlayTop.tex.dispose();
    if (overrideCeilSkirt !== defSurf) overrideCeilSkirt.tex.dispose();
    if (overrideFloorSkirt !== defSurf) overrideFloorSkirt.tex.dispose();
    if (overrideSkyPanels !== defSurf) overrideSkyPanels.tex.dispose();
    if (overrideCeilPanels !== defSurf) overrideCeilPanels.tex.dispose();

    overlayFloor = { tex: makeOverlayTex(fd, width, height), data: fd };
    overlayWall = { tex: makeOverlayTex(wd, width, height), data: wd };
    overlayCeil = { tex: makeOverlayTex(cd, width, height), data: cd };
    overlayTop = { tex: makeOverlayTex(td, width, height), data: td };
    overrideCeilSkirt = { tex: makeOverlayTex(csd, width, height), data: csd };
    overrideFloorSkirt = { tex: makeOverlayTex(fsd, width, height), data: fsd };
    overrideSkyPanels = { tex: makeOverlayTex(spd, width, height), data: spd };
    overrideCeilPanels = { tex: makeOverlayTex(cpd, width, height), data: cpd };
  }

  /** Update one cell in-place across all overlay and base-override textures. */
  function updateOverlayCell(
    x: number,
    z: number,
    paint: {
      floor?: string[];
      wall?: string[];
      ceil?: string[];
      top?: string[];
      ceilSkirtBase?: (string | null)[];
      floorSkirtBase?: (string | null)[];
      skyPanels?: (string | null)[];
      ceilingPanels?: (string | null)[];
    },
  ): void {
    if (!resolver) return;
    const outputs = game.dungeon.outputs;
    if (!outputs || overlayFloor === defSurf) return;
    const { width, height } = outputs;
    if (x < 0 || z < 0 || x >= width || z >= height) return;
    const idx = (z * width + x) * 4;
    const write = (surf: OverlaySurface, layers: string[] | undefined) => {
      if (layers === undefined) return;
      surf.data[idx] =
        surf.data[idx + 1] =
        surf.data[idx + 2] =
        surf.data[idx + 3] =
          0;
      for (let i = 0; i < Math.min(layers.length, 4); i++)
        surf.data[idx + i] = resolver!(layers[i]!);
      surf.tex.needsUpdate = true;
    };
    const writeNullable = (
      surf: OverlaySurface,
      layers: (string | null)[] | undefined,
    ) => {
      if (layers === undefined) return;
      surf.data[idx] =
        surf.data[idx + 1] =
        surf.data[idx + 2] =
        surf.data[idx + 3] =
          0;
      for (let i = 0; i < Math.min(layers.length, 4); i++) {
        const name = layers[i];
        surf.data[idx + i] = name != null ? resolver!(name) : 0;
      }
      surf.tex.needsUpdate = true;
    };
    write(overlayFloor, paint.floor);
    write(overlayWall, paint.wall);
    write(overlayCeil, paint.ceil);
    write(overlayTop, paint.top);
    writeNullable(overrideCeilSkirt, paint.ceilSkirtBase);
    writeNullable(overrideFloorSkirt, paint.floorSkirtBase);
    writeNullable(overrideSkyPanels, paint.skyPanels);
    writeNullable(overrideCeilPanels, paint.ceilingPanels);
  }

  function setSkirtLookupUniform(
    mat: THREE.Material,
    tex: THREE.DataTexture,
  ): void {
    if (!(mat instanceof THREE.ShaderMaterial)) return;
    const u = mat.uniforms;
    if (u["uSkirtLookup"]) u["uSkirtLookup"].value = tex;
  }

  function syncSkirtLookupUniforms(): void {
    const outputs = game.dungeon.outputs;
    if (!outputs) return;
    setSkirtLookupUniform(floorEdgeMat, outputs.textures.floorSkirtType);
    setSkirtLookupUniform(ceilEdgeMat, outputs.textures.ceilSkirtType);
    setSkirtLookupUniform(floorWallSkirtMat, outputs.textures.floorSkirtType);
    setSkirtLookupUniform(ceilWallSkirtMat, outputs.textures.ceilSkirtType);
  }

  function syncBaseOverrideUniforms(): void {
    function set(mat: THREE.Material, tex: THREE.DataTexture) {
      if (!(mat instanceof THREE.ShaderMaterial)) return;
      const u = mat.uniforms;
      if (u["uBaseOverride"]) u["uBaseOverride"].value = tex;
    }
    set(ceilEdgeMat, overrideCeilSkirt.tex);
    set(ceilWallSkirtMat, overrideCeilSkirt.tex);
    set(floorEdgeMat, overrideFloorSkirt.tex);
    set(floorWallSkirtMat, overrideFloorSkirt.tex);
    set(skyPanelMat, overrideSkyPanels.tex);
    set(ceilingPanelMat, overrideCeilPanels.tex);
  }

  /** Push per-surface overlay textures into their respective atlas materials. */
  function syncOverlayUniforms(width: number, height: number): void {
    const size = new THREE.Vector2(width, height);
    const set = (mat: THREE.Material, overlayTex: THREE.DataTexture) => {
      if (!(mat instanceof THREE.ShaderMaterial)) return;
      const u = mat.uniforms;
      if (u["uOverlayLookup"]) u["uOverlayLookup"].value = overlayTex;
      if (u["uTileUvLookup"]) u["uTileUvLookup"].value = tileUvLookupTex;
      if (u["uTileUvCount"]) u["uTileUvCount"].value = tileUvCount;
      if (u["uDungeonSize"]) u["uDungeonSize"].value = size;
    };
    set(floorMat, overlayFloor.tex);
    set(floorEdgeMat, overlayFloor.tex);
    set(wallMat, overlayWall.tex);
    set(ceilMat, overlayCeil.tex);
    set(topMat, overlayTop.tex);
    set(ceilEdgeMat, overrideCeilSkirt.tex); // ideally, if there's no override, use overlayCeil as backup
    set(floorWallSkirtMat, overlayWall.tex);
    set(ceilWallSkirtMat, overlayWall.tex);
    set(skyPanelMat, overlayWall.tex);
    set(ceilingPanelMat, overlayWall.tex);
  }

  function makeAtlasMaterial(
    surfaceLight = 1.0,
    skyLightColor?: THREE.Color,
    skyFromLookup = false,
  ): THREE.ShaderMaterial {
    const canvas = packedAtlas!.texture as HTMLCanvasElement;
    const mat = new THREE.ShaderMaterial({
      vertexShader: BASIC_ATLAS_VERT,
      fragmentShader: BASIC_ATLAS_FRAG,
      lights: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.lights,
        makeBasicAtlasUniforms({
          atlas: null as unknown as THREE.Texture, // assigned below: merge would clone it
          texelSize: new THREE.Vector2(1 / canvas.width, 1 / canvas.height),
          fogColor,
          fogNear,
          fogFar,
          ...(tileUvLookupTex
            ? { tileUvLookup: tileUvLookupTex, tileUvCount }
            : {}),
          overlayLookup: overlayFloor.tex,
          dungeonSize: new THREE.Vector2(1, 1),
          aoIntensity,
          aoCornerMode: aoMode === "corners",
          surfaceLight,
          wallLightMin,
          wallLightMax,
          ...(skyLightColor ? { skyLightColor } : {}),
          skyFromLookup,
          bumpLightRise,
        }),
      ]),
      side: THREE.FrontSide,
    });
    applyAtlasToMaterial(mat);
    Object.assign(mat.uniforms, cellLightUniforms);
    atlasMaterials.push(mat);
    applyPaletteToMaterial(mat);
    applyNormalsToMaterial(mat);
    return mat;
  }

  /**
   * A two-sided atlas material. `lightFromViewSide` (door panes) takes the
   * palette-band light cell on the side of each face the camera is on.
   */
  function makeAtlasMaterialDoubleSide(
    surfaceLight = 1.0,
    lightFromViewSide = false,
  ): THREE.ShaderMaterial {
    const mat = makeAtlasMaterial(surfaceLight);
    mat.side = THREE.DoubleSide;
    if (lightFromViewSide) mat.uniforms["uLightFromViewSide"]!.value = 1.0;
    return mat;
  }

  // ── Plain (fallback) materials ────────────────────────────────────────────
  // Floor and floor-adjacent skirt/edge materials use skyFromLookup=true so
  // the sky tint is applied only to cells whose ceilingHeightOffset is 0
  // (open-sky sentinel). The uCeilHeightLookup uniform is patched in
  // buildDungeon() once the dungeon data is available.
  const floorMat = packedAtlas
    ? makeAtlasMaterial(floorLight, skyPanelLightColor, true)
    : new THREE.MeshStandardMaterial({ color: 0x555566 });
  const ceilMat = packedAtlas
    ? makeAtlasMaterial(ceilLight)
    : new THREE.MeshStandardMaterial({ color: 0x222233 });
  // Top caps: a fixed-brightness surface like the ceiling (surfaceLighting.top).
  const topMat = packedAtlas
    ? makeAtlasMaterial(topLight)
    : new THREE.MeshStandardMaterial({ color: 0x333344 });
  const wallMat = packedAtlas
    ? makeAtlasMaterial(-1.0)
    : new THREE.MeshStandardMaterial({ color: 0x6b6070 });
  const floorEdgeMat = packedAtlas
    ? makeAtlasMaterial(-1.0, skyPanelLightColor, true)
    : new THREE.MeshStandardMaterial({ color: 0x555566 });
  const ceilEdgeMat = packedAtlas
    ? makeAtlasMaterialDoubleSide(-1.0)
    : new THREE.MeshStandardMaterial({
        color: 0x222233,
        side: THREE.DoubleSide,
      });
  const floorWallSkirtMat = packedAtlas
    ? makeAtlasMaterial(-1.0, skyPanelLightColor, true)
    : new THREE.MeshStandardMaterial({ color: 0x6b6070 });
  const ceilWallSkirtMat = packedAtlas
    ? makeAtlasMaterial(-1.0)
    : new THREE.MeshStandardMaterial({ color: 0x6b6070 });
  const skyPanelMat = packedAtlas
    ? makeAtlasMaterial(skyPanelBrightness, skyPanelLightColor)
    : new THREE.MeshStandardMaterial({ color: 0x6b6070 });
  const ceilingPanelMat = packedAtlas
    ? makeAtlasMaterial(-1.0)
    : new THREE.MeshStandardMaterial({ color: 0x6b6070 });

  // ── Dungeon geometry ──────────────────────────────────────────────────────
  let floorMesh: THREE.InstancedMesh | null = null;
  let ceilMesh: THREE.InstancedMesh | null = null;
  let wallMesh: THREE.InstancedMesh | null = null;
  let floorEdgeMesh: THREE.InstancedMesh | null = null;
  let ceilEdgeMesh: THREE.InstancedMesh | null = null;
  let floorWallSkirtMesh: THREE.InstancedMesh | null = null;
  let ceilWallSkirtMesh: THREE.InstancedMesh | null = null;
  let skyPanelMesh: THREE.InstancedMesh | null = null;
  let ceilingPanelMesh: THREE.InstancedMesh | null = null;
  let capSolidMesh: THREE.InstancedMesh | null = null;
  let capOpenMesh: THREE.InstancedMesh | null = null;
  // The upright sides between caps of different heights; shown with the caps.
  let capSolidSideMesh: THREE.InstancedMesh | null = null;
  let capOpenSideMesh: THREE.InstancedMesh | null = null;
  let dungeonBuilt = false;
  // Per-cell texture rotations the current base meshes were built with, packed
  // as floor | wall << 2 | ceil << 4 | top << 6, plus bit 8 when the cell has
  // `top` paint. Only non-zero entries are stored. onCellPaint compares
  // against this to decide whether a rebuild is needed.
  let builtRotations = new Map<string, number>();
  const HAS_TOP_BIT = 1 << 8;
  // The first `top` tile (the cap's base texture) each cell was built with.
  let builtTopBase = new Map<string, string>();
  // The `topHeight` each cell was built with (cells without one are absent).
  let builtTopHeight = new Map<string, number>();
  // A rotation-driven rebuild queued by onCellPaint. Many paint() calls in one
  // synchronous batch coalesce into one rebuild on the next microtask; any
  // build in between (e.g. the host calling rebuild()) cancels it.
  let rotationRebuildQueued = false;
  let rendererDestroyed = false;

  // Parallel cell-index arrays: entry i gives the grid cell for instance i.
  // Rebuilt whenever buildDungeon runs.
  type CellRef = { cx: number; cz: number };
  let floorCellMap: CellRef[] = [];
  let ceilCellMap: CellRef[] = [];
  let wallCellMap: CellRef[] = [];
  let floorEdgeCellMap: CellRef[] = [];
  let ceilEdgeCellMap: CellRef[] = [];
  let floorWallSkirtCellMap: CellRef[] = [];
  let ceilWallSkirtCellMap: CellRef[] = [];
  let skyPanelCellMap: CellRef[] = [];
  let ceilingPanelCellMap: CellRef[] = [];
  let capSolidCellMap: CellRef[] = [];
  let capOpenCellMap: CellRef[] = [];
  let capSolidSideCellMap: CellRef[] = [];
  let capOpenSideCellMap: CellRef[] = [];
  // Fast lookup: InstancedMesh → its cell array.
  const meshToCellMap = new Map<THREE.InstancedMesh, CellRef[]>();

  // ── Managed lights ────────────────────────────────────────────────────────
  const managedLights = new Set<THREE.Light>();

  // ── Layer state ───────────────────────────────────────────────────────────
  type LayerEntry = {
    spec: LayerSpec;
    holder: { mesh: THREE.InstancedMesh | null };
  };
  const layerEntries: LayerEntry[] = [];

  /** Build an instanced mesh for a single LayerSpec by scanning the dungeon map. */
  function buildLayerMesh(spec: LayerSpec): THREE.InstancedMesh | null {
    const outputs = game.dungeon.outputs;
    if (!outputs) return null;

    const { width, height } = outputs;
    const solid = outputs.textures.solid.image.data as Uint8Array;
    const floorOffData = outputs.textures.floorHeightOffset?.image.data as
      | Uint8Array
      | undefined;
    const ceilOffData = outputs.textures.ceilingHeightOffset?.image.data as
      | Uint8Array
      | undefined;
    const wallMidY = ceilingH / 2;

    const matrices: THREE.Matrix4[] = [];
    const uvRects: UvRect[] = [];
    const rotations: number[] = [];
    const tints: number[] = [];
    const offsets: number[] = [];
    const heightScales: number[] = [];
    const cellXs: number[] = [];
    const cellZs: number[] = [];
    const aoCornerArr: number[] = [];
    const faceNormals: number[] = [];

    const filter = spec.filter ?? (() => ({ tile: 0 }));

    function isSolid(cx: number, cz: number) {
      if (cx < 0 || cz < 0 || cx >= width || cz >= height) return true;
      return (solid[cz * width + cx] ?? 0) > 0;
    }
    function openFloorVal(ncx: number, ncz: number): number | null {
      if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
      if (isSolid(ncx, ncz)) return null;
      return floorOffData ? (floorOffData[ncz * width + ncx] ?? 128) : 128;
    }
    function openCeilVal(ncx: number, ncz: number): number | null {
      if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
      if (isSolid(ncx, ncz)) return null;
      return ceilOffData ? (ceilOffData[ncz * width + ncx] ?? 128) : 128;
    }

    function tryAdd(
      result: LayerFaceResult,
      matrix: THREE.Matrix4,
      offset = 0,
      hs = 1.0,
      faceCx = 0,
      faceCz = 0,
      aoDir?: "floor" | "ceil" | "north" | "south" | "east" | "west",
      normalX = 0,
      normalZ = 0,
    ) {
      if (!result) return;
      matrices.push(matrix);
      const id =
        result.tile !== undefined ? resolveTile(result.tile, resolver) : 0;
      uvRects.push(getUvRect(id));
      rotations.push(result.rotation ?? 0);
      tints.push(...packFaceTint(result.tint, result.tintStrength));
      heightScales.push(hs);
      // Wall faces record the solid cell behind them (like the main wall mesh),
      // so palette lighting's cell + normal lookup lands on the open cell they
      // face. AO above still uses the open cell.
      const behind = spec.target === "wall";
      cellXs.push(behind ? faceCx - normalX : faceCx);
      cellZs.push(behind ? faceCz - normalZ : faceCz);
      if (aoEnabled && aoDir) {
        const v = faceAO(isSolid, faceCx, faceCz, aoDir);
        aoCornerArr.push(v[0], v[1], v[2], v[3]);
      } else {
        aoCornerArr.push(1, 1, 1, 1);
      }
      faceNormals.push(normalX, normalZ);
    }

    for (let cz = 0; cz < height; cz++) {
      for (let cx = 0; cx < width; cx++) {
        if (isSolid(cx, cz)) continue;

        const idx = cz * width + cx;
        const wx = (cx + 0.5) * tileSize;
        const wz = (cz + 0.5) * tileSize;
        const floorVal = floorOffData ? (floorOffData[idx] ?? 128) : 128;
        const ceilVal = ceilOffData ? (ceilOffData[idx] ?? 128) : 128;

        if (spec.target === "floor" && floorVal !== 0) {
          tryAdd(
            filter(cx, cz, undefined),
            makeFaceMatrix(
              wx,
              (floorVal - 128) * offsetStep,
              wz,
              -HALF_PI,
              0,
              0,
              tileSize,
              tileSize,
            ),
            undefined,
            1.0,
            cx,
            cz,
            "floor",
          );
        }

        if (spec.target === "ceil" && ceilVal !== 0) {
          tryAdd(
            filter(cx, cz, undefined),
            makeFaceMatrix(
              wx,
              -(ceilVal - 128) * offsetStep + ceilingH,
              wz,
              HALF_PI,
              0,
              0,
              tileSize,
              tileSize,
            ),
            undefined,
            1.0,
            cx,
            cz,
            "ceil",
          );
        }

        if (spec.target === "wall") {
          if (isSolid(cx, cz - 1))
            tryAdd(
              filter(cx, cz, "north"),
              makeFaceMatrix(
                wx,
                wallMidY,
                cz * tileSize,
                0,
                0,
                0,
                tileSize,
                ceilingH,
              ),
              0,
              1.0,
              cx,
              cz,
              "north",
              0,
              1,
            );
          if (isSolid(cx, cz + 1))
            tryAdd(
              filter(cx, cz, "south"),
              makeFaceMatrix(
                wx,
                wallMidY,
                (cz + 1) * tileSize,
                0,
                Math.PI,
                0,
                tileSize,
                ceilingH,
              ),
              0,
              1.0,
              cx,
              cz,
              "south",
              0,
              -1,
            );
          if (isSolid(cx - 1, cz))
            tryAdd(
              filter(cx, cz, "west"),
              makeFaceMatrix(
                cx * tileSize,
                wallMidY,
                wz,
                0,
                HALF_PI,
                0,
                tileSize,
                ceilingH,
              ),
              0,
              1.0,
              cx,
              cz,
              "west",
              1,
              0,
            );
          if (isSolid(cx + 1, cz))
            tryAdd(
              filter(cx, cz, "east"),
              makeFaceMatrix(
                (cx + 1) * tileSize,
                wallMidY,
                wz,
                0,
                -HALF_PI,
                0,
                tileSize,
                ceilingH,
              ),
              0,
              1.0,
              cx,
              cz,
              "east",
              -1,
              0,
            );
        }

        if (spec.target === "floorSkirt" && floorVal !== 0) {
          const currentFloorY = (floorVal - 128) * offsetStep;
          function tryAddFloorSkirtTiled(
            nfVal: number,
            mx: number,
            mz: number,
            ry: number,
            dir: "north" | "south" | "east" | "west",
          ) {
            const result = filter(cx, cz, dir);
            if (!result) return;
            const neighborFloorY = (nfVal - 128) * offsetStep;
            const stepH = currentFloorY - neighborFloorY;
            const fullPanels = Math.floor(stepH / tileSize);
            const rem = stepH - fullPanels * tileSize;
            for (let i = 0; i < fullPanels; i++) {
              const midY = neighborFloorY + i * tileSize + tileSize / 2;
              tryAdd(
                result,
                makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, tileSize),
                0,
                1.0,
                cx,
                cz,
              );
            }
            if (rem > 0.001) {
              const midY = neighborFloorY + fullPanels * tileSize + rem / 2;
              tryAdd(
                result,
                makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, rem),
                1.0 - rem / tileSize,
                rem / tileSize,
                cx,
                cz,
              );
            }
          }
          const nfN = openFloorVal(cx, cz - 1);
          if (nfN !== null && nfN < floorVal)
            tryAddFloorSkirtTiled(nfN, wx, cz * tileSize, Math.PI, "north");
          const nfS = openFloorVal(cx, cz + 1);
          if (nfS !== null && nfS < floorVal)
            tryAddFloorSkirtTiled(nfS, wx, (cz + 1) * tileSize, 0, "south");
          const nfW = openFloorVal(cx - 1, cz);
          if (nfW !== null && nfW < floorVal)
            tryAddFloorSkirtTiled(nfW, cx * tileSize, wz, -HALF_PI, "west");
          const nfE = openFloorVal(cx + 1, cz);
          if (nfE !== null && nfE < floorVal)
            tryAddFloorSkirtTiled(
              nfE,
              (cx + 1) * tileSize,
              wz,
              HALF_PI,
              "east",
            );
        }

        if (spec.target === "ceilSkirt") {
          const yCurrent = ceilingH - (ceilVal - 128) * offsetStep;
          const addCS = (
            ncVal: number | null,
            mx: number,
            mz: number,
            ry: number,
            dir: "north" | "south" | "east" | "west",
          ) => {
            if (ncVal === null || ncVal === 0 || ncVal <= ceilVal) return;
            const h = (ncVal - ceilVal) * offsetStep;
            const result = filter(cx, cz, dir);
            if (!result) return;
            const fullPanels = Math.floor(h / tileSize);
            const rem = h - fullPanels * tileSize;
            for (let i = 0; i < fullPanels; i++) {
              const midY = yCurrent - i * tileSize - tileSize / 2;
              tryAdd(
                result,
                makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, tileSize),
                0,
                1.0,
                cx,
                cz,
              );
            }
            if (rem > 0.001) {
              const midY = yCurrent - fullPanels * tileSize - rem / 2;
              tryAdd(
                result,
                makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, rem),
                0,
                rem / tileSize,
                cx,
                cz,
              );
            }
          };
          addCS(openCeilVal(cx, cz - 1), wx, cz * tileSize, Math.PI, "north");
          addCS(openCeilVal(cx, cz + 1), wx, (cz + 1) * tileSize, 0, "south");
          addCS(openCeilVal(cx - 1, cz), cx * tileSize, wz, -HALF_PI, "west");
          addCS(
            openCeilVal(cx + 1, cz),
            (cx + 1) * tileSize,
            wz,
            HALF_PI,
            "east",
          );
          // addCS already guards ncVal <= ceilVal; additionally skip open-sky neighbours
          // (they render their own rim — see buildDungeon)
        }
      }
    }

    if (matrices.length === 0) return null;

    const useAtlas = spec.useAtlas ?? !!packedAtlas;
    const mesh = buildInstancedMesh(
      matrices,
      uvRects,
      spec.material,
      useAtlas,
      new Float32Array(offsets),
      rotations,
      spec.target === "ceilSkirt" || spec.target === "floorSkirt"
        ? heightScales
        : undefined,
      new Float32Array(cellXs),
      new Float32Array(cellZs),
      aoCornerArr.length ? new Float32Array(aoCornerArr) : undefined,
      faceNormals.length ? new Float32Array(faceNormals) : undefined,
      undefined,
      undefined,
      new Float32Array(tints),
    );

    if (spec.polygonOffset !== false) {
      spec.material.polygonOffset = true;
      spec.material.polygonOffsetFactor = -1;
      spec.material.polygonOffsetUnits = -1;
    }

    // Ensure the layer material uses the correct directional surface lighting
    // mode for its target surface. createAtlasMaterial() defaults to
    // surfaceLight=1.0 (flat, no directional effect), which is wrong for wall
    // and skirt layers — those need surfaceLight<0 to activate the camera-angle
    // formula that keeps brightness consistent with the base wall geometry.
    const sm = spec.material as THREE.ShaderMaterial;
    if (sm.uniforms?.["uSurfaceLight"]) {
      const isWallLike =
        spec.target === "wall" ||
        spec.target === "floorSkirt" ||
        spec.target === "ceilSkirt";
      if (isWallLike) {
        (sm.uniforms["uSurfaceLight"] as { value: number }).value = -1.0;
      } else if (spec.target === "floor") {
        (sm.uniforms["uSurfaceLight"] as { value: number }).value = floorLight;
      } else if (spec.target === "ceil") {
        (sm.uniforms["uSurfaceLight"] as { value: number }).value = ceilLight;
      }
    }

    mesh.renderOrder = 1;
    return mesh;
  }

  function buildDungeon() {
    if (dungeonBuilt) return;
    const outputs = game.dungeon.outputs;
    if (!outputs) return;
    dungeonBuilt = true;
    rotationRebuildQueued = false;
    refreshCellLighting();

    // Push the ceilingHeightOffset texture into floor/skirt materials so the
    // shader can gate sky tinting to open-sky cells only (raw byte 0 = sentinel).
    const ceilHeightTex = outputs.textures.ceilingHeightOffset;
    if (ceilHeightTex) {
      for (const mat of [floorMat, floorEdgeMat, floorWallSkirtMat]) {
        if (mat instanceof THREE.ShaderMaterial)
          (
            mat.uniforms["uCeilHeightLookup"] as { value: THREE.Texture }
          ).value = ceilHeightTex;
      }
    }

    const { width, height } = outputs;
    const solid = outputs.textures.solid.image.data as Uint8Array;
    const wallMidY = ceilingH / 2;

    // Height offset texture data (value 128 = no offset; 0 = pit for floor).
    const floorOffData = outputs.textures.floorHeightOffset?.image.data as
      | Uint8Array
      | undefined;
    const ceilOffData = outputs.textures.ceilingHeightOffset?.image.data as
      | Uint8Array
      | undefined;
    const skyPanelCountData = outputs.textures.skyPanelCount?.image.data as
      | Uint8Array
      | undefined;
    const ceilingPanelCountData = outputs.textures.ceilingPanelCount?.image
      .data as Uint8Array | undefined;

    // Helper: resolve a FaceTileSpec from a DirectionFaceMap for a given direction,
    // falling back to a plain tile ID with no rotation.
    function spec(
      map: DirectionFaceMap | undefined,
      dir: "north" | "south" | "east" | "west",
      fallbackId: number,
    ): FaceTileSpec {
      return map?.[dir] ?? { tile: fallbackId, rotation: 0 };
    }

    // Per-cell texture rotations from surface paint (floorRotation /
    // wallRotation / ceilRotation). Read by the base floor, ceiling and wall
    // faces only; skirts and sky/ceiling panels stay upright.
    const paintMap = game.dungeon.paintMap;
    builtRotations = new Map();
    builtTopBase = new Map();
    builtTopHeight = new Map();
    for (const [key, p] of paintMap) {
      const packed =
        paintRotation(p, "floor") |
        (paintRotation(p, "wall") << 2) |
        (paintRotation(p, "ceil") << 4) |
        (paintRotation(p, "top") << 6) |
        (p.top?.length ? HAS_TOP_BIT : 0);
      if (packed !== 0) builtRotations.set(key, packed);
      if (p.top?.length) builtTopBase.set(key, p.top[0]!);
      if (p.topHeight != null) builtTopHeight.set(key, p.topHeight);
    }
    function cellPaint(cx: number, cz: number) {
      return paintMap.get(`${cx},${cz}`);
    }

    floorCellMap = [];
    ceilCellMap = [];
    wallCellMap = [];
    floorEdgeCellMap = [];
    ceilEdgeCellMap = [];
    floorWallSkirtCellMap = [];
    ceilWallSkirtCellMap = [];
    skyPanelCellMap = [];
    ceilingPanelCellMap = [];
    capSolidCellMap = [];
    capOpenCellMap = [];
    capSolidSideCellMap = [];
    capOpenSideCellMap = [];

    const floors: THREE.Matrix4[] = [];
    const ceils: THREE.Matrix4[] = [];
    const walls: THREE.Matrix4[] = [];
    const floorEdges: THREE.Matrix4[] = [];
    const ceilEdges: THREE.Matrix4[] = [];
    const floorRects: UvRect[] = [];
    const ceilRects: UvRect[] = [];
    const wallRects: UvRect[] = [];
    const floorEdgeRects: UvRect[] = [];
    const ceilEdgeRects: UvRect[] = [];
    //const floorOffsets: number[] = [];
    //const ceilOffsets: number[] = [];
    // AO corner data packed as [tl, tr, bl, br] per face (4 floats per entry).
    const floorsAo: number[] = [];
    const ceilsAo: number[] = [];
    const wallsAo: number[] = [];
    const floorEdgesAo: number[] = [];
    const ceilEdgesAo: number[] = [];
    // XZ outward normals per wall instance: [nx, nz] pairs.
    const wallNormals: number[] = [];
    const floorRots: number[] = [];
    const ceilRots: number[] = [];
    const wallRots: number[] = [];
    const floorEdgeRots: number[] = [];
    const ceilEdgeRots: number[] = [];
    const floorEdgeHeightScales: number[] = [];
    const ceilEdgeHeightScales: number[] = [];
    const floorWallSkirtEdges: THREE.Matrix4[] = [];
    const floorWallSkirtRects: UvRect[] = [];
    const floorWallSkirtRots: number[] = [];
    const floorWallSkirtHeightScales: number[] = [];
    const floorWallSkirtUvOffsets: number[] = [];
    const floorWallSkirtRowIndexes: number[] = [];
    const floorWallSkirtAo: number[] = [];
    const ceilWallSkirtEdges: THREE.Matrix4[] = [];
    const ceilWallSkirtRects: UvRect[] = [];
    const ceilWallSkirtRots: number[] = [];
    const ceilWallSkirtHeightScales: number[] = [];
    const ceilWallSkirtAo: number[] = [];
    const ceilWallSkirtRowIndexes: number[] = [];
    const skyPanelEdges: THREE.Matrix4[] = [];
    const skyPanelRects: UvRect[] = [];
    const skyPanelRots: number[] = [];
    const skyPanelHeightScales: number[] = [];
    const skyPanelRowIndexes: number[] = [];
    const ceilPanelEdges: THREE.Matrix4[] = [];
    const ceilPanelRects: UvRect[] = [];
    const ceilPanelRots: number[] = [];
    const ceilPanelHeightScales: number[] = [];
    const ceilPanelRowIndexes: number[] = [];

    function isSolid(cx: number, cz: number) {
      if (cx < 0 || cz < 0 || cx >= width || cz >= height) return true;
      return (solid[cz * width + cx] ?? 0) > 0;
    }

    // Returns the raw offset value for an open cell, or null if solid/out-of-bounds.
    function openFloorVal(ncx: number, ncz: number): number | null {
      if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
      if (isSolid(ncx, ncz)) return null;
      const nidx = ncz * width + ncx;
      return floorOffData ? (floorOffData[nidx] ?? 128) : 128;
    }
    function openCeilVal(ncx: number, ncz: number): number | null {
      if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
      if (isSolid(ncx, ncz)) return null;
      const nidx = ncz * width + ncx;
      return ceilOffData ? (ceilOffData[nidx] ?? 128) : 128;
    }
    function isOpenSkyCeil(ncx: number, ncz: number): boolean {
      if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return false;
      if (isSolid(ncx, ncz)) return false;
      return ceilOffData ? ceilOffData[ncz * width + ncx] === 0 : false;
    }
    const openSkyLighting = Math.max(
      0,
      Math.min(1, options.openSkyLighting ?? 0),
    );

    for (let cz = 0; cz < height; cz++) {
      for (let cx = 0; cx < width; cx++) {
        if (isSolid(cx, cz)) continue; // the dungeon is inside-out - empty cells emit walls!?

        const idx = cz * width + cx;
        const wx = (cx + 0.5) * tileSize;
        const wz = (cz + 0.5) * tileSize;

        // Read both offset values first so isOpenSky is available to the floor AO pass.
        const floorVal = floorOffData ? (floorOffData[idx] ?? 128) : 128;
        const ceilVal = ceilOffData ? (ceilOffData[idx] ?? 128) : 128;
        const fvo = (floorVal - 128) * offsetStep;
        const cvo = -(ceilVal - 128) * offsetStep;
        // ceilVal === 0: open sky — ceiling tile omitted, thin rim skirt rendered instead.
        const isOpenSky = ceilVal === 0;

        // Floor — skip tile if floorHeightOffset === 0 (pit marker).
        if (floorVal !== 0) {
          floors.push(
            makeFaceMatrix(wx, fvo, wz, -HALF_PI, 0, 0, tileSize, tileSize),
          );
          floorRects.push(getUvRect(floorId));
          floorRots.push(paintRotation(cellPaint(cx, cz), "floor"));
          //floorOffsets.push(0);//fvo);	we don't need this. why did it exist? we can send fvo with the mesh and then it works with raycasting correctly???
          floorCellMap.push({ cx, cz });
          if (aoEnabled) {
            const v = faceAO(isSolid, cx, cz, "floor");
            if (openSkyLighting > 0 && aoMode === "soft") {
              const adj =
                !isOpenSky &&
                (isOpenSkyCeil(cx, cz - 1) ||
                  isOpenSkyCeil(cx, cz + 1) ||
                  isOpenSkyCeil(cx - 1, cz) ||
                  isOpenSkyCeil(cx + 1, cz));
              const boost = isOpenSky
                ? openSkyLighting
                : adj
                  ? openSkyLighting * 0.5
                  : 0;
              if (boost > 0) {
                v[0] += (1 - v[0]) * boost;
                v[1] += (1 - v[1]) * boost;
                v[2] += (1 - v[2]) * boost;
                v[3] += (1 - v[3]) * boost;
              }
            }
            floorsAo.push(v[0], v[1], v[2], v[3]);
          }
        }

        // Ceiling — inverted: value < 128 raises ceiling, > 128 lowers it.
        // value === 0 = open sky: face omitted entirely.
        if (!isOpenSky) {
          ceils.push(
            makeFaceMatrix(
              wx,
              cvo + ceilingH,
              wz,
              HALF_PI,
              0,
              0,
              tileSize,
              tileSize,
            ),
          );
          ceilRects.push(getUvRect(ceilId));
          ceilRots.push(paintRotation(cellPaint(cx, cz), "ceil"));
          //ceilOffsets.push(cvo); not needed. push cvo thru with the mesh instead so raycasting works
          ceilCellMap.push({ cx, cz });
          if (aoEnabled) {
            const v = faceAO(isSolid, cx, cz, "ceil");
            ceilsAo.push(v[0], v[1], v[2], v[3]);
          }
        }

        // Walls — north/south/west/east with per-direction tile + rotation.
        if (isSolid(cx, cz - 1)) {
          // if a neighbor wall is lower, align with it so tiling works. otherwise prefer the current cell floor height
          const nfloorVal = floorOffData
            ? (floorOffData[idx - width] ?? 128)
            : 128;
          const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);

          const s = spec(wallTiles, "north", wallId);
          walls.push(
            makeFaceMatrix(
              wx,
              nfvo + wallMidY,
              cz * tileSize,
              0,
              0,
              0,
              tileSize,
              ceilingH,
            ),
          );
          wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
          wallRots.push(
            addRotation(
              s.rotation ?? 0,
              paintRotation(cellPaint(cx, cz - 1), "wall"),
            ),
          );
          wallNormals.push(0, 1); // north wall faces south (+Z)
          wallCellMap.push({ cx, cz: cz - 1 }); // solid cell to the north
          if (aoEnabled) {
            const v = faceAO(isSolid, cx, cz, "north");
            wallsAo.push(v[0], v[1], v[2], v[3]);
          }
        }
        if (isSolid(cx, cz + 1)) {
          const nfloorVal = floorOffData
            ? (floorOffData[idx + width] ?? 128)
            : 128;
          const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);

          const s = spec(wallTiles, "south", wallId);
          walls.push(
            makeFaceMatrix(
              wx,
              nfvo + wallMidY,
              (cz + 1) * tileSize,
              0,
              Math.PI,
              0,
              tileSize,
              ceilingH,
            ),
          );
          wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
          wallRots.push(
            addRotation(
              s.rotation ?? 0,
              paintRotation(cellPaint(cx, cz + 1), "wall"),
            ),
          );
          wallNormals.push(0, -1); // south wall faces north (-Z)
          wallCellMap.push({ cx, cz: cz + 1 }); // solid cell to the south
          if (aoEnabled) {
            const v = faceAO(isSolid, cx, cz, "south");
            wallsAo.push(v[0], v[1], v[2], v[3]);
          }
        }
        if (isSolid(cx - 1, cz)) {
          const nfloorVal = floorOffData ? (floorOffData[idx - 1] ?? 128) : 128;
          const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);

          const s = spec(wallTiles, "west", wallId);
          walls.push(
            makeFaceMatrix(
              cx * tileSize,
              nfvo + wallMidY,
              wz,
              0,
              HALF_PI,
              0,
              tileSize,
              ceilingH,
            ),
          );
          wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
          wallRots.push(
            addRotation(
              s.rotation ?? 0,
              paintRotation(cellPaint(cx - 1, cz), "wall"),
            ),
          );
          wallNormals.push(1, 0); // west wall faces east (+X)
          wallCellMap.push({ cx: cx - 1, cz }); // solid cell to the west
          if (aoEnabled) {
            const v = faceAO(isSolid, cx, cz, "west");
            wallsAo.push(v[0], v[1], v[2], v[3]);
          }
        }
        if (isSolid(cx + 1, cz)) {
          const nfloorVal = floorOffData ? (floorOffData[idx + 1] ?? 128) : 128;
          const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);

          const s = spec(wallTiles, "east", wallId);
          walls.push(
            makeFaceMatrix(
              (cx + 1) * tileSize,
              nfvo + wallMidY,
              wz,
              0,
              -HALF_PI,
              0,
              tileSize,
              ceilingH,
            ),
          );
          wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
          wallRots.push(
            addRotation(
              s.rotation ?? 0,
              paintRotation(cellPaint(cx + 1, cz), "wall"),
            ),
          );
          wallNormals.push(-1, 0); // east wall faces west (-X)
          wallCellMap.push({ cx: cx + 1, cz }); // solid cell to the east
          if (aoEnabled) {
            const v = faceAO(isSolid, cx, cz, "east");
            wallsAo.push(v[0], v[1], v[2], v[3]);
          }
        }

        // Voxel-style floor edge skirts: tiled panels covering the full step height.
        // Only emit when the open neighbour has a lower floor level.
        if (floorVal !== 0) {
          const currentFloorY = fvo;
          function addFloorSkirt(
            nfVal: number,
            mx: number,
            mz: number,
            ry: number,
            dir: "north" | "south" | "east" | "west",
          ) {
            const s = spec(floorSkirtTiles, dir, floorId);
            const neighborFloorY = (nfVal - 128) * offsetStep;
            const stepH = currentFloorY - neighborFloorY;
            const fullPanels = Math.floor(stepH / tileSize);
            const rem = stepH - fullPanels * tileSize;
            const isBlockingFloor = (nx: number, nz: number) =>
              isSolid(nx, nz) || (openFloorVal(nx, nz) ?? 128) > nfVal;
            // The panel is seen from the lower neighbour, as that cell's wall
            // facing back here; corner mode reads the corners from there.
            const ao = !aoEnabled
              ? null
              : aoMode === "corners"
                ? computeFloorSkirtCorners(isSolid, cx, cz, dir)
                : computeFaceAO(isSolid, cx, cz, dir);
            for (let i = 0; i < fullPanels; i++) {
              const midY = neighborFloorY + i * tileSize + tileSize / 2;
              floorEdges.push(
                makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, tileSize),
              );
              floorEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
              floorEdgeRots.push(s.rotation ?? 0);
              floorEdgeHeightScales.push(1.0);
              floorEdgeCellMap.push({ cx, cz });
              if (ao) floorEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
            }
            if (rem > 0.001) {
              const midY = neighborFloorY + fullPanels * tileSize + rem / 2;
              floorEdges.push(
                makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, rem),
              );
              floorEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
              floorEdgeRots.push(s.rotation ?? 0);
              floorEdgeHeightScales.push(rem / tileSize);
              floorEdgeCellMap.push({ cx, cz });
              if (ao) floorEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
            }
          }
          const nfN = openFloorVal(cx, cz - 1);
          if (nfN !== null && nfN < floorVal)
            addFloorSkirt(nfN, wx, cz * tileSize, Math.PI, "north");
          const nfS = openFloorVal(cx, cz + 1);
          if (nfS !== null && nfS < floorVal)
            addFloorSkirt(nfS, wx, (cz + 1) * tileSize, 0, "south");
          const nfW = openFloorVal(cx - 1, cz);
          if (nfW !== null && nfW < floorVal)
            addFloorSkirt(nfW, cx * tileSize, wz, -HALF_PI, "west");
          const nfE = openFloorVal(cx + 1, cz);
          if (nfE !== null && nfE < floorVal)
            addFloorSkirt(nfE, (cx + 1) * tileSize, wz, HALF_PI, "east");
        }

        // Wall-adjacent floor skirts: when floor is sunken below y=0 and the
        // neighbour is solid, fill the gap between y=0 and the sunken floor
        // using the wall tile repeated downward.
        // rewritten to handle sunken tiles with any height or adjacency
        if (floorVal !== 0) {
          function addWallFloorSkirt(
            mx: number,
            mz: number,
            ry: number,
            dir: "north" | "south" | "east" | "west",
            gapH: number,
            floor: number,
          ) {
            if (gapH <= 0.001) return;
            const s = spec(wallTiles, dir, wallId);
            const fullPanels = Math.floor(gapH / tileSize);
            const rem = gapH - fullPanels * tileSize;
            const ao = aoEnabled ? faceAO(isSolid, cx, cz, dir) : null;
            for (let i = 0; i < fullPanels; i++) {
              const midY = i * tileSize + tileSize / 2;
              floorWallSkirtEdges.push(makeFaceMatrix(mx,floor + tileSize + midY,mz,0,ry,0,tileSize,tileSize,),);
              floorWallSkirtRects.push(getUvRect(resolveTile(s.tile, resolver)),);
              floorWallSkirtRots.push(s.rotation ?? 0);
              floorWallSkirtHeightScales.push(1.0);
              floorWallSkirtUvOffsets.push(0);
              floorWallSkirtRowIndexes.push(i);
              floorWallSkirtCellMap.push({ cx, cz });
              if (ao) floorWallSkirtAo.push(ao[0], ao[1], ao[2], ao[3]);
            }
            if (rem > 0.001) {
              const midY = fullPanels * tileSize + rem / 2;
              floorWallSkirtEdges.push(makeFaceMatrix(mx,floor + tileSize + midY,mz,0,ry,0,tileSize,rem,),);
              floorWallSkirtRects.push(getUvRect(resolveTile(s.tile, resolver)),);
              floorWallSkirtRots.push(s.rotation ?? 0);
              const scale = rem / tileSize;
              floorWallSkirtHeightScales.push(scale); // was rem / tileSize);
              floorWallSkirtUvOffsets.push(0);	// 0 makes walls rise from the base, whereas 1.0 - scale makes them descend from ceiling
			  // we need this to be 0. i can't find a justification for 1-scale at the current time? surely 0 is correct for a rising
			  // secret passage wall too? we *do* need 1-scale for lowering secret passage walls tho..
              floorWallSkirtRowIndexes.push(fullPanels);
              floorWallSkirtCellMap.push({ cx, cz });
              if (ao) floorWallSkirtAo.push(ao[0], ao[1], ao[2], ao[3]);
            }
          }
          if (isSolid(cx, cz - 1)) {
            // either my ceiling, OR neighbor ceiling OR neighbor floor
            const nfloorVal = floorOffData
              ? (floorOffData[idx - width] ?? 128)
              : 128;
            const nceilVal = ceilOffData
              ? (ceilOffData[idx - width] ?? 128)
              : 128;
            const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
            const ncvo = isOpenSky
              ? nceilVal
                ? -(nceilVal - 128) * offsetStep
                : nfvo - tileSize
              : cvo;
            addWallFloorSkirt(wx, cz * tileSize, 0, "north", ncvo - nfvo, nfvo);
          }
          if (isSolid(cx, cz + 1)) {
            const nfloorVal = floorOffData
              ? (floorOffData[idx + width] ?? 128)
              : 128;
            const nceilVal = ceilOffData
              ? (ceilOffData[idx + width] ?? 128)
              : 128;
            const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
            const ncvo = isOpenSky
              ? nceilVal
                ? -(nceilVal - 128) * offsetStep
                : nfvo - tileSize
              : cvo;
            addWallFloorSkirt(
              wx,
              (cz + 1) * tileSize,
              Math.PI,
              "south",
              ncvo - nfvo,
              nfvo,
            );
          }
          if (isSolid(cx - 1, cz)) {
            const nfloorVal = floorOffData
              ? (floorOffData[idx - 1] ?? 128)
              : 128;
            const nceilVal = ceilOffData ? (ceilOffData[idx - 1] ?? 128) : 128;
            const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
            const ncvo = isOpenSky
              ? nceilVal
                ? -(nceilVal - 128) * offsetStep
                : nfvo - tileSize
              : cvo;
            addWallFloorSkirt(
              cx * tileSize,
              wz,
              HALF_PI,
              "west",
              ncvo - nfvo,
              nfvo,
            );
          }
          if (isSolid(cx + 1, cz)) {
            const nfloorVal = floorOffData
              ? (floorOffData[idx + 1] ?? 128)
              : 128;
            const nceilVal = ceilOffData ? (ceilOffData[idx + 1] ?? 128) : 128;
            const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
            const ncvo = isOpenSky
              ? nceilVal
                ? -(nceilVal - 128) * offsetStep
                : nfvo - tileSize
              : cvo;
            addWallFloorSkirt(
              (cx + 1) * tileSize,
              wz,
              -HALF_PI,
              "east",
              ncvo - nfvo,
              nfvo,
            );
          }
        }

        // Ceiling skirts and wall-adjacent gap fillers — skipped entirely for open-sky cells.
        if (!isOpenSky) {
          // Normal ceiling: voxel-style step panels toward lower-ceilinged neighbours.
          const yCurrent = ceilingH - (ceilVal - 128) * offsetStep;
          function addCeilSkirt(
            ncVal: number,
            mx: number,
            mz: number,
            ry: number,
            dir: "north" | "south" | "east" | "west",
          ) {
            const s = spec(ceilSkirtTiles, dir, ceilId);
            const h = (ncVal - ceilVal) * offsetStep;
            const fullPanels = Math.floor(h / tileSize);
            const rem = h - fullPanels * tileSize;
            const isBlockingCeil = (nx: number, nz: number) =>
              isSolid(nx, nz) || (openCeilVal(nx, nz) ?? 128) < ncVal;
			// we used to use computeSkirtFaceAO here, apparently because the texture was flipped.
			// but why was it flipped in the first place?! that was wrong. so now we use computeFaceAO and it works.
			// there's a possibility not using openCeilVal is bad somehow, but i can't find any evidence to support that
            const ao = aoEnabled? faceAO(isSolid, cx, cz, dir): null;	//computeSkirtFaceAO(isBlockingCeil, cx, cz, dir);

			// for unknown reasons, textures here are flipped. i couldn't find what caused this, so
			// i've "fixed" it by using -tileSize to flip again. we should track down the real bug tho..
            for (let i = 0; i < fullPanels; i++) {
              const midY = yCurrent - i * tileSize - tileSize / 2;
              ceilEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, -tileSize, tileSize),);
              ceilEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
              ceilEdgeRots.push(s.rotation ?? 0);
              ceilEdgeHeightScales.push(1.0);
              ceilEdgeCellMap.push({ cx, cz });
              if (ao) ceilEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
            }
            if (rem > 0.001) {
              const midY = yCurrent - fullPanels * tileSize - rem / 2;
              ceilEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, -tileSize, rem),);
              ceilEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
              ceilEdgeRots.push(s.rotation ?? 0);
              ceilEdgeHeightScales.push(rem / tileSize);
              ceilEdgeCellMap.push({ cx, cz });
              if (ao) ceilEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
            }
          }
          const ncN = openCeilVal(cx, cz - 1);
          if (ncN !== null && ncN !== 0 && ncN > ceilVal)
            addCeilSkirt(ncN, wx, cz * tileSize, Math.PI, "north");
          const ncS = openCeilVal(cx, cz + 1);
          if (ncS !== null && ncS !== 0 && ncS > ceilVal)
            addCeilSkirt(ncS, wx, (cz + 1) * tileSize, 0, "south");
          const ncW = openCeilVal(cx - 1, cz);
          if (ncW !== null && ncW !== 0 && ncW > ceilVal)
            addCeilSkirt(ncW, cx * tileSize, wz, -HALF_PI, "west");
          const ncE = openCeilVal(cx + 1, cz);
          if (ncE !== null && ncE !== 0 && ncE > ceilVal)
            addCeilSkirt(ncE, (cx + 1) * tileSize, wz, HALF_PI, "east");

          /* don't think we need this now, but kept it just in case there's a case i overlooked
					// Wall-adjacent ceiling skirts: fill the gap between the wall top and a
					// raised ceiling using the wall tile repeated upward.
					if (ceilVal < 128) {
						const gapH = (128 - ceilVal) * offsetStep;
						function addWallCeilSkirt(
							mx: number,
							mz: number,
							ry: number,
							dir: "north" | "south" | "east" | "west",
						) {
							const s = spec(wallTiles, dir, wallId);
							const fullPanels = Math.floor(gapH / tileSize);
							const rem = gapH - fullPanels * tileSize;
							const ao = aoEnabled ? faceAO(isSolid, cx, cz, dir) : null;
							for (let i = 0; i < fullPanels; i++) {
								const midY = ceilingH + i * tileSize + tileSize / 2;
								ceilWallSkirtEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, tileSize));
								ceilWallSkirtRects.push(getUvRect(resolveTile(s.tile, resolver)));
								ceilWallSkirtRots.push(s.rotation ?? 0);
								ceilWallSkirtHeightScales.push(1.0);
								ceilWallSkirtRowIndexes.push(i);
								ceilWallSkirtCellMap.push({ cx, cz });
								if (ao) ceilWallSkirtAo.push(ao[0], ao[1], ao[2], ao[3]);
							}
							if (rem > 0.001) {
								const midY = ceilingH + fullPanels * tileSize + rem / 2;
								ceilWallSkirtEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, rem));
								ceilWallSkirtRects.push(getUvRect(resolveTile(s.tile, resolver)));
								ceilWallSkirtRots.push(s.rotation ?? 0);
								ceilWallSkirtHeightScales.push(rem / tileSize);
								ceilWallSkirtRowIndexes.push(fullPanels);
								ceilWallSkirtCellMap.push({ cx, cz });
								if (ao) ceilWallSkirtAo.push(ao[0], ao[1], ao[2], ao[3]);
							}
						}
						if (isSolid(cx, cz - 1)) addWallCeilSkirt(wx, cz * tileSize, 0, "north");
						if (isSolid(cx, cz + 1)) addWallCeilSkirt(wx, (cz + 1) * tileSize, Math.PI, "south");
						if (isSolid(cx - 1, cz)) addWallCeilSkirt(cx * tileSize, wz, HALF_PI, "west");
						if (isSolid(cx + 1, cz)) addWallCeilSkirt((cx + 1) * tileSize, wz, -HALF_PI, "east");
					}*/
        }

        // Sky panels: open-sky cells emit toward non-sky neighbours; non-sky cells emit toward open-sky neighbours.
        const skyCount = skyPanelCountData ? (skyPanelCountData[idx] ?? 0) : 0;
        if (skyCount > 0) {
          function emitSkyPanels(
            mx: number,
            mz: number,
            ry: number,
            offs: number,
          ) {
            for (let i = 0; i < skyCount; i++) {
              skyPanelEdges.push(makeFaceMatrix(mx,offs + tileSize + i * tileSize + tileSize / 2,
                  mz,0,ry + Math.PI,0,tileSize,tileSize,),);
              skyPanelRects.push(getUvRect(wallId));
              skyPanelRots.push(0);
              skyPanelHeightScales.push(1.0);
              skyPanelRowIndexes.push(i);
              skyPanelCellMap.push({ cx, cz });
            }
          }
          if (isOpenSky) {
            // handles skylight to interior
            if (!isOpenSkyCeil(cx, cz - 1)) {
              const nfloorVal = floorOffData
                ? (floorOffData[idx - width] ?? 128)
                : 128;
              const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
              emitSkyPanels(wx, cz * tileSize, Math.PI, nfvo);
            }
            if (!isOpenSkyCeil(cx, cz + 1)) {
              const nfloorVal = floorOffData
                ? (floorOffData[idx + width] ?? 128)
                : 128;
              const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
              emitSkyPanels(wx, (cz + 1) * tileSize, 0, nfvo);
            }
            if (!isOpenSkyCeil(cx - 1, cz)) {
              const nfloorVal = floorOffData
                ? (floorOffData[idx - 1] ?? 128)
                : 128;
              const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
              emitSkyPanels(cx * tileSize, wz, -HALF_PI, nfvo);
            }
            if (!isOpenSkyCeil(cx + 1, cz)) {
              const nfloorVal = floorOffData
                ? (floorOffData[idx + 1] ?? 128)
                : 128;
              const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
              emitSkyPanels((cx + 1) * tileSize, wz, HALF_PI, nfvo);
            }
          } else {
            // handles interior to skylight
            if (isOpenSkyCeil(cx, cz - 1))
              emitSkyPanels(wx, cz * tileSize, 0, cvo);
            if (isOpenSkyCeil(cx, cz + 1))
              emitSkyPanels(wx, (cz + 1) * tileSize, Math.PI, cvo);
            if (isOpenSkyCeil(cx - 1, cz))
              emitSkyPanels(cx * tileSize, wz, +HALF_PI, cvo);
            if (isOpenSkyCeil(cx + 1, cz))
              emitSkyPanels((cx + 1) * tileSize, wz, -HALF_PI, cvo);
          }
        }

        // haven't tested or debugged this one yet. the vertical offset is almost certainly wrong.
        // Ceiling panels — stacked below ceilingH on wall faces of cells with ceilingPanelCount > 0.
        const ceilPanelCount = ceilingPanelCountData
          ? (ceilingPanelCountData[idx] ?? 0)
          : 0;
        if (ceilPanelCount > 0) {
          function emitCeilPanels(mx: number, mz: number, ry: number) {
            for (let i = 0; i < ceilPanelCount; i++) {
              ceilPanelEdges.push(
                makeFaceMatrix(
                  mx,
                  ceilingH - i * tileSize - tileSize / 2,
                  mz,
                  0,
                  ry,
                  0,
                  tileSize,
                  tileSize,
                ),
              );
              ceilPanelRects.push(getUvRect(wallId));
              ceilPanelRots.push(0);
              ceilPanelHeightScales.push(1.0);
              ceilPanelRowIndexes.push(i);
              ceilingPanelCellMap.push({ cx, cz });
            }
          }
          if (isSolid(cx, cz - 1)) emitCeilPanels(wx, cz * tileSize, 0);
          if (isSolid(cx, cz + 1))
            emitCeilPanels(wx, (cz + 1) * tileSize, Math.PI);
          if (isSolid(cx - 1, cz)) emitCeilPanels(cx * tileSize, wz, HALF_PI);
          if (isSolid(cx + 1, cz))
            emitCeilPanels((cx + 1) * tileSize, wz, -HALF_PI);
        }
      }
    }

    meshToCellMap.clear();

    // Helper: extract parallel Float32Arrays of cell coords from a CellRef[].
    function cellArrays(map: CellRef[]): [Float32Array, Float32Array] {
      const xs = new Float32Array(map.length);
      const zs = new Float32Array(map.length);
      map.forEach((c, i) => {
        xs[i] = c.cx;
        zs[i] = c.cz;
      });
      return [xs, zs];
    }

    const [floorCX, floorCZ] = cellArrays(floorCellMap);
    const [ceilCX, ceilCZ] = cellArrays(ceilCellMap);
    const [wallCX, wallCZ] = cellArrays(wallCellMap);
    const [fEdgeCX, fEdgeCZ] = cellArrays(floorEdgeCellMap);
    const [cEdgeCX, cEdgeCZ] = cellArrays(ceilEdgeCellMap);

    floorMesh = buildInstancedMesh(
      floors,
      floorRects,
      floorMat,
      !!packedAtlas,
      undefined /*new Float32Array(floorOffsets)*/,
      floorRots,
      undefined,
      floorCX,
      floorCZ,
      aoEnabled && floorsAo.length ? new Float32Array(floorsAo) : undefined,
    );
    scene.add(floorMesh);
    meshToCellMap.set(floorMesh, floorCellMap);

    ceilMesh = buildInstancedMesh(
      ceils,
      ceilRects,
      ceilMat,
      !!packedAtlas,
      undefined /*new Float32Array(ceilOffsets)*/,
      ceilRots,
      undefined,
      ceilCX,
      ceilCZ,
      aoEnabled && ceilsAo.length ? new Float32Array(ceilsAo) : undefined,
    );
    scene.add(ceilMesh);
    meshToCellMap.set(ceilMesh, ceilCellMap);

    wallMesh = buildInstancedMesh(
      walls,
      wallRects,
      wallMat,
      !!packedAtlas,
      undefined,
      wallRots,
      undefined,
      wallCX,
      wallCZ,
      aoEnabled && wallsAo.length ? new Float32Array(wallsAo) : undefined,
      new Float32Array(wallNormals),
    );
    scene.add(wallMesh);
    meshToCellMap.set(wallMesh, wallCellMap);

    floorEdgeMesh = buildInstancedMesh(
      floorEdges,
      floorEdgeRects,
      floorEdgeMat,
      !!packedAtlas,
      undefined,
      floorEdgeRots,
      floorEdgeHeightScales,
      fEdgeCX,
      fEdgeCZ,
      aoEnabled && floorEdgesAo.length
        ? new Float32Array(floorEdgesAo)
        : undefined,
    );
    scene.add(floorEdgeMesh);
    meshToCellMap.set(floorEdgeMesh, floorEdgeCellMap);

    ceilEdgeMesh = buildInstancedMesh(
      ceilEdges,
      ceilEdgeRects,
      ceilEdgeMat,
      !!packedAtlas,
      undefined,
      ceilEdgeRots,
      ceilEdgeHeightScales,
      cEdgeCX,
      cEdgeCZ,
      aoEnabled && ceilEdgesAo.length
        ? new Float32Array(ceilEdgesAo)
        : undefined,
    );
    scene.add(ceilEdgeMesh);
    meshToCellMap.set(ceilEdgeMesh, ceilEdgeCellMap);

    if (floorWallSkirtEdges.length > 0) {
      const [fwsCX, fwsCZ] = cellArrays(floorWallSkirtCellMap);
      floorWallSkirtMesh = buildInstancedMesh(
        floorWallSkirtEdges,
        floorWallSkirtRects,
        floorWallSkirtMat,
        !!packedAtlas,
        undefined,
        floorWallSkirtRots,
        floorWallSkirtHeightScales,
        fwsCX,
        fwsCZ,
        aoEnabled && floorWallSkirtAo.length
          ? new Float32Array(floorWallSkirtAo)
          : undefined,
        undefined,
        floorWallSkirtRowIndexes,
        floorWallSkirtUvOffsets,
      );
      scene.add(floorWallSkirtMesh);
      meshToCellMap.set(floorWallSkirtMesh, floorWallSkirtCellMap);
    }
    if (ceilWallSkirtEdges.length > 0) {
      const [cwsCX, cwsCZ] = cellArrays(ceilWallSkirtCellMap);
      ceilWallSkirtMesh = buildInstancedMesh(
        ceilWallSkirtEdges,
        ceilWallSkirtRects,
        ceilWallSkirtMat,
        !!packedAtlas,
        undefined,
        ceilWallSkirtRots,
        ceilWallSkirtHeightScales,
        cwsCX,
        cwsCZ,
        aoEnabled && ceilWallSkirtAo.length
          ? new Float32Array(ceilWallSkirtAo)
          : undefined,
        undefined,
        ceilWallSkirtRowIndexes,
      );
      scene.add(ceilWallSkirtMesh);
      meshToCellMap.set(ceilWallSkirtMesh, ceilWallSkirtCellMap);
    }
    if (skyPanelEdges.length > 0) {
      const [spCX, spCZ] = cellArrays(skyPanelCellMap);
      skyPanelMesh = buildInstancedMesh(
        skyPanelEdges,
        skyPanelRects,
        skyPanelMat,
        !!packedAtlas,
        undefined,
        skyPanelRots,
        skyPanelHeightScales,
        spCX,
        spCZ,
        undefined,
        undefined,
        skyPanelRowIndexes,
      );
      scene.add(skyPanelMesh);
      meshToCellMap.set(skyPanelMesh, skyPanelCellMap);
    }
    if (ceilPanelEdges.length > 0) {
      const [cpCX, cpCZ] = cellArrays(ceilingPanelCellMap);
      ceilingPanelMesh = buildInstancedMesh(
        ceilPanelEdges,
        ceilPanelRects,
        ceilingPanelMat,
        !!packedAtlas,
        undefined,
        ceilPanelRots,
        ceilPanelHeightScales,
        cpCX,
        cpCZ,
        undefined,
        undefined,
        ceilPanelRowIndexes,
      );
      scene.add(ceilingPanelMesh);
      meshToCellMap.set(ceilingPanelMesh, ceilingPanelCellMap);
    }

    // Top caps (seen from above): one quad facing up per cell with `top`
    // paint (or every cell when topTile is set), at the heights from
    // cellCaps.ts. The base texture is the cell's first `top` tile, else
    // topTile; the overlay texture carries the whole `top` stack over it.
    // No AO. aCellFace.xy is the cap's own cell (overlay lookup); for a solid
    // cap the normal slot points at the open neighbour whose ceiling set its
    // height, so 'paletteBands' lights it from that cell like a wall face
    // seen from there (the wall level; a solid cell's own light level is
    // usually dark). Shaded lighting ignores the normal on fixed-brightness
    // surfaces: caps there are lit by scene lights by distance, like ceilings.
    const hasTop = (x: number, z: number) =>
      topId !== null || !!cellPaint(x, z)?.top?.length;
    const ownTopHeight = (x: number, z: number) => cellPaint(x, z)?.topHeight;
    const caps = capCells(
      width,
      height,
      solid,
      ceilOffData,
      hasTop,
      ceilingH,
      offsetStep,
      ownTopHeight,
    );
    function buildCapMesh(
      list: typeof caps.solid,
      cellMap: CellRef[],
      visible: boolean,
    ): THREE.InstancedMesh | null {
      if (list.length === 0) return null;
      const mats: THREE.Matrix4[] = [];
      const rects: UvRect[] = [];
      const rots: number[] = [];
      const cxs = new Float32Array(list.length);
      const czs = new Float32Array(list.length);
      const normals = new Float32Array(list.length * 2);
      list.forEach((c, i) => {
        const p = cellPaint(c.cx, c.cz);
        const base = p?.top?.[0];
        const id = base !== undefined && resolver ? resolver(base) : (topId ?? 0);
        mats.push(
          makeFaceMatrix(
            (c.cx + 0.5) * tileSize,
            c.y,
            (c.cz + 0.5) * tileSize,
            -HALF_PI,
            0,
            0,
            tileSize,
            tileSize,
          ),
        );
        rects.push(getUvRect(id));
        rots.push(paintRotation(p, "top"));
        cxs[i] = c.cx;
        czs[i] = c.cz;
        normals[i * 2] = c.lightDx;
        normals[i * 2 + 1] = c.lightDz;
        cellMap.push({ cx: c.cx, cz: c.cz });
      });
      const mesh = buildInstancedMesh(
        mats,
        rects,
        topMat,
        !!packedAtlas,
        undefined,
        rots,
        undefined,
        cxs,
        czs,
        undefined,
        normals,
      );
      mesh.visible = visible;
      scene.add(mesh);
      meshToCellMap.set(mesh, cellMap);
      return mesh;
    }
    capSolidMesh = buildCapMesh(caps.solid, capSolidCellMap, topVis.solid);
    capOpenMesh = buildCapMesh(caps.open, capOpenCellMap, topVis.open);

    // The sides between caps of different heights: panels of the higher cell's
    // wall texture, stacked up from the lower top like a wall's floor skirts.
    // Cap heights are needed for every cell here, also those that draw no cap.
    const allCaps = capCells(
      width,
      height,
      solid,
      ceilOffData,
      () => true,
      ceilingH,
      offsetStep,
      ownTopHeight,
    );
    const capYs = new Map<number, number>();
    for (const c of [...allCaps.solid, ...allCaps.open])
      capYs.set(c.cz * width + c.cx, c.y);
    // Where the faces already drawn on a wall beside this open cell end: the
    // wall itself (which can stand above a lowered ceiling), its fill up to a
    // raised ceiling, or the panels around open sky.
    const wallTopY = (x: number, z: number): number => {
      const i = z * width + x;
      const low = Math.min(0, ((floorOffData?.[i] ?? 128) - 128) * offsetStep);
      const ceil = ceilOffData?.[i] ?? 128;
      if (ceil !== 0)
        return Math.max(low + ceilingH, ceilingTopY(ceil, ceilingH, offsetStep));
      const sky = skyPanelCountData?.[i] ?? 0;
      return Math.max(ceilingH, sky > 0 ? low + tileSize * (1 + sky) : 0);
    };
    const sides = capSides(
      width,
      height,
      solid,
      (x, z) => capYs.get(z * width + x) ?? null,
      wallTopY,
      (x, z) =>
        hasTop(x, z) ||
        (isSolid(x, z) &&
          (options.allTopSides === true || ownTopHeight(x, z) != null)),
      ceilingH,
    );
    function buildCapSideMesh(
      list: CapSide[],
      cellMap: CellRef[],
      visible: boolean,
    ): THREE.InstancedMesh | null {
      if (list.length === 0) return null;
      const mats: THREE.Matrix4[] = [];
      const rects: UvRect[] = [];
      const rots: number[] = [];
      const scales: number[] = [];
      const normals: number[] = [];
      for (const s of list) {
        // Seen from the lower cell, a side facing north is that cell's south wall.
        const face = spec(
          wallTiles,
          s.dz < 0 ? "south" : s.dz > 0 ? "north" : s.dx < 0 ? "east" : "west",
          wallId,
        );
        const rect = getUvRect(resolveTile(face.tile, resolver));
        const mx = (s.cx + 0.5 + s.dx / 2) * tileSize;
        const mz = (s.cz + 0.5 + s.dz / 2) * tileSize;
        const ry = Math.atan2(s.dx, s.dz);
        for (let y = s.y0; s.y1 - y > 0.001; y += tileSize) {
          const h = Math.min(tileSize, s.y1 - y);
          mats.push(makeFaceMatrix(mx, y + h / 2, mz, 0, ry, 0, tileSize, h));
          rects.push(rect);
          rots.push(face.rotation ?? 0);
          scales.push(h / tileSize);
          normals.push(s.dx, s.dz);
          cellMap.push({ cx: s.cx, cz: s.cz });
        }
      }
      const [cxs, czs] = cellArrays(cellMap);
      const mesh = buildInstancedMesh(
        mats,
        rects,
        wallMat,
        !!packedAtlas,
        undefined,
        rots,
        scales,
        cxs,
        czs,
        undefined,
        new Float32Array(normals),
      );
      mesh.visible = visible;
      scene.add(mesh);
      meshToCellMap.set(mesh, cellMap);
      return mesh;
    }
    capSolidSideMesh = buildCapSideMesh(
      sides.solid,
      capSolidSideCellMap,
      topVis.solid,
    );
    capOpenSideMesh = buildCapSideMesh(
      sides.open,
      capOpenSideCellMap,
      topVis.open,
    );

    // Build / sync the surface-painter overlay texture now that the dungeon is ready.
    rebuildOverlayTexture(width, height);
    syncOverlayUniforms(width, height);
    syncSkirtLookupUniforms();
    syncBaseOverrideUniforms();

    // Apply any layers registered before the dungeon was generated.
    for (const entry of layerEntries) {
      if (!entry.holder.mesh) {
        entry.holder.mesh = buildLayerMesh(entry.spec);
        if (entry.holder.mesh) scene.add(entry.holder.mesh);
      }
    }
  }

  // ── Entity rendering ──────────────────────────────────────────────────────
  const appearances = options.entityAppearances ?? {};
  const entityGeoCache = new Map<string, THREE.BoxGeometry>();
  const entityMatCache = new Map<string, THREE.MeshStandardMaterial>();

  function resolveAppearanceKey(e: EntityBase): string {
    const type = (e as Record<string, unknown>).type as string | undefined;
    if (type && appearances[type]) return type;
    if (appearances[e.kind]) return e.kind;
    return "__default__";
  }

  function getEntityGeo(key: string): THREE.BoxGeometry {
    if (!entityGeoCache.has(key)) {
      const spec = appearances[key] ?? {};
      const wf = spec.widthFactor ?? 0.35;
      const hf = spec.heightFactor ?? 0.55;
      const df = spec.depthFactor ?? wf;
      entityGeoCache.set(
        key,
        new THREE.BoxGeometry(tileSize * wf, ceilingH * hf, tileSize * df),
      );
    }
    return entityGeoCache.get(key)!;
  }

  function getEntityMat(key: string): THREE.MeshStandardMaterial {
    if (!entityMatCache.has(key)) {
      const spec = appearances[key] ?? {};
      entityMatCache.set(
        key,
        new THREE.MeshStandardMaterial({ color: spec.color ?? 0xcc2222 }),
      );
    }
    return entityMatCache.get(key)!;
  }

  const entityMeshMap = new Map<string, THREE.Mesh>();
  const billboardMap = new Map<string, BillboardHandle>();
  const objectBillboardMap = new Map<string, BillboardHandle>();
  const doorMap = new Map<string, DoorHandle>();
  const entityMoveAnimMap = new Map<string, EntityMoveAnimState>();
  const objectMoveAnimMap = new Map<string, EntityMoveAnimState>();
  let currentObjects: ObjectPlacement[] = [];

  // Stable render key for an object placement — `id` when present (survives
  // an x/z change so a moved object keeps its billboard/tween instead of
  // being torn down and recreated), else the legacy type+position key.
  function objectKey(obj: ObjectPlacement): string {
    return obj.id ?? `${obj.type}_${obj.x}_${obj.z}`;
  }

  function makeIsSolid(): (x: number, z: number) => boolean {
    const outputs = game.dungeon.outputs;
    const solidData = outputs?.textures.solid.image.data as Uint8Array | undefined;
    const width = outputs?.width ?? 0;
    const height = outputs?.height ?? 0;
    return (x, z) => {
      if (x < 0 || z < 0 || x >= width || z >= height) return true;
      return solidData ? (solidData[z * width + x] ?? 0) > 0 : false;
    };
  }

  function syncDoors(doors: DoorRecord[]) {
    const activeIds = new Set(doors.map((d) => d.id));
    for (const [id, handle] of doorMap) {
      if (!activeIds.has(id)) {
        handle.dispose();
        doorMap.delete(id);
      }
    }
    if (!packedAtlas) return;
    const isSolidForDoors = makeIsSolid();
    for (const door of doors) {
      if (doorMap.has(door.id)) continue;
      doorMap.set(
        door.id,
        createDoorMesh(door, {
          scene,
          tileSize,
		  doorHeight: ceilingH,
          floor: getFloorOffset(door.x, door.z),
          packedAtlas,
          resolver,
          isSolid: isSolidForDoors,
          faceAO,
          createFrameMaterial: () => makeAtlasMaterial(-1.0),
          // The pane is one two-sided plane: light it from the side it's seen from.
          createPaneMaterial: () => makeAtlasMaterialDoubleSide(-1.0, true),
        }),
      );
    }
  }

  function syncObjects(objects: ObjectPlacement[]) {
    const activeKeys = new Set(
      objects.filter((o) => o.spriteMap).map(objectKey),
    );
    for (const [id, handle] of objectBillboardMap) {
      if (!activeKeys.has(id)) {
        handle.dispose();
        objectBillboardMap.delete(id);
        objectMoveAnimMap.delete(id);
      }
    }
    for (const obj of objects) {
      if (!obj.spriteMap) continue;
      const key = objectKey(obj);
      if (!objectBillboardMap.has(key) && packedAtlas) {
        const fakeEntity: EntityBase & { spriteMap: SpriteMap } = {
          id: key,
          kind: "decoration",
          spriteName: obj.type,
          faction: "none",
          x: obj.x,
          z: obj.z,
          speed: 0,
          alive: true,
          blocksMove: false,
          tick: 0,
          spriteMap: obj.spriteMap,
          type: obj.type,
        };
        objectBillboardMap.set(
          key,
          createBillboard(
            tileSize,
            fakeEntity,
            packedAtlas,
            scene,
            resolver,
            64,
            { color: fogColor, near: fogNear, far: fogFar },
            billboardPalette,
          ),
        );
      }
    }
  }

  function syncEntities(entities: EntityBase[]) {
    const aliveIds = new Set(entities.filter((e) => e.alive).map((e) => e.id));

    for (const [id, mesh] of entityMeshMap) {
      if (!aliveIds.has(id)) {
        scene.remove(mesh);
        entityMeshMap.delete(id);
      }
    }
    for (const [id, handle] of billboardMap) {
      if (!aliveIds.has(id)) {
        handle.dispose();
        billboardMap.delete(id);
      }
    }

    for (const e of entities) {
      if (!e.alive) continue;

      if (e.spriteMap) {
        // Billboard path
        if (!billboardMap.has(e.id) && packedAtlas) {
          const handle = createBillboard(
            tileSize,
            e as EntityBase & { spriteMap: SpriteMap },
            packedAtlas,
            scene,
            resolver,
            64,
            { color: fogColor, near: fogNear, far: fogFar },
            billboardPalette,
          );
          billboardMap.set(e.id, handle);
        }
        // update() is called in the RAF loop using the current camera yaw
      } else {
        // Box geometry path (faster version)
        const key = resolveAppearanceKey(e);
        let mesh = entityMeshMap.get(e.id);
        if (!mesh) {
          mesh = new THREE.Mesh(getEntityGeo(key), getEntityMat(key));
          entityMeshMap.set(e.id, mesh);
          scene.add(mesh);
        }
        const hf = (appearances[key] ?? {}).heightFactor ?? 0.55;
        mesh.position.set(
          (e.x + 0.5) * tileSize,
          (ceilingH * hf) / 2,
          (e.z + 0.5) * tileSize,
        );
      }
    }
  }

  // Kept so the RAF loop can call billboard updates with current camera yaw.
  let currentEntities: EntityBase[] = [];

  // ── Camera lerp state ─────────────────────────────────────────────────────
  let tgtX = 0,
    tgtZ = 0,
    tgtYaw = 0;
  let tgtY = tileSize * eyeHeightFactor;
  let curX = 0,
    curZ = 0,
    curYaw = 0;
  let curY = tileSize * eyeHeightFactor;
  let initialized = false;

  // ── Linear camera tween state (cameraMotion === 'linear', firstPerson) ──
  // Position (x/y/z) and yaw run on independent timers so a turn does not
  // restart a move in progress. onTurn only flags a restart; tick() stamps the
  // start time from the rAF clock so the timebase is always consistent.
  let posPending = false,
    posActive = false,
    posStart = 0,
    posDur = 1;
  let startX = 0,
    startY = 0,
    startZ = 0;
  let yawPending = false,
    yawActive = false,
    yawStart = 0,
    yawDur = 1;
  let startYaw = 0,
    yawDelta = 0;
  const resetCameraTween = () => {
    posPending = posActive = yawPending = yawActive = false;
  };

  // ── Camera mode state ────────────────────────────────────────────────────
  let cameraMode: CameraMode = options.cameraMode ?? "firstPerson";
  let cameraOffset: CameraOffset = options.cameraOffset ?? {
    x: 0,
    y: tileSize,
    z: tileSize * 1.5,
  };
  let topDownHeight = options.topDownHeight ?? tileSize * 6;
  let cameraPitch = options.cameraPitch ?? -0.1;
  const finiteOr0 = (n: unknown): number =>
    typeof n === "number" && Number.isFinite(n) ? n : 0;
  let firstPersonOffset = {
    x: finiteOr0(options.firstPersonOffset?.x),
    y: finiteOr0(options.firstPersonOffset?.y),
    z: finiteOr0(options.firstPersonOffset?.z),
  };
  // null = auto-follow game.player.x/z (see effectiveTargetCell/followPlayer)
  let cameraTargetOverride: CameraTarget | null = options.cameraTarget ?? null;

  function effectiveTargetCell(): CameraTarget {
    return cameraTargetOverride ?? { x: game.player.x, z: game.player.z };
  }

  // ── Animation-idle tracking ──────────────────────────────────────────────
  // `cameraMoving` turns the otherwise-asymptotic camera lerp into a bounded
  // "close enough, call it arrived" state so `isAnimating()`/`onIdle()` have
  // something concrete to report, matching how entity/object tweens already
  // have a hard end time (`moveAnimMs`).
  let cameraMoving = false;
  let wasAnimating = false;
  const idleCallbacks = new Set<() => void>();

  const onTurn = () => {
    buildDungeon();
    recomputeLightLevels();
    const prevTgtX = tgtX,
      prevTgtZ = tgtZ,
      prevTgtY = tgtY,
      prevTgtYaw = tgtYaw;
    tgtX = (game.player.x + 0.5) * tileSize;
    tgtZ = (game.player.z + 0.5) * tileSize;
    tgtYaw = game.player.facing;

    // i can't think of a reason not to snap to floor, it's just added complexity
    // modded this code to snap everything to floor, with the caveat that we'll need to
    // handle spider webs on the ceiling at some point in the future.
    tgtY =
      tileSize * eyeHeightFactor + getFloorOffset(game.player.x, game.player.z);

    // The realtime clock fires 'turn' every tick even when nothing changed;
    // only restart a tween channel when its target actually moved.
    if (initialized && cameraMotion === "linear" && cameraMode === "firstPerson") {
      if (tgtX !== prevTgtX || tgtZ !== prevTgtZ || tgtY !== prevTgtY) posPending = true;
      if (tgtYaw !== prevTgtYaw) yawPending = true;
    }

    if (!initialized) {
      curX = tgtX;
      curZ = tgtZ;
      curYaw = tgtYaw;
      curY = tgtY;
      initialized = true;
    }
  };

  game.events.on("turn", onTurn);

  // Glide an entity's rendered x/z toward its new grid position instead of
  // snapping, driven by the 'move' animation event (fires before the entity's
  // raw x/z are mutated). Mirrors doorRenderer.ts's interrupt-safe tween.
  const onEntityMove = (event: AnimationEventMap["move"]) => {
    if (moveAnimMs <= 0) return;
    const now = performance.now();
    const existing = entityMoveAnimMap.get(event.entity.id);
    const from = existing
      ? computeEntityMovePosition(existing, now, moveAnimMs, moveAnimEasing)
      : event.from;
    entityMoveAnimMap.set(event.entity.id, {
      fromX: from.x,
      fromZ: from.z,
      toX: event.to.x,
      toZ: event.to.z,
      startTime: now,
    });
  };
  game.animations.on("move", onEntityMove);

  // Same idea as onEntityMove, but for stationary object placements (pushed
  // furniture, force effects) moved via `game.dungeon.moveObject()`. This is
  // a plain game.events entry, not a turn-animation event, since object
  // moves aren't tied to the turn-commit lifecycle.
  const onObjectMove = (event: GameEventMap["object-move"]) => {
    if (moveAnimMs <= 0) return;
    const key = objectKey(event.object);
    const now = performance.now();
    const existing = objectMoveAnimMap.get(key);
    const from = existing
      ? computeEntityMovePosition(existing, now, moveAnimMs, moveAnimEasing)
      : event.from;
    objectMoveAnimMap.set(key, {
      fromX: from.x,
      fromZ: from.z,
      toX: event.to.x,
      toZ: event.to.z,
      startTime: now,
    });
  };
  game.events.on("object-move", onObjectMove);

  // ── RAF loop ──────────────────────────────────────────────────────────────
  let rafId = 0;
  let lastT = 0;
  const scratchCamDir = new THREE.Vector3();
  const scratchBufSize = new THREE.Vector2();

  // ── Particles ──────────────────────────────────────────────────────────────
  // Palette-safe square points (see particles.ts), stepped every frame.
  const particleLayer = createParticleLayer({
    scene,
    tileSize,
    ceilingHeight: ceilingH,
    floorAt: (x, z) => getFloorOffset(x, z),
    fogColor,
    fogNear,
    fogFar,
  });

  // In palette mode a sprite in a lit cell (e.g. near a distant light source)
  // stays visible even beyond fogFar.
  function paletteLit(x: number, z: number): boolean {
    const lvl = paletteLevelAt(x, z);
    return lvl !== null && lvl < paletteCfg.bands.length;
  }

  function tick(t: number) {
    rafId = requestAnimationFrame(tick);
    const dt = Math.min((t - lastT) / 1000, 0.1);
    lastT = t;

    if (initialized) {
      // thirdPerson/topDown track the effective target cell every frame
      // (rather than only on the 'turn' event like onTurn does for
      // firstPerson), so auto-follow keeps up smoothly between turns and
      // an explicit setCameraTarget() takes effect immediately.
      if (cameraMode === "thirdPerson" || cameraMode === "topDown") {
        const t = effectiveTargetCell();
        tgtX = (t.x + 0.5) * tileSize;
        tgtZ = (t.z + 0.5) * tileSize;
        tgtY = tileSize * eyeHeightFactor + getFloorOffset(t.x, t.z);
      }

      if (cameraMotion === "linear" && cameraMode === "firstPerson") {
        if (posPending) {
          posPending = false;
          startX = curX;
          startY = curY;
          startZ = curZ;
          posStart = t;
          // Constant speed: scale duration by horizontal distance (in tiles),
          // so a retarget mid-move (held key) neither crawls nor rushes.
          const distTiles = Math.hypot(tgtX - curX, tgtZ - curZ) / tileSize;
          posDur =
            distTiles > 0
              ? cameraMoveMs * Math.min(3, Math.max(0.1, distTiles))
              : cameraMoveMs;
          posActive = true;
        }
        if (yawPending) {
          yawPending = false;
          startYaw = curYaw;
          // Shortest signed delta, computed once (no per-frame flips at 180).
          let d = tgtYaw - curYaw;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          yawDelta = d;
          yawStart = t;
          yawDur =
            cameraTurnMs * Math.min(2, Math.max(0.1, Math.abs(d) / (Math.PI / 2)));
          yawActive = true;
        }
        if (posActive) {
          const u = Math.min(1, Math.max(0, (t - posStart) / posDur));
          if (u >= 1) {
            curX = tgtX;
            curY = tgtY;
            curZ = tgtZ;
            posActive = false;
          } else {
            const e = cameraEase(u);
            curX = startX + (tgtX - startX) * e;
            curY = startY + (tgtY - startY) * e;
            curZ = startZ + (tgtZ - startZ) * e;
          }
        }
        if (yawActive) {
          const u = Math.min(1, Math.max(0, (t - yawStart) / yawDur));
          if (u >= 1) {
            curYaw = tgtYaw;
            yawActive = false;
          } else {
            curYaw = startYaw + yawDelta * cameraEase(u);
          }
        }
        cameraMoving = posActive || yawActive || posPending || yawPending;
      } else {
        const k = 1 - Math.pow(1 - lerpFactor, dt * 60);
        curX += (tgtX - curX) * k;
        curY += (tgtY - curY) * k;
        curZ += (tgtZ - curZ) * k;

        let dy = tgtYaw - curYaw;
        while (dy > Math.PI) dy -= 2 * Math.PI;
        while (dy < -Math.PI) dy += 2 * Math.PI;
        curYaw += dy * k;

        const POS_EPS = 0.02 * tileSize;
        const YAW_EPS = 0.01;
        cameraMoving =
          Math.abs(tgtX - curX) > POS_EPS ||
          Math.abs(tgtZ - curZ) > POS_EPS ||
          Math.abs(tgtY - curY) > POS_EPS ||
          Math.abs(dy) > YAW_EPS;
      }

      // Expire move tweens by elapsed time unconditionally, not just for ids
      // visited by the per-entity/per-object loops below (which only cover
      // whatever was last passed to setEntities()/setObjects()). The player
      // fires the same 'move' animation event as any other actor (see
      // onEntityMove above) but is never itself passed to setEntities() —
      // without this, its tween entry is never visited, entityMoveAnimMap
      // never empties, and isAnimating()/onIdle() report motion forever
      // after just one player move.
      for (const [id, anim] of entityMoveAnimMap) {
        if (t - anim.startTime >= moveAnimMs) entityMoveAnimMap.delete(id);
      }
      for (const [key, anim] of objectMoveAnimMap) {
        if (t - anim.startTime >= moveAnimMs) objectMoveAnimMap.delete(key);
      }

      if (cameraMode === "firstPerson") {
        // fix camera position to center of tile
        const PULLBACK = 0.5 * tileSize;
        const backX = Math.sin(curYaw) * PULLBACK;
        const backZ = Math.cos(curYaw) * PULLBACK;
        // Offset in the camera's frame (x right, y up, z back), rotated by yaw
        // exactly like the thirdPerson offset below.
        const fpo = firstPersonOffset;
        const fpCos = Math.cos(curYaw);
        const fpSin = Math.sin(curYaw);
        const fpOffX = fpo.x * fpCos + fpo.z * fpSin;
        const fpOffZ = -fpo.x * fpSin + fpo.z * fpCos;
        camera.position.set(
          curX + backX + fpOffX,
          curY + fpo.y,
          curZ + backZ + fpOffZ,
        );
        camera.rotation.set(cameraPitch, curYaw, 0, "YXZ"); // look down slightly to see floor!
      } else if (cameraMode === "thirdPerson" || cameraMode === "topDown") {
          const offY = cameraMode === "topDown" ? topDownHeight : cameraOffset.y

          if (cameraMode === "topDown") {
              camera.position.set(curX, curY + offY, curZ)
              camera.rotation.set(-Math.PI / 2, curYaw, 0, "YXZ");
          } else {
              const cosYaw = Math.cos(curYaw)
              const sinYaw = Math.sin(curYaw)

              // Rotate the local X/Z camera offset by the player's yaw
              const offX = cameraOffset.x * cosYaw + cameraOffset.z * sinYaw
              const offZ = -cameraOffset.x * sinYaw + cameraOffset.z * cosYaw

              camera.position.set(curX + offX, curY + offY, curZ + offZ);
              camera.lookAt(curX, curY, curZ)
          }
      } else {
        // 'free': OrbitControls owns camera.position/rotation entirely.
        cameraMoving = false;
      }

      // Update camera forward direction for directional surface lighting.
      // Derived from the camera's actual world direction (rather than
      // curYaw) so it stays correct in thirdPerson/topDown/free modes too;
      // numerically identical to the old curYaw-based formula for
      // firstPerson, since camera.rotation was just set from curYaw above.
      camera.getWorldDirection(scratchCamDir);
      const cfx = -scratchCamDir.x;
      const cfz = -scratchCamDir.z;
      for (const mat of atlasMaterials) {
        const u = mat.uniforms["uCamDir"];
        if (u) (u.value as THREE.Vector2).set(cfx, cfz);
      }

      // Update live entity billboards and box-geometry meshes; cull beyond fogFar.
      const fogFar2 = fogFar * fogFar;
      const fxTimeMs = effectClock();
      for (const e of currentEntities) {
        if (!e.alive) continue;
        const dx = (e.x + 0.5) * tileSize - curX;
        const dz = (e.z + 0.5) * tileSize - curZ;
        const floorY = getFloorOffset(e.x, e.z);
        const inRange = dx * dx + dz * dz <= fogFar2 || paletteLit(e.x, e.z);

        const anim = entityMoveAnimMap.get(e.id);
        let rx = e.x,
          rz = e.z;
        if (anim) {
          if (t - anim.startTime >= moveAnimMs) {
            entityMoveAnimMap.delete(e.id);
          } else {
            const pos = computeEntityMovePosition(anim, t, moveAnimMs, moveAnimEasing);
            rx = pos.x;
            rz = pos.z;
          }
        }

        if (e.spriteMap) {
          const handle = billboardMap.get(e.id);
          if (handle) {
            handle.setVisible(inRange);
            if (inRange) {
              const renderEntity = rx === e.x && rz === e.z ? e : { ...e, x: rx, z: rz };
              handle.update(renderEntity, curYaw, tileSize, ceilingH, floorY, undefined, fxTimeMs);
            }
          }
        } else {
          const mesh = entityMeshMap.get(e.id);
          if (mesh) {
            mesh.visible = inRange;
            mesh.position.setX((rx + 0.5) * tileSize);
            mesh.position.setZ((rz + 0.5) * tileSize);
          }
        }
      }
      // Update stationary object billboards; cull beyond fogFar.
      for (const obj of currentObjects) {
        if (!obj.spriteMap) continue;
        const dx = (obj.x + 0.5) * tileSize - curX;
        const dz = (obj.z + 0.5) * tileSize - curZ;
        const floorY = getFloorOffset(obj.x, obj.z);
        const inRange = dx * dx + dz * dz <= fogFar2 || paletteLit(obj.x, obj.z);

        const key = objectKey(obj);
        const anim = objectMoveAnimMap.get(key);
        let rx = obj.x,
          rz = obj.z;
        if (anim) {
          if (t - anim.startTime >= moveAnimMs) {
            objectMoveAnimMap.delete(key);
          } else {
            const pos = computeEntityMovePosition(anim, t, moveAnimMs, moveAnimEasing);
            rx = pos.x;
            rz = pos.z;
          }
        }

        const handle = objectBillboardMap.get(key);
        if (handle) {
          handle.setVisible(inRange);
          if (inRange) {
            const renderObj = rx === obj.x && rz === obj.z ? obj : { ...obj, x: rx, z: rz };
            handle.update(
              renderObj as unknown as EntityBase,
              curYaw,
              tileSize,
              ceilingH,
              floorY,
              obj,
              fxTimeMs,
            );
          }
        }
      }
      // Advance door slide animations.
      for (const handle of doorMap.values()) handle.update(t);

      const nowAnimating =
        cameraMoving || entityMoveAnimMap.size > 0 || objectMoveAnimMap.size > 0;
      if (wasAnimating && !nowAnimating) {
        for (const cb of idleCallbacks) cb();
      }
      wasAnimating = nowAnimating;
    }

    // Unconditional (not gated on `initialized` or cameraMode) so damping
    // keeps animating smoothly even on the exact frame a mode switch happens.
    if (orbitControls) orbitControls.update();

    glRenderer.getDrawingBufferSize(scratchBufSize);
    particleLayer.update(
      dt,
      scratchBufSize.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)),
      {
        palette: lightingMode === "paletteBands",
        levelAt: paletteLevelAt,
        levelCount: paletteCfg.bands.length,
      },
    );

    renderFrame(true);
  }

  function getFloorOffset(tx: number, tz: number): number {
    const outputs = game.dungeon.outputs;
    const floorOffData = outputs?.textures.floorHeightOffset?.image.data as
      | Uint8Array
      | undefined;

    if (!floorOffData || !outputs) return 0;

    const idx = tz * outputs.width + tx;
    const floorVal = floorOffData[idx] ?? 128;

    // floorVal === 0 means pit — treat as neutral for camera purposes
    return floorVal !== 0 ? (floorVal - 128) * offsetStep : 0;
  }

  // ── Resize ────────────────────────────────────────────────────────────────
  function resize() {
    const w = Math.max(1, Math.round(renderSize?.width ?? element.clientWidth)) || 1;
    const h = Math.max(1, Math.round(renderSize?.height ?? element.clientHeight)) || 1;
    glRenderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  const ro = new ResizeObserver(resize);
  ro.observe(element);
  resize();

  rafId = requestAnimationFrame(tick);

  // ── Mouse / cell picking ──────────────────────────────────────────────────
  const raycaster = new THREE.Raycaster();
  const _mouseNdc = new THREE.Vector2();

  function getCellAtPointer(clientX: number, clientY: number): CellInfo | null {
    const outputs = game.dungeon.outputs;
    if (!outputs) return null;

    const rect = canvas.getBoundingClientRect();
    _mouseNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _mouseNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(_mouseNdc, camera);

    const pickable = [
      floorMesh,
      ceilMesh,
      wallMesh,
      floorEdgeMesh,
      ceilEdgeMesh,
      floorWallSkirtMesh,
      ceilWallSkirtMesh,
      skyPanelMesh,
      ceilingPanelMesh,
      capSolidMesh,
      capOpenMesh,
      capSolidSideMesh,
      capOpenSideMesh,
    ].filter((m): m is THREE.InstancedMesh => m !== null && m.visible);
    if (pickable.length === 0) return null;

    const hits = raycaster.intersectObjects(
      [
        ...pickable,
        ...Array.from(billboardMap.values(), (b) => b.getPickObject()),
        ...Array.from(objectBillboardMap.values(), (b) => b.getPickObject()),
        ...Array.from(doorMap.values(), (d) => d.getPickObject()),
      ],
      false,
    );
    const hit = hits[0];
    if (!hit) return null;

    let cx = 0,
      cz = 0;
    if (hit.object.userData.entity) // is an entity
    {
      return {
        cx: hit.object.userData.entity.x,
        cz: hit.object.userData.entity.z,
        entityId: hit.object.userData.entity.id,
        regionId: 0,
      };
    } else {
      const cellArray = meshToCellMap.get(hit.object as THREE.InstancedMesh);
      if (!cellArray || hit.instanceId == null) return null;

      const cell = cellArray[hit.instanceId];
      if (!cell) return null;
      cx = cell.cx;
      cz = cell.cz;

      const { width } = outputs;
      const regionData = outputs.textures.regionId?.image.data as
        | Uint8Array
        | undefined;
      const regionId = regionData ? (regionData[cz * width + cx] ?? 0) : 0;

      return { cx, cz, regionId };
    }
  }

  //let _lastHoverKey: string | null = null;
  // was a great idea, but we need to let the dev do this because it's tied to other stuff usually.
  function onCanvasClick(e: MouseEvent) {
    if (!options.onCellClick) return;
    const info = getCellAtPointer(e.clientX, e.clientY);
    if (info) options.onCellClick(e, info);
  }

  function onCanvasPointerMove(e: PointerEvent) {
    if (!options.onCellHover) return;
    const info = getCellAtPointer(e.clientX, e.clientY);
    //const key = info ? `${info.cx},${info.cz},${info.entityId}` : null;
    //if (key === _lastHoverKey) return;
    //_lastHoverKey = key;
    options.onCellHover(info);
  }

  function onCanvasPointerLeave() {
    if (!options.onCellHover) return;
    //if (_lastHoverKey !== null) {
    //	_lastHoverKey = null;
    options.onCellHover(null);
    //}
  }

  if (options.onCellClick) {
    canvas.addEventListener("click", onCanvasClick);
    canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      onCanvasClick(e);
    });
  }
  if (options.onCellHover) {
    canvas.addEventListener("pointermove", onCanvasPointerMove);
    canvas.addEventListener("pointerleave", onCanvasPointerLeave);
  }

  // ── Surface painter — dynamic cell-paint events ───────────────────────────
  function onCellPaint(e: {
    x: number;
    z: number;
    floor?: string[];
    wall?: string[];
    ceil?: string[];
    ceilSkirtBase?: (string | null)[];
    floorSkirtBase?: (string | null)[];
    skyPanels?: (string | null)[];
    ceilingPanels?: (string | null)[];
    floorRotation?: number;
    wallRotation?: number;
    ceilRotation?: number;
    top?: string[];
    topRotation?: number;
    topHeight?: number | null;
  }) {
    updateOverlayCell(e.x, e.z, e);
    // A rotation lives in the base mesh instances, not the overlay texture,
    // so a changed rotation needs a mesh rebuild. Before the first build there
    // is nothing to rebuild: buildDungeon reads the paint map itself.
    if (!dungeonBuilt) return;
    const built = builtRotations.get(`${e.x},${e.z}`) ?? 0;
    const changed =
      (e.floorRotation !== undefined &&
        (e.floorRotation & 3) !== (built & 3)) ||
      (e.wallRotation !== undefined &&
        (e.wallRotation & 3) !== ((built >> 2) & 3)) ||
      (e.ceilRotation !== undefined &&
        (e.ceilRotation & 3) !== ((built >> 4) & 3)) ||
      (e.topRotation !== undefined &&
        (e.topRotation & 3) !== ((built >> 6) & 3)) ||
      // Gaining or losing `top` paint adds or removes a cap, and a new first
      // tile changes the cap's base texture: both live in the mesh.
      (e.top !== undefined &&
        (!!e.top.length !== ((built & HAS_TOP_BIT) !== 0) ||
          (e.top.length > 0 &&
            e.top[0] !== builtTopBase.get(`${e.x},${e.z}`)))) ||
      (e.topHeight !== undefined &&
        (e.topHeight ?? undefined) !== builtTopHeight.get(`${e.x},${e.z}`));
    if (!changed || rotationRebuildQueued) return;
    rotationRebuildQueued = true;
    queueMicrotask(() => {
      if (!rotationRebuildQueued || rendererDestroyed) return;
      rotationRebuildQueued = false;
      doRebuild();
    });
  }
  function onCellSolidChanged(_e: { x: number; z: number }) {
    doRebuild();
  }
  game.events.on("cell-paint", onCellPaint);
  game.events.on("cell-solid-changed", onCellSolidChanged);
  game.events.on("door-state", refreshCellLighting);

  // ── Internal addLayer ─────────────────────────────────────────────────────
  function internalAddLayer(spec: LayerSpec): LayerHandle {
    const holder: { mesh: THREE.InstancedMesh | null } = { mesh: null };
    if (dungeonBuilt) {
      holder.mesh = buildLayerMesh(spec);
      if (holder.mesh) scene.add(holder.mesh);
    }
    const entry: LayerEntry = { spec, holder };
    layerEntries.push(entry);
    return {
      remove() {
        if (holder.mesh) {
          scene.remove(holder.mesh);
          holder.mesh.geometry.dispose();
          holder.mesh = null;
        }
        const i = layerEntries.indexOf(entry);
        if (i !== -1) layerEntries.splice(i, 1);
      },
    };
  }

  // ── Geometry rebuild ──────────────────────────────────────────────────────
  function doRebuild() {
    for (const mesh of [
      floorMesh,
      ceilMesh,
      wallMesh,
      floorEdgeMesh,
      ceilEdgeMesh,
      floorWallSkirtMesh,
      ceilWallSkirtMesh,
      skyPanelMesh,
      ceilingPanelMesh,
      capSolidMesh,
      capOpenMesh,
      capSolidSideMesh,
      capOpenSideMesh,
    ]) {
      if (mesh) {
        scene.remove(mesh);
        mesh.geometry.dispose();
      }
    }
    floorMesh =
      ceilMesh =
      wallMesh =
      floorEdgeMesh =
      ceilEdgeMesh =
      floorWallSkirtMesh =
      ceilWallSkirtMesh =
      skyPanelMesh =
      ceilingPanelMesh =
      capSolidMesh =
      capOpenMesh =
      capSolidSideMesh =
      capOpenSideMesh =
        null;
    meshToCellMap.clear();
    for (const entry of layerEntries) {
      if (entry.holder.mesh) {
        scene.remove(entry.holder.mesh);
        entry.holder.mesh.geometry.dispose();
        entry.holder.mesh = null;
      }
    }
    if (overlayFloor !== defSurf) {
      overlayFloor.tex.dispose();
      overlayFloor = defSurf;
    }
    if (overlayWall !== defSurf) {
      overlayWall.tex.dispose();
      overlayWall = defSurf;
    }
    if (overlayCeil !== defSurf) {
      overlayCeil.tex.dispose();
      overlayCeil = defSurf;
    }
    if (overlayTop !== defSurf) {
      overlayTop.tex.dispose();
      overlayTop = defSurf;
    }
    if (overrideCeilSkirt !== defSurf) {
      overrideCeilSkirt.tex.dispose();
      overrideCeilSkirt = defSurf;
    }
    if (overrideFloorSkirt !== defSurf) {
      overrideFloorSkirt.tex.dispose();
      overrideFloorSkirt = defSurf;
    }
    if (overrideSkyPanels !== defSurf) {
      overrideSkyPanels.tex.dispose();
      overrideSkyPanels = defSurf;
    }
    if (overrideCeilPanels !== defSurf) {
      overrideCeilPanels.tex.dispose();
      overrideCeilPanels = defSurf;
    }
    dungeonBuilt = false;
    buildDungeon();
    recomputeLightLevels();
  }

  // ── Public handle ─────────────────────────────────────────────────────────
  return {
    scene,
    overlayScene,
    camera,
    canvas,
    addLight<T extends THREE.Light>(light: T): T {
      scene.add(light);
      managedLights.add(light);
      return light;
    },
    removeLight(light: THREE.Light): void {
      light.removeFromParent();
      managedLights.delete(light);
    },
    setEntities(entities) {
      currentEntities = entities;
      syncEntities(entities);
      recomputeLightLevels();
    },
    editEntity(entity, layerIndex: number, tile: string) {
      if (billboardMap.has(entity.id))
        billboardMap.get(entity.id)?.setLayerTile(tileSize, layerIndex, tile);
      else if (objectBillboardMap.has(entity.id))
        objectBillboardMap
          .get(entity.id)
          ?.setLayerTile(tileSize, layerIndex, tile);
    },
    setObjects(objects) {
      currentObjects = objects;
      syncObjects(objects);
      recomputeLightLevels();
    },
    setDoors(doors) {
      syncDoors(doors);
      refreshCellLighting();
    },
    worldToScreen(gridX, gridZ, worldY) {
      const wx = (gridX + 0.5) * tileSize;
      const wy = worldY ?? ceilingH * 0.4;
      const wz = (gridZ + 0.5) * tileSize;
      const v = new THREE.Vector3(wx, wy, wz).project(camera);
      if (v.z > 1) return null;
      const w = element.clientWidth || 1;
      const h = element.clientHeight || 1;
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      if (sx < 0 || sx > w || sy < 0 || sy > h) return null;
      return { x: sx, y: sy };
    },
    createAtlasMaterial() {
      return packedAtlas ? makeAtlasMaterial() : null;
    },
    addLayer(spec: LayerSpec): LayerHandle {
      return internalAddLayer(spec);
    },
    highlightCells(filter) {
      const outputs = game.dungeon.outputs;
      const regionData = outputs?.textures.regionId?.image.data as
        | Uint8Array
        | undefined;
      const solid = outputs?.textures.solid?.image.data as
        | Uint8Array
        | undefined;
      const width = outputs?.width ?? 0;
      const height = outputs?.height ?? 0;

      // Group cells by color string.
      const colorGroups = new Map<string, Set<number>>();
      for (let cz = 0; cz < height; cz++) {
        for (let cx = 0; cx < width; cx++) {
          const idx = cz * width + cx;
          if (solid && (solid[idx] ?? 1) > 0) continue;
          const regionId = regionData ? (regionData[idx] ?? 0) : 0;
          const color = filter(cx, cz, regionId);
          if (!color) continue;
          let group = colorGroups.get(color);
          if (!group) {
            group = new Set();
            colorGroups.set(color, group);
          }
          group.add(idx);
        }
      }

      const subHandles: LayerHandle[] = [];
      const subMaterials: THREE.MeshBasicMaterial[] = [];

      for (const [color, cellIdxSet] of colorGroups) {
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(color),
          transparent: true,
          opacity: 0.4,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        subMaterials.push(mat);
        const cellFilter = (cx: number, cz: number) =>
          cellIdxSet.has(cz * width + cx) ? {} : false;
        for (const target of ["floor", "ceil", "wall"] as LayerTarget[]) {
          subHandles.push(
            internalAddLayer({
              target,
              material: mat,
              useAtlas: false,
              polygonOffset: true,
              filter: cellFilter,
            }),
          );
        }
      }

      return {
        remove() {
          for (const h of subHandles) h.remove();
          for (const m of subMaterials) m.dispose();
        },
      };
    },
    setAmbientOcclusion(intensity: number) {
      aoIntensity = Math.max(0, Math.min(1, intensity));
      for (const mat of atlasMaterials) {
        (mat.uniforms["uAoIntensity"] as { value: number }).value = aoIntensity;
      }
    },
    setSurfaceLighting(opts) {
      if (opts.floor !== undefined && floorMat instanceof THREE.ShaderMaterial)
        (floorMat.uniforms["uSurfaceLight"] as { value: number }).value =
          opts.floor;
      if (opts.ceiling !== undefined && ceilMat instanceof THREE.ShaderMaterial)
        (ceilMat.uniforms["uSurfaceLight"] as { value: number }).value =
          opts.ceiling;
      if (opts.top !== undefined && topMat instanceof THREE.ShaderMaterial)
        (topMat.uniforms["uSurfaceLight"] as { value: number }).value =
          opts.top;
      if (opts.wallMin !== undefined || opts.wallMax !== undefined) {
        for (const mat of atlasMaterials) {
          if (opts.wallMin !== undefined)
            (mat.uniforms["uWallLightMin"] as { value: number }).value =
              opts.wallMin;
          if (opts.wallMax !== undefined)
            (mat.uniforms["uWallLightMax"] as { value: number }).value =
              opts.wallMax;
        }
      }
    },
    setTopVisibility(v) {
      if (typeof v?.solid === "boolean") topVis.solid = v.solid;
      if (typeof v?.open === "boolean") topVis.open = v.open;
      if (capSolidMesh) capSolidMesh.visible = topVis.solid;
      if (capOpenMesh) capOpenMesh.visible = topVis.open;
      if (capSolidSideMesh) capSolidSideMesh.visible = topVis.solid;
      if (capOpenSideMesh) capOpenSideMesh.visible = topVis.open;
    },
    setOutsideLight(opts) {
      if (
        opts.brightness !== undefined &&
        skyPanelMat instanceof THREE.ShaderMaterial
      )
        (skyPanelMat.uniforms["uSurfaceLight"] as { value: number }).value =
          opts.brightness;
      if (opts.color !== undefined) {
        const [r, g, b] = opts.color;
        // Sky panels: always tinted. Floor/skirt: tinted only under open sky (gated by shader).
        for (const mat of [
          skyPanelMat,
          floorMat,
          floorEdgeMat,
          floorWallSkirtMat,
        ]) {
          if (mat instanceof THREE.ShaderMaterial)
            (
              mat.uniforms["uSkyLightColor"] as { value: THREE.Color }
            ).value.setRGB(r, g, b);
        }
      }
    },
    setSnapCameraToFloor(enabled: boolean) {
      snapToFloor = enabled;
      tgtY = tileSize * eyeHeightFactor;
      if (enabled && initialized) {
        const outputs = game.dungeon.outputs;
        const floorOffData = outputs?.textures.floorHeightOffset?.image.data as
          | Uint8Array
          | undefined;
        if (floorOffData && outputs) {
          const idx = game.player.z * outputs.width + game.player.x;
          const floorVal = floorOffData[idx] ?? 128;
          const floorOffset =
            floorVal !== 0 ? (floorVal - 128) * offsetStep : 0;
          tgtY = tileSize * eyeHeightFactor + floorOffset;
        }
      }
    },
    setCameraMode(mode, params) {
      if (params?.offset) cameraOffset = { ...cameraOffset, ...params.offset };
      if (params?.topDownHeight !== undefined)
        topDownHeight = params.topDownHeight;
      if (params?.target !== undefined) cameraTargetOverride = params.target;
      if (mode === cameraMode) return;

      if (cameraMode === "free") exitFreeMode();
      cameraMode = mode;

      if (mode === "free") {
        enterFreeMode();
      } else {
        // Snap cur*/tgt* to the live target so there's no snap-then-slide
        // artifact when entering/re-entering a tracked mode.
        const t =
          mode === "firstPerson"
            ? { x: game.player.x, z: game.player.z }
            : effectiveTargetCell();
        tgtX = curX = (t.x + 0.5) * tileSize;
        tgtZ = curZ = (t.z + 0.5) * tileSize;
        tgtYaw = curYaw = game.player.facing;
        tgtY = curY = tileSize * eyeHeightFactor + getFloorOffset(t.x, t.z);
        resetCameraTween();
      }
    },
    setCameraOffset(offset) {
      cameraOffset = { ...cameraOffset, ...offset };
    },
    setTopDownHeight(height) {
      topDownHeight = height;
    },
    setCameraPitch(radians) {
      cameraPitch = radians;
    },
    getCameraPosition() {
      return { x: curX, z: curZ, yaw: curYaw };
    },
    setFirstPersonOffset(offset) {
      firstPersonOffset = {
        x: offset.x === undefined ? firstPersonOffset.x : finiteOr0(offset.x),
        y: offset.y === undefined ? firstPersonOffset.y : finiteOr0(offset.y),
        z: offset.z === undefined ? firstPersonOffset.z : finiteOr0(offset.z),
      };
    },
    setCameraTarget(x, z) {
      cameraTargetOverride = { x, z };
    },
    followPlayer() {
      cameraTargetOverride = null;
    },
    rebuild() {
      doRebuild();
    },
    setSkybox(opts: SkyboxOptions | null): Promise<void> {
      if (opts === null) {
        clearSkybox();
        return Promise.resolve();
      }
      if (opts.faces instanceof THREE.CubeTexture) {
        if (opts.rotationY) opts.faces.rotation = opts.rotationY;
        applySkybox(opts.faces, false);
        return Promise.resolve();
      }
      return loadSkybox(opts).then((tex) => applySkybox(tex, true));
    },
    isAnimating() {
      return (
        cameraMoving || entityMoveAnimMap.size > 0 || objectMoveAnimMap.size > 0
      );
    },
    onIdle(callback: () => void): () => void {
      idleCallbacks.add(callback);
      return () => idleCallbacks.delete(callback);
    },
    setLightingMode(mode) {
      if (mode === lightingMode) return;
      lightingMode = mode;
      syncPaletteMaterials();
      recomputeLightLevels();
      refreshCellLighting();
    },
    setPaletteBands(opts) {
      paletteOpts = { ...paletteOpts, ...opts };
      paletteCfg = resolvePaletteBands(paletteOpts, fogNear, fogFar, tileSize);
      if (
        opts.variantPattern !== undefined ||
        opts.brushes !== undefined ||
        opts.bands !== undefined ||
        opts.levels !== undefined
      ) {
        rebuildVariantTable();
      }
      syncPaletteMaterials();
      recomputeLightLevels();
    },
    setLightSources(sources) {
      extraLightSources = [...sources];
      recomputeLightLevels();
    },
    addEmitter(spec) {
      return particleLayer.sim.addEmitter(spec);
    },
    clearEmitters() {
      particleLayer.sim.clear();
    },
    getLightLevel(x, z) {
      return paletteLevelAt(x, z);
    },
    setPaletteCheck(palette, tolerance) {
      setPaletteCheckImpl(palette, tolerance);
    },
    setUnderwater(o) {
      setUnderwaterImpl(o);
    },
    setNormalAtlas(atlas) {
      if (!packedAtlas) return;
      normalSource = atlas;
      if (atlas) mipLevelCache.delete(atlas); // the host may have redrawn the same canvas
      normalTex?.dispose();
      normalTex = atlas ? makeSurfaceTex(atlas, "normal") : null;
      for (const mat of atlasMaterials) applyNormalsToMaterial(mat);
    },
    setBumpAmount(amount) {
      bumpAmount = sanitizeBump(amount);
      for (const mat of atlasMaterials) {
        if (mat.uniforms["uBumpAmount"]) mat.uniforms["uBumpAmount"].value = bumpAmount;
      }
    },
    getBumpAmount() {
      return bumpAmount;
    },
    setMipmaps(on) {
      const next = on === true;
      if (next === mipmaps) return;
      mipmaps = next;
      // New textures each time: a texture's level count is fixed once uploaded.
      if (packedAtlas) {
        const old = sharedAtlasTex;
        sharedAtlasTex = makeSurfaceTex(packedAtlas.texture, "colour");
        for (const mat of atlasMaterials) applyAtlasToMaterial(mat);
        old?.dispose();
      }
      if (normalTex && normalSource) {
        const old = normalTex;
        normalTex = makeSurfaceTex(normalSource, "normal");
        for (const mat of atlasMaterials) applyNormalsToMaterial(mat);
        old.dispose();
      }
    },
    getMipmaps() {
      return mipmaps;
    },
    setCellLighting(opts) {
      const ambient = opts?.ambient;
      cellAmbient =
        typeof ambient === "number" && Number.isFinite(ambient)
          ? Math.max(0, Math.min(1, ambient))
          : 1;
      const next: CellLight[] = (opts?.lights ?? []).map((l) => ({ ...l, color: [...l.color] }));
      const same = (a: CellLight, b: CellLight | undefined) =>
        !!b && a.x === b.x && a.z === b.z && a.brightness === b.brightness &&
        a.radius === b.radius && a.color.every((c, k) => c === b.color[k]);
      if (next.length !== cellLights.length || !next.every((l, i) => same(l, cellLights[i]))) {
        cellLights = next;
        cellLightsChanged = true;
      }
      refreshCellLighting();
    },
    cellLightAt,
    cellLightUniforms,
    validatePalette(palette) {
      renderFrame(false);
      const gl = glRenderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return findOffPaletteColors(buf, palette);
    },
    destroy() {
      rendererDestroyed = true;
      cancelAnimationFrame(rafId);
      particleLayer.dispose();
      paletteCheckPass?.dispose();
      paletteCheckPass = null;
      underwaterPass?.dispose();
      underwaterPass = null;
      orbitControls?.dispose();
      orbitControls = null;
      ro.disconnect();
      game.events.off("turn", onTurn);
      game.events.off("cell-paint", onCellPaint);
      game.events.off("cell-solid-changed", onCellSolidChanged);
      game.events.off("door-state", refreshCellLighting);
      game.animations.off("move", onEntityMove);
      entityMoveAnimMap.clear();
      idleCallbacks.clear();
      game.events.off("object-move", onObjectMove);
      objectMoveAnimMap.clear();
      canvas.removeEventListener("click", onCanvasClick);
      canvas.removeEventListener("pointermove", onCanvasPointerMove);
      canvas.removeEventListener("pointerleave", onCanvasPointerLeave);
      for (const geo of entityGeoCache.values()) geo.dispose();
      for (const mat of entityMatCache.values()) mat.dispose();
      for (const handle of billboardMap.values()) handle.dispose();
      for (const handle of objectBillboardMap.values()) handle.dispose();
      for (const handle of doorMap.values()) handle.dispose();
      sharedAtlasTex?.dispose();
      normalTex?.dispose();
      normalTex = null;
      flatNormalTex.dispose();
      tileUvLookupTex?.dispose();
      variantTex?.dispose();
      lightGrid.tex.dispose();
      cellLightTex?.dispose();
      noCellLightTex.dispose();
      if (overlayFloor !== defSurf) overlayFloor.tex.dispose();
      if (overlayWall !== defSurf) overlayWall.tex.dispose();
      if (overlayCeil !== defSurf) overlayCeil.tex.dispose();
      if (overlayTop !== defSurf) overlayTop.tex.dispose();
      if (overrideCeilSkirt !== defSurf) overrideCeilSkirt.tex.dispose();
      if (overrideFloorSkirt !== defSurf) overrideFloorSkirt.tex.dispose();
      if (overrideSkyPanels !== defSurf) overrideSkyPanels.tex.dispose();
      if (overrideCeilPanels !== defSurf) overrideCeilPanels.tex.dispose();
      _defaultOverlayTex.dispose();
      for (const light of managedLights) light.removeFromParent();
      managedLights.clear();
      if (skyboxTex && skyboxOwned) skyboxTex.dispose();
      glRenderer.dispose();
      if (ownCanvas) canvas.remove();
    },
  };
}
