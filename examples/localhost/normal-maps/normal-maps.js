// normal-maps/normal-maps.js — atomic-core normal-mapped bump lighting example
//
// Two tiles are drawn in a canvas here (a brick wall and a floor with a
// carved arrow glyph), together with greyscale heights (white = high). The
// page turns the heights into a tangent-space normal atlas with a small Sobel
// filter (wrapping at the tile edges) and passes it as `normalAtlas`. Every
// atlas-shader surface is then lit by a torch raised half a tile above the
// camera, so the bricks and the groove catch the light as the party moves.
//
// Encoding: R = 128 + round(x·127), G = 128 + round(y·127), +x = texture
// right, +y = texture up (the image's −y); (128,128) is flat.
//
// Checks:
//   - the slider calls setBumpAmount (0 = the plain look);
//   - "Normals" calls setNormalAtlas(canvas | null);
//   - the floor row in front of the door uses floorRotation 1 and 3: the
//     groove must light the same way after turning;
//   - the door pane uses the brick tile: check it from both sides;
//   - room B's walls carry a brick decal layer (createAtlasMaterial).

const {
  createGame,
  attachKeybindings,
  createDungeonRenderer,
  loadMultiAtlas,
  packedAtlasResolver,
  findDoorCandidates,
  wallOffDoorGroup,
  IS_WALKABLE,
  IS_BLOCKED,
  IS_LIGHT_PASSABLE,
} = AtomicCore;

const T = 16; // tile size in pixels
const BRICK = "bump_brick.png";
const GLYPH = "bump_glyph.png";
const DOOR_ID = "door_1";
const DW = 19;
const DH = 9;
const ROOM_A = { x0: 1, z0: 1, x1: 8, z1: 7 };
const ROOM_B = { x0: 10, z0: 1, x1: 17, z1: 7 };
const WALL_COL = 9;
const DOOR_ROW = 4;

// ---------------------------------------------------------------------------
// Tiles: colour + height (height 0..1 per pixel)
// ---------------------------------------------------------------------------

function brickHeight(x, y) {
  const row = Math.floor(y / 4);
  const ry = y % 4;
  const rx = (x + (row % 2) * 4) % 8;
  if (ry === 3 || rx === 7) return 0; // mortar
  if (ry === 0 || rx === 0) return 0.75; // bevel
  return 1;
}

// An arrow pointing to texture +x with a stem, so rotations are visible.
function glyphHeight(x, y) {
  const inStem = y >= 7 && y <= 8 && x >= 3 && x <= 9;
  const inHead = x >= 9 && x <= 12 && Math.abs(y - 7.5) <= 12 - x + 0.5;
  return inStem || inHead ? 0.2 : 1;
}

function drawTile(ctx, ox, heightFn, colourFn) {
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const [r, g, b] = colourFn(heightFn(x, y), x, y);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(ox + x, y, 1, 1);
    }
  }
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

// Colour sheet (2 tiles side by side) and the matching height sheet.
const colourSheet = makeCanvas(T * 2, T);
const heightSheet = makeCanvas(T * 2, T);
{
  const cc = colourSheet.getContext("2d");
  drawTile(cc, 0, brickHeight, (h) => (h === 0 ? [90, 84, 80] : [150, 70, 50]));
  drawTile(cc, T, glyphHeight, (h) => (h < 0.5 ? [70, 70, 80] : [120, 120, 130]));
  const hc = heightSheet.getContext("2d");
  const grey = (h) => {
    const v = Math.round(h * 255);
    return [v, v, v];
  };
  drawTile(hc, 0, brickHeight, grey);
  drawTile(hc, T, glyphHeight, grey);
}

const frame = (x) => ({
  frame: { x, y: 0, w: T, h: T },
  rotated: false,
  trimmed: false,
  spriteSourceSize: { x: 0, y: 0, w: T, h: T },
  sourceSize: { w: T, h: T },
  pivot: { x: 0.5, y: 0.5 },
});
const bumpJson = {
  frames: { [BRICK]: frame(0), [GLYPH]: frame(T) },
  meta: { image: "bump.png", size: { w: T * 2, h: T }, scale: 1 },
};

// ---------------------------------------------------------------------------
// Sobel normals (mirrors the Stonebarrow editor: wrap at tile edges,
// BUMP_DEPTH 2 texels of rise from black to white at strength 1)
// ---------------------------------------------------------------------------

function tileNormals(sheetCtx, sx, w, h, bump = 1) {
  const data = sheetCtx.getImageData(sx, 0, w, h).data;
  const heights = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) heights[i] = data[i * 4 + 3] < 128 ? 0 : data[i * 4] / 255;
  const hAt = (x, y) => heights[(((y % h) + h) % h) * w + (((x % w) + w) % w)];
  const enc = (v) => 128 + Math.round(Math.max(-1, Math.min(1, v)) * 127);
  const out = new ImageData(w, h);
  const k = 2 * bump;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (hAt(x + 1, y - 1) + 2 * hAt(x + 1, y) + hAt(x + 1, y + 1)
        - hAt(x - 1, y - 1) - 2 * hAt(x - 1, y) - hAt(x - 1, y + 1)) / 4;
      const gy = (hAt(x - 1, y + 1) + 2 * hAt(x, y + 1) + hAt(x + 1, y + 1)
        - hAt(x - 1, y - 1) - 2 * hAt(x, y - 1) - hAt(x + 1, y - 1)) / 4;
      const nx = -k * gx;
      const ny = k * gy; // texture up = canvas −y
      const len = Math.hypot(nx, ny, 1);
      const o = (y * w + x) * 4;
      out.data[o] = enc(nx / len);
      out.data[o + 1] = enc(ny / len);
      out.data[o + 2] = Math.round((1 / len) * 255);
      out.data[o + 3] = 255;
    }
  }
  return out;
}

/** A normal atlas in the packed atlas's layout; padding and other tiles flat. */
function buildNormalAtlas(packed) {
  const W = packed.texture.width;
  const H = packed.texture.height;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgb(128,128,255)";
  ctx.fillRect(0, 0, W, H);
  const hctx = heightSheet.getContext("2d");
  for (const [name, sx] of [[BRICK, 0], [GLYPH, T]]) {
    const sp = packed.getByName(name);
    if (!sp) continue;
    ctx.putImageData(tileNormals(hctx, sx, T, T), Math.round(sp.uvX * W), Math.round(sp.uvY * H));
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// Game: two rooms and a door between them (as in the doors example)
// ---------------------------------------------------------------------------

let renderer;
let normalCanvas = null;
let normalsOn = true;

const game = createGame(document.body, {
  dungeon: {
    width: DW,
    height: DH,
    seed: 42,
    roomMinSize: 3,
    roomMaxSize: 5,
    roomCount: 2,
    onPlace() {
      const outputs = game.dungeon.outputs;
      if (!outputs) return;
      const { width, height, textures } = outputs;
      const solidData = textures.solid.image.data;
      const cfData = textures.colliderFlags.image.data;
      const regionData = textures.regionId.image.data;
      for (let i = 0; i < width * height; i++) {
        solidData[i] = 1;
        cfData[i] = IS_BLOCKED;
        regionData[i] = 0;
      }
      const carve = (rect, regionId) => {
        for (let cz = rect.z0; cz <= rect.z1; cz++) {
          for (let cx = rect.x0; cx <= rect.x1; cx++) {
            const i = cz * width + cx;
            solidData[i] = 0;
            cfData[i] = IS_WALKABLE | IS_LIGHT_PASSABLE;
            regionData[i] = regionId;
          }
        }
      };
      carve(ROOM_A, 1);
      carve(ROOM_B, 2);
      for (let cz = ROOM_A.z0; cz <= ROOM_A.z1; cz++) {
        const i = cz * width + WALL_COL;
        solidData[i] = 0;
        cfData[i] = IS_WALKABLE | IS_LIGHT_PASSABLE;
        regionData[i] = 0;
      }
      const candidates = findDoorCandidates(regionData, solidData, width, height);
      const candidate = candidates.find((c) => c.x === WALL_COL) ?? candidates[0];
      if (candidate) {
        wallOffDoorGroup(candidate, solidData, cfData, regionData, width, height);
        game.dungeon.doors.add({
          id: DOOR_ID,
          x: candidate.x,
          z: candidate.z,
          yaw: candidate.yaw,
          keyId: -1,
          roomId: candidate.roomId,
          locked: false,
          open: false,
          visual: {
            frameTile: BRICK,
            frameTileBack: BRICK,
            paneTile: BRICK,
            axis: "vertical",
            slideDistance: 1,
            duration: 600,
            easing: "easeInOutCubic",
          },
        });
      }
      textures.solid.needsUpdate = true;
      textures.colliderFlags.needsUpdate = true;
      textures.regionId.needsUpdate = true;

      // Turned floor cells in front of the door (room A side): 1 and 3.
      game.dungeon.paint(WALL_COL - 1, DOOR_ROW - 1, { floorRotation: 1 });
      game.dungeon.paint(WALL_COL - 1, DOOR_ROW + 1, { floorRotation: 3 });
      game.dungeon.paint(WALL_COL - 2, DOOR_ROW, { floorRotation: 2 });
    },
  },
  player: {
    hp: 10,
    maxHp: 10,
    attack: 1,
    defense: 0,
    speed: 5,
    x: 6,
    z: DOOR_ROW,
    facing: -Math.PI / 2, // east, toward the door
  },
});

async function init() {
  const mainJson = await fetch("../textureAtlas.json").then((r) => r.json());
  const packed = await loadMultiAtlas(
    [
      { imageUrl: "../textureAtlas.png", atlasJson: mainJson },
      { imageUrl: colourSheet.toDataURL("image/png"), atlasJson: bumpJson },
    ],
    { showLoadingScreen: false },
  );
  normalCanvas = buildNormalAtlas(packed);

  renderer = createDungeonRenderer(document.getElementById("viewport"), game, {
    packedAtlas: packed,
    tileNameResolver: packedAtlasResolver(packed),
    floorTile: GLYPH,
    ceilTile: "plaster_ceiling.png",
    wallTile: BRICK,
    normalAtlas: normalCanvas,
    bumpAmount: 1,
    // bumpLightRise defaults to tileSize * 0.5: a torch held above the eye.
  });

  // A brick decal layer on room B's walls (its own instanced faces, so its
  // pixels show the decal tile's own bump).
  renderer.addLayer({
    target: "wall",
    material: renderer.createAtlasMaterial(),
    filter: (cx) => (cx >= ROOM_B.x0 - 1 && cx <= ROOM_B.x1 + 1 ? { tile: BRICK, tint: "#80a0ff", tintStrength: 0.5 } : null),
  });

  window.renderer = renderer;
  window.game = game;
  game.generate();
  renderer.setDoors(game.dungeon.doors.list);
  game.events.on("generate", () => renderer.setDoors(game.dungeon.doors.list));
}
init();

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

const bumpEl = document.getElementById("bumpAmount");
const bumpValEl = document.getElementById("bumpVal");
bumpEl.addEventListener("input", () => {
  renderer.setBumpAmount(Number(bumpEl.value));
  bumpValEl.textContent = renderer.getBumpAmount().toFixed(2);
});

const toggleEl = document.getElementById("toggleNormals");
toggleEl.addEventListener("click", () => {
  normalsOn = !normalsOn;
  renderer.setNormalAtlas(normalsOn ? normalCanvas : null);
  toggleEl.textContent = `Normals: ${normalsOn ? "on" : "off"}`;
});

document.getElementById("toggleDoor").addEventListener("click", () => {
  game.dungeon.doors.toggle(DOOR_ID);
});

const turnEl = document.getElementById("turn");
const posEl = document.getElementById("pos");
game.events.on("turn", ({ turn }) => {
  turnEl.textContent = String(turn);
  posEl.textContent = `${game.player.x}, ${game.player.z}`;
});

attachKeybindings(game, {
  bindings: {
    moveForward: ["KeyW", "ArrowUp"],
    moveBackward: ["KeyS", "ArrowDown"],
    moveLeft: ["KeyA", "ArrowLeft"],
    moveRight: ["KeyD", "ArrowRight"],
    turnLeft: ["KeyQ"],
    turnRight: ["KeyE"],
    wait: ["Space"],
  },
  onAction(action, event) {
    event.preventDefault();
    const yaw = game.player.facing;
    const fx = Math.round(-Math.sin(yaw));
    const fz = Math.round(-Math.cos(yaw));
    const sx = Math.round(Math.cos(yaw));
    const sz = Math.round(-Math.sin(yaw));
    const move = (f, s) => game.player.move(f * fx + s * sx, f * fz + s * sz);
    let a;
    if (action === "moveForward") a = move(1, 0);
    else if (action === "moveBackward") a = move(-1, 0);
    else if (action === "moveLeft") a = move(0, -1);
    else if (action === "moveRight") a = move(0, 1);
    else if (action === "turnLeft") a = game.player.rotate(Math.PI / 2);
    else if (action === "turnRight") a = game.player.rotate(-Math.PI / 2);
    else if (action === "wait") a = game.player.wait();
    if (a && !renderer.isAnimating()) game.turns.commit(a);
  },
});
