// src/lib/rendering/fluidVoxels.ts
//
// Voxel fluid surface: a blocky, Dwarf-Fortress-ASCII-style way to draw a
// `FluidField` (see `fluid/fluid.ts`). The smooth surface in fluidMask.ts
// (`createFluidSurface`) is a separate, unchanged alternative.
//
// - Each open cell is a column of fluid with one flat top at a whole level:
//   `levelsPerStep` levels per floor step (default 7, DF's 1-7), from
//   `fluidLevel(mass, levelsPerStep)`. Nothing is averaged between cells.
// - Wherever a neighbour's top (or bare floor) is lower, a vertical side quad
//   closes the gap: every height difference is a sharp cliff. A settled flat
//   pool has no inner sides.
// - Textures go on the top face only, one atlas frame per cell. A fluid
//   type's look maps level ranges to bands (`fromLevel`), and each band can
//   hold several frames that the top cycles through every `frameMs` (the
//   "flow" animation), staggered per cell so cells don't all swap at once.
// - Each band has a foreground colour that tints its glyph (texel x colour,
//   default white). An optional shade colour is the background drawn beneath
//   the glyph: top texels with alpha below 0.5 show the shade at
//   `shadeOpacity`, or are cut out when there is no shade (so a glyph on a
//   transparent background shows the floor between its strokes). A type with
//   no bands draws flat shade colour at `shadeOpacity` (flat grey without one).
// - Sides are plain colour (the shade colour, or the band's first frame's
//   average colour times its foreground colour), darkened by `sideShade`.
// - Glyph pixels and sides are opaque; nothing fades with depth. Lit like a shaded floor (surface light x (ambient +
//   placed lights + point lights)), then fogged.
//
// - Foam under falling water (optional, per type: `VoxelFluidLook.foam`). The
//   host works out where fluid falls each turn and passes one bitmask per
//   cell to `setFoam()` (`FALL_FROM_N/S/W/E`: the directions fluid falls into
//   that cell from). A marked cell shows foam over its top (atlas frames
//   cycled every foam `frameMs`, tinted by the foam colour, or a flat colour
//   wash without frames), and a falling sheet on each marked edge: a
//   vertical quad set slightly into the landing cell, running from the upper
//   cell's drawn top (or floor when dry) down to the landing cell's top (or
//   floor), scrolling the same foam frames downward one tile height per
//   `SHEET_SCROLL_FRAMES x frameMs`. When a cell stops being marked, its foam
//   and sheets fade out linearly over `foamFadeMs` on `clock`. Foam is on or
//   off per cell; the fade is the only partial strength.
// - Source pours (`setPours()`): a stream of fluid falling inside one cell,
//   from a given height (in fluid levels above the cell's floor) down to the
//   cell's drawn top (or floor when dry), e.g. a water source on a ceiling.
//   Drawn with the type's foam look like a falling sheet (same scrolling,
//   fade, light and fog): two crossed quads `VOXEL_POUR_WIDTH x tileSize` wide
//   in the middle of the cell, or one against an edge (`edge`, a `FALL_FROM_*`
//   bit), with foam on the cell's top. A type without a foam look draws none.
//   A cell no longer listed fades out over `foamFadeMs`, on its own fade,
//   independent of the cell's `setFoam` mark.
//
// The band and frame are picked on the CPU and written into a per-vertex
// `uv` attribute, so the shader has no per-type uniforms and no limit beyond
// the band/frame caps. The uv buffer is rewritten only when some cell's
// frame changes (checked in `onBeforeRender`) or on `sync()`. Foam frames and
// fade strengths are picked the same way, into their own attributes.

import * as THREE from "three";
import type { FluidField } from "../fluid/fluid";
import { DEFAULT_FLUID_LEVELS_PER_STEP, fluidLevel } from "../fluid/fluid";
import { CELL_LIGHT_GLSL } from "./cellLighting";
import type { DungeonRenderer } from "./dungeonRenderer";
import type { PackedAtlas, PackedSprite } from "./textureLoader";
import { spriteToUvRect } from "./textureLoader";

/** Most bands a voxel fluid look may have; more are cut off with a warning. */
export const MAX_VOXEL_BANDS = 8;
/** Most flow frames a band may have; more are cut off with a warning. */
export const MAX_VOXEL_FRAMES = 8;

/** Default `VoxelFluidSurfaceOptions.foamFadeMs`: how long foam takes to fade once fluid stops falling. */
export const DEFAULT_VOXEL_FOAM_FADE_MS = 600;
/** A falling sheet scrolls one tile height every `SHEET_SCROLL_FRAMES x` the foam's `frameMs`. */
export const SHEET_SCROLL_FRAMES = 4;
/** `setFoam` mask bit: fluid falls into this cell from its north neighbour (z - 1). */
export const FALL_FROM_N = 1;
/** `setFoam` mask bit: fluid falls into this cell from its south neighbour (z + 1). */
export const FALL_FROM_S = 2;
/** `setFoam` mask bit: fluid falls into this cell from its west neighbour (x - 1). */
export const FALL_FROM_W = 4;
/** `setFoam` mask bit: fluid falls into this cell from its east neighbour (x + 1). */
export const FALL_FROM_E = 8;
/** Width of a source pour's stream, as a fraction of `tileSize`. */
export const VOXEL_POUR_WIDTH = 0.3;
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
export function normaliseVoxelBands(
  bands: readonly VoxelFluidBand[] | null | undefined,
  onTooMany?: () => void,
): VoxelFluidBand[] {
  if (!bands) return [];
  let cut = false;
  const sorted = bands
    .filter((b) => b && Array.isArray(b.frames) && b.frames.some((f) => typeof f === "string" && f))
    .map((b) => {
      const frames = b.frames.filter((f) => typeof f === "string" && f);
      if (frames.length > MAX_VOXEL_FRAMES) cut = true;
      const from = Number.isFinite(b.fromLevel) ? Math.max(1, Math.round(b.fromLevel)) : 1;
      const color = Array.isArray(b.color) && b.color.length === 3 && b.color.every((v) => Number.isFinite(v)) ? b.color : undefined;
      return { fromLevel: from, frames: frames.slice(0, MAX_VOXEL_FRAMES), ...(color ? { color: [color[0], color[1], color[2]] as [number, number, number] } : {}) };
    })
    .sort((a, b) => a.fromLevel - b.fromLevel);
  if (sorted.length > 0) sorted[0]!.fromLevel = 1;
  const out: VoxelFluidBand[] = [];
  for (const b of sorted) {
    if (out.length > 0 && b.fromLevel === out[out.length - 1]!.fromLevel) continue;
    if (out.length === MAX_VOXEL_BANDS) {
      cut = true;
      break;
    }
    out.push(b);
  }
  if (cut) onTooMany?.();
  return out;
}

/**
 * Cleans a foam look: null/undefined (or a non-object) -> null; frames kept
 * when they are non-blank strings and capped at `MAX_VOXEL_FRAMES`
 * (`onTooMany` is called when any are cut); `color` kept when it is three
 * finite numbers; `opacity` clamped 0..1 (default 0.7); `frameMs` at least 0
 * (default 400). Returns a new object with every field filled.
 */
export function normaliseVoxelFoam(
  foam: VoxelFluidFoam | null | undefined,
  onTooMany?: () => void,
): Required<VoxelFluidFoam> | null {
  if (!foam || typeof foam !== "object") return null;
  const frames = Array.isArray(foam.frames) ? foam.frames.filter((f) => typeof f === "string" && f.trim() !== "") : [];
  if (frames.length > MAX_VOXEL_FRAMES) onTooMany?.();
  const c = foam.color;
  const color: [number, number, number] =
    Array.isArray(c) && c.length === 3 && c.every((v) => typeof v === "number" && Number.isFinite(v)) ? [c[0]!, c[1]!, c[2]!] : [1, 1, 1];
  const opacity = typeof foam.opacity === "number" && Number.isFinite(foam.opacity) ? Math.max(0, Math.min(1, foam.opacity)) : 0.7;
  const frameMs = typeof foam.frameMs === "number" && Number.isFinite(foam.frameMs) ? Math.max(0, foam.frameMs) : 400;
  return { frames: frames.slice(0, MAX_VOXEL_FRAMES), color, opacity, frameMs };
}

const VOXEL_VERT = /* glsl */ `
attribute vec3 aColor;
// Top: the shade's alpha (-1 = no shade); sides: 1.
attribute float aShade;
// Top: the band's foreground colour.
attribute vec3 aFg;
// -1 hidden, 0 textured top, 1 flat colour (sides, and tops without a texture), 2 falling sheet.
attribute float aKind;
// The quad's own 0..1 uv (on sheets v runs 0..height/tileSize, bottom to top).
attribute vec2 aLocal;
// The current foam frame's uv rect (x, y, w, h), or 0s for a flat wash.
attribute vec4 aFoamRect;
// Foam opacity x fade strength; 0 = no foam.
attribute float aFoam;
attribute vec3 aFoamColor;
// Sheets: ms per tile of downward scroll; 0 = still.
attribute float aScroll;
// The grid cell the quad belongs to.
attribute vec2 aCell;

uniform float uTime;
// The renderer's placed-light map (see cellLighting.ts).
uniform vec2  uCellLightGrid;
uniform float uCellTileSize;

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vFg;
varying float vShade;
varying float vKind;
varying float vFogDist;
varying vec3 vViewPos;
varying vec2 vLocal;
varying vec4 vFoamRect;
varying float vFoam;
varying vec3 vFoamColor;
varying float vScrollOffset;
varying vec2 vCellLightUv;

void main() {
  vUv = uv;
  vFg = aFg;
  vColor = aColor;
  vShade = aShade;
  vKind = aKind;
  vLocal = aLocal;
  vFoamRect = aFoamRect;
  vFoam = aFoam;
  vFoamColor = aFoamColor;
  // Constant over a quad, so it is worked out here at full precision.
  vScrollOffset = aScroll > 0.0 ? fract(uTime / aScroll) : 0.0;
  // Inside the owning cell's own four texels, so a side on a cell edge is lit
  // from its own cell and no light bleeds in from the next one.
  vec2 inCell = clamp((modelMatrix * vec4(position, 1.0)).xz / uCellTileSize - aCell, 0.0, 1.0);
  vCellLightUv = (aCell * 2.0 + 0.5 + inCell) / (2.0 * uCellLightGrid);
  vec4 eyePos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = eyePos.xyz;
  vFogDist = length(eyePos.xyz);
  gl_Position = aKind < -0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * eyePos;
}
`;

const VOXEL_FRAG = /* glsl */ `
#include <common>
#include <lights_pars_begin>

uniform sampler2D uAtlas;
uniform float uHasAtlas;
uniform float uSurfaceLight;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
// Marker for headless shader checks: the voxel fluid surface.
uniform float uVoxelShade;
// Placed lights: the light map and the scale on the scene's ambient light.
uniform sampler2D uCellLight;
uniform vec2 uCellLightGrid;
uniform float uCellAmbient;
// Fragments nearer than this (straight ahead) are left out (setLensCut).
uniform float uLensCut;

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vFg;
varying float vShade;
varying float vKind;
varying float vFogDist;
varying vec3 vViewPos;
varying vec2 vLocal;
varying vec4 vFoamRect;
varying float vFoam;
varying vec3 vFoamColor;
varying float vScrollOffset;
varying vec2 vCellLightUv;
${CELL_LIGHT_GLSL}
void main() {
  if (vKind < -0.5) discard;
  // 1 / gl_FragCoord.w is the distance straight ahead.
  if (gl_FragCoord.w * uLensCut > 1.0) discard;
  // Seen from inside the fluid, a side against a wall would hide the wall.
  if (uLensCut > 0.0 && vKind > 1.1 && vKind < 1.5) discard;
  vec3 color;
  float alpha;
  bool hasRect = vFoamRect.z > 0.0 && uHasAtlas > 0.5;
  if (vKind > 1.5) {
    // Falling sheet: the foam frames scrolling downward, or a flat wash.
    color = vFoamColor;
    alpha = vFoam;
    if (hasRect) {
      vec2 local = vec2(clamp(vLocal.x, 0.0, 1.0), fract(vLocal.y + vScrollOffset));
      vec4 texel = texture2D(uAtlas, vFoamRect.xy + local * vFoamRect.zw);
      if (texel.a < 0.5) discard;
      color = texel.rgb * vFoamColor;
    }
  } else {
    // Shade/background (or flat, or side) colour and its alpha.
    color = vColor;
    alpha = vShade;
    if (vKind < 0.5 && uHasAtlas > 0.5) {
      vec4 texel = texture2D(uAtlas, vUv);
      if (texel.a >= 0.5) {
        // Glyph pixel: the texel tinted by the band's foreground colour, opaque.
        color = texel.rgb * vFg;
        alpha = 1.0;
      }
    }
    if (vFoam > 0.0) {
      // Foam over the top: composited at alpha vFoam over the base.
      vec3 foam = vFoamColor;
      float f = vFoam;
      if (hasRect) {
        vec4 ft = texture2D(uAtlas, vFoamRect.xy + clamp(vLocal, 0.0, 1.0) * vFoamRect.zw);
        foam = ft.rgb * vFoamColor;
        if (ft.a < 0.5) f = 0.0;
      }
      float baseA = max(alpha, 0.0);
      float a = f + baseA * (1.0 - f);
      if (a > 0.0) color = (foam * f + color * baseA * (1.0 - f)) / a;
      alpha = a;
    }
  }
  if (alpha <= 0.0) discard;
  color *= uSurfaceLight * uVoxelShade;
  {
    vec3 lightAccum = ambientLightColor * uCellAmbient;
    lightAccum = min(lightAccum + cellLightRgb(vCellLightUv), max(ambientLightColor, vec3(1.0)));
    #if NUM_POINT_LIGHTS > 0
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        vec3  lVec  = pointLights[i].position - vViewPos;
        float atten = getDistanceAttenuation(
          length(lVec), pointLights[i].distance, pointLights[i].decay);
        lightAccum += pointLights[i].color * atten;
      }
    #endif
    color *= lightAccum;
  }
  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(color, uFogColor, fogFactor), alpha);
}
`;

/** Grid offsets N, S, W, E (matching fluid.ts's neighbour order). */
const DX = [0, 0, -1, 1];
const DZ = [-1, 1, 0, 0];

interface ResolvedBand {
  fromLevel: number;
  /** UV rect per frame (GL convention); null = unknown frame, draws flat. */
  rects: ({ x: number; y: number; w: number; h: number } | null)[];
  /** Foreground colour (texel tint). */
  fg: [number, number, number];
  /** Side colour before `sideShade`: shade colour, or the first frame's average times `fg`. */
  side: [number, number, number];
}

interface ResolvedFoam {
  /** UV rect per frame, already inset (GL convention); null = unknown frame, draws a flat wash. Empty = flat wash. */
  rects: ({ x: number; y: number; w: number; h: number } | null)[];
  color: [number, number, number];
  opacity: number;
  frameMs: number;
}

interface ResolvedLook {
  /** Foam where this type falls, or null for none. */
  foam: ResolvedFoam | null;
  /** Shade (background) colour, or null for none. */
  shade: [number, number, number] | null;
  /** The flat colour without bands, and the side colour without a band: the shade, or grey. */
  base: [number, number, number];
  shadeOpacity: number;
  frameMs: number;
  bands: ResolvedBand[];
}

/** aKind of a side against a solid cell: drawn like a plain side (1), left out while a lens cut is set. */
const KIND_WALL_SIDE = 1.25;

/**
 * Adds a voxel fluid surface to `renderer.scene` for `field` (see the file
 * header). Cell (x, z) covers `[x*tileSize, (x+1)*tileSize] x
 * [z*tileSize, (z+1)*tileSize]`, matching the dungeon, and its top sits at
 * `(floorElevation + level / levelsPerStep) * worldUnitsPerStep`.
 */
export function createVoxelFluidSurface(
  renderer: DungeonRenderer,
  field: FluidField,
  options: VoxelFluidSurfaceOptions,
): VoxelFluidSurfaceHandle {
  const { width, height } = field;
  const tileSize = options.tileSize;
  const levelsPerStep = Math.max(1, Math.round(options.levelsPerStep ?? DEFAULT_FLUID_LEVELS_PER_STEP));
  const worldUnitsPerStep = options.worldUnitsPerStep ?? tileSize * 0.5;
  const clock = options.clock ?? (() => performance.now());
  const sideShade = options.sideShade ?? 0.7;
  const stagger = options.stagger ?? true;
  const packed = options.packedAtlas;
  // Sides against a solid cell sit this far inside the cell so they don't
  // z-fight with the dungeon's wall face on the same plane.
  const SOLID_INSET = tileSize * 0.002;
  // Falling sheets sit this far into the landing cell, in front of the
  // dungeon's step face and the upper cell's side quad on the shared edge.
  const SHEET_INSET = tileSize * 0.004;

  const warned = new Set<string>();
  const warnOnce = (key: string, msg: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(msg);
  };

  let atlasTex: THREE.CanvasTexture | null = null;
  let texelU = 0;
  let texelV = 0;
  function ensureAtlasTexture(): void {
    if (atlasTex || !packed) return;
    const canvas = packed.texture;
    atlasTex = new THREE.CanvasTexture(canvas as HTMLCanvasElement);
    atlasTex.magFilter = THREE.NearestFilter;
    atlasTex.minFilter = THREE.NearestFilter;
    atlasTex.generateMipmaps = false;
    atlasTex.needsUpdate = true;
    texelU = 1 / canvas.width;
    texelV = 1 / canvas.height;
  }

  // Average colour of a frame's opaque pixels, read once from the atlas canvas.
  const averageCache = new Map<string, [number, number, number] | null>();
  function frameAverage(name: string, sprite: PackedSprite): [number, number, number] | null {
    if (averageCache.has(name)) return averageCache.get(name)!;
    let result: [number, number, number] | null = null;
    try {
      const canvas = packed!.texture;
      const ctx = (canvas as HTMLCanvasElement).getContext("2d") as CanvasRenderingContext2D | null;
      if (ctx) {
        const x = Math.round(sprite.uvX * canvas.width);
        const y = Math.round(sprite.uvY * canvas.height);
        const w = Math.max(1, Math.round(sprite.uvW * canvas.width));
        const h = Math.max(1, Math.round(sprite.uvH * canvas.height));
        const data = ctx.getImageData(x, y, w, h).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let p = 0; p < data.length; p += 4) {
          if (data[p + 3]! < 128) continue;
          r += data[p]!;
          g += data[p + 1]!;
          b += data[p + 2]!;
          n++;
        }
        if (n > 0) result = [r / n / 255, g / n / 255, b / n / 255];
      }
    } catch {
      result = null;
    }
    averageCache.set(name, result);
    return result;
  }

  const looks = new Map<number, ResolvedLook>();
  const GREY: [number, number, number] = [0.5, 0.5, 0.5];
  const FLAT_GREY: ResolvedLook = { foam: null, shade: null, base: GREY, shadeOpacity: 1, frameMs: 0, bands: [] };

  function frameRect(name: string): { x: number; y: number; w: number; h: number } | null {
    const sprite = packed?.getByName(name);
    if (!sprite) {
      if (packed) warnOnce(`tile:${name}`, `createVoxelFluidSurface: atlas has no frame "${name}"; it draws flat colour.`);
      return null;
    }
    return spriteToUvRect(sprite);
  }

  function resolveFoam(id: number, look: VoxelFluidLook): ResolvedFoam | null {
    const foam = normaliseVoxelFoam(look.foam, () =>
      console.warn(`createVoxelFluidSurface: fluid type ${id} has more than ${MAX_VOXEL_FRAMES} foam frames; the rest are ignored.`),
    );
    if (!foam) return null;
    if (foam.frames.length > 0 && !packed) {
      warnOnce("noatlas-foam", "createVoxelFluidSurface: foam frames need options.packedAtlas; drawing a flat wash.");
    }
    if (foam.frames.length > 0 && packed) ensureAtlasTexture();
    const rects = packed ? foam.frames.map(frameRect) : [];
    return { rects, color: foam.color, opacity: foam.opacity, frameMs: foam.frameMs };
  }

  function resolveLook(id: number, look: VoxelFluidLook): ResolvedLook {
    const shade: [number, number, number] | null = look.shadeColor ? [look.shadeColor[0], look.shadeColor[1], look.shadeColor[2]] : null;
    const shadeOpacity = Math.max(0, Math.min(1, look.shadeOpacity ?? 1));
    const frameMs = Math.max(0, look.frameMs ?? 400);
    const bands = normaliseVoxelBands(look.bands, () =>
      console.warn(
        `createVoxelFluidSurface: fluid type ${id} has more than ${MAX_VOXEL_BANDS} bands or ${MAX_VOXEL_FRAMES} frames in a band; the rest are ignored.`,
      ),
    );
    if (bands.length > 0 && !packed) {
      warnOnce("noatlas", "createVoxelFluidSurface: band frames need options.packedAtlas; drawing flat colour.");
    }
    if (bands.length > 0 && packed) ensureAtlasTexture();
    const resolved: ResolvedBand[] = bands.map((band) => {
      const rects = band.frames.map(frameRect);
      const fg: [number, number, number] = band.color ? [band.color[0], band.color[1], band.color[2]] : [1, 1, 1];
      let side: [number, number, number] = shade ?? fg;
      if (!shade && packed) {
        const sprite = packed.getByName(band.frames[0]!);
        const avg = sprite ? frameAverage(band.frames[0]!, sprite) : null;
        if (avg) side = [avg[0] * fg[0], avg[1] * fg[1], avg[2] * fg[2]];
      }
      return { fromLevel: band.fromLevel, rects, fg, side };
    });
    return { foam: resolveFoam(id, look), shade, base: shade ?? GREY, shadeOpacity, frameMs, bands: resolved };
  }

  for (const [idStr, look] of Object.entries(options.looks)) {
    const id = Number(idStr);
    if (id > 0 && look) looks.set(id, resolveLook(id, look));
  }

  // ── Geometry: per open cell, 1 top quad + 4 side quads (N, S, W, E) at
  // quad c*5, then (after every cell's top and sides, so translucent sheets
  // draw last) 4 falling-sheet quads (N, S, W, E) at quad SHEET0 + c*4, then
  // 2 source-pour quads at quad POUR0 + c*2. ──
  const cells: number[] = [];
  for (let i = 0; i < width * height; i++) if (!field.isSolid[i]) cells.push(i);
  const cellCount = cells.length;
  // Open cell slot per field cell, or -1 for solid.
  const slot = new Int32Array(width * height).fill(-1);
  for (let c = 0; c < cellCount; c++) slot[cells[c]!] = c;
  const SHEET0 = cellCount * 5;
  const POUR0 = cellCount * 9;
  const quadCount = cellCount * 11;
  const positions = new Float32Array(quadCount * 4 * 3);
  const uvs = new Float32Array(quadCount * 4 * 2);
  const colors = new Float32Array(quadCount * 4 * 3);
  const shades = new Float32Array(quadCount * 4);
  const fgs = new Float32Array(quadCount * 4 * 3).fill(1);
  const kinds = new Float32Array(quadCount * 4).fill(-1);
  const locals = new Float32Array(quadCount * 4 * 2);
  const foamRects = new Float32Array(quadCount * 4 * 4);
  const foams = new Float32Array(quadCount * 4);
  const foamColors = new Float32Array(quadCount * 4 * 3).fill(1);
  const scrolls = new Float32Array(quadCount * 4);
  const cellXZ = new Float32Array(quadCount * 4 * 2);
  const indices = new Uint32Array(quadCount * 6);
  for (let q = 0; q < quadCount; q++) {
    const v = q * 4;
    indices.set([v, v + 1, v + 2, v, v + 2, v + 3], q * 6);
  }
  // Neighbour cell index per direction, or -1 for solid/off-grid.
  const neighbours = new Int32Array(cellCount * 4);
  // Fixed per-cell flow phase in [0, 1).
  const phase = new Float32Array(cellCount);
  for (let c = 0; c < cellCount; c++) {
    const i = cells[c]!;
    const x = i % width;
    const z = (i - x) / width;
    for (let n = 0; n < 4; n++) {
      const nx = x + DX[n]!;
      const nz = z + DZ[n]!;
      const j = nz * width + nx;
      neighbours[c * 4 + n] = nx < 0 || nx >= width || nz < 0 || nz >= height || field.isSolid[j] ? -1 : j;
    }
    if (stagger) {
      let h = (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
      h = (h ^ (h >>> 12)) >>> 0;
      phase[c] = h / 4294967296;
    }
    // Top quad X/Z never change.
    const x0 = x * tileSize;
    const x1 = x0 + tileSize;
    const z0 = z * tileSize;
    const z1 = z0 + tileSize;
    positions.set([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1], c * 5 * 12);
    // Every quad of the cell: top and 4 sides, 4 sheets, 2 pour quads.
    for (const [q, n] of [[c * 5, 5], [SHEET0 + c * 4, 4], [POUR0 + c * 2, 2]] as const) {
      for (let v = q * 4; v < (q + n) * 4; v++) cellXZ.set([x, z], v * 2);
    }
    // Top local uv: the north edge is the frame's top, like the band uvs.
    locals.set([0, 1, 1, 1, 1, 0, 0, 0], c * 5 * 8);
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const uvAttr = new THREE.BufferAttribute(uvs, 2);
  const colorAttr = new THREE.BufferAttribute(colors, 3);
  const shadeAttr = new THREE.BufferAttribute(shades, 1);
  const fgAttr = new THREE.BufferAttribute(fgs, 3);
  const kindAttr = new THREE.BufferAttribute(kinds, 1);
  geometry.setAttribute("position", posAttr);
  geometry.setAttribute("uv", uvAttr);
  geometry.setAttribute("aColor", colorAttr);
  geometry.setAttribute("aShade", shadeAttr);
  geometry.setAttribute("aFg", fgAttr);
  geometry.setAttribute("aKind", kindAttr);
  const localAttr = new THREE.BufferAttribute(locals, 2);
  const foamRectAttr = new THREE.BufferAttribute(foamRects, 4);
  const foamAttr = new THREE.BufferAttribute(foams, 1);
  const foamColorAttr = new THREE.BufferAttribute(foamColors, 3);
  const scrollAttr = new THREE.BufferAttribute(scrolls, 1);
  geometry.setAttribute("aLocal", localAttr);
  geometry.setAttribute("aFoamRect", foamRectAttr);
  geometry.setAttribute("aFoam", foamAttr);
  geometry.setAttribute("aFoamColor", foamColorAttr);
  geometry.setAttribute("aScroll", scrollAttr);
  geometry.setAttribute("aCell", new THREE.BufferAttribute(cellXZ, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  // Bounds cover the grid up to a generous height, since tops move every sync.
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3((width * tileSize) / 2, 0, (height * tileSize) / 2),
    Math.hypot(width * tileSize, height * tileSize, worldUnitsPerStep * 64),
  );

  const fogColor = new THREE.Color(options.fogColor ?? 0x000000);
  const ownUniforms = {
    uAtlas: { value: atlasTex as THREE.Texture | null },
    uHasAtlas: { value: atlasTex ? 1 : 0 },
    uSurfaceLight: { value: options.surfaceLight ?? 0.85 },
    uFogColor: { value: fogColor },
    uFogNear: { value: options.fogNear ?? tileSize * 6 },
    uFogFar: { value: options.fogFar ?? tileSize * 16 },
    uVoxelShade: { value: 1 },
    uTime: { value: 0 },
    uLensCut: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: VOXEL_VERT,
    fragmentShader: VOXEL_FRAG,
    lights: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...renderer.cellLightUniforms, ...ownUniforms },
    // Glyph pixels and sides are opaque; only a translucent shade (background), foam and sheets blend.
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  renderer.scene.add(mesh);

  // Per cell, from the last sync: its look and band (or null), and its shown frame.
  const cellLook: (ResolvedLook | null)[] = new Array(cellCount).fill(null);
  const cellBand: (ResolvedBand | null)[] = new Array(cellCount).fill(null);
  const cellFrame = new Int16Array(cellCount).fill(-1);
  // Cells whose band has more than one frame and a non-zero frameMs.
  let animated: number[] = [];

  /** Writes a cell's top uvs for `frame`, and whether the top is textured (an unknown frame draws flat). */
  function writeTopUv(c: number, frame: number): void {
    const band = cellBand[c];
    const rect = band && atlasTex ? band.rects[frame] : null;
    const base = c * 5 * 8;
    const v0 = c * 5 * 4;
    const look = cellLook[c]!;
    kinds.fill(rect ? 0 : 1, v0, v0 + 4);
    // Textured: the shade's alpha beneath the glyph (-1: none, transparent texels cut out).
    // Flat: the shade at its opacity, or opaque grey without a shade.
    shades.fill(rect ? (look.shade ? look.shadeOpacity : -1) : look.shade ? look.shadeOpacity : 1, v0, v0 + 4);
    if (!rect) {
      uvs.fill(0, base, base + 8);
      return;
    }
    // Tiny inset so nearest sampling at the frame's edge never reads the neighbour.
    const ex = texelU * 0.01;
    const ey = texelV * 0.01;
    const u0 = rect.x + ex;
    const u1 = rect.x + rect.w - ex;
    const vTop = rect.y + rect.h - ey;
    const vBot = rect.y + ey;
    // (x0,z0) (x1,z0) (x1,z1) (x0,z1): north edge is the frame's top.
    uvs.set([u0, vTop, u1, vTop, u1, vBot, u0, vBot], base);
  }

  function frameAt(c: number, now: number): number {
    const look = cellLook[c]!;
    const band = cellBand[c]!;
    const n = band.rects.length;
    if (n <= 1 || look.frameMs <= 0) return 0;
    const f = Math.floor(now / look.frameMs + phase[c]! * n);
    return ((f % n) + n) % n;
  }

  function topY(i: number, level: number): number {
    return (field.floorElevation[i]! + level / levelsPerStep) * worldUnitsPerStep;
  }

  const levels = new Int32Array(width * height);

  // ── Foam state, per open cell ──
  const foamFadeMs = Math.max(0, options.foamFadeMs ?? DEFAULT_VOXEL_FOAM_FADE_MS);
  // The fall mask the cell shows (kept while it fades).
  const foamMask = new Uint8Array(cellCount);
  // The fluid type whose foam look the cell uses (0 = none).
  const foamType = new Uint8Array(cellCount);
  // 1 = marked in the last setFoam (full strength); 0 = fading or off.
  const foamTarget = new Uint8Array(cellCount);
  // While fading: the strength it started from and when (clock ms).
  const fadeFrom = new Float32Array(cellCount);
  const fadeStart = new Float64Array(cellCount);
  const foamFrame = new Int16Array(cellCount).fill(-1);
  // Source pours (setPours), with their own fade: 1 = listed in the last
  // setPours; the type, height (levels above the floor) and edge bit it shows
  // (kept while it fades); the fade's start strength and time; the shown frame.
  const pourTarget = new Uint8Array(cellCount);
  const pourType = new Uint8Array(cellCount);
  const pourHeight = new Float32Array(cellCount);
  const pourEdge = new Uint8Array(cellCount);
  const pourFadeFrom = new Float32Array(cellCount);
  const pourFadeStart = new Float64Array(cellCount);
  const pourFrame = new Int16Array(cellCount).fill(-1);
  // Cells fading out (cliff foam or pour), and cells whose foam frames animate.
  let fading: number[] = [];
  let foamAnimated: number[] = [];

  function foamLookOf(t: number): ResolvedFoam | null {
    return t > 0 ? (looks.get(t)?.foam ?? null) : null;
  }

  /** The type whose foam a cell marked with `mask` uses: the landing cell's when wet, else a wet upper cell's; 0 = none foams. */
  function pickFoamType(c: number, mask: number): number {
    const i = cells[c]!;
    const wet = (k: number): boolean => fluidLevel(field.mass[k]!, levelsPerStep) > 0;
    if (wet(i)) return foamLookOf(field.cellType[i]!) ? field.cellType[i]! : 0;
    for (const needWet of [true, false]) {
      for (let n = 0; n < 4; n++) {
        if (!(mask & (1 << n))) continue;
        const u = neighbours[c * 4 + n]!;
        if (u < 0 || (needWet && !wet(u))) continue;
        if (foamLookOf(field.cellType[u]!)) return field.cellType[u]!;
      }
    }
    return 0;
  }

  function foamStrength(c: number, now: number): number {
    if (foamTarget[c]) return 1;
    if (fadeFrom[c]! <= 0 || foamFadeMs <= 0) return 0;
    return Math.max(0, fadeFrom[c]! * (1 - (now - fadeStart[c]!) / foamFadeMs));
  }

  function pourStrength(c: number, now: number): number {
    if (pourTarget[c]) return 1;
    if (pourFadeFrom[c]! <= 0 || foamFadeMs <= 0) return 0;
    return Math.max(0, pourFadeFrom[c]! * (1 - (now - pourFadeStart[c]!) / foamFadeMs));
  }

  /** Is either of the cell's fades (cliff foam, pour) still running? */
  function isFading(c: number, now: number): boolean {
    return (!foamTarget[c] && foamStrength(c, now) > 0) || (!pourTarget[c] && pourStrength(c, now) > 0);
  }

  function foamFrameAt(c: number, foam: ResolvedFoam, now: number): number {
    const n = foam.rects.length;
    if (n <= 1 || foam.frameMs <= 0) return 0;
    const f = Math.floor(now / foam.frameMs + phase[c]! * n);
    return ((f % n) + n) % n;
  }

  /** Writes one quad's foam frame rect, alpha and colour (`foam` null = none: alpha 0, white). */
  function paintQuad(q: number, foam: ResolvedFoam | null, frame: number, alpha: number): void {
    const rect = foam && atlasTex ? (foam.rects[frame] ?? null) : null;
    const ex = texelU * 0.01;
    const ey = texelV * 0.01;
    const r0 = rect ? rect.x + ex : 0;
    const r1 = rect ? rect.y + ey : 0;
    const r2 = rect ? rect.w - 2 * ex : 0;
    const r3 = rect ? rect.h - 2 * ey : 0;
    const col = foam ? foam.color : [1, 1, 1];
    for (let v = 0; v < 4; v++) {
      foamRects.set([r0, r1, r2, r3], (q * 4 + v) * 4);
      foamColors.set(col, (q * 4 + v) * 3);
    }
    foams.fill(foam ? alpha : 0, q * 4, q * 4 + 4);
  }

  /**
   * Writes a cell's foam attributes (current frame, opacity x strength,
   * colour): its 4 sheets from the cliff foam, its 2 pour quads from the pour,
   * and its top (when shown) from whichever of the two is more opaque.
   */
  function paintFoam(c: number, now: number): void {
    const e = foamStrength(c, now);
    const p = pourStrength(c, now);
    const edge = e > 0 ? foamLookOf(foamType[c]!) : null;
    const pour = p > 0 ? foamLookOf(pourType[c]!) : null;
    const ef = edge ? foamFrameAt(c, edge, now) : 0;
    const pf = pour ? foamFrameAt(c, pour, now) : 0;
    foamFrame[c] = edge ? ef : -1;
    pourFrame[c] = pour ? pf : -1;
    const ea = edge ? edge.opacity * e : 0;
    const pa = pour ? pour.opacity * p : 0;
    const sheetQ = SHEET0 + c * 4;
    for (let n = 0; n < 4; n++) paintQuad(sheetQ + n, edge, ef, ea);
    const pourQ = POUR0 + c * 2;
    paintQuad(pourQ, pour, pf, pa);
    paintQuad(pourQ + 1, pour, pf, pa);
    const usePour = pa > ea;
    const topAlpha = levels[cells[c]!]! > 0 ? Math.max(ea, pa) : 0;
    paintQuad(c * 5, usePour ? pour : edge, usePour ? pf : ef, topAlpha);
  }

  /**
   * Places (or hides) a cell's 4 falling sheets and 2 pour quads from the
   * current levels and writes all its foam attributes. Returns whether its
   * foam frames animate.
   */
  function syncFoamCell(c: number, now: number): boolean {
    const i = cells[c]!;
    const strength = foamStrength(c, now);
    if (strength <= 0 && foamMask[c]) {
      // A finished fade: forget the mask.
      foamMask[c] = 0;
      foamType[c] = 0;
      fadeFrom[c] = 0;
    }
    if (foamTarget[c]) {
      // Types can change under the field (re-picked each sync while marked).
      const t = pickFoamType(c, foamMask[c]!);
      if (t) foamType[c] = t;
    }
    const foam = strength > 0 ? foamLookOf(foamType[c]!) : null;
    const mask = foam ? foamMask[c]! : 0;
    const sheetQ = SHEET0 + c * 4;
    const level = levels[i]!;
    const floor = field.floorElevation[i]! * worldUnitsPerStep;
    const bottom = level > 0 ? topY(i, level) : floor;
    const x = i % width;
    const z = (i - x) / width;
    const x0 = x * tileSize;
    const x1 = x0 + tileSize;
    const z0 = z * tileSize;
    const z1 = z0 + tileSize;
    const scroll = foam && foam.frameMs > 0 ? SHEET_SCROLL_FRAMES * foam.frameMs : 0;
    for (let n = 0; n < 4; n++) {
      const q = sheetQ + n;
      const u = neighbours[c * 4 + n]!;
      let top = -Infinity;
      if (mask & (1 << n) && u >= 0) {
        top = levels[u]! > 0 ? topY(u, levels[u]!) : field.floorElevation[u]! * worldUnitsPerStep;
      }
      if (top - bottom <= 1e-6) {
        kinds.fill(-1, q * 4, q * 4 + 4);
        continue;
      }
      let ax: number, az: number, bx: number, bz: number;
      if (n === 0) [ax, az, bx, bz] = [x0, z0 + SHEET_INSET, x1, z0 + SHEET_INSET];
      else if (n === 1) [ax, az, bx, bz] = [x0, z1 - SHEET_INSET, x1, z1 - SHEET_INSET];
      else if (n === 2) [ax, az, bx, bz] = [x0 + SHEET_INSET, z0, x0 + SHEET_INSET, z1];
      else [ax, az, bx, bz] = [x1 - SHEET_INSET, z0, x1 - SHEET_INSET, z1];
      positions.set([ax, top, az, bx, top, bz, bx, bottom, bz, ax, bottom, az], q * 12);
      const h = (top - bottom) / tileSize;
      locals.set([0, h, 1, h, 1, 0, 0, 0], q * 8);
      kinds.fill(2, q * 4, q * 4 + 4);
      scrolls.fill(scroll, q * 4, q * 4 + 4);
    }
    // The source pour: a finished fade is forgotten, then its quads are placed.
    const ps = pourStrength(c, now);
    if (!pourTarget[c] && ps <= 0 && pourFadeFrom[c]! > 0) {
      pourType[c] = 0;
      pourHeight[c] = 0;
      pourEdge[c] = 0;
      pourFadeFrom[c] = 0;
    }
    const pour = ps > 0 ? foamLookOf(pourType[c]!) : null;
    const pourQ = POUR0 + c * 2;
    const pourTop = floor + (pourHeight[c]! / levelsPerStep) * worldUnitsPerStep;
    if (!pour || pourTop - bottom <= 1e-6) {
      kinds.fill(-1, pourQ * 4, pourQ * 4 + 8);
    } else {
      const w = VOXEL_POUR_WIDTH * tileSize;
      const cx = x0 + tileSize / 2;
      const cz = z0 + tileSize / 2;
      const edgeBit = pourEdge[c]!;
      const spans: [number, number, number, number][] =
        edgeBit === FALL_FROM_N ? [[cx - w / 2, z0 + SHEET_INSET, cx + w / 2, z0 + SHEET_INSET]]
        : edgeBit === FALL_FROM_S ? [[cx - w / 2, z1 - SHEET_INSET, cx + w / 2, z1 - SHEET_INSET]]
        : edgeBit === FALL_FROM_W ? [[x0 + SHEET_INSET, cz - w / 2, x0 + SHEET_INSET, cz + w / 2]]
        : edgeBit === FALL_FROM_E ? [[x1 - SHEET_INSET, cz - w / 2, x1 - SHEET_INSET, cz + w / 2]]
        : [[cx - w / 2, cz, cx + w / 2, cz], [cx, cz - w / 2, cx, cz + w / 2]];
      const u0 = 0.5 - VOXEL_POUR_WIDTH / 2;
      const u1 = 0.5 + VOXEL_POUR_WIDTH / 2;
      const h = (pourTop - bottom) / tileSize;
      const pourScroll = pour.frameMs > 0 ? SHEET_SCROLL_FRAMES * pour.frameMs : 0;
      for (let k = 0; k < 2; k++) {
        const q = pourQ + k;
        const span = spans[k];
        if (!span) {
          kinds.fill(-1, q * 4, q * 4 + 4);
          continue;
        }
        const [ax, az, bx, bz] = span;
        positions.set([ax, pourTop, az, bx, pourTop, bz, bx, bottom, bz, ax, bottom, az], q * 12);
        // A crop of the sheet's local uvs, so texels keep the cliff sheet's size.
        locals.set([u0, h, u1, h, u1, 0, u0, 0], q * 8);
        kinds.fill(2, q * 4, q * 4 + 4);
        scrolls.fill(pourScroll, q * 4, q * 4 + 4);
      }
    }
    paintFoam(c, now);
    const animates = (f: ResolvedFoam | null) => !!f && f.rects.length > 1 && f.frameMs > 0;
    return animates(foam) || animates(pour);
  }

  function sync(): void {
    for (let c = 0; c < cellCount; c++) levels[cells[c]!] = fluidLevel(field.mass[cells[c]!]!, levelsPerStep);
    const now = clock();
    animated = [];
    foamAnimated = [];
    for (let c = 0; c < cellCount; c++) {
      if (syncFoamCell(c, now)) foamAnimated.push(c);
      const i = cells[c]!;
      const level = levels[i]!;
      const quad0 = c * 5;
      if (level === 0) {
        kinds.fill(-1, quad0 * 4, quad0 * 4 + 20);
        cellLook[c] = null;
        cellBand[c] = null;
        cellFrame[c] = -1;
        continue;
      }
      const look = looks.get(field.cellType[i]!) ?? FLAT_GREY;
      let band: ResolvedBand | null = null;
      for (const b of look.bands) if (b.fromLevel <= level) band = b;
      cellLook[c] = look;
      cellBand[c] = band;
      const top = topY(i, level);
      const floor = field.floorElevation[i]! * worldUnitsPerStep;

      // Top quad.
      for (let v = 0; v < 4; v++) positions[(quad0 * 4 + v) * 3 + 1] = top;
      for (let v = 0; v < 4; v++) {
        colors.set(look.base, (quad0 * 4 + v) * 3);
        fgs.set(band ? band.fg : [1, 1, 1], (quad0 * 4 + v) * 3);
      }
      const frame = band ? frameAt(c, now) : 0;
      cellFrame[c] = band ? frame : -1;
      writeTopUv(c, frame);
      if (band && band.rects.length > 1 && look.frameMs > 0) animated.push(c);

      // Side quads: from this top down to whatever is lower across the edge.
      const sideBase = band ? band.side : look.base;
      const sr = sideBase[0] * sideShade;
      const sg = sideBase[1] * sideShade;
      const sb = sideBase[2] * sideShade;
      const x = i % width;
      const z = (i - x) / width;
      const x0 = x * tileSize;
      const x1 = x0 + tileSize;
      const z0 = z * tileSize;
      const z1 = z0 + tileSize;
      for (let n = 0; n < 4; n++) {
        const q = quad0 + 1 + n;
        const nb = neighbours[c * 4 + n]!;
        const across = nb < 0 ? floor : levels[nb]! > 0 ? topY(nb, levels[nb]!) : field.floorElevation[nb]! * worldUnitsPerStep;
        const bottom = Math.max(across, floor);
        if (top - bottom <= 1e-6) {
          kinds.fill(-1, q * 4, q * 4 + 4);
          continue;
        }
        const inset = nb < 0 ? SOLID_INSET : 0;
        let ax: number, az: number, bx: number, bz: number;
        if (n === 0) [ax, az, bx, bz] = [x0, z0 + inset, x1, z0 + inset];
        else if (n === 1) [ax, az, bx, bz] = [x0, z1 - inset, x1, z1 - inset];
        else if (n === 2) [ax, az, bx, bz] = [x0 + inset, z0, x0 + inset, z1];
        else [ax, az, bx, bz] = [x1 - inset, z0, x1 - inset, z1];
        positions.set([ax, top, az, bx, top, bz, bx, bottom, bz, ax, bottom, az], q * 12);
        for (let v = 0; v < 4; v++) {
          const k = q * 4 + v;
          kinds[k] = nb < 0 ? KIND_WALL_SIDE : 1;
          shades[k] = 1;
          colors[k * 3] = sr;
          colors[k * 3 + 1] = sg;
          colors[k * 3 + 2] = sb;
        }
      }
    }
    ownUniforms.uAtlas.value = atlasTex;
    ownUniforms.uHasAtlas.value = atlasTex ? 1 : 0;
    fading = [...new Set(fading)].filter((c) => isFading(c, now));
    posAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    shadeAttr.needsUpdate = true;
    fgAttr.needsUpdate = true;
    kindAttr.needsUpdate = true;
    localAttr.needsUpdate = true;
    foamRectAttr.needsUpdate = true;
    foamAttr.needsUpdate = true;
    foamColorAttr.needsUpdate = true;
    scrollAttr.needsUpdate = true;
  }

  function setFoam(falls: ArrayLike<number> | null): void {
    const now = clock();
    for (let c = 0; c < cellCount; c++) {
      const i = cells[c]!;
      const mask = falls ? (Number(falls[i]) || 0) & 15 : 0;
      const t = mask ? pickFoamType(c, mask) : 0;
      if (t) {
        foamTarget[c] = 1;
        foamMask[c] = mask;
        foamType[c] = t;
        fadeFrom[c] = 1;
        continue;
      }
      if (foamTarget[c]) {
        // Was marked: fade from full strength, keeping the last mask and type.
        foamTarget[c] = 0;
        fadeFrom[c] = 1;
        fadeStart[c] = now;
        if (foamFadeMs > 0) fading.push(c);
      }
    }
    sync();
  }

  function setPours(pours: readonly VoxelPour[] | null): void {
    const now = clock();
    const wantHeight = new Float32Array(cellCount);
    const wantType = new Uint8Array(cellCount);
    const wantEdge = new Uint8Array(cellCount);
    for (const p of pours ?? []) {
      if (!p || typeof p !== "object") continue;
      const { cell, type, height: h } = p;
      if (!Number.isInteger(cell) || cell < 0 || cell >= width * height) continue;
      const c = slot[cell]!;
      if (c < 0) continue;
      if (typeof h !== "number" || !Number.isFinite(h) || h <= 0) continue;
      if (!Number.isInteger(type) || type <= 0 || type > 255 || !foamLookOf(type)) continue;
      if (h <= wantHeight[c]!) continue; // the taller of two on one cell
      const e = Number(p.edge) || 0;
      wantHeight[c] = h;
      wantType[c] = type;
      wantEdge[c] = e === FALL_FROM_N || e === FALL_FROM_S || e === FALL_FROM_W || e === FALL_FROM_E ? e : 0;
    }
    for (let c = 0; c < cellCount; c++) {
      if (wantHeight[c]! > 0) {
        pourTarget[c] = 1;
        pourType[c] = wantType[c]!;
        pourHeight[c] = wantHeight[c]!;
        pourEdge[c] = wantEdge[c]!;
        pourFadeFrom[c] = 1;
        continue;
      }
      if (pourTarget[c]) {
        // Was listed: fade from full strength, keeping its type, height and edge.
        pourTarget[c] = 0;
        pourFadeFrom[c] = 1;
        pourFadeStart[c] = now;
        if (foamFadeMs > 0) fading.push(c);
      }
    }
    sync();
  }

  // Flow and foam frames: swap a cell's uvs only when its frame index
  // changes; fading foam rewrites its alpha each frame until it reaches 0.
  mesh.onBeforeRender = () => {
    const now = clock();
    ownUniforms.uTime.value = now;
    let dirty = false;
    for (const c of animated) {
      const f = frameAt(c, now);
      if (f === cellFrame[c]) continue;
      cellFrame[c] = f;
      writeTopUv(c, f);
      dirty = true;
    }
    if (dirty) {
      uvAttr.needsUpdate = true;
      kindAttr.needsUpdate = true;
      shadeAttr.needsUpdate = true;
    }
    let foamDirty = false;
    for (const c of foamAnimated) {
      const edge = foamStrength(c, now) > 0 ? foamLookOf(foamType[c]!) : null;
      const pour = pourStrength(c, now) > 0 ? foamLookOf(pourType[c]!) : null;
      const ef = edge ? foamFrameAt(c, edge, now) : -1;
      const pf = pour ? foamFrameAt(c, pour, now) : -1;
      if (ef === foamFrame[c] && pf === pourFrame[c]) continue;
      paintFoam(c, now);
      foamDirty = true;
    }
    if (fading.length > 0) {
      let ended = false;
      const kept: number[] = [];
      for (const c of fading) {
        const edgeDone = !foamTarget[c] && fadeFrom[c]! > 0 && foamStrength(c, now) <= 0;
        const pourDone = !pourTarget[c] && pourFadeFrom[c]! > 0 && pourStrength(c, now) <= 0;
        if (edgeDone || pourDone) {
          // Hide the finished sheets or pour (syncFoamCell forgets them).
          ended = true;
          if (!syncFoamCell(c, now)) foamAnimated = foamAnimated.filter((a) => a !== c);
        } else {
          paintFoam(c, now);
        }
        if (isFading(c, now)) kept.push(c);
      }
      fading = kept;
      foamDirty = true;
      if (ended) {
        kindAttr.needsUpdate = true;
        posAttr.needsUpdate = true;
        scrollAttr.needsUpdate = true;
        localAttr.needsUpdate = true;
      }
    }
    if (foamDirty) {
      foamRectAttr.needsUpdate = true;
      foamAttr.needsUpdate = true;
      foamColorAttr.needsUpdate = true;
    }
  };

  sync();

  return {
    mesh,
    material,
    sync,
    setFoam,
    setPours,
    setLook(typeId, look) {
      if (typeId <= 0) return;
      if (look) looks.set(typeId, resolveLook(typeId, look));
      else looks.delete(typeId);
      sync();
    },
    setFog(color, near, far) {
      fogColor.set(color);
      ownUniforms.uFogNear.value = near;
      ownUniforms.uFogFar.value = far;
    },
    setLensCut(distance) {
      ownUniforms.uLensCut.value = Number.isFinite(distance) ? Math.max(0, distance) : 0;
    },
    setSurfaceLight(value) {
      ownUniforms.uSurfaceLight.value = value;
    },
    remove() {
      renderer.scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      atlasTex?.dispose();
      atlasTex = null;
      ownUniforms.uAtlas.value = null;
    },
  };
}
