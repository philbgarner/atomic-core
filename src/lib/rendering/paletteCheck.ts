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
export const PALETTE_CHECK_MAX_COLORS = 256;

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
export function parsePaletteColors(
  palette: readonly (string | number)[],
): [number, number, number][] {
  if (!Array.isArray(palette) || palette.length === 0) {
    throw new Error("paletteCheck: palette must be a non-empty array of colours");
  }
  if (palette.length > PALETTE_CHECK_MAX_COLORS) {
    throw new Error(
      `paletteCheck: palette has ${palette.length} colours, the most supported is ${PALETTE_CHECK_MAX_COLORS}`,
    );
  }
  const c = new THREE.Color();
  return palette.map((p, i) => {
    let hex: number;
    if (typeof p === "number") {
      if (!Number.isInteger(p) || p < 0 || p > 0xffffff) {
        throw new Error(`paletteCheck: palette[${i}] (${p}) is not a 0xRRGGBB number`);
      }
      hex = p;
    } else if (typeof p === "string" && p.trim() !== "") {
      // THREE.Color.setStyle leaves the colour unchanged (and warns) when it
      // can't parse the string, so a negative sentinel detects failure.
      c.setRGB(-1, -1, -1, THREE.LinearSRGBColorSpace);
      c.set(p);
      if (c.r < 0) {
        throw new Error(`paletteCheck: palette[${i}] ("${p}") is not a CSS colour`);
      }
      hex = c.getHex();
    } else {
      throw new Error(`paletteCheck: palette[${i}] is not a colour string or number`);
    }
    return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
  });
}

/**
 * Normalise a tolerance: whole number 0-255, with `undefined` and non-finite
 * values treated as 0 (exact match).
 */
export function clampPaletteTolerance(tolerance: number | undefined): number {
  if (typeof tolerance !== "number" || !Number.isFinite(tolerance)) return 0;
  return Math.min(255, Math.max(0, Math.round(tolerance)));
}

const VERTEX = /* glsl */ `
void main() {
  // Fullscreen triangle from the three vertex positions (-1,-1), (3,-1), (-1,3).
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D tFrame;
// 256×1 RGBA8 data texture (no colour space): texel i holds palette colour i.
uniform sampler2D uPaletteTex;
uniform int uCount;
uniform float uTolerance;

void main() {
  // texelFetch: the exact stored bytes of this pixel, no filtering or UV maths.
  vec4 src = texelFetch(tFrame, ivec2(gl_FragCoord.xy), 0);
  vec3 c = floor(src.rgb * 255.0 + 0.5);
  for (int i = 0; i < ${PALETTE_CHECK_MAX_COLORS}; i++) {
    if (i >= uCount) break;
    vec3 p = floor(texelFetch(uPaletteTex, ivec2(i, 0), 0).rgb * 255.0 + 0.5);
    vec3 d = abs(c - p);
    // Integer-valued floats: the 0.5 margin absorbs float rounding.
    if (max(d.r, max(d.g, d.b)) <= uTolerance + 0.5) {
      gl_FragColor = src;
      return;
    }
  }
  gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0);
}
`;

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
export function createPaletteCheckPass(
  colors: [number, number, number][],
  tolerance: number,
): PaletteCheckPass {
  // The palette as a 256×1 RGBA8 data texture: nearest filtering, no
  // mipmaps and no colour space, so texelFetch returns the bytes unchanged.
  const paletteData = new Uint8Array(PALETTE_CHECK_MAX_COLORS * 4);
  const paletteTex = new THREE.DataTexture(
    paletteData,
    PALETTE_CHECK_MAX_COLORS,
    1,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  paletteTex.minFilter = THREE.NearestFilter;
  paletteTex.magFilter = THREE.NearestFilter;
  paletteTex.generateMipmaps = false;
  paletteTex.colorSpace = THREE.NoColorSpace;
  paletteTex.flipY = false;
  paletteTex.unpackAlignment = 1;
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      tFrame: { value: null },
      uPaletteTex: { value: paletteTex },
      uCount: { value: 0 },
      uTolerance: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const blitScene = new THREE.Scene();
  blitScene.add(mesh);
  const blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let frameTex: THREE.FramebufferTexture | null = null;

  function setPalette(list: [number, number, number][], tol: number): void {
    for (let i = 0; i < PALETTE_CHECK_MAX_COLORS; i++) {
      const rgb = list[i];
      paletteData[i * 4] = rgb?.[0] ?? 0;
      paletteData[i * 4 + 1] = rgb?.[1] ?? 0;
      paletteData[i * 4 + 2] = rgb?.[2] ?? 0;
      paletteData[i * 4 + 3] = 255;
    }
    paletteTex.needsUpdate = true;
    material.uniforms.uCount!.value = Math.min(list.length, PALETTE_CHECK_MAX_COLORS);
    material.uniforms.uTolerance!.value = tol;
  }
  setPalette(colors, tolerance);

  return {
    apply(renderer, width, height) {
      if (!frameTex || frameTex.image.width !== width || frameTex.image.height !== height) {
        frameTex?.dispose();
        // FramebufferTexture: RGBA8, NearestFilter, no mipmaps, NoColorSpace
        // (sampled raw, so the copied sRGB bytes come back unchanged).
        frameTex = new THREE.FramebufferTexture(width, height);
        material.uniforms.tFrame!.value = frameTex;
      }
      renderer.copyFramebufferToTexture(frameTex);
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(blitScene, blitCamera);
      renderer.autoClear = prevAutoClear;
    },
    setPalette,
    dispose() {
      frameTex?.dispose();
      frameTex = null;
      paletteTex.dispose();
      material.dispose();
      geometry.dispose();
    },
  };
}
