/**
 * Hand-built smaller copies ("mip levels") of a sprite atlas that never bleed
 * between sprites. Pure: no THREE, no DOM.
 */

/** A sprite's rectangle in base pixels, top-left origin. */
export type MipRect = { x: number; y: number; w: number; h: number };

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
export function buildMipLevel(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  rects: readonly MipRect[],
  level: 1 | 2,
  kind: "colour" | "normal",
): { data: Uint8ClampedArray; width: number; height: number } {
  const s = 1 << level;
  const outW = width >> level;
  const outH = height >> level;
  const data = new Uint8ClampedArray(outW * outH * 4);
  const normal = kind === "normal";
  if (normal) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 128;
      data[i + 1] = 128;
      data[i + 2] = 255;
      data[i + 3] = 255;
    }
  }

  for (const r of rects) {
    const x0 = Math.max(0, r.x);
    const y0 = Math.max(0, r.y);
    const x1 = Math.min(width, r.x + r.w);
    const y1 = Math.min(height, r.y + r.h);
    if (x1 <= x0 || y1 <= y0) continue;
    const tx1 = Math.min(outW - 1, Math.floor((x1 - 1) / s));
    const ty1 = Math.min(outH - 1, Math.floor((y1 - 1) / s));
    for (let ty = Math.floor(y0 / s); ty <= ty1; ty++) {
      const by0 = Math.max(y0, ty * s);
      const by1 = Math.min(y1, (ty + 1) * s);
      for (let tx = Math.floor(x0 / s); tx <= tx1; tx++) {
        const bx0 = Math.max(x0, tx * s);
        const bx1 = Math.min(x1, (tx + 1) * s);
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let y = by0; y < by1; y++) {
          for (let x = bx0; x < bx1; x++) {
            const p = (y * width + x) * 4;
            const w = normal ? 1 : src[p + 3]!;
            sr += src[p]! * w;
            sg += src[p + 1]! * w;
            sb += src[p + 2]! * w;
            sw += w;
          }
        }
        if (sw === 0) continue; // all clear: already (0,0,0,0)
        const o = (ty * outW + tx) * 4;
        data[o] = Math.round(sr / sw);
        data[o + 1] = Math.round(sg / sw);
        data[o + 2] = Math.round(sb / sw);
        if (!normal) data[o + 3] = Math.round(sw / ((bx1 - bx0) * (by1 - by0)));
      }
    }
  }
  return { data, width: outW, height: outH };
}
