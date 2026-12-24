import * as THREE from "three";
import { CELL_LIGHT_GLSL } from "./cellLighting";

/**
 * basicLighting.ts
 *
 * GLSL shader chunks for the dungeon atlas renderer. Two lighting passes run
 * in sequence in the fragment shader, both always active when an atlas is used:
 *
 *   1. Ambient occlusion (AO) — baked per-face corner values darken geometry
 *      where walls, floors, and ceilings meet. Intensity is controlled by the
 *      uAoIntensity uniform (0 = disabled, 1 = maximum darkening). Set via
 *      ambientOcclusion option on createDungeonRenderer. With uAoCornerMode = 1
 *      (ambientOcclusionMode: "corners") the corner values are 0 only at real
 *      inner corners and the shade is worked out per fragment, fading out over
 *      half a cell, so flat walls and corridor floors keep full brightness.
 *
 *   2. Directional surface lighting — a per-surface brightness multiplier that
 *      makes depth and orientation readable without dynamic lights:
 *        - Walls: 0.9–1.1, scaled by abs(dot(face_normal, camera_forward)).
 *          Walls you face head-on are brighter (1.1); side walls are darker (0.9).
 *        - Floor: fixed 0.85
 *        - Ceiling: fixed 0.95
 *      This is always on; there is no runtime toggle.
 *
 *   3. Bump lighting (only when the material defines NORMAL_MAP) — a torch
 *      raised above the camera shades each texel by its tangent-space normal
 *      from uNormalAtlas (scaled by uBumpAmount) relative to the flat face.
 *      Flat texels and amount 0 are an exact no-op. Without the define the
 *      shader is the same as before.
 *
 * When the material defines PALETTE_BANDS ('paletteBands' lighting mode), all
 * of the above — plus scene lights, sky tint and smooth fog — are skipped.
 * Every sampled tile is instead swapped for its light-level variant (see
 * paletteBands.ts), overlays composite with a binary alpha test, and dark
 * cells are drawn flat in uFogColor, so only palette colours reach the screen.
 *
 * WebGL attribute slot budget: 16 total.
 *   Built-ins used by Three.js InstancedMesh:
 *     position (1) + uv (1) + instanceMatrix/mat4 (4) = 6
 *   Custom attributes: aUvRect(1) + aSurface(1) + aAoCorners(1) + aCellFace(1) + aRowIndex(1) + aTileId(1) = 6
 *   Total used: 12 / 16 — 4 slots remain for future attributes.
 *   (NORMAL_MAP adds no attributes: its tangent frame comes from the instance
 *   matrix, passed to the fragment shader as 3 vec3 varyings.)
 *   Each vec2/vec3/vec4 attribute occupies exactly 1 WebGL slot regardless of component count.
 */

/**
 * Atlas vertex shader.
 *
 * Responsibilities (in order):
 *   1. Clip UV height for partial-height skirt panels (aSurface.z = uvHeightScale).
 *   2. Select the AO corner value for this vertex from aAoCorners, and pass all
 *      four corners and the raw UV through for the per-fragment corner mode.
 *   3. Rotate the tile UV in 90° steps (aSurface.y = uvRotation).
 *   4. Map local UV into the atlas rect (aUvRect.xy = origin, aUvRect.zw = size).
 *   5. Compute cell-relative overlay UV (aCellFace.xy / uDungeonSize).
 *   6. (Height offset removed — now baked into instance matrices upstream.)
 *   7. Compute vFacingLight: fixed for floors/ceilings, dot-product for walls.
 *   8. Output fog distance as eye-space length.
 *   9. Pass the row index through for per-row base overrides.
 *  10. Pass the base tile ID, the light-grid UV (the open cell the face is
 *      lit from) and a wall flag through for 'paletteBands' lighting.
 *  11. With NORMAL_MAP defined: the view-space tangent frame (texture +u,
 *      texture +v, face normal) for the bump shade, turned by the UV rotation.
 */
export const BASIC_ATLAS_VERT = /* glsl */ `
// ── Per-instance atlas UV rect ────────────────────────────────────────────────
// Atlas tile UV rect packed as a single vec4 (1 slot).
//   .xy = rect origin (uvX, uvY)   .zw = rect size (uvW, uvH)
// Packing four floats into one vec4 saves 3 attribute slots vs. separate floats.
attribute vec4 aUvRect;

// ── Per-instance geometry + UV transform ─────────────────────────────────────
// Three per-face scalars packed into one vec3 (1 slot, saves 2 vs. 3 floats).
//   .x = heightOffset   — formerly a world-space Y shift; now baked into instance matrix (not read by shader)
//   .y = uvRotation     — UV rotation index: 0=0°, 1=90°CCW, 2=180°, 3=270°CCW
//   .z = uvHeightScale  — fraction of tile height to show, top-aligned [0,1];
//                         skirt panels use < 1 so brick rows keep aspect ratio
attribute vec4 aSurface;

// ── Per-instance overlay / lighting data ─────────────────────────────────────
// Pre-baked ambient-occlusion corner values in face-local UV order:
//   .x = top-left (uv 0,1), .y = top-right (uv 1,1)
//   .z = bot-left (uv 0,0), .w = bot-right (uv 1,0)
// Each component in [0,1]: 1 = fully lit, 0 = fully occluded.
// Computed once at dungeon-build time from the solid map; see computeFaceAO().
// Floors/ceilings use 8-neighbour sampling; walls use the two horizontal
// neighbours on each side. Skirt faces default to 1.0 (always fully lit).
attribute vec4 aAoCorners;

// Grid cell + face normal packed as a single vec4 (1 slot, saves 1 vs. 2×vec2).
//   .xy = grid cell (column, row) — used to index into uOverlayLookup
//   .zw = XZ outward face normal  — non-zero only for wall faces:
//           North (0, 1)  South (0,-1)  West (1, 0)  East (-1, 0)
//         Floor/ceiling carry (0,0) and use uSurfaceLight directly.
attribute vec4 aCellFace;

// Per-instance row index for skirt and panel geometry (1 slot).
// 0 = row closest to the anchor point (wall top for sky panels and ceil skirts,
// wall bottom for floor skirts, ceiling for ceiling panels). Unused faces get 0.
// Used by the fragment shader to select the base override for that row.
attribute float aRowIndex;

// Per-instance atlas tile ID of the base texture (1 slot). -1 = unknown.
// Only read when PALETTE_BANDS is defined, to swap in light-level variants.
attribute float aTileId;

// Per-instance multiply tint (1 slot): .rgb = colour 0..1, .a = strength 0..1.
// Zero strength = untinted. buildInstancedMesh always supplies it (zeros).
attribute vec4 aTint;

// ── Uniforms ──────────────────────────────────────────────────────────────────
// Width and height of the dungeon grid in cells. Used to normalise aCellFace.xy
// into [0,1] UV space for the overlay lookup texture.
uniform vec2 uDungeonSize;

// Dungeon grid size for the palette-band light-level lookup. Kept separate from
// uDungeonSize because door materials never receive a real uDungeonSize.
uniform vec2 uLightGridSize;

// Camera forward direction projected onto the XZ plane, updated every RAF tick.
// Computed in dungeonRenderer.ts as (-sin(curYaw), -cos(curYaw)).
// Only read by the directional-lighting branch (uSurfaceLight < 0).
uniform vec2 uCamDir;

// Directional surface lighting mode per material:
//   >= 0 : fixed brightness multiplier applied to all pixels on this surface
//           (floor and ceiling use this path; value set via surfaceLighting option)
//    < 0 : use the camera-angle formula for walls/skirts (see uWallLightMin/Max)
uniform float uSurfaceLight;

// Wall directional lighting range. Only used when uSurfaceLight < 0.
//   uWallLightMin : brightness when wall normal is perpendicular to camera (side wall)
//   uWallLightMax : brightness when wall normal is parallel   to camera (facing wall)
// Formula: vFacingLight = uWallLightMin + abs(dot(aCellFace.zw, uCamDir)) * (uWallLightMax - uWallLightMin)
// Defaults: min=0.9, max=1.1  →  range [0.9, 1.1]
uniform float uWallLightMin;
uniform float uWallLightMax;

// 1 = this material's faces are seen from both sides (a door pane): the
// palette-band light cell is taken on whichever side of each face the camera
// is on, by flipping the face normal per instance when the camera is behind it.
// 0 (default) = always the normal's side (walls; their backs are culled).
uniform float uLightFromViewSide;

// Placed-light map (cellLighting.ts): the level size in cells and the world
// size of a cell, to find this vertex's place inside its lit cell.
uniform vec2  uCellLightGrid;
uniform float uCellTileSize;

// ── Varyings ──────────────────────────────────────────────────────────────────
varying vec2  vAtlasUv;     // Final atlas UV after rect mapping + rotation
varying vec2  vTileOrigin;  // Top-left corner of the atlas tile rect (for clamping)
varying vec2  vTileSize;    // Width/height of the atlas tile rect (for clamping)
varying vec2  vLocalUv;     // Local UV within the tile [0,1]² after rotation
varying vec2  vOverlayUv;   // UV into the overlay lookup texture
varying float vFogDist;     // Eye-space distance used for linear fog
varying float vAo;          // Interpolated AO value for this fragment [0,1]
varying vec4  vAoCorners;   // All four AO corners: tl, tr, bl, br (corner mode)
varying vec3  vFaceUv;      // Raw face UV (before clip and rotation); .z = 1 on a vertical face
varying float vFacingLight; // Directional surface brightness multiplier
varying vec3  vViewPos;     // Eye-space position for scene point light attenuation
varying float vRowIndex;    // Row index forwarded to fragment for per-row base override
varying float vTileId;      // Base atlas tile ID (palette-band variant lookup)
varying vec2  vLightUv;     // UV into the palette-band light-level texture
varying vec4  vTint;        // Per-instance multiply tint (rgb) + strength (a)
varying float vIsWall;      // 1 for wall/skirt faces (read the G wall level), 0 for floor/ceiling
varying vec2  vCellLightUv; // UV into the placed-light map, inside the lit cell's own four texels
#ifdef NORMAL_MAP
varying vec3 vBumpT; // view-space texture +u axis (after the UV rotation)
varying vec3 vBumpB; // view-space texture +v axis
varying vec3 vBumpN; // view-space face normal (plane +Z)
#endif

void main() {
  // ── 1. Clip UV height for partial skirt panels ─────────────────────────────
  // Scale the Y axis of the UV BEFORE any rotation so the clip always acts on
  // the physical vertical axis of the face, regardless of rotation.
  float hs = clamp(aSurface.z, 0.0, 1.0);
  float uvOffset = aSurface.w;
  vec2 localUv = vec2(uv.x, uv.y * hs + uvOffset);

  // ── 2. Select per-corner AO value for this vertex ─────────────────────────
  // aAoCorners stores one float per corner in face-local UV space.
  // We select by raw (pre-rotation) UV quadrant so corners stay consistent
  // across all rotation modes. The GPU then interpolates vAo between vertices.
  if      (uv.x < 0.5 && uv.y >= 0.5) vAo = aAoCorners.x; // top-left
  else if (uv.x >= 0.5 && uv.y >= 0.5) vAo = aAoCorners.y; // top-right
  else if (uv.x < 0.5 && uv.y <  0.5) vAo = aAoCorners.z; // bottom-left
  else                                  vAo = aAoCorners.w; // bottom-right
  // Vertical faces are told by the instance's own normal: skirts carry no
  // aCellFace normal, so vIsWall doesn't cover them.
  vAoCorners = aAoCorners;
  vFaceUv    = vec3(uv, abs(normalize((instanceMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz).y) < 0.5 ? 1.0 : 0.0);

  // ── 3. Rotate UV within the tile (0=0°, 1=90°CCW, 2=180°, 3=270°CCW) ──────
  int iRot = int(floor(aSurface.y + 0.5));
  if (iRot == 1)      localUv = vec2(localUv.y, 1.0 - localUv.x);
  else if (iRot == 2) localUv = vec2(1.0 - localUv.x, 1.0 - localUv.y);
  else if (iRot == 3) localUv = vec2(1.0 - localUv.y, localUv.x);

  vLocalUv = localUv;

  // ── 4. Map local UV into the atlas rect ────────────────────────────────────
  vTileOrigin = aUvRect.xy;
  vTileSize   = aUvRect.zw;
  vAtlasUv    = vTileOrigin + localUv * vTileSize;

  // ── 5. Overlay UV: cell-centre in normalised dungeon-grid space ────────────
  // Adding 0.5 moves from corner to centre of the cell so the lookup texture
  // is sampled at the right texel for this grid cell.
  vOverlayUv = (aCellFace.xy + 0.5) / uDungeonSize;

  // ── 6. World position ─────────────────────────────────────────────────────
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);

  // ── 7. Fog distance (eye-space length) ────────────────────────────────────
  vec4 eyePos = viewMatrix * worldPos;
  vFogDist    = length(eyePos.xyz);
  vViewPos    = eyePos.xyz;

  // ── 8. Directional surface lighting ───────────────────────────────────────
  // For walls (uSurfaceLight < 0): brightness depends on how directly the wall
  // faces the camera. abs() makes back-facing walls identical to front-facing.
  //   dot = ±1 → wall perpendicular to view → uWallLightMax (e.g. 1.1, bright)
  //   dot =  0 → wall parallel to view      → uWallLightMin (e.g. 0.9, dim)
  // For flat surfaces (uSurfaceLight >= 0): uSurfaceLight is used directly
  // (floor=0.85, ceiling=0.95 by default; configurable via surfaceLighting option).
  if (uSurfaceLight < 0.0) {
    vFacingLight = uWallLightMin + abs(dot(aCellFace.zw, uCamDir)) * (uWallLightMax - uWallLightMin);
  } else {
    vFacingLight = uSurfaceLight;
  }

  // ── 9. Row index pass-through ──────────────────────────────────────────────
  vRowIndex = aRowIndex;

  // ── 10. Palette-band light cell ────────────────────────────────────────────
  // Walls store the solid cell behind them; stepping along the outward normal
  // gives the open cell the face is seen (and lit) from. Floors/ceilings have
  // a zero normal and use their own cell. Walls read the wall-face level (G),
  // which includes PaletteBandsOptions.wallDistanceOffset.
  // A two-sided face (uLightFromViewSide) seen from behind is lit from the
  // cell on the camera's side instead. Decided per instance (from the face's
  // centre), so every vertex of one face reads the same cell.
  vec2 lightN = aCellFace.zw;
  if (uLightFromViewSide > 0.5) {
    vec3 faceCentre = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    if (dot(cameraPosition.xz - faceCentre.xz, lightN) < 0.0) lightN = -lightN;
  }
  vTileId  = aTileId;
  vTint    = aTint;
  vLightUv = (aCellFace.xy + lightN + 0.5) / uLightGridSize;
  vIsWall  = (aCellFace.z != 0.0 || aCellFace.w != 0.0) ? 1.0 : 0.0;

  // Placed lights read the same open cell. The map holds a 2x2 texel block per
  // cell; the UV stays between the block's texel centres, so the linear filter
  // never blends in another cell's light.
  // A floor step stands on the edge between its own cell and the lower one it is
  // seen from. Open neighbours have the same light along their shared edge, so
  // its own cell gives the lower cell's light there.
  vec2 litCell = aCellFace.xy + lightN;
  vec2 inCell  = clamp(worldPos.xz / uCellTileSize - litCell, 0.0, 1.0);
  vCellLightUv = (litCell * 2.0 + 0.5 + inCell) / (2.0 * uCellLightGrid);

  // ── 11. Bump tangent frame (NORMAL_MAP only) ───────────────────────────────
  // Every atlas mesh is an InstancedMesh of a unit PlaneGeometry (normal +Z),
  // and makeFaceMatrix composes rotation × scale (w, h, 1), so the matrix
  // columns are orthogonal and non-zero. The texture axes are the plane axes
  // turned by the same iRot that maps uv to localUv (step 3). The skirt UV
  // clip only scales and offsets v, so it doesn't change direction.
#ifdef NORMAL_MAP
  mat3 mv = mat3(viewMatrix * modelMatrix * instanceMatrix);
  vec3 pT = normalize(mv[0]);
  vec3 pB = normalize(mv[1]);
  vBumpN  = normalize(mv[2]);
  if      (iRot == 1) { vBumpT =  pB; vBumpB = -pT; }
  else if (iRot == 2) { vBumpT = -pT; vBumpB = -pB; }
  else if (iRot == 3) { vBumpT = -pB; vBumpB =  pT; }
  else                { vBumpT =  pT; vBumpB =  pB; }
#endif

  gl_Position = projectionMatrix * eyePos;
}
`;

/**
 * Atlas fragment shader.
 *
 * Rendering pipeline (in order):
 *   1. Base tile sample    — atlas texture at the rect mapped by the vertex shader.
 *   2. Surface-painter overlays — up to 4 overlay tile IDs blended over the base
 *      (walls, floors, ceilings separately via uOverlayLookup).
 *   3. Skirt overlays      — up to 4 additional overlay IDs for skirt/edge panels
 *      (uSkirtLookup, same RGBA encoding as the surface-painter lookup).
 *   4. Ambient occlusion   — corner-darkening via vAo × uAoIntensity; with
 *                            uAoCornerMode = 1, a per-fragment shade from the
 *                            real inner corners (vAoCorners) instead of vAo.
 *   5. Directional lighting — surface-orientation brightness via vFacingLight.
 *   5.2 Bump               — only with NORMAL_MAP defined: a torch raised
 *                            uBumpLightRise above the camera shades the
 *                            texel's tangent-space normal (uNormalAtlas, scaled
 *                            by uBumpAmount, composited through the overlays
 *                            by their alpha) relative to the flat face.
 *                            Flat texels and amount 0 give exactly 1.0.
 *   5.5 Sky light tint     — multiplicative RGB tint (uSkyLightColor); white = no-op.
 *                            Non-white only on sky-panel faces (outsideLight option).
 *   6. Lights              — scene ambient (× uCellAmbient) plus the placed-light
 *                            map (uCellLight), capped at full brightness, then
 *                            scene point lights.
 *   7. Fog                 — linear blend to uFogColor over [uFogNear, uFogFar].
 *
 * With PALETTE_BANDS defined, steps 1–3 sample light-level variants of each
 * tile (looked up per cell from uLightLevel/uVariantLookup), overlays use a
 * binary alpha test, and steps 4–7 are replaced by a flat output: the variant
 * colour, or uFogColor for cells past the last band.
 */
export const BASIC_ATLAS_FRAG = /* glsl */ `
#include <common>
#include <lights_pars_begin>

// ── Uniforms ──────────────────────────────────────────────────────────────────
uniform sampler2D uAtlas;
// Half-texel size of the atlas texture, used to inset UV clamp bounds and
// prevent sampling the adjacent tile across a texel boundary.
uniform vec2  uTexelSize;
uniform vec3  uFogColor;
uniform float uFogNear;
uniform float uFogFar;

// Ambient occlusion intensity in [0,1].
//   0   = AO disabled (mix term is always 1.0; zero cost).
//   0.75 = default when ambientOcclusion: true.
//   1   = fully-occluded corners go black.
// Applied as: color *= mix(1 - uAoIntensity, 1.0, vAo)
uniform float uAoIntensity;
// 0 = soft: the interpolated vAo. 1 = corners: only real inner corners darken,
// worked out per fragment from vAoCorners.
uniform float uAoCornerMode;

// Sky / outside light color tint applied at step 5.5.
// Non-white only when outsideLight.color is set by the caller.
uniform vec3 uSkyLightColor;

// Per-cell ceiling height lookup for floor/skirt materials.
// Carries ceilingHeightOffset (R8 DataTexture): raw 0 = open-sky sentinel → 0.0 in sampler.
// Defaults to a 1×1 full-value (1.0) pixel — never triggers tinting on materials
// that don't need it (walls, ceiling, sky panels already handle their own tinting).
uniform sampler2D uCeilHeightLookup;
// 0.0 = apply uSkyLightColor unconditionally (sky panels — always tinted).
// 1.0 = gate by uCeilHeightLookup: only tint cells where ceilHeight ≈ 0 (open sky).
uniform float uSkyFromLookup;

// Placed lights: 2W×2H map of the light at each open cell's corners
// (cellLighting.ts), and the scale on the scene's ambient light. The defaults,
// a 1×1 zero texture and 1.0, change nothing.
uniform sampler2D uCellLight;
uniform vec2      uCellLightGrid;
uniform float     uCellAmbient;

// ── Surface-painter overlay system ───────────────────────────────────────────
// Each grid cell can have up to 4 atlas tile IDs composited over the base tile.
// uOverlayLookup: W×H Uint8 RGBA DataTexture — one texel per dungeon cell.
//   Each RGBA channel encodes one overlay tile ID (0 = empty slot).
//   Separate textures exist for floor, wall, and ceiling surfaces.
// uTileUvLookup:  1D Float RGBA DataTexture — one texel per tile ID.
//   Each texel stores (uvX, uvY, uvW, uvH) for that tile in atlas UV space.
//   Indexed by tile ID; enables the overlay system to look up any tile's UV.
// uTileUvCount:   width of uTileUvLookup (= max tile ID + 1).
uniform sampler2D uOverlayLookup;
uniform sampler2D uTileUvLookup;
uniform float     uTileUvCount;

// Per-cell skirt overlay slots — same RGBA encoding as uOverlayLookup.
// Applied only to skirt/edge panel meshes via a separate lookup texture.
// Defaults to a 1×1 zero texture (no-op) when skirt overrides are not in use.
uniform sampler2D uSkirtLookup;

// Per-cell per-row base texture override (W×H RGBA DataTexture).
//   Each RGBA channel = tile ID for rows 0–3. Non-zero: use that tile as the
//   base instead of the geometry's own aUvRect. Defaults to a 1×1 zero texture
//   (no-op) for surfaces that don't use per-row base overrides.
uniform sampler2D uBaseOverride;

// ── Palette-band lighting (only read when PALETTE_BANDS is defined) ──────────
// uLightLevel:    W×H Uint8 RGBA DataTexture — R = light level of each cell
//                 (0 = brightest variant, uLevelCount = dark → uFogColor),
//                 G = level for wall faces lit from that cell (R plus the
//                 wall distance offset).
// uVariantLookup: tileCount × levels Float RGBA DataTexture — R = variant
//                 tile ID + 1 for (tile ID, level); 0 = no variant, draw as-is.
// uLevelCount:    number of lit levels (height of uVariantLookup).
uniform sampler2D uLightLevel;
uniform sampler2D uVariantLookup;
uniform float     uLevelCount;

// ── Varyings (from vertex shader) ─────────────────────────────────────────────
varying vec2  vAtlasUv;     // Final atlas UV after rect mapping + rotation
varying vec2  vTileOrigin;  // Top-left of the atlas tile rect (for clamping)
varying vec2  vTileSize;    // Width/height of the atlas tile rect (for clamping)
varying vec2  vLocalUv;     // Local UV within the tile [0,1]² after rotation
varying vec2  vOverlayUv;   // UV into the overlay / skirt lookup textures
varying float vFogDist;     // Eye-space distance for fog
varying float vAo;          // Interpolated AO corner value [0,1]
varying vec4  vAoCorners;   // All four AO corners: tl, tr, bl, br (corner mode)
varying vec3  vFaceUv;      // Raw face UV; .z = 1 on a vertical face
varying float vFacingLight; // Directional surface brightness multiplier
varying vec3  vViewPos;     // Eye-space position for scene point light attenuation
varying float vRowIndex;    // Row index for per-row base override lookup
varying float vTileId;      // Base atlas tile ID (-1 = unknown)
varying vec2  vLightUv;     // UV into uLightLevel for this face's lit cell
varying vec4  vTint;        // Per-instance multiply tint rgb + strength (0 = none)
varying float vIsWall;      // 1 = wall/skirt face (use G wall level), 0 = floor/ceiling
varying vec2  vCellLightUv; // UV into uCellLight for this face's lit cell

#ifdef NORMAL_MAP
// ── Normal-mapped bump lighting (only when NORMAL_MAP is defined) ────────────
// uNormalAtlas:   tangent-space normals in the colour atlas's layout.
//                 R = 128 + x·127 (texture right), G = 128 + y·127 (texture
//                 up); 128 = exactly 0, so (128,128) is flat.
// uBumpAmount:    scales every normal's tilt (0 = flat, 1 = as encoded).
// uBumpLightRise: view-space height of the bump light above the camera.
uniform sampler2D uNormalAtlas;
uniform float     uBumpAmount;
uniform float     uBumpLightRise;
varying vec3 vBumpT; // view-space texture +u axis
varying vec3 vBumpB; // view-space texture +v axis
varying vec3 vBumpN; // view-space face normal
// Tangent-space normal xy of the current fragment, composited like the colour.
vec2 gBumpXY = vec2(0.0);
vec2 bumpXY(vec4 texel) { return (texel.rg * 255.0 - 128.0) / 127.0; }
vec2 decodeBump(vec2 uv) { return bumpXY(texture2D(uNormalAtlas, uv)); }
#endif

#ifdef MIPMAPS
// ── Smaller texture levels (only when MIPMAPS is defined) ────────────────────
// uAtlas then holds levels 0..2 with premultiplied alpha, uNormalAtlas levels
// 0..2. Magnified texels stay nearest. A minified fragment averages up to 4
// samples along the direction its surface is squashed in, each blended between
// texels and levels, so the level only has to suit the other direction.
#define MAX_TAPS 4
#define FADE_END 1.5 // base texels per pixel where the nearest look has fully faded out
vec2 gLocalDx; // screen derivatives of vLocalUv, taken before any branch or discard
vec2 gLocalDy;

// How to sample one tile at this fragment. Lengths are in base texels.
struct Mip {
  vec2  pos;   // vLocalUv in the atlas
  vec2  major; // the longer side of the pixel's footprint
  vec2  lo;    // bounds that keep blending on this tile's own texels
  vec2  hi;
  vec2  nearLo; // the same for a nearest base sample
  vec2  nearHi;
  float lod;
  float taps;
  float fade;  // 0 = nearest base texel, 1 = blended
};

Mip mipOf(vec4 rect) {
  Mip m;
  vec2 org  = rect.xy / uTexelSize;
  vec2 span = rect.zw / uTexelSize;
  vec2 dx   = gLocalDx * span;
  vec2 dy   = gLocalDy * span;
  float lx  = length(dx);
  float ly  = length(dy);
  float big = max(lx, ly);
  m.pos   = org + vLocalUv * span;
  m.major = lx > ly ? dx : dy;
  m.fade  = smoothstep(1.0, FADE_END, big);
  float want = max(max(min(lx, ly), big / float(MAX_TAPS)), 1e-4);
  m.taps = clamp(ceil(big / want - 0.01), 1.0, float(MAX_TAPS));
  // Never exactly 0, which would pick the nearest filter.
  m.lod  = clamp(log2(want), 0.001, 2.0);
  // A level texel covers s base texels. Stopping at the centre of the first and
  // last one holding this tile's pixels, on both levels involved, blends
  // nothing from outside the tile.
  vec2 p0  = floor(org + 0.5);              // first base texel
  vec2 p1  = floor(org + span + 0.5) - 1.0; // last
  float s0 = exp2(floor(m.lod));
  float s1 = exp2(ceil(m.lod));
  m.lo = max((floor(p0 / s0) + 0.5) * s0, (floor(p0 / s1) + 0.5) * s1);
  m.hi = min((floor(p1 / s0) + 0.5) * s0, (floor(p1 / s1) + 0.5) * s1);
  m.nearLo = org + 0.5;
  m.nearHi = org + span - 0.5;
  return m;
}

vec2 tapPos(Mip m, int i) {
  return m.pos + m.major * ((float(i) + 0.5) / m.taps - 0.5);
}

vec4 nearTexel(sampler2D tex, Mip m, vec2 pos) {
  return textureLod(tex, clamp(pos, m.nearLo, m.nearHi) * uTexelSize, 0.0);
}

vec4 sampleMip(sampler2D tex, Mip m) {
  vec4 near = vec4(0.0);
  if (m.fade < 1.0) near = nearTexel(tex, m, m.pos);
  if (m.fade <= 0.0) return near;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < MAX_TAPS; i++) {
    if (float(i) >= m.taps) break;
    sum += textureLod(tex, max(min(tapPos(m, i), m.hi), m.lo) * uTexelSize, m.lod);
  }
  return mix(near, sum / m.taps, m.fade);
}

vec4 sampleRect(vec4 rect) {
  vec4 c = sampleMip(uAtlas, mipOf(rect));
  return vec4(c.rgb / max(c.a, 1e-4), c.a);
}

#ifdef NORMAL_MAP
vec2 bumpRect(vec4 rect) { return bumpXY(sampleMip(uNormalAtlas, mipOf(rect))); }
#endif

// Whether alpha a, from sampleRect(rect), is a hole. An opaque surface draws
// any texel with some alpha, however faint, so a blended hole edge is cut where
// it is half covered: at half the alpha its base texels have there. What stays
// gets those texels' alpha: nothing blends an opaque surface, so a part-covered
// alpha would let the page behind the canvas show through.
bool isHole(inout float a, vec4 rect) {
  if (a < 0.01) return true;
#ifdef OPAQUE
  if (a > 0.999) return false;
  Mip m = mipOf(rect);
  if (m.fade <= 0.0) return false;
  float most = 0.0;
  for (int i = 0; i < MAX_TAPS; i++) {
    if (float(i) >= m.taps) break;
    most = max(most, nearTexel(uAtlas, m, tapPos(m, i)).a);
  }
  if (most < 0.01 || a < 0.5 * most) return true;
  a = most;
  return false;
#else
  return false;
#endif
}
#endif

#ifdef PALETTE_BANDS
// Light level of the current fragment's cell; set once at the top of main().
float gLevel = 0.0;

// Swap a tile ID for its variant at gLevel. Unknown IDs (< 0) and tiles with
// no brush are returned unchanged.
float paletteVariant(float id) {
  if (id < -0.5) return id;
  float lvl = min(gLevel, uLevelCount - 1.0);
  vec2  luv = vec2((id + 0.5) / uTileUvCount, (lvl + 0.5) / uLevelCount);
  float v   = floor(texture2D(uVariantLookup, luv).r + 0.5);
  return v > 0.5 ? v - 1.0 : id;
}
#define TILE_ID(id) paletteVariant(id)
#else
#define TILE_ID(id) (id)
#endif

// Composite an overlay sample over the base colour. Palette mode uses a binary
// alpha test so partially transparent edges can't blend into off-palette colours.
vec3 compositeOverlay(vec3 base, vec4 oc) {
#ifdef PALETTE_BANDS
  return oc.a > 0.5 ? oc.rgb : base;
#else
  return mix(base, oc.rgb, oc.a);
#endif
}

${CELL_LIGHT_GLSL}
// Tile ID's UV rect (uvX, uvY, uvW, uvH) from the 1D tileUvLookup.
vec4 tileRect(float id) {
  // Centre-sample the 1D texture to avoid filtering artifacts on the boundary.
  vec2 luv = vec2((id + 0.5) / uTileUvCount, 0.5);
  return texture2D(uTileUvLookup, luv);
}

// The atlas UV at vLocalUv within tile ID's rect (clamped half a texel inside it).
vec2 overlayTileUv(float id) {
  vec4 tr  = tileRect(id);
  // Inset by half a texel on each edge to prevent bleeding from adjacent tiles.
  vec2 ov  = clamp(
    tr.xy + vLocalUv * tr.zw,
    tr.xy + uTexelSize * 0.5,
    tr.xy + tr.zw    - uTexelSize * 0.5
  );
  return ov;
}

// Sample the atlas tile with ID id at vLocalUv. Used by the overlay passes.
vec4 sampleOverlayTile(float id) {
#ifdef MIPMAPS
  return sampleRect(tileRect(id));
#else
  return texture2D(uAtlas, overlayTileUv(id));
#endif
}

#ifdef NORMAL_MAP
vec2 sampleOverlayBump(float id) {
#ifdef MIPMAPS
  return bumpRect(tileRect(id));
#else
  return decodeBump(overlayTileUv(id));
#endif
}
#define BUMP_OVERLAY(id, oc) gBumpXY = mix(gBumpXY, sampleOverlayBump(TILE_ID(id)), (oc).a)
#else
#define BUMP_OVERLAY(id, oc)
#endif

void main() {
#ifdef MIPMAPS
  gLocalDx = dFdx(vLocalUv);
  gLocalDy = dFdy(vLocalUv);
#endif
#ifdef PALETTE_BANDS
  vec4 lightTexel = texture2D(uLightLevel, vLightUv);
  gLevel = floor((vIsWall > 0.5 ? lightTexel.g : lightTexel.r) * 255.0 + 0.5);
#endif

  // ── 1. Base tile sample (with optional per-row override) ───────────────────
  // Check uBaseOverride for a per-row base tile ID at this cell.
  // RGBA channels correspond to row indices 0–3. Non-zero replaces the default
  // base tile (aUvRect). uBaseOverride defaults to a 1×1 zero texture (no-op).
  // In palette mode every tile ID is first swapped for its light-level variant.
  vec4 baseSlots = texture2D(uBaseOverride, vOverlayUv);
  int  rowIdx    = int(vRowIndex + 0.5);
  float baseTileId = 0.0;
  if      (rowIdx == 0) baseTileId = floor(baseSlots.r + 0.5);
  else if (rowIdx == 1) baseTileId = floor(baseSlots.g + 0.5);
  else if (rowIdx == 2) baseTileId = floor(baseSlots.b + 0.5);
  else                  baseTileId = floor(baseSlots.a + 0.5);

  vec4 color;
  float variantBase = TILE_ID(vTileId);
  if (baseTileId > 0.5) {
    color = sampleOverlayTile(TILE_ID(baseTileId));
#ifdef MIPMAPS
    if (isHole(color.a, tileRect(TILE_ID(baseTileId)))) discard;
#else
    if (color.a < 0.01) discard;
#endif
#ifdef NORMAL_MAP
    gBumpXY = sampleOverlayBump(TILE_ID(baseTileId));
#endif
  } else if (variantBase != vTileId) {
    color = sampleOverlayTile(variantBase);
#ifdef MIPMAPS
    if (isHole(color.a, tileRect(variantBase))) discard;
#else
    if (color.a < 0.01) discard;
#endif
#ifdef NORMAL_MAP
    gBumpXY = sampleOverlayBump(variantBase);
#endif
  } else {
#ifdef MIPMAPS
    vec4 rect = vec4(vTileOrigin, vTileSize);
    color = sampleRect(rect);
    if (isHole(color.a, rect)) discard;
#ifdef NORMAL_MAP
    gBumpXY = bumpRect(rect);
#endif
#else
    vec2 uvMin   = vTileOrigin + uTexelSize * 0.5;
    vec2 uvMax   = vTileOrigin + vTileSize  - uTexelSize * 0.5;
    vec2 atlasUv = clamp(vAtlasUv, uvMin, uvMax);
    color = texture2D(uAtlas, atlasUv);
    if (color.a < 0.01) discard;
#ifdef NORMAL_MAP
    gBumpXY = decodeBump(atlasUv);
#endif
#endif
  }

  // Per-instance tint (layer faces): multiply the base texel's colours before
  // overlays, lighting, AO and fog. Zero strength is an exact no-op.
  color.rgb = mix(color.rgb, color.rgb * vTint.rgb, vTint.a);

  // ── 2. Surface-painter overlays (4 slots, RGBA-packed) ────────────────────
  // Each channel of the lookup texel is a tile ID (0 = no overlay for that slot).
  // IDs are stored as uint8 [0,255] in the texture and recovered via *255+0.5.
  vec4 slots = texture2D(uOverlayLookup, vOverlayUv);

  float id0 = floor(slots.r + 0.5);
  if (id0 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id0)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id0, oc); }

  float id1 = floor(slots.g + 0.5);
  if (id1 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id1)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id1, oc); }

  float id2 = floor(slots.b + 0.5);
  if (id2 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id2)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id2, oc); }

  float id3 = floor(slots.a + 0.5);
  if (id3 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id3)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id3, oc); }

  // ── 3. Skirt overlays (4 slots, same RGBA encoding) ───────────────────────
  // A separate lookup texture targets skirt/edge panels independently from
  // the main wall/floor/ceiling overlay, so skirt tile overrides don't bleed
  // onto the base surface.
  vec4 skirtSlots = texture2D(uSkirtLookup, vOverlayUv);
  float sk0 = floor(skirtSlots.r + 0.5);
  if (sk0 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk0)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk0, oc); }
  float sk1 = floor(skirtSlots.g + 0.5);
  if (sk1 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk1)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk1, oc); }
  float sk2 = floor(skirtSlots.b + 0.5);
  if (sk2 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk2)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk2, oc); }
  float sk3 = floor(skirtSlots.a + 0.5);
  if (sk3 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk3)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk3, oc); }

#ifdef PALETTE_BANDS
  // ── Palette bands: no shading at all ──────────────────────────────────────
  // The variant texture already carries the brightness for this cell. Cells
  // past the last band are drawn flat in uFogColor (a palette colour).
  if (color.a < 0.5) discard;
  gl_FragColor = vec4(gLevel >= uLevelCount - 0.5 ? uFogColor : color.rgb, 1.0);
#else
  // ── 4. Ambient occlusion ──────────────────────────────────────────────────
  // vAo=1 (open corner) → multiplier = 1.0 (no change).
  // vAo=0 (fully boxed corner) → multiplier = (1 - uAoIntensity).
  // At uAoIntensity=0 the term is always 1.0; the pass costs a single multiply.
  //
  // Corner mode: each dark corner fades out over half a cell. Per fragment,
  // because interpolating corner values per vertex shades a quad's two
  // triangles unevenly and darkens all of a wall with a corner at both ends.
  float ao = vAo;
  if (uAoCornerMode > 0.5) {
    float l = clamp(1.0 - 2.0 * vFaceUv.x, 0.0, 1.0);
    float r = clamp(2.0 * vFaceUv.x - 1.0, 0.0, 1.0);
    float b = clamp(1.0 - 2.0 * vFaceUv.y, 0.0, 1.0);
    float t = clamp(2.0 * vFaceUv.y - 1.0, 0.0, 1.0);
    vec4 dark = 1.0 - vAoCorners; // tl, tr, bl, br
    float occ = vFaceUv.z > 0.5
      ? dark.x * l + dark.y * r
      : dark.x * l * t + dark.y * r * t + dark.z * l * b + dark.w * r * b;
    ao = 1.0 - occ;
  }
  color.rgb *= mix(1.0 - uAoIntensity, 1.0, ao);

  // ── 5. Directional surface lighting ───────────────────────────────────────
  // vFacingLight is computed per-vertex in the vertex shader and interpolated:
  //   Floor/ceiling: fixed uSurfaceLight value (configurable via surfaceLighting option;
  //                  defaults: floor=0.85, ceiling=0.95)
  //   Walls/skirts:  uWallLightMin + abs(dot(face_normal, cam_forward))
  //                                * (uWallLightMax - uWallLightMin)
  //                  defaults: min=0.9 (side walls), max=1.1 (facing walls)
  color.rgb *= vFacingLight;

  // ── 5.2. Bump (NORMAL_MAP only) ───────────────────────────────────────────
  // A torch uBumpLightRise above the camera lights the tangent-space normal
  // (scaled by uBumpAmount) relative to the flat face: the factor is
  // 1 + dot(bumped, L) - dot(face, L), so a flat texel (or amount 0) is
  // exactly 1.0 (skipped: GPU normalize() is approximate, so the formula
  // alone could round a flat texel by one step). Back faces (two-sided door
  // panes) flip both normals.
#ifdef NORMAL_MAP
  {
    vec2 bxy = gBumpXY * uBumpAmount;
    if (bxy.x != 0.0 || bxy.y != 0.0) {
      float z0 = sqrt(max(0.0, 1.0 - dot(gBumpXY, gBumpXY)));
      vec3 nT  = normalize(vec3(bxy, max(z0, 0.001)));
      vec3 nV  = normalize(vBumpT * nT.x + vBumpB * nT.y + vBumpN * nT.z);
      vec3 nF  = normalize(vBumpN);
      if (!gl_FrontFacing) { nV = -nV; nF = -nF; }
      vec3 L   = normalize(vec3(0.0, uBumpLightRise, 0.0) - vViewPos);
      color.rgb *= clamp(1.0 + dot(nV, L) - dot(nF, L), 0.0, 2.0);
    }
  }
#endif

  // ── 5.5. Sky light (additive) ─────────────────────────────────────────────
  // Adds uSkyLightColor to the surface, simulating light cast from the sky.
  // Additive rather than multiplicative: preserves the base texture colour and
  // brightens toward the sky tint instead of shifting/darkening it.
  // Default uSkyLightColor is vec3(0) — a no-op when no outside light is set.
  // uSkyFromLookup=0 (sky panels): always add — faces are exclusively sky-facing.
  // uSkyFromLookup=1 (floor/skirt): add only where ceilingHeightOffset ≈ 0
  //   (open-sky sentinel, raw byte 0 → 0.0 in sampler).
  {
    float skyFactor;
    if (uSkyFromLookup > 0.5) {
      float ceilH = texture2D(uCeilHeightLookup, vOverlayUv).r;
      skyFactor = 1.0 - step(0.01, ceilH);
    } else {
      skyFactor = 1.0;
    }
    color.rgb = clamp(color.rgb + uSkyLightColor * skyFactor, 0.0, 1.0);
  }

  // ── 6. Scene lights ────────────────────────────────────────────────────────
  // Requires lights: true on the ShaderMaterial. Three.js injects ambientLightColor
  // (sum of all AmbientLights) and pointLights[] (view-space position + color +
  // attenuation params) automatically. With the default AmbientLight(white, 1.0)
  // and no PointLights this step is a no-op — fully backward compatible.
  //
  // To use dynamic lighting: lower/remove the ambient, add THREE.PointLight objects
  // to renderer.scene. Attach a PointLight to renderer.camera for a player torch.
  {
    // Placed lights fill in the darkness: the ambient plus the map is capped at
    // full brightness. Scene point lights add on top, without a cap.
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
    color.rgb *= lightAccum;
  }

  // ── 7. Fog ────────────────────────────────────────────────────────────────
  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(color.rgb, uFogColor, fogFactor), color.a);
#endif
}
`;

/**
 * Vertex shader for textured 3-D objects (GLB/FBX models).
 * Outputs vUv and vFogDist for use with BASIC_OBJECT_FRAG.
 */
export const BASIC_OBJECT_VERT = /* glsl */ `
varying vec2  vUv;
varying float vFogDist;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec4 eyePos   = viewMatrix * worldPos;
  vFogDist      = length(eyePos.xyz);
  gl_Position   = projectionMatrix * eyePos;
}
`;

/**
 * Fragment shader for textured 3-D objects (GLB/FBX models).
 * Samples uMap and applies linear fog.
 */
export const BASIC_OBJECT_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3  uFogColor;
uniform float uFogNear;
uniform float uFogFar;

varying vec2  vUv;
varying float vFogDist;

void main() {
  vec4 color = texture2D(uMap, vUv);
  if (color.a < 0.01) discard;

  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(color.rgb, uFogColor, fogFactor), color.a);
}
`;

/**
 * Build the Three.js uniform map for `BASIC_ATLAS_VERT` / `BASIC_ATLAS_FRAG`.
 *
 * All overlay and skirt params are optional; when omitted a 1×1 zero-filled
 * DataTexture is substituted so the overlay pass is a no-op at zero cost.
 *
 * The `surfaceLight` and `camDir` params drive the directional surface lighting
 * pass. Pass `surfaceLight >= 0` for flat surfaces (floor = 0.85, ceil = 0.95)
 * or `surfaceLight < 0` for wall/skirt materials that need the camera-angle
 * formula. `camDir` must be updated every frame for the wall formula to track
 * player rotation; it has no effect on flat-surface materials.
 */
export function makeBasicAtlasUniforms(params: {
  atlas: THREE.Texture;
  texelSize: THREE.Vector2;
  fogColor: THREE.Color;
  fogNear: number;
  fogFar: number;
  /** 1D Float RGBA DataTexture: index = tile ID, value = (uvX, uvY, uvW, uvH). */
  tileUvLookup?: THREE.Texture;
  /** Width of tileUvLookup (= max tile ID + 1). */
  tileUvCount?: number;
  /** W×H Uint8 RGBA DataTexture: each channel = overlay slot tile ID (0 = none). */
  overlayLookup?: THREE.Texture;
  /** W×H Uint8 RGBA DataTexture for per-cell skirt tile overrides. */
  skirtLookup?: THREE.Texture;
  /**
   * W×H Uint8 RGBA DataTexture for per-cell per-row base texture overrides.
   * RGBA channels = tile IDs for rows 0–3 (0 = use the geometry's own aUvRect).
   * Used by wall-adjacent skirts, sky panels, and ceiling panels.
   */
  baseOverride?: THREE.Texture;
  /** Dungeon grid dimensions (width, height) in cells. */
  dungeonSize?: THREE.Vector2;
  /** AO darkening strength in [0,1]. 0 (default) = disabled. */
  aoIntensity?: number;
  /** Darken only real inner corners, per fragment (`ambientOcclusionMode: "corners"`). Default: `false`. */
  aoCornerMode?: boolean;
  /**
   * Camera forward direction projected onto the XZ plane.
   * Set to (-sin(yaw), -cos(yaw)) and updated every RAF tick.
   * Only consumed by wall/skirt materials (surfaceLight < 0).
   */
  camDir?: THREE.Vector2;
  /**
   * Directional surface lighting mode for this material:
   *   >= 0 : fixed brightness multiplier (floor = 0.85, ceiling = 0.95).
   *    < 0 : use the camera-angle formula → walls facing camera are brighter.
   * Default: 1.0 (no effect — useful for layer/custom materials).
   */
  surfaceLight?: number;
  /**
   * Minimum wall brightness — applied when the wall normal is perpendicular to
   * the camera (side walls, dot product = 0). Default: 0.9.
   * Only consumed by wall/skirt materials (surfaceLight < 0).
   */
  wallLightMin?: number;
  /**
   * Maximum wall brightness — applied when the wall normal is parallel to the
   * camera forward vector (facing walls, dot product = ±1). Default: 1.1.
   * Only consumed by wall/skirt materials (surfaceLight < 0).
   */
  wallLightMax?: number;
  /**
   * Sky / outside light color tint applied after directional surface lighting.
   * Defaults to white (no-op) for all materials except sky panels, which carry
   * the `outsideLight.color` renderer option.
   */
  skyLightColor?: THREE.Color;
  /**
   * W×H R8 DataTexture carrying `ceilingHeightOffset` data. Sampled at the
   * cell UV to determine whether a floor/skirt face is under open sky (raw
   * byte 0 = open-sky sentinel → 0.0 in the sampler → tint applied).
   * Defaults to a 1×1 full-value pixel (never triggers tinting).
   */
  ceilHeightLookup?: THREE.Texture;
  /**
   * When `true`, sky tinting is gated by `uCeilHeightLookup` (floor/skirt
   * materials). When `false` (default), tinting is always applied (sky panels).
   */
  skyFromLookup?: boolean;
  /**
   * W×H light-level texture for 'paletteBands' lighting (R = level per cell).
   * Defaults to a 1×1 zero texture (everything at level 0).
   */
  lightLevel?: THREE.Texture;
  /** Dungeon grid size used to sample `lightLevel`. Default: (1, 1). */
  lightGridSize?: THREE.Vector2;
  /**
   * tileCount × levels variant lookup texture for 'paletteBands' lighting
   * (R = variant tile ID + 1; 0 = no variant). Defaults to a 1×1 zero texture.
   */
  variantLookup?: THREE.Texture;
  /** Number of lit palette-band levels. Default: 1. */
  levelCount?: number;
  /**
   * For two-sided faces (door panes): take the 'paletteBands' light cell on
   * whichever side of each face the camera is on, instead of always the side
   * its normal points to. Default: `false`.
   */
  lightFromViewSide?: boolean;
  /**
   * Tangent-space normal atlas in the colour atlas's layout (R = 128 + x·127,
   * G = 128 + y·127; (128,128) = flat). Only read when the material defines
   * NORMAL_MAP. Default: a 1×1 flat texture from `makeFlatNormalTex()`.
   */
  normalAtlas?: THREE.Texture;
  /** Scale of every normal's tilt for the NORMAL_MAP bump (0 = flat). Default: 1. */
  bumpAmount?: number;
  /** View-space height of the bump light above the camera. Default: 0. */
  bumpLightRise?: number;
  /** Placed-light map (see cellLighting.ts). Default: a 1×1 zero texture. */
  cellLight?: THREE.Texture;
  /** Level size in cells for `cellLight`. Default: (1, 1). */
  cellLightGrid?: THREE.Vector2;
  /** World size of one cell. Default: 1. */
  cellTileSize?: number;
  /** Scale on the scene's ambient light. Default: 1. */
  cellAmbient?: number;
}): Record<string, { value: unknown }> {
  const defaultTex = makeSinglePixelTex();
  return {
    uAtlas:          { value: params.atlas },
    uTexelSize:      { value: params.texelSize },
    uFogColor:       { value: params.fogColor },
    uFogNear:        { value: params.fogNear },
    uFogFar:         { value: params.fogFar },
    uAoIntensity:    { value: params.aoIntensity ?? 0 },
    uAoCornerMode:   { value: params.aoCornerMode ? 1 : 0 },
    uCamDir:         { value: params.camDir ?? new THREE.Vector2(0, -1) },
    uSurfaceLight:   { value: params.surfaceLight ?? 1.0 },
    uWallLightMin:   { value: params.wallLightMin ?? 0.9 },
    uWallLightMax:   { value: params.wallLightMax ?? 1.1 },
    uTileUvLookup:   { value: params.tileUvLookup ?? defaultTex },
    uTileUvCount:    { value: params.tileUvCount ?? 1 },
    uOverlayLookup:  { value: params.overlayLookup ?? defaultTex },
    uSkirtLookup:    { value: params.skirtLookup ?? defaultTex },
    uBaseOverride:      { value: params.baseOverride ?? defaultTex },
    uDungeonSize:       { value: params.dungeonSize ?? new THREE.Vector2(1, 1) },
    uSkyLightColor:     { value: params.skyLightColor ?? new THREE.Color(0, 0, 0) },
    uCeilHeightLookup:  { value: params.ceilHeightLookup ?? makeFullPixelTex() },
    uSkyFromLookup:     { value: params.skyFromLookup ? 1.0 : 0.0 },
    uLightLevel:        { value: params.lightLevel ?? defaultTex },
    uLightGridSize:     { value: params.lightGridSize ?? new THREE.Vector2(1, 1) },
    uVariantLookup:     { value: params.variantLookup ?? defaultTex },
    uLevelCount:        { value: params.levelCount ?? 1 },
    uLightFromViewSide: { value: params.lightFromViewSide ? 1.0 : 0.0 },
    uNormalAtlas:       { value: params.normalAtlas ?? makeFlatNormalTex() },
    uBumpAmount:        { value: params.bumpAmount ?? 1 },
    uBumpLightRise:     { value: params.bumpLightRise ?? 0 },
    uCellLight:         { value: params.cellLight ?? defaultTex },
    uCellLightGrid:     { value: params.cellLightGrid ?? new THREE.Vector2(1, 1) },
    uCellTileSize:      { value: params.cellTileSize ?? 1 },
    uCellAmbient:       { value: params.cellAmbient ?? 1 },
  };
}

/**
 * Returns a 1×1 flat tangent-space normal texture ([128,128,255,255], which
 * decodes to exactly (0, 0)): the default `uNormalAtlas`.
 */
export function makeFlatNormalTex(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Returns a 1×1 transparent black DataTexture used as a no-op default. */
function makeSinglePixelTex(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Returns a 1×1 fully-lit (value=255) DataTexture used as the default for
 * `uCeilHeightLookup`. A sampled value of 1.0 means "not open sky" — the
 * sky tint step is a no-op for materials that receive this default.
 */
function makeFullPixelTex(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}
