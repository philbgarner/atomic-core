// src/lib/rendering/billboardEffects.ts
//
// Billboard effect registry and fragment-shader composer.
//
// An `ObjectPlacement` billboard may carry an ordered `effects` stack
// (`BillboardEffect[]`). Each entry names an effect type registered here with
// `registerBillboardEffect()`. atomic-core ships the mechanism only (registry,
// shader composition, quad margin, clamped sprite sampling, effect clock and
// per-placement tint); the effects themselves are GLSL snippets registered by
// the host.
//
// Composition: the layer fragment shader defines
//
//   struct Fx { vec4 c; float e; };   // colour, and how unlit the pixel is (0..1)
//   Fx stage0(vec2 uv);               // sampleSprite(uv): tinted atlas texel, e = 0
//   Fx stage1(vec2 uv); ...           // one per stack entry, in list order
//
// Stage i's body is the effect's `glsl` with these tokens replaced:
//   $prev(uv)     -> stage{i-1}(uv)       the output of the previous stage
//   $param(name)  -> uFx{i}_{name}        a declared uniform
//   $time         -> effect-clock seconds (float)
//   $texel        -> one sprite pixel in tile uv (vec2)
// Two hash helpers are always available: `float fxHash11(float)` and
// `float fxHash21(vec2)`, both returning 0..1.
//
// A disabled entry returns `stage{i-1}(uv)` (uniform `uFx{i}_on`), so toggling
// never recompiles. The program depends only on the ordered list of types.

import type { BillboardEffect } from "../entities/types";

/** Uniform kind of an effect parameter: a float, or an rgb colour (0..1). */
export type BillboardEffectParamKind = "float" | "vec3";

/** Definition passed to {@link registerBillboardEffect}. */
export interface BillboardEffectDef {
	/**
	 * Parameter names and their uniform kinds. Names must be GLSL-safe
	 * identifiers (`[A-Za-z][A-Za-z0-9]*`). `vec3` params are colours as
	 * `[r, g, b]` in 0..1 (hex strings are not accepted). Missing params
	 * read as 0.
	 */
	params: Record<string, BillboardEffectParamKind>;
	/**
	 * GLSL function body. It receives `vec2 uv` (tile-space uv, may lie outside
	 * 0..1 inside the grown quad) and must `return` an `Fx` on every path.
	 * Use the `$prev(...)`, `$param(name)`, `$time` and `$texel` tokens.
	 */
	glsl: string;
	/**
	 * Extra sprite pixels the quad needs on every side for this entry's
	 * params (e.g. an outline's width). The quad grows by the largest
	 * margin of the enabled entries. Default 0.
	 */
	margin?: (params: Record<string, number | number[]>) => number;
	/** Documentation only: whether the effect outputs unlit pixels (`e = 1`). */
	emissive?: boolean;
}

interface RegisteredEffect {
	def: BillboardEffectDef;
	/** Bumped each time the type is (re)registered, so layers rebuild. */
	version: number;
}

const registry = new Map<string, RegisteredEffect>();
let versionCounter = 0;
const warnedTypes = new Set<string>();

const PARAM_NAME_RE = /^[A-Za-z][A-Za-z0-9]*$/;
const PARAM_TOKEN_RE = /\$param\(\s*([A-Za-z0-9_]+)\s*\)/g;

/** Largest quad margin, in sprite pixels, any stack may request. */
export const BILLBOARD_EFFECT_MAX_MARGIN = 64;

/**
 * Register (or replace) a billboard effect type. Returns a function that
 * unregisters it (only if this registration is still the current one).
 * Throws on an invalid param name or a `$param()` token naming an
 * undeclared param.
 */
export function registerBillboardEffect(
	type: string,
	def: BillboardEffectDef,
): () => void {
	if (typeof type !== "string" || type.length === 0) {
		throw new Error("registerBillboardEffect: type must be a non-empty string");
	}
	if (!def || typeof def.glsl !== "string" || typeof def.params !== "object") {
		throw new Error(`registerBillboardEffect(${type}): def needs params and glsl`);
	}
	for (const [name, kind] of Object.entries(def.params)) {
		if (!PARAM_NAME_RE.test(name)) {
			throw new Error(`registerBillboardEffect(${type}): bad param name "${name}"`);
		}
		if (kind !== "float" && kind !== "vec3") {
			throw new Error(`registerBillboardEffect(${type}): param "${name}" kind must be "float" or "vec3"`);
		}
	}
	for (const m of def.glsl.matchAll(PARAM_TOKEN_RE)) {
		const name = m[1]!;
		if (!Object.prototype.hasOwnProperty.call(def.params, name)) {
			throw new Error(`registerBillboardEffect(${type}): $param(${name}) is not declared in params`);
		}
	}
	const entry: RegisteredEffect = { def, version: ++versionCounter };
	registry.set(type, entry);
	warnedTypes.delete(type);
	return () => {
		if (registry.get(type) === entry) {
			registry.delete(type);
			versionCounter++;
		}
	};
}

/** True when `type` is currently registered. */
export function hasBillboardEffect(type: string): boolean {
	return registry.has(type);
}

/** A stack entry resolved against the registry (unknown types skipped). */
export interface ResolvedBillboardEffect {
	effect: BillboardEffect;
	def: BillboardEffectDef;
}

/**
 * Resolve a placement's stack against the registry. Unknown types are
 * skipped with one console warning per type. `signature` changes whenever
 * the compiled program would (type order or a re-registration).
 */
export function resolveBillboardEffects(
	effects: readonly BillboardEffect[] | undefined,
): { stages: ResolvedBillboardEffect[]; signature: string } {
	if (!effects || effects.length === 0) return { stages: [], signature: "" };
	const stages: ResolvedBillboardEffect[] = [];
	const parts: string[] = [];
	for (const effect of effects) {
		if (!effect || typeof effect.type !== "string") continue;
		const reg = registry.get(effect.type);
		if (!reg) {
			if (!warnedTypes.has(effect.type)) {
				warnedTypes.add(effect.type);
				console.warn(`[atomic-core] unknown billboard effect type "${effect.type}" skipped`);
			}
			continue;
		}
		stages.push({ effect, def: reg.def });
		parts.push(`${effect.type}#${reg.version}`);
	}
	return { stages, signature: parts.join("|") };
}

/** Largest margin (sprite pixels) over the enabled stages, clamped to 0..64. */
export function billboardEffectMargin(stages: readonly ResolvedBillboardEffect[]): number {
	let m = 0;
	for (const { effect, def } of stages) {
		if (effect.enabled === false || !def.margin) continue;
		const v = def.margin(effect.params ?? {});
		if (Number.isFinite(v) && v > m) m = v;
	}
	return Math.min(m, BILLBOARD_EFFECT_MAX_MARGIN);
}

/** Uniform name for stage `i` (1-based) param `name`. */
export function billboardEffectUniform(i: number, name: string): string {
	return `uFx${i}_${name}`;
}

/** Shared head of every billboard fragment shader (uniforms, Fx, stage0). */
const FRAG_HEAD = /* glsl */ `
#include <common>
#include <lights_pars_begin>

uniform sampler2D uAtlas;
uniform float uUvX;
uniform float uUvY;
uniform float uUvW;
uniform float uUvH;
uniform float uOpacity;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
// 'paletteBands' lighting: 1 = skip all shading, binary alpha, opaque output.
uniform float uPaletteMode;
// 'paletteBands' lighting: 1 = sprite stands in a dark cell → flat uFogColor silhouette.
uniform float uDark;
// Per-placement tint: mix(base, base * uTint, uTintStrength).
uniform vec3 uTint;
uniform float uTintStrength;
// Quad growth for effect margins: tile uv = (vUv - 0.5) * uPadScale + 0.5.
uniform vec2 uPadScale;
// One sprite pixel in tile uv.
uniform vec2 uTexel;
// Effect clock, seconds.
uniform float uFxTime;
// Placed lights: ambient plus lights where the sprite stands (1,1,1 = fully lit).
uniform vec3 uCellLightRgb;

varying vec2 vUv;
varying float vFogDist;
varying vec3 vViewPos;

struct Fx { vec4 c; float e; };

float fxHash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float fxHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Atlas texel at tile-space uv; transparent outside 0..1, clamped half a texel
// inside the tile's rect so neighbouring atlas sprites never bleed in.
Fx stage0(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return Fx(vec4(0.0), 0.0);
  }
  vec2 h = uTexel * 0.5;
  vec2 cuv = clamp(uv, h, vec2(1.0) - h);
  vec4 col = texture2D(uAtlas, vec2(uUvX + cuv.x * uUvW, uUvY + cuv.y * uUvH));
  col.rgb = mix(col.rgb, col.rgb * uTint, uTintStrength);
  return Fx(col, 0.0);
}
`;

function frag_main(last: number): string {
	return /* glsl */ `
void main() {
  vec2 uv = (vUv - 0.5) * uPadScale + 0.5;
  Fx fx = stage${last}(uv);
  vec4 color = fx.c;
  if (color.a < 0.01) discard;

  if (uPaletteMode > 0.5) {
    // Tile was already swapped for its light-level variant on the CPU.
    if (color.a < 0.5 || uOpacity < 0.5) discard;
    gl_FragColor = vec4(uDark > 0.5 ? uFogColor : color.rgb, 1.0);
    return;
  }

  vec3 lightAccum = ambientLightColor * uCellLightRgb;
  #if NUM_POINT_LIGHTS > 0
    for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
      vec3 lVec = pointLights[i].position - vViewPos;
      float atten = getDistanceAttenuation(
        length(lVec), pointLights[i].distance, pointLights[i].decay);
      lightAccum += pointLights[i].color * atten;
    }
  #endif
  vec3 rgb = mix(color.rgb * lightAccum, color.rgb, clamp(fx.e, 0.0, 1.0));

  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(rgb, uFogColor, fogFactor), color.a * uOpacity);
}
`;
}

/**
 * Build the billboard fragment shader for an ordered list of resolved
 * stages. With no stages it draws the plain (tinted) sprite.
 */
export function composeBillboardFragment(stages: readonly ResolvedBillboardEffect[]): string {
	const parts: string[] = [FRAG_HEAD];
	stages.forEach(({ def }, idx) => {
		const i = idx + 1;
		const decls: string[] = [`uniform float ${billboardEffectUniform(i, "on")};`];
		for (const [name, kind] of Object.entries(def.params)) {
			decls.push(`uniform ${kind} ${billboardEffectUniform(i, name)};`);
		}
		const body = def.glsl
			.replace(/\$prev\(/g, `stage${i - 1}(`)
			.replace(PARAM_TOKEN_RE, (_m, name: string) => billboardEffectUniform(i, name))
			.replace(/\$time\b/g, "uFxTime")
			.replace(/\$texel\b/g, "uTexel");
		parts.push(
			`${decls.join("\n")}\n` +
				`Fx stage${i}_body(vec2 uv) {\n${body}\n}\n` +
				`Fx stage${i}(vec2 uv) {\n` +
				`  if (${billboardEffectUniform(i, "on")} < 0.5) return stage${i - 1}(uv);\n` +
				`  return stage${i}_body(uv);\n}\n`,
		);
	});
	parts.push(frag_main(stages.length));
	return parts.join("\n");
}

/** Parse "#rgb"/"#rrggbb" into 0..1 rgb; `null` when invalid. */
export function parseTintHex(hex: string | undefined): [number, number, number] | null {
	if (typeof hex !== "string") return null;
	let m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
	let h: string;
	if (m) h = m[1]!;
	else {
		m = /^#?([0-9a-fA-F]{3})$/.exec(hex);
		if (!m) return null;
		h = m[1]!.split("").map((c) => c + c).join("");
	}
	const n = parseInt(h, 16);
	return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
