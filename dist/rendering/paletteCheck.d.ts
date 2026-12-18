/**
 * Palette check post-process pass: draws every final screen pixel whose
 * colour is not in a palette as magenta (`#ff00ff`).
 *
 * Used by `createDungeonRenderer` (`paletteCheck` option and
 * `renderer.setPaletteCheck()`). The renderer draws the scene to the screen as
 * usual, copies the finished colour buffer into a texture, and draws a
 * fullscreen triangle with {@link createPaletteCheckPass}'s material over it.
 * Because the copy holds the exact bytes the unchecked frame put on screen,
 * the pass cannot change how on-palette pixels look (no colour-space
 * conversion happens anywhere on the way).
 */
import * as THREE from "three";
/**
 * Most palette colours the pass can test against (the width of the 256×1
 * palette data texture the shader reads).
 */
export declare const PALETTE_CHECK_MAX_COLORS = 256;
/** Settings for the palette check pass. See `DungeonRendererOptions.paletteCheck`. */
export type PaletteCheckOptions = {
    /**
     * Allowed colours: CSS colour strings (`'#1e2a3b'`, `'red'`, …) or
     * `0xRRGGBB` numbers. 1 to {@link PALETTE_CHECK_MAX_COLORS} entries.
     */
    palette: (string | number)[];
    /**
     * How far (0-255 steps) any one colour channel may differ from a palette
     * colour and still count as on-palette: a pixel passes when the largest of
     * its three channel differences is at most `tolerance`. Default `0` (exact
     * match). Rounded to a whole number and clamped to 0-255; non-finite values
     * count as 0.
     */
    tolerance?: number;
};
/**
 * Parse palette entries (CSS colour strings or `0xRRGGBB` numbers) into
 * 0-255 `[r, g, b]` triplets, as written to an 8-bit sRGB canvas.
 * Throws an `Error` for an empty palette, more than
 * {@link PALETTE_CHECK_MAX_COLORS} entries, or an entry that isn't a colour.
 */
export declare function parsePaletteColors(palette: readonly (string | number)[]): [number, number, number][];
/**
 * Normalise a tolerance: whole number 0-255, with `undefined` and non-finite
 * values treated as 0 (exact match).
 */
export declare function clampPaletteTolerance(tolerance: number | undefined): number;
/** GPU resources for the palette check blit. Created by {@link createPaletteCheckPass}. */
export type PaletteCheckPass = {
    /**
     * Copy the currently bound framebuffer (the finished frame on screen) into
     * the pass's texture and draw the checked image over it. Resizes the copy
     * texture to `width`×`height` (drawing-buffer pixels) when needed.
     */
    apply(renderer: THREE.WebGLRenderer, width: number, height: number): void;
    /** Replace the palette and tolerance (texture and uniform update only, no rebuild). */
    setPalette(colors: [number, number, number][], tolerance: number): void;
    /** Release the textures, material and geometry. */
    dispose(): void;
};
/**
 * Build the fullscreen palette check pass. `colors` are 0-255 triplets from
 * {@link parsePaletteColors}; `tolerance` from {@link clampPaletteTolerance}.
 */
export declare function createPaletteCheckPass(colors: [number, number, number][], tolerance: number): PaletteCheckPass;
//# sourceMappingURL=paletteCheck.d.ts.map