import { BillboardEffect } from '../entities/types';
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
/** Largest quad margin, in sprite pixels, any stack may request. */
export declare const BILLBOARD_EFFECT_MAX_MARGIN = 64;
/**
 * Register (or replace) a billboard effect type. Returns a function that
 * unregisters it (only if this registration is still the current one).
 * Throws on an invalid param name or a `$param()` token naming an
 * undeclared param.
 */
export declare function registerBillboardEffect(type: string, def: BillboardEffectDef): () => void;
/** True when `type` is currently registered. */
export declare function hasBillboardEffect(type: string): boolean;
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
export declare function resolveBillboardEffects(effects: readonly BillboardEffect[] | undefined): {
    stages: ResolvedBillboardEffect[];
    signature: string;
};
/** Largest margin (sprite pixels) over the enabled stages, clamped to 0..64. */
export declare function billboardEffectMargin(stages: readonly ResolvedBillboardEffect[]): number;
/** Uniform name for stage `i` (1-based) param `name`. */
export declare function billboardEffectUniform(i: number, name: string): string;
/**
 * Build the billboard fragment shader for an ordered list of resolved
 * stages. With no stages it draws the plain (tinted) sprite.
 */
export declare function composeBillboardFragment(stages: readonly ResolvedBillboardEffect[]): string;
/** Parse "#rgb"/"#rrggbb" into 0..1 rgb; `null` when invalid. */
export declare function parseTintHex(hex: string | undefined): [number, number, number] | null;
//# sourceMappingURL=billboardEffects.d.ts.map