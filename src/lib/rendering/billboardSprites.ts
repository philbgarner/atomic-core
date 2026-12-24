// src/lib/rendering/billboardSprites.ts
//
// Camera-facing billboard sprite system for mobile entities.
// Supports layered sprite rendering with multi-angle variants.

import * as THREE from "three";
import type { BillboardEffect, EntityBase } from "../entities/types";
import {
	billboardEffectMargin,
	billboardEffectUniform,
	composeBillboardFragment,
	parseTintHex,
	resolveBillboardEffects,
} from "./billboardEffects";
import type { ResolvedBillboardEffect } from "./billboardEffects";
import { resolveTile } from "./tileAtlas";
import type { PackedAtlas } from "./textureLoader";
import { spriteToUvRect } from "./textureLoader";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type AngleKey = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

export interface SpriteBob {
	/** Peak horizontal displacement left/right of offsetX, in world units. Default 0. */
	amplitudeX?: number;
	/** Peak vertical displacement above/below offsetY, in world units. Default 0. */
	amplitudeY?: number;
	/** Oscillation speed in radians per second. Default 2. */
	speed?: number;
	/** Phase offset in radians, useful for staggering multiple layers. Default 0. */
	phase?: number;
}

export interface SpriteLayer {
	/** Atlas tile: string name (resolved via resolver) or numeric tile index. */
	tile: string | number;
	/** Horizontal offset from billboard center, in world units. Default 0. */
	offsetX?: number;
	/** Vertical offset from billboard center, in world units. Default 0. */
	offsetY?: number;
	/** other offset from billboard center, in world units. Default 0. */
	offsetZ?: number;
	/** Uniform scale multiplier. Default 1. */
	scale?: number;
	/** Alpha multiplier [0,1]. Default 1. */
	opacity?: number;
	/** Sinusoidal vertical bobbing animation applied on top of offsetY. */
	bob?: SpriteBob;
}

export interface AngleOverride {
	/** Which layer index this override targets. */
	layerIndex: number;
	/** Replacement tile for this angle: string name or numeric tile index. */
	tile: string | number;
	/** Replacement opacity (optional). */
	opacity?: number;
}

/**
 * Describes how to render an entity as a camera-facing billboard.
 * Presence of this field on an EntityBase switches the renderer from
 * box geometry to billboard quads.
 */
export interface SpriteMap {
	/** Pixel dimensions of a single sprite cell in the atlas. */
	frameSize: { w: number; h: number };
	/** Ordered layers composited back-to-front (index 0 = bottommost). */
	layers: SpriteLayer[];
	/**
	 * Per-angle layer overrides. Key is a cardinal/intercardinal direction.
	 * When the viewer's bearing falls within 45° of a key, that override
	 * takes precedence over the base layer for the targeted layer index.
	 */
	angles?: Partial<Record<AngleKey, AngleOverride[]>>;
	/**
	 * `'paletteBands'` lighting only: always draw this sprite with its
	 * brightest (level 0) variant regardless of the cell's light level —
	 * e.g. a flame or other light source. Ignored in `'shaded'` mode.
	 */
	emissive?: boolean;
	/**
	 * `'paletteBands'` lighting only: makes the entity/object a light source.
	 * Band thresholds in cells (ascending, inclusive), same meaning as
	 * `PaletteBandsOptions.bands` — e.g. `[0, 1, 2]` lights its own cell at
	 * level 0, adjacent cells at level 1 and so on. Ignored in `'shaded'` mode.
	 */
	lightBands?: number[];
}

/**
 * Lighting hooks supplied by the dungeon renderer: palette-band ones so
 * billboards can swap their tiles for light-level variants (see
 * paletteBands.ts), and the placed light for shaded lighting.
 */
export interface BillboardPalette {
	/** Light level at a cell (0 = brightest), or `null` when `'paletteBands'` is off. */
	levelAt(x: number, z: number): number | null;
	/** Number of lit levels; a level equal to this is dark. */
	levelCount(): number;
	/** Swap a tile ID for its variant at `level`. */
	variant(id: number, level: number): number;
	/**
	 * Shaded lighting: the light at a point, per channel 0..1 (ambient plus
	 * placed lights). In cells, fractional: 2.5 is the middle of cell 2.
	 */
	lightAt?(x: number, z: number): [number, number, number];
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const BILLBOARD_VERT = /* glsl */ `
varying vec2 vUv;
varying float vFogDist;
varying vec3 vViewPos;

void main() {
  vUv = uv;
  vec4 eyePos = modelViewMatrix * vec4(position, 1.0);
  vFogDist = length(eyePos.xyz);
  vViewPos = eyePos.xyz;
  gl_Position = projectionMatrix * eyePos;
}
`;

// The fragment shader is composed per effect stack by `billboardEffects.ts`
// (`composeBillboardFragment`); with no stack it draws the plain sprite.

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

/**
 * Per-placement adjustments applied on top of a billboard's sprite layers
 * (see `ObjectPlacement.offsetX/offsetY/offsetZ/scale`).
 */
export interface BillboardPlacementOffset {
	/** World-space shift from the cell centre along X, in cell units. */
	offsetX?: number;
	/** Vertical shift, in cell units (+ = up). */
	offsetY?: number;
	/** World-space shift from the cell centre along Z, in cell units. */
	offsetZ?: number;
	/** Uniform scale multiplier on every layer; the sprite stays floor-anchored. */
	scale?: number;
	/**
	 * Mirror the billboard horizontally when true. Takes precedence over
	 * `entity.flipX` when set. Read every frame, like the offsets above.
	 */
	flipX?: boolean;
	/**
	 * Ordered effect stack (see `registerBillboardEffect()`), read every
	 * frame. Changing the list of types swaps the layer shader program.
	 */
	effects?: BillboardEffect[];
	/** `"#rrggbb"` multiply tint applied before the effect stack. */
	tint?: string;
	/** Tint strength 0..1, default 1. */
	tintStrength?: number;
}

export interface BillboardHandle {
	/**
	 * Update position, orientation, and angle-variant uniforms each frame.
	 * `placement` (object billboards) shifts and scales the whole sprite and
	 * carries its tint and effect stack. `effectTimeMs` is the effect clock
	 * (default `performance.now()`), exposed to effects as `$time` seconds.
	 */
	update(
		entity: EntityBase,
		cameraYaw: number,
		tileSize: number,
		ceilingH: number,
		floorY: number,
		placement?: BillboardPlacementOffset,
		effectTimeMs?: number,
	): void;
	/** Show or hide all meshes in this billboard without disposing GPU resources. */
	setVisible(visible: boolean): void;
	/** Remove meshes from scene and dispose GPU resources. */
	dispose(): void;
	getPickObject(): THREE.Mesh;
	setLayerTile(tileSize: number, layerIndex: number, tile: string): void;
}

interface LayerMeshEntry {
	mesh: THREE.Mesh;
	uniforms: {
		uUvX: { value: number };
		uUvY: { value: number };
		uUvW: { value: number };
		uUvH: { value: number };
		uOpacity: { value: number };
		uPaletteMode: { value: number };
		uDark: { value: number };
	};
	baseLayer: SpriteLayer;
	layerIndex: number;
}

function finiteOr(v: unknown, fallback: number): number {
	return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function finiteOr0(v: unknown): number {
	return finiteOr(v, 0);
}

// ---------------------------------------------------------------------------
// Angle selection
// ---------------------------------------------------------------------------

const ANGLE_KEYS: AngleKey[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

function selectAngleKey(entityFacing: number, cameraYaw: number): AngleKey {
	const rel =
		(((entityFacing - cameraYaw) % (Math.PI * 2)) + Math.PI * 2) %
		(Math.PI * 2);
	const sector = Math.round(rel / (Math.PI / 4)) % 8;
	return ANGLE_KEYS[sector] ?? "N";
}

// ---------------------------------------------------------------------------
// Billboard factory
// ---------------------------------------------------------------------------

export interface BillboardFog {
	color?: THREE.Color;
	near?: number;
	far?: number;
}

/**
 * Create a per-entity billboard handle. Call `handle.update()` each RAF frame.
 * The atlas texture should already be created and cached by the caller.
 *
 * Pass `palette` to support `'paletteBands'` lighting: each frame the sprite's
 * tiles are swapped for the variant matching the light level of the entity's
 * cell (level 0 when `spriteMap.emissive`), shading is skipped, and sprites in
 * dark cells draw as flat fog-colour silhouettes.
 */
let sharedAtlasTex: THREE.Texture;
export function createBillboard(
	tileSize: number,
	entity: EntityBase & { spriteMap: SpriteMap },
	packedAtlas: PackedAtlas,
	scene: THREE.Scene,
	resolver?: (name: string) => number,
	expectedFrameSize: number = 64, // Expected tile size is 64 pixels by default.
	fog: BillboardFog = {},
	palette?: BillboardPalette,
): BillboardHandle {
	const { spriteMap } = entity;
	const group = new THREE.Group();
	scene.add(group);

	// handle clicking on billboards
	const pickMesh = new THREE.Mesh(
		new THREE.PlaneGeometry(1, 1),
		new THREE.MeshBasicMaterial()
	);
	pickMesh.visible = false;
	pickMesh.userData.entity = entity;
	group.add(pickMesh);

	// attempt to speed up creation here - we were making multiple GPU texture objects before
	if (!sharedAtlasTex) {
		sharedAtlasTex = new THREE.Texture(packedAtlas.texture as HTMLCanvasElement);
		sharedAtlasTex.magFilter = THREE.NearestFilter;
		sharedAtlasTex.minFilter = THREE.NearestFilter;
	}
	sharedAtlasTex.needsUpdate = true;
	/*const atlasTex = new THREE.Texture(packedAtlas.texture as HTMLCanvasElement);
	atlasTex.magFilter = THREE.NearestFilter;
	atlasTex.minFilter = THREE.NearestFilter;
	atlasTex.needsUpdate = true;*/

	let opaqueBounds = computeOpaqueBounds(tileSize, spriteMap, packedAtlas, resolver);

	// Effect stack state: the composed program depends only on the resolved
	// type list (`fxSignature`); toggles and params only write uniforms.
	let fxSignature = "";
	const atlasW = (packedAtlas.texture as { width?: number }).width || 1;
	const atlasH = (packedAtlas.texture as { height?: number }).height || 1;

	/** Replace the stage uniforms of a layer's uniform set for `stages`. */
	function resetStageUniforms(
		uniforms: Record<string, THREE.IUniform>,
		stages: readonly ResolvedBillboardEffect[],
	) {
		for (const k of Object.keys(uniforms)) {
			if (k.startsWith("uFx") && k !== "uFxTime") delete uniforms[k];
		}
		stages.forEach(({ def }, idx) => {
			const i = idx + 1;
			uniforms[billboardEffectUniform(i, "on")] = { value: 1 };
			for (const [name, kind] of Object.entries(def.params)) {
				uniforms[billboardEffectUniform(i, name)] = {
					value: kind === "vec3" ? new THREE.Vector3() : 0,
				};
			}
		});
	}

	function makeLayerMaterial(
		uniforms: Record<string, THREE.IUniform>,
		stages: readonly ResolvedBillboardEffect[],
	) {
		return new THREE.ShaderMaterial({
			vertexShader: BILLBOARD_VERT,
			fragmentShader: composeBillboardFragment(stages),
			uniforms,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			lights: true,
			// The underwater pass needs the sprite's depth (see underwater.ts).
			userData: { underwaterDepth: true },
		});
	}

	/** Write every stage's on/param uniforms from its stack entry. */
	function writeStageUniforms(
		uniforms: Record<string, THREE.IUniform>,
		stages: readonly ResolvedBillboardEffect[],
	) {
		stages.forEach(({ effect, def }, idx) => {
			const i = idx + 1;
			const on = uniforms[billboardEffectUniform(i, "on")];
			if (on) on.value = effect.enabled === false ? 0 : 1;
			const params = effect.params ?? {};
			for (const [name, kind] of Object.entries(def.params)) {
				const u = uniforms[billboardEffectUniform(i, name)];
				if (!u) continue;
				const raw = Object.prototype.hasOwnProperty.call(params, name) ? params[name] : undefined;
				if (kind === "vec3") {
					const v = u.value as THREE.Vector3;
					if (Array.isArray(raw)) v.set(finiteOr0(raw[0]), finiteOr0(raw[1]), finiteOr0(raw[2]));
					else {
						const n = finiteOr0(raw);
						v.set(n, n, n);
					}
				} else {
					u.value = Array.isArray(raw) ? finiteOr0(raw[0]) : finiteOr0(raw);
				}
			}
		});
	}

	function getRect(tile: string | number) {
		const id = resolveTile(tile, resolver);
		const sprite = packedAtlas.getById(id);
		return sprite ? spriteToUvRect(sprite) : { x: 0, y: 0, w: 0, h: 0 };
	}

	function getPivot(tile: string | number) {
		const id = resolveTile(tile, resolver);
		const sprite = packedAtlas.getById(id);
		const piv = { x: sprite?.pivot?.x ?? 0.5, y: sprite?.pivot?.y ?? 0 };
		return piv;
	}

	function computeOpaqueBounds(tileSize: number, spriteMap: SpriteMap, packedAtlas: PackedAtlas, resolver?: (name: string) => number) {
		let left = Infinity;
		let right = -Infinity;
		let top = -Infinity;
		let bottom = Infinity;

		const atlasCanvas = packedAtlas.texture as HTMLCanvasElement;
		const ctx = atlasCanvas.getContext("2d")!;
		const atlasData = ctx.getImageData(
			0,
			0,
			atlasCanvas.width,
			atlasCanvas.height
		).data;

		for (const layer of spriteMap.layers) {
			const id = resolveTile(layer.tile, resolver);
			const sprite = packedAtlas.getById(id);
			if (!sprite) continue;

			const atlasW = atlasCanvas.width;
			const atlasH = atlasCanvas.height;

			const sx = Math.floor(sprite.uvX * atlasW);
			const sy = Math.floor(sprite.uvY * atlasH);
			const ex = Math.ceil((sprite.uvX + sprite.uvW) * atlasW);
			const ey = Math.ceil((sprite.uvY + sprite.uvH) * atlasH);
			const sw = ex - sx;
			const sh = ey - sy;

			if (sw === 0 || sh === 0) continue;
			let minX = Infinity;
			let minY = Infinity;
			let maxX = -Infinity;
			let maxY = -Infinity;

			for (let y = 0; y < sh; y++) {
				for (let x = 0; x < sw; x++) {
					const idx = ((sy + y) * atlasCanvas.width + (sx + x)) * 4 + 3;
					const alpha = atlasData[idx] ?? 0;
					if (alpha > 0) {
						minX = Math.min(minX, x / sw);
						minY = Math.min(minY, y / sh);
						maxX = Math.max(maxX, (x + 1) / sw);
						maxY = Math.max(maxY, (y + 1) / sh);
					}
				}
			}

			if (minX === Infinity) continue;

			const scale = layer.scale ?? 1;
			const ox = (layer.offsetX ?? 0) / tileSize;
			const oy = (layer.offsetY ?? 0) / tileSize;

			// convert UV-space bounds into billboard-local plane coordinates
			const layerLeft = ox + (minX - 0.5) * scale;
			const layerRight = ox + (maxX - 0.5) * scale;

			const layerTop = oy + (0.5 - minY) * scale;
			const layerBottom = oy + (0.5 - maxY) * scale;

			left = Math.min(left, layerLeft);
			right = Math.max(right, layerRight);
			top = Math.max(top, layerTop);
			bottom = Math.min(bottom, layerBottom);
		}

		if (left === Infinity) {
			return {
				left: -0.5,
				right: 0.5,
				top: -0.5,
				bottom: 0.5,
			};
		}

		return {
			left,
			right,
			top,
			bottom,
		};
	}

	const layerEntries: LayerMeshEntry[] = spriteMap.layers.map(
		(layer, layerIndex) => {
			const rect = getRect(layer.tile);
			const appUniforms = {
				uAtlas: { value: sharedAtlasTex },
				uUvX: { value: rect.x },
				uUvY: { value: rect.y },
				uUvW: { value: rect.w },
				uUvH: { value: rect.h },
				uOpacity: { value: layer.opacity ?? 1 },
				uFogColor: { value: fog.color ?? new THREE.Color(0, 0, 0) },
				uFogNear: { value: fog.near ?? 5 },
				uFogFar: { value: fog.far ?? 24 },
				uPaletteMode: { value: 0 },
				uDark: { value: 0 },
				uTint: { value: new THREE.Vector3(1, 1, 1) },
				uTintStrength: { value: 0 },
				uPadScale: { value: new THREE.Vector2(1, 1) },
				uTexel: { value: new THREE.Vector2(1 / 64, 1 / 64) },
				uFxTime: { value: 0 },
				uCellLightRgb: { value: new THREE.Vector3(1, 1, 1) },
			};
			const uniforms = THREE.UniformsUtils.merge([
				THREE.UniformsLib.lights,
				appUniforms,
			]);

			const mat = makeLayerMaterial(uniforms, []);

			const geo = new THREE.PlaneGeometry(1, 1);
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 1;

			const s = layer.scale ?? 1;
			mesh.position.set(
				layer.offsetX ?? 0,
				layer.offsetY ?? 0,
				(layer.offsetX ?? 0) + layerIndex * 0.03,
			);
			mesh.scale.set(s, s, 1);

			group.add(mesh);
			return { mesh, uniforms: appUniforms, baseLayer: layer, layerIndex };
		},
	);

	return {
		update(ent, cameraYaw, tileSize, ceilingH, floorY, placement, effectTimeMs) {
			const useYaw = (ent.forcedYaw as number) ?? cameraYaw;	// support facades with fixed angle
			const placeScale = placement?.scale ?? 1;

			// Position group at entity world coordinates (plus any placement offset, in cells).
			const wx = (ent.x + 0.5 + (placement?.offsetX ?? 0)) * tileSize;
			const wz = (ent.z + 0.5 + (placement?.offsetZ ?? 0)) * tileSize;
			const basePivot = spriteMap.layers[0] ? getPivot(spriteMap.layers[0].tile) : { x: 0.5, y: 0 };
			const wy = (1 - basePivot.y + (placement?.offsetY ?? 0)) * tileSize + floorY;
			group.position.set(wx, wy, wz);

			// Rotate the group to always face the camera (Y-axis billboard). unless it's a facade with fixed angle
			group.rotation.set(0, useYaw, 0, "YXZ");

			// Scale layers to world-unit sprite size, preserving frameSize aspect ratio.
			// no longer do this. the artist decides the scaling, which by default should be tilesize if it's a full-size monster
			// we should probably use the actual sprite sizes, but we'll use the passed frameSize and thus allow tiny and large-sized monsters
			// to exist. Expected tile size is 64 pixels (anything less just looks bad)
			// added a simple flip timer here for fire and other basic animating effects
			const timerFlip = ent.flipTimer ? (Math.floor((performance.now() / 1000) / (ent.flipTimer as number)) % 2 === 0 ? 1 : -1) : 1;
			// `placement.flipX` (per-placement override) wins over `entity.flipX`; both are
			// read every frame, so toggling either takes effect next frame, no setObjects() call.
			const flipSign = (placement?.flipX ?? (ent as { flipX?: boolean }).flipX) ? -1 : 1;
			const flipx = flipSign * timerFlip;
			const sprW = flipx * tileSize * (spriteMap.frameSize.w / expectedFrameSize);
			const sprH = tileSize * (spriteMap.frameSize.h / expectedFrameSize);

			const widthFrac = opaqueBounds.right - opaqueBounds.left;
			const heightFrac = opaqueBounds.bottom - opaqueBounds.top;
			// Pick mesh is never flipped: a negative scale would flip its winding, and its
			// FrontSide material would then miss raycasts. Mirror its x centre instead (below,
			// via `centerX * sprW`), which keeps it aligned with the flipped visible layers.
			pickMesh.scale.set(Math.abs(sprW) * widthFrac, sprH * heightFrac, 1);
			const centerX = (opaqueBounds.left + opaqueBounds.right) * 0.5;
			const centerY = (opaqueBounds.top + opaqueBounds.bottom) * 0.5;
			// minor inconvenience, pickmesh assumes scale constant across all layers
			const l1 = layerEntries[0]?.baseLayer, sc = (l1?.scale ?? 1) * placeScale;
			pickMesh.position.set(
				centerX * sprW + sc * (l1?.offsetX ?? 0),
				centerY * sprH + (sprH * (sc - 1) * 0.5),	// do not offsetY here because the object itself has already taken this into account
				(l1?.offsetZ ?? 0));

			const facing = (ent as { facing?: number }).facing ?? 0;
			const angleKey = selectAngleKey(facing, cameraYaw);
			const overrides = spriteMap.angles?.[angleKey];

			// Palette bands: light level of the cell the sprite is (visually) in.
			const rawLevel = palette?.levelAt(Math.round(ent.x), Math.round(ent.z)) ?? null;
			const level = rawLevel === null ? null : spriteMap.emissive ? 0 : rawLevel;
			const levelCount = palette?.levelCount() ?? 1;
			// Placed lights: one value for the whole sprite, from where it stands
			// (mid-glide too), whatever its sprite offset.
			const cellLight = palette?.lightAt?.(ent.x + 0.5, ent.z + 0.5);

			// Effect stack: swap programs only when the resolved type list changes.
			const { stages, signature } = resolveBillboardEffects(placement?.effects);
			if (signature !== fxSignature) {
				fxSignature = signature;
				for (const entry of layerEntries) {
					const old = entry.mesh.material as THREE.ShaderMaterial;
					resetStageUniforms(old.uniforms, stages);
					entry.mesh.material = makeLayerMaterial(old.uniforms, stages);
					old.dispose();
				}
			}
			const marginPx = billboardEffectMargin(stages);
			const tintRgb = parseTintHex(placement?.tint);
			const tintStrength = tintRgb
				? Math.min(1, Math.max(0, finiteOr(placement?.tintStrength, 1)))
				: 0;
			const fxTime = finiteOr(effectTimeMs, performance.now()) / 1000;

			for (const entry of layerEntries) {
				const override = overrides?.find((o) => o.layerIndex === entry.layerIndex);
				const rawTile = override?.tile ?? entry.baseLayer.tile;
				const rect =
					level === null
						? getRect(rawTile)
						: getRect(palette!.variant(resolveTile(rawTile, resolver), Math.min(level, levelCount - 1)));
				const layerMat = entry.mesh.material as THREE.ShaderMaterial;
				layerMat.uniforms.uPaletteMode!.value = level === null ? 0 : 1;
				layerMat.uniforms.uDark!.value = level !== null && level >= levelCount ? 1 : 0;
				layerMat.uniforms.uUvX!.value = rect.x;
				layerMat.uniforms.uUvY!.value = rect.y;
				layerMat.uniforms.uUvW!.value = rect.w;
				layerMat.uniforms.uUvH!.value = rect.h;
				layerMat.uniforms.uOpacity!.value = override?.opacity ?? entry.baseLayer.opacity ?? 1;

				// Tint, effect clock, stage uniforms, texel size and margin growth.
				(layerMat.uniforms.uTint!.value as THREE.Vector3).set(
					tintRgb?.[0] ?? 1,
					tintRgb?.[1] ?? 1,
					tintRgb?.[2] ?? 1,
				);
				layerMat.uniforms.uTintStrength!.value = tintStrength;
				if (cellLight) (layerMat.uniforms.uCellLightRgb!.value as THREE.Vector3).fromArray(cellLight);
				layerMat.uniforms.uFxTime!.value = fxTime;
				writeStageUniforms(layerMat.uniforms, stages);
				const pxW = rect.w * atlasW > 0 ? rect.w * atlasW : spriteMap.frameSize.w;
				const pxH = rect.h * atlasH > 0 ? rect.h * atlasH : spriteMap.frameSize.h;
				(layerMat.uniforms.uTexel!.value as THREE.Vector2).set(1 / pxW, 1 / pxH);
				const padX = (pxW + 2 * marginPx) / pxW;
				const padY = (pxH + 2 * marginPx) / pxH;
				(layerMat.uniforms.uPadScale!.value as THREE.Vector2).set(padX, padY);

				const s = (entry.baseLayer.scale ?? 1) * placeScale;
				entry.mesh.scale.set(sprW * s * padX, sprH * s * padY, 1);

				const bob = entry.baseLayer.bob;
				const bobTheta = bob ? (performance.now() / 1000) * (bob.speed ?? 2) + (bob.phase ?? 0) : 0;
				const bobX = bob ? (bob.amplitudeX ?? 0) * Math.sin(bobTheta) : 0;
				const bobY = bob ? (bob.amplitudeY ?? 0) * (1 + Math.sin(bobTheta)) : 0;

				entry.mesh.position.set(
					(entry.baseLayer.offsetX ?? 0) + bobX,
					(entry.baseLayer.offsetY ?? 0) + bobY + (sprH * (s - 1) * 0.5),
					(entry.baseLayer.offsetZ ?? 0) + entry.layerIndex * 0.03,	// was 0.001 but occasionally order was observed to be wrong
					// 0.03 is the smallest number observed to correctly work. no idea why.
				);
			}
		},

		getPickObject() {
			return pickMesh;
		},

		setVisible(visible: boolean) {
			group.visible = visible;
		},

		setLayerTile(tileSize: number, layerIndex: number, tile: string) {
			const entry = layerEntries[layerIndex];
			if (!entry) return;

			entry.baseLayer.tile = tile;
			const rect = getRect(tile);
			const mat = entry.mesh.material as THREE.ShaderMaterial;
			mat.uniforms.uUvX!.value = rect.x;
			mat.uniforms.uUvY!.value = rect.y;
			mat.uniforms.uUvW!.value = rect.w;
			mat.uniforms.uUvH!.value = rect.h;
			opaqueBounds = computeOpaqueBounds(tileSize, spriteMap, packedAtlas, resolver);
		},

		dispose() {
			scene.remove(group);
			for (const entry of layerEntries) {
				entry.mesh.geometry.dispose();
				(entry.mesh.material as THREE.Material).dispose();
			}
		},
	};
}
