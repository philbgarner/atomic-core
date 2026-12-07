// palette-check.js — atomic-core palette check example
//
// Shows renderer.setPaletteCheck(): every final screen pixel that isn't in the
// palette (DawnBringer 32 here) is drawn magenta. The left half of the view is
// a "palette card" of DB32 swatches drawn two ways (a built-in
// MeshBasicMaterial with an sRGB texture, top, and a raw ShaderMaterial like
// atomic's own atlas shaders, bottom). With the check on it must look exactly
// as with the check off. The right half is the shaded dungeon, which is full
// of off-palette colours, so it turns magenta.
//
// "Compare off / on" renders the same frame with the check off and on
// (renderer.validatePalette() renders and reads back without overlayScene) and
// verifies every pixel: an on-palette pixel must be byte-identical in both
// frames, any other pixel must be magenta with the check on.
//
// The translucent square in front of the camera lives in renderer.overlayScene,
// which is drawn after the check, so it is never turned magenta.

const {
  createGame,
  attachKeybindings,
  createDungeonRenderer,
  loadTextureAtlas,
  packedAtlasResolver,
} = AtomicCore;

const DB32 = [
  "#000000", "#222034", "#45283c", "#663931", "#8f563b", "#df7126", "#d9a066", "#eec39a",
  "#fbf236", "#99e550", "#6abe30", "#37946e", "#4b692f", "#524b24", "#323c39", "#3f3f74",
  "#306082", "#5b6ee1", "#639bff", "#5fcde4", "#cbdbfc", "#ffffff", "#9badb7", "#847e87",
  "#696a6a", "#595652", "#76428a", "#ac3232", "#d95763", "#d77bba", "#8f974a", "#8a6f30",
];
const DB32_RGB = DB32.map((h) => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
]);

const viewportEl = document.getElementById("viewport");
const onEl = document.getElementById("pc-on");
const tolEl = document.getElementById("pc-tol");
const tolValEl = document.getElementById("pc-tol-val");
const cardEl = document.getElementById("pc-card");
const overlayEl = document.getElementById("pc-overlay");
const compareEl = document.getElementById("pc-compare");
const resultEl = document.getElementById("result");

const game = createGame(document.body, {
  dungeon: {
    width: 40,
    height: 40,
    seed: 0xdeadbeef,
    roomMinSize: 5,
    roomMaxSize: 11,
    roomCount: 12,
  },
  player: { hp: 30, maxHp: 30, attack: 5, defense: 2, speed: 5 },
});

let renderer;

function tolerance() {
  return Number(tolEl.value);
}

function applyCheck() {
  tolValEl.textContent = tolEl.value;
  renderer.setPaletteCheck(onEl.checked ? DB32 : null, tolerance());
}

// ---------------------------------------------------------------------------
// Palette card: two camera-locked quads covering the left half of the view.
// ---------------------------------------------------------------------------

function makeCard() {
  const group = new THREE.Group();

  // Top: built-in material, sRGB CanvasTexture (three converts sRGB -> linear
  // -> sRGB on the way to the screen).
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 4;
  const ctx = c.getContext("2d");
  DB32.forEach((hex, i) => {
    ctx.fillStyle = hex;
    ctx.fillRect(i % 8, Math.floor(i / 8), 1, 1);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  const top = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: tex, fog: false, depthTest: false }),
  );
  top.renderOrder = 1000;

  // Bottom: raw ShaderMaterial writing the palette bytes / 255 directly, the
  // way atomic's own atlas shaders write their output.
  const bottom = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      uniforms: {
        uColors: { value: DB32_RGB.map(([r, g, b]) => new THREE.Vector3(r, g, b)) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColors[32];
        varying vec2 vUv;
        void main() {
          int i = int(floor(vUv.x * 8.0)) + 8 * int(floor((1.0 - vUv.y) * 4.0));
          i = clamp(i, 0, 31);
          gl_FragColor = vec4(uColors[i] / 255.0, 1.0);
        }`,
      depthTest: false,
    }),
  );
  bottom.renderOrder = 1000;

  group.add(top, bottom);
  return { group, top, bottom };
}

// ---------------------------------------------------------------------------
// Overlay: a translucent square in overlayScene that follows the camera.
// ---------------------------------------------------------------------------

function makeOverlay() {
  return new THREE.Mesh(
    new THREE.PlaneGeometry(0.3, 0.3),
    new THREE.MeshBasicMaterial({
      color: 0xff4040,
      transparent: true,
      opacity: 0.5,
      depthTest: false,
      fog: false,
    }),
  );
}

let card;
let overlay;
const CARD_DIST = 0.1;

function layoutCard() {
  const cam = renderer.camera;
  const h = 2 * CARD_DIST * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
  const w = h * cam.aspect;
  // Left half of the view, split into top and bottom quarters.
  card.top.scale.set(w / 2, h / 2, 1);
  card.top.position.set(-w / 4, h / 4, -CARD_DIST);
  card.bottom.scale.set(w / 2, h / 2, 1);
  card.bottom.position.set(-w / 4, -h / 4, -CARD_DIST);
}

function followCamera() {
  requestAnimationFrame(followCamera);
  if (!renderer) return;
  layoutCard();
  const cam = renderer.camera;
  overlay.position.copy(cam.position);
  overlay.quaternion.copy(cam.quaternion);
  overlay.translateX(0.2);
  overlay.translateZ(-1);
}

// ---------------------------------------------------------------------------
// Off / on comparison
// ---------------------------------------------------------------------------

function snapshot(canvasEl) {
  // validatePalette() renders a frame (without overlayScene) and reads it
  // back; drawImage in the same task copies that same frame.
  renderer.validatePalette(DB32);
  const src = renderer.canvas;
  canvasEl.width = src.width;
  canvasEl.height = src.height;
  const ctx = canvasEl.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  return ctx.getImageData(0, 0, src.width, src.height).data;
}

function onPalette(r, g, b, tol) {
  for (const [pr, pg, pb] of DB32_RGB) {
    if (Math.max(Math.abs(r - pr), Math.abs(g - pg), Math.abs(b - pb)) <= tol) return true;
  }
  return false;
}

function compare() {
  const tol = tolerance();
  renderer.setPaletteCheck(null);
  const off = snapshot(document.getElementById("snap-off"));
  renderer.setPaletteCheck(DB32, tol);
  const on = snapshot(document.getElementById("snap-on"));
  applyCheck(); // restore the checkbox state

  let identical = 0;
  let magenta = 0;
  let wrong = 0;
  const wrongSamples = [];
  for (let i = 0; i < off.length; i += 4) {
    const r = off[i], g = off[i + 1], b = off[i + 2];
    if (onPalette(r, g, b, tol)) {
      if (on[i] === r && on[i + 1] === g && on[i + 2] === b) identical++;
      else {
        wrong++;
        if (wrongSamples.length < 5)
          wrongSamples.push(`(${r},${g},${b})->(${on[i]},${on[i + 1]},${on[i + 2]})`);
      }
    } else if (on[i] === 255 && on[i + 1] === 0 && on[i + 2] === 255) magenta++;
    else {
      wrong++;
      if (wrongSamples.length < 5)
        wrongSamples.push(`off-palette (${r},${g},${b}) not magenta`);
    }
  }
  const result = {
    pass: wrong === 0,
    pixels: off.length / 4,
    onPaletteIdentical: identical,
    offPaletteMagenta: magenta,
    wrong,
    wrongSamples,
    tolerance: tol,
  };
  resultEl.className = result.pass ? "pass" : "fail";
  resultEl.textContent =
    (result.pass ? "PASS" : "FAIL") +
    `\n${identical} on-palette px identical` +
    `\n${magenta} off-palette px magenta` +
    `\n${wrong} wrong` +
    (wrongSamples.length ? "\n" + wrongSamples.join("\n") : "");
  document.title = "palette-check:" + JSON.stringify(result);
  return result;
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  const atlasJson = await fetch("../textureAtlas.json").then((r) => r.json());
  const packed = await loadTextureAtlas("../textureAtlas.png", atlasJson, {
    showLoadingScreen: false,
  });
  renderer = createDungeonRenderer(viewportEl, game, {
    packedAtlas: packed,
    tileNameResolver: packedAtlasResolver(packed),
    floorTile: "flagstone_floor_stone.png",
    ceilTile: "plaster_ceiling.png",
    wallTile: "brick_wall_stone.png",
    fogColor: DB32[1],
    paletteCheck: onEl.checked ? { palette: DB32, tolerance: tolerance() } : null,
  });
  game.generate();

  card = makeCard();
  renderer.camera.add(card.group);
  overlay = makeOverlay();
  renderer.overlayScene.add(overlay);
  followCamera();

  onEl.addEventListener("change", applyCheck);
  tolEl.addEventListener("input", applyCheck);
  cardEl.addEventListener("change", () => (card.group.visible = cardEl.checked));
  overlayEl.addEventListener("change", () => (overlay.visible = overlayEl.checked));
  compareEl.addEventListener("click", compare);

  // ?selftest: compare automatically once the scene has settled.
  // ?tol=N presets the tolerance slider.
  const params = new URLSearchParams(location.search);
  if (params.has("tol")) {
    tolEl.value = params.get("tol");
    applyCheck();
  }
  if (params.has("selftest")) {
    setTimeout(() => {
      layoutCard();
      compare();
    }, 1500);
  }
}

init();

attachKeybindings(game, {
  bindings: {
    moveForward: ["KeyW", "ArrowUp"],
    moveBackward: ["KeyS", "ArrowDown"],
    turnLeft: ["KeyQ", "ArrowLeft"],
    turnRight: ["KeyE", "ArrowRight"],
  },
  onAction(action, event) {
    event.preventDefault();
    const yaw = game.player.facing;
    const fx = Math.round(-Math.sin(yaw));
    const fz = Math.round(-Math.cos(yaw));
    let a;
    if (action === "moveForward") a = game.player.move(fx, fz);
    else if (action === "moveBackward") a = game.player.move(-fx, -fz);
    else if (action === "turnLeft") a = game.player.rotate(Math.PI / 2);
    else if (action === "turnRight") a = game.player.rotate(-Math.PI / 2);
    if (a) game.turns.commit(a);
  },
});
