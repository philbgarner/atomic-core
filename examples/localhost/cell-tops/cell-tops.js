// cell-tops/cell-tops.js — atomic-core cell top caps example
//
// Every cell can carry a top cap: a quad facing up on the cell's highest
// surface, so the level looks covered from above. A solid cell's cap sits on
// top of its walls (at the highest ceiling of its open neighbours); an open
// cell's cap sits on the outside of its own ceiling; open-sky cells get none.
// Caps come from `top` paint (`dungeon.paint(x, z, { top, topRotation })`)
// or the renderer's `topTile` default (not used here, so unpainted cells
// draw no cap). setTopVisibility() shows/hides the solid and open caps.

const {
  createGame,
  attachKeybindings,
  createDungeonRenderer,
  loadTextureAtlas,
  packedAtlasResolver,
} = AtomicCore;

const TILE_SIZE = 3;
const turnEl = document.getElementById("turn");
const posEl = document.getElementById("pos");

const game = createGame(document.body, {
  dungeon: {
    width: 30,
    height: 30,
    seed: 0x70b5,
    roomMinSize: 7,
    roomMaxSize: 11,
    roomCount: 8,
  },
  player: { hp: 30, maxHp: 30, attack: 5, defense: 2, speed: 5 },
});

let renderer;
let prepared = false;

// Registered before the renderer so the ceiling heights and paint are in
// place before its first build (see the sky / fluid-voxel examples).
game.events.on("turn", () => {
  if (prepared) return;
  const outputs = game.dungeon.outputs;
  if (!outputs) return;
  prepared = true;

  const { width, height, textures } = outputs;
  const solid = textures.solid.image.data;
  const ceilOff = textures.ceilingHeightOffset.image.data;
  const px = game.player.x;
  const pz = game.player.z;
  const room =
    Object.values(game.dungeon.rooms).find(
      (r) => r.type === "room" && px >= r.x && px < r.x + r.w && pz >= r.z && pz < r.z + r.h,
    ) ?? null;

  // Ceiling heights in the spawn room: the west column raised 2 steps, the
  // east column lowered 1 step, and one open-sky cell. 128 = no offset.
  const none = new Set();
  if (room) {
    for (let z = room.z; z < room.z + room.h; z++) {
      ceilOff[z * width + room.x] = 126;
      ceilOff[z * width + room.x + room.w - 1] = 130;
    }
    ceilOff[(room.z + 1) * width + room.x + 2] = 0;
    // A 2x2 None block (no top paint) near the room's south-east corner.
    for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      none.add(`${room.x + room.w - 3 + dx},${room.z + room.h - 3 + dz}`);
    }
    // ...and two None rock cells just outside the north wall.
    none.add(`${room.x + 1},${room.z - 1}`);
    none.add(`${room.x + 2},${room.z - 1}`);
    textures.ceilingHeightOffset.needsUpdate = true;
  }

  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      if (none.has(`${x},${z}`)) continue;
      const i = z * width + x;
      if (solid[i]) {
        game.dungeon.paint(x, z, { top: ["grass.png"] });
      } else if (ceilOff[i] !== 128) {
        // Raised/lowered cells: an oriented texture turned by topRotation.
        game.dungeon.paint(x, z, {
          top: ["stair_down_stone.png"],
          topRotation: (x + z) & 3,
        });
      } else {
        // A two-layer stack: base tile plus a dirt overlay on every 3rd cell.
        game.dungeon.paint(x, z, {
          top: (x + z) % 3 === 0
            ? ["fancy_tile_floor_stone.png", "overlay_dirt.png"]
            : ["fancy_tile_floor_stone.png"],
        });
      }
    }
  }

  // Dim the ambient light and hang a torch in the room, to check how caps
  // pick up shaded lighting (solid caps next to the lit room included).
  renderer.scene.traverse((o) => {
    if (o.isAmbientLight) o.intensity = 0.25;
  });
  const light = new THREE.PointLight(0xffe0b0, 5, TILE_SIZE * 8, 1);
  light.position.set((px + 0.5) * TILE_SIZE, TILE_SIZE * 0.4, (pz + 0.5) * TILE_SIZE);
  renderer.scene.add(light);
});

async function init() {
  const atlasJson = await fetch("../textureAtlas.json").then((r) => r.json());
  const packed = await loadTextureAtlas("../textureAtlas.png", atlasJson, {
    showLoadingScreen: false,
  });
  renderer = createDungeonRenderer(document.getElementById("viewport"), game, {
    tileSize: TILE_SIZE,
    packedAtlas: packed,
    tileNameResolver: packedAtlasResolver(packed),
    floorTile: "flagstone_floor_stone.png",
    ceilTile: "plaster_ceiling.png",
    wallTile: "brick_wall_stone.png",
    cameraMode: "topDown",
    topDownHeight: TILE_SIZE * 7,
    fogFar: 60,
    // Both kinds of cap drawn (the default); toggled by the checkboxes.
    topVisibility: { solid: true, open: true },
  });
  window.renderer = renderer;
  window.game = game;
  game.generate();
}
init();

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

for (const btn of document.querySelectorAll("button[data-mode]")) {
  btn.addEventListener("click", () => {
    const mode = btn.dataset.mode;
    if (mode === "thirdPerson") {
      // Raised above the ceilings and tilted, so the caps are in view.
      renderer.setCameraMode("thirdPerson", {
        offset: { x: 0, y: TILE_SIZE * 4, z: TILE_SIZE * 3.5 },
      });
    } else {
      renderer.setCameraMode(mode);
    }
  });
}

const showSolidEl = document.getElementById("showSolid");
const showOpenEl = document.getElementById("showOpen");
showSolidEl.addEventListener("change", () =>
  renderer.setTopVisibility({ solid: showSolidEl.checked }),
);
showOpenEl.addEventListener("change", () =>
  renderer.setTopVisibility({ open: showOpenEl.checked }),
);

// Adding or removing a cell's top paint rebuilds the meshes (a cap appears or
// goes); changing topRotation does too.
document.getElementById("togglePaint").addEventListener("click", () => {
  const { x, z } = game.player;
  const has = game.dungeon.paintMap.get(`${x},${z}`)?.top?.length;
  game.dungeon.paint(x, z, { top: has ? [] : ["concrete_stone.png"] });
});
document.getElementById("rotatePaint").addEventListener("click", () => {
  const { x, z } = game.player;
  const r = game.dungeon.paintMap.get(`${x},${z}`)?.topRotation ?? 0;
  game.dungeon.paint(x, z, { topRotation: (r + 1) & 3 });
});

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
