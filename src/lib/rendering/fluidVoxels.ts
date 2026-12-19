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
//   point lights)), then fogged.
//
// The band and frame are picked on the CPU and written into a per-vertex
// `uv` attribute, so the shader has no per-type uniforms and no limit beyond
// the band/frame caps. The uv buffer is rewritten only when some cell's
// frame changes (checked in `onBeforeRender`) or on `sync()`.

import * as THREE from "three";
import type { FluidField } from "../fluid/fluid";
import { DEFAULT_FLUID_LEVELS_PER_STEP, fluidLevel } from "../fluid/fluid";
import type { DungeonRenderer } from "./dungeonRenderer";
import type { PackedAtlas, PackedSprite } from "./textureLoader";
import { spriteToUvRect } from "./textureLoader";

/** Most bands a voxel fluid look may have; more are cut off with a warning. */
export const MAX_VOXEL_BANDS = 8;
/** Most flow frames a band may have; more are cut off with a warning. */
export const MAX_VOXEL_FRAMES = 8;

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

const VOXEL_VERT = /* glsl */ `
attribute vec3 aColor;
// Top: the shade's alpha (-1 = no shade); sides: 1.
attribute float aShade;
// Top: the band's foreground colour.
attribute vec3 aFg;
// -1 hidden, 0 textured top, 1 flat colour (sides, and tops without a texture).
attribute float aKind;

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vFg;
varying float vShade;
varying float vKind;
varying float vFogDist;
varying vec3 vViewPos;

void main() {
  vUv = uv;
  vFg = aFg;
  vColor = aColor;
  vShade = aShade;
  vKind = aKind;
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

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vFg;
varying float vShade;
varying float vKind;
varying float vFogDist;
varying vec3 vViewPos;

void main() {
  if (vKind < -0.5) discard;
  // Shade/background (or flat, or side) colour and its alpha.
  vec3 color = vColor;
  float alpha = vShade;
  if (vKind < 0.5 && uHasAtlas > 0.5) {
    vec4 texel = texture2D(uAtlas, vUv);
    if (texel.a >= 0.5) {
      // Glyph pixel: the texel tinted by the band's foreground colour, opaque.
      color = texel.rgb * vFg;
      alpha = 1.0;
    }
  }
  if (alpha <= 0.0) discard;
  color *= uSurfaceLight * uVoxelShade;
  {
    vec3 lightAccum = ambientLightColor;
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

interface ResolvedLook {
  /** Shade (background) colour, or null for none. */
  shade: [number, number, number] | null;
  /** The flat colour without bands, and the side colour without a band: the shade, or grey. */
  base: [number, number, number];
  shadeOpacity: number;
  frameMs: number;
  bands: ResolvedBand[];
}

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
  const FLAT_GREY: ResolvedLook = { shade: null, base: GREY, shadeOpacity: 1, frameMs: 0, bands: [] };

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
      const rects = band.frames.map((name) => {
        const sprite = packed?.getByName(name);
        if (!sprite) {
          if (packed) {
            warnOnce(`tile:${name}`, `createVoxelFluidSurface: atlas has no frame "${name}"; it draws flat colour.`);
          }
          return null;
        }
        return spriteToUvRect(sprite);
      });
      const fg: [number, number, number] = band.color ? [band.color[0], band.color[1], band.color[2]] : [1, 1, 1];
      let side: [number, number, number] = shade ?? fg;
      if (!shade && packed) {
        const sprite = packed.getByName(band.frames[0]!);
        const avg = sprite ? frameAverage(band.frames[0]!, sprite) : null;
        if (avg) side = [avg[0] * fg[0], avg[1] * fg[1], avg[2] * fg[2]];
      }
      return { fromLevel: band.fromLevel, rects, fg, side };
    });
    return { shade, base: shade ?? GREY, shadeOpacity, frameMs, bands: resolved };
  }

  for (const [idStr, look] of Object.entries(options.looks)) {
    const id = Number(idStr);
    if (id > 0 && look) looks.set(id, resolveLook(id, look));
  }

  // ── Geometry: per open cell, 1 top quad + 4 side quads (N, S, W, E) ──
  const cells: number[] = [];
  for (let i = 0; i < width * height; i++) if (!field.isSolid[i]) cells.push(i);
  const cellCount = cells.length;
  const quadCount = cellCount * 5;
  const positions = new Float32Array(quadCount * 4 * 3);
  const uvs = new Float32Array(quadCount * 4 * 2);
  const colors = new Float32Array(quadCount * 4 * 3);
  const shades = new Float32Array(quadCount * 4);
  const fgs = new Float32Array(quadCount * 4 * 3).fill(1);
  const kinds = new Float32Array(quadCount * 4).fill(-1);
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
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: VOXEL_VERT,
    fragmentShader: VOXEL_FRAG,
    lights: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...ownUniforms },
    // Glyph pixels and sides are opaque; only a translucent shade (background) blends.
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

  function sync(): void {
    for (let c = 0; c < cellCount; c++) levels[cells[c]!] = fluidLevel(field.mass[cells[c]!]!, levelsPerStep);
    const now = clock();
    animated = [];
    for (let c = 0; c < cellCount; c++) {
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
          kinds[k] = 1;
          shades[k] = 1;
          colors[k * 3] = sr;
          colors[k * 3 + 1] = sg;
          colors[k * 3 + 2] = sb;
        }
      }
    }
    ownUniforms.uAtlas.value = atlasTex;
    ownUniforms.uHasAtlas.value = atlasTex ? 1 : 0;
    posAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    shadeAttr.needsUpdate = true;
    fgAttr.needsUpdate = true;
    kindAttr.needsUpdate = true;
  }

  // Flow frames: swap a cell's top uvs only when its frame index changes.
  mesh.onBeforeRender = () => {
    if (animated.length === 0) return;
    const now = clock();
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
  };

  sync();

  return {
    mesh,
    material,
    sync,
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
