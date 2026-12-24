/**
 * Hand-built smaller copies ("mip levels") of a sprite atlas that never bleed
 * between sprites. Pure: no THREE, no DOM.
 */
/** A sprite's rectangle in base pixels, top-left origin. */
export type MipRect = {
    x: number;
    y: number;
    w: number;
    h: number;
};
/**
 * One smaller copy of an RGBA atlas (`src`, row by row, not premultiplied):
 * half size for `level` 1, quarter size for 2. Each output texel is the average
 * of the pixels of one sprite (`rects`) in one block of base pixels; pixels
 * outside the sprite never count.
 *
 * - `"colour"`: colours weighted by alpha, so clear pixels don't darken; alpha
 *   is the plain average. Texels outside every sprite are transparent.
 * - `"normal"`: the plain average, opaque, so opposite slopes cancel to flat.
 *   Texels outside every sprite are flat (128, 128, 255).
 *
 * Sprites must be at least 4 pixels apart, or a block could hold pixels of two
 * of them: that is why `level` stops at 2. `textureLoader`'s `PADDING` does it.
 */
export declare function buildMipLevel(src: Uint8ClampedArray, width: number, height: number, rects: readonly MipRect[], level: 1 | 2, kind: "colour" | "normal"): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
};
//# sourceMappingURL=mipLevels.d.ts.map