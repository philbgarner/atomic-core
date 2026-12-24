/**
 * Underwater post-process pass: the part of the picture that is below a
 * fluid's surface is tinted in the fluid's colour, fades into it with distance
 * (murk) and sways slowly. Where the surface cuts through the view, a water
 * line splits the picture.
 *
 * Used by `renderer.setUnderwater()`. The frame is drawn to the screen as
 * usual and copied byte for byte (as `paletteCheck.ts` does), so pixels above
 * the water line keep their exact bytes. The screen's depth can't be copied
 * reliably, so the scene is drawn once more into a target with a depth texture;
 * that happens only while some of the picture is under.
 *
 * Which pixels are under: an imagined lens stands {@link UNDERWATER_LENS} in
 * front of the eye, and a pixel is under when its view ray crosses the lens
 * below the surface.
 */
import * as THREE from "three";

/** Distance from the eye to the imagined lens the water line is cut on, in world units. */
export const UNDERWATER_LENS = 0.5;

/** Settings of the underwater pass. See `DungeonRenderer.setUnderwater`. */
export type UnderwaterOptions = {
  /** World y of the fluid's surface at the camera. */
  surfaceY: number;
  /** The fluid's colour: the tint, and what everything far away fades into. */
  color: THREE.ColorRepresentation;
  /** World distance from the eye at which everything has faded into `color`. Above 0. */
  murkDistance: number;
  /** 0..1 (clamped): scales tint, murk, sway and water line. 0 turns the pass off. */
  strength: number;
  /** Largest sideways sway in drawing-buffer pixels; 0 = still. */
  swayPixels: number;
};

/** Where the water line stands in the view: no pixel under, some, or all. */
export type UnderwaterState = "above" | "split" | "below";

export type UnderwaterPass = {
  /** Draw the effect over the finished frame on screen (nothing when no pixel is under). */
  apply(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    timeMs: number,
  ): void;
  /** Change the settings (uniforms only, no rebuild). */
  set(options: UnderwaterOptions): void;
  /** Release the textures, material and geometry. */
  dispose(): void;
};

/** Checks and clamps the settings; throws an `Error` for a value the pass can't draw with. */
export function normaliseUnderwater(o: UnderwaterOptions): UnderwaterOptions {
  if (typeof o.surfaceY !== "number" || !Number.isFinite(o.surfaceY))
    throw new Error(`setUnderwater: surfaceY must be a finite number (got ${String(o.surfaceY)}).`);
  if (typeof o.murkDistance !== "number" || !Number.isFinite(o.murkDistance) || o.murkDistance <= 0)
    throw new Error(`setUnderwater: murkDistance must be a number above 0 (got ${String(o.murkDistance)}).`);
  const strength = Number.isFinite(o.strength) ? Math.max(0, Math.min(1, o.strength)) : 0;
  const swayPixels = Number.isFinite(o.swayPixels) ? Math.max(0, Math.min(64, o.swayPixels)) : 0;
  return { surfaceY: o.surfaceY, color: o.color, murkDistance: o.murkDistance, strength, swayPixels };
}

const _corner = new THREE.Vector3();

/**
 * Where a surface at world height `surfaceY` stands in `camera`'s view. Uses
 * `camera.matrixWorld` as it is: call it after the camera's matrices are updated.
 */
export function underwaterState(camera: THREE.PerspectiveCamera, surfaceY: number): UnderwaterState {
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom;
  let under = 0;
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      _corner.set(sx * tan * camera.aspect, sy * tan, -1).multiplyScalar(UNDERWATER_LENS).applyMatrix4(camera.matrixWorld);
      if (_corner.y < surfaceY) under++;
    }
  return under === 0 ? "above" : under === 4 ? "below" : "split";
}

const VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D tFrame;
uniform sampler2D tDepth;
uniform vec2 uSize;
uniform vec2 uTan;        // half the view at distance 1: x, y
uniform vec2 uNearFar;
uniform mat4 uCamera;     // camera.matrixWorld
uniform float uLens;
uniform float uSurfaceY;
uniform vec3 uColor;      // sRGB bytes / 255: blended with the frame's raw bytes
uniform float uMurk;
uniform float uStrength;
uniform float uSway;
uniform float uPhase;

vec3 rayAt(vec2 px) {
  return vec3((px / uSize * 2.0 - 1.0) * uTan, -1.0);
}
bool under(vec2 px) {
  return (uCamera * vec4(rayAt(px) * uLens, 1.0)).y < uSurfaceY;
}
void main() {
  vec2 px = gl_FragCoord.xy;
  vec4 plain = texelFetch(tFrame, ivec2(px), 0);
  if (!under(px)) {
    gl_FragColor = plain;
    return;
  }
  vec2 at = px;
  at.x += floor(sin(px.y * 0.06 + uPhase) * uSway * uStrength + 0.5);
  if (at.x < 0.0 || at.x >= uSize.x || !under(at)) at = px;

  vec3 frame = texelFetch(tFrame, ivec2(at), 0).rgb;
  float depth = texelFetch(tDepth, ivec2(at), 0).r;
  float n = uNearFar.x;
  float f = uNearFar.y;
  // Nothing drawn, or the sky: as far as it gets.
  float dist = depth >= 1.0 ? 1e9 : n * f / (f - (f - n) * depth) * length(rayAt(at));
  float murk = clamp(dist / uMurk, 0.0, 1.0);
  vec3 color = mix(frame, uColor, uStrength * (0.35 + 0.65 * murk));
  // The water line: the first row of pixels under it.
  if (!under(px + vec2(0.0, 1.0)) || !under(px + vec2(1.0, 0.0)) || !under(px - vec2(1.0, 0.0)) || !under(px - vec2(0.0, 1.0)))
    color = mix(color, mix(uColor, vec3(1.0), 0.5), uStrength);
  gl_FragColor = vec4(color, plain.a);
}
`;

/** Build the pass. `options` must be valid (see {@link normaliseUnderwater}). */
export function createUnderwaterPass(options: UnderwaterOptions): UnderwaterPass {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      tFrame: { value: null },
      tDepth: { value: null },
      uSize: { value: new THREE.Vector2(1, 1) },
      uTan: { value: new THREE.Vector2(1, 1) },
      uNearFar: { value: new THREE.Vector2(0.1, 100) },
      uCamera: { value: new THREE.Matrix4() },
      uLens: { value: UNDERWATER_LENS },
      uSurfaceY: { value: 0 },
      uColor: { value: new THREE.Vector3() },
      uMurk: { value: 1 },
      uStrength: { value: 0 },
      uSway: { value: 0 },
      uPhase: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const u = material.uniforms;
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
  const color = new THREE.Color();

  let frameTex: THREE.FramebufferTexture | null = null;
  let depthTarget: THREE.WebGLRenderTarget | null = null;

  function set(o: UnderwaterOptions): void {
    u.uSurfaceY!.value = o.surfaceY;
    u.uMurk!.value = o.murkDistance;
    u.uStrength!.value = o.strength;
    u.uSway!.value = o.swayPixels;
    // The frame's bytes are sRGB, so the colour is blended as sRGB too.
    color.set(o.color).getRGB(color, THREE.SRGBColorSpace);
    (u.uColor!.value as THREE.Vector3).set(color.r, color.g, color.b);
  }
  set(options);

  function resize(width: number, height: number): void {
    if (frameTex && frameTex.image.width === width && frameTex.image.height === height) return;
    frameTex?.dispose();
    depthTarget?.dispose();
    depthTarget?.depthTexture?.dispose();
    frameTex = new THREE.FramebufferTexture(width, height);
    const depth = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
    depth.minFilter = THREE.NearestFilter;
    depth.magFilter = THREE.NearestFilter;
    depthTarget = new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      depthTexture: depth,
    });
    u.tFrame!.value = frameTex;
    u.tDepth!.value = depth;
    (u.uSize!.value as THREE.Vector2).set(width, height);
  }

  /** The scene's depth. Billboards don't write theirs in the normal draw (`userData.underwaterDepth`), so they do here. */
  function drawDepth(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const switched: THREE.Material[] = [];
    scene.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m])
        if (mat.userData.underwaterDepth && !mat.depthWrite) {
          mat.depthWrite = true;
          switched.push(mat);
        }
    });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    try {
      renderer.autoClear = true;
      renderer.setRenderTarget(depthTarget);
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      for (const mat of switched) mat.depthWrite = false;
    }
  }

  return {
    apply(renderer, scene, camera, width, height, timeMs) {
      if (underwaterState(camera, u.uSurfaceY!.value as number) === "above") return;
      resize(width, height);
      drawDepth(renderer, scene, camera);
      renderer.copyFramebufferToTexture(frameTex!);
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom;
      (u.uTan!.value as THREE.Vector2).set(tan * camera.aspect, tan);
      (u.uNearFar!.value as THREE.Vector2).set(camera.near, camera.far);
      (u.uCamera!.value as THREE.Matrix4).copy(camera.matrixWorld);
      u.uPhase!.value = (timeMs * 0.0015) % (Math.PI * 2);
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(blitScene, blitCamera);
      renderer.autoClear = prevAutoClear;
    },
    set,
    dispose() {
      frameTex?.dispose();
      frameTex = null;
      depthTarget?.depthTexture?.dispose();
      depthTarget?.dispose();
      depthTarget = null;
      material.dispose();
      geometry.dispose();
    },
  };
}
