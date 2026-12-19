// fluid-voxel/fluid.js — atomic-core voxel fluid example
//
// The same stepped pit as the fluid example, drawn with
// createVoxelFluidSurface: each cell is a column at a whole level (7 per
// floor step), every height difference is a sharp cliff, textures sit on the
// tops only (picked by level range, cycling through flow frames), an
// optional shade colour is mixed over them, and the surface is opaque and
// lit like the floor.
//
// Controls: WASD/arrows to move, Q/E to turn, 1 pours water, 2 lava, 3 sand.

const {
  createGame,
  attachKeybindings,
  createDungeonRenderer,
  loadTextureAtlas,
  packedAtlasResolver,
  fluidFieldFromDungeon,
  stepFluid,
  createVoxelFluidSurface,
  placeFluidCircle,
} = AtomicCore;

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------

const viewportEl = document.getElementById("viewport");
const logEl = document.getElementById("log");
const hpEl = document.getElementById("hp");
const turnEl = document.getElementById("turn");
const posEl = document.getElementById("pos");
const shadeSliderEl = document.getElementById("shade-slider");
const shadeValueEl = document.getElementById("shade-value");
const speedSliderEl = document.getElementById("speed-slider");
const speedValueEl = document.getElementById("speed-value");

// ---------------------------------------------------------------------------
// Create game
// ---------------------------------------------------------------------------

const TILE_SIZE = 3;

const game = createGame(document.body, {
  dungeon: {
    width: 36,
    height: 36,
    seed: 0xf1a1d,
    roomMinSize: 6,
    roomMaxSize: 12,
    roomCount: 10,
  },
  player: {
    hp: 30,
    maxHp: 30,
    attack: 5,
    defense: 2,
    speed: 5,
  },
});

// ---------------------------------------------------------------------------
// Carve a stepped bowl-shaped depression into the first large room, build
// the fluid field from the (now-stepped) dungeon outputs, and seed it —
// all in one 'turn' listener registered before the renderer is created.
//
// Registration order matters (not event timing): the renderer registers
// its own 'turn' listener during construction to rebuild geometry from
// floorHeightOffset, so this listener — which edits floorHeightOffset —
// has to be registered first, exactly like the layering example. Reading
// `renderer` inside the callback is still safe even though it's registered
// before `const renderer = ...` runs, since the callback only executes once
// `game.generate()` fires 'turn' (below), by which point `renderer` has
// long since been assigned.
// ---------------------------------------------------------------------------

let renderer;
let packedAtlas = null;
let fluidField = null;
let fluidSurface = null;
let prepared = false;

// Water's top textures by level range (7 levels per floor step). The pit
// shows level 1-2 on its rim, 3-6 a ring in, and 7+ in the deep middle. The
// deep band cycles through three frames (the flow animation). Deliberately
// different frames so the switches are easy to see.
const WATER_LOOK = {
  bands: [
    { fromLevel: 1, frames: ["concrete_stone.png"] },
    { fromLevel: 5, frames: ["plank_floor_wood.png", "jacobean_wainscoting_wood.png"], color: [0.7, 0.85, 1] },
    { fromLevel: 12, frames: ["water_4.png", "water_2vertical.png", "water_2horizontal.png"], color: [0.6, 0.8, 1] },
  ],
  // The background beneath the glyphs: shows where a frame's pixels are transparent.
  shadeColor: [0.1, 0.25, 0.7],
  shadeOpacity: 0.6,
  frameMs: 400,
};
const LAVA_LOOK = { shadeColor: [0.95, 0.35, 0.08] };
const SAND_LOOK = { shadeColor: [0.85, 0.72, 0.45] };

const SAND = 3;

game.events.on("turn", () => {
  if (prepared) return;
  const outputs = game.dungeon.outputs;
  if (!outputs) return;
  prepared = true;

  const { width, textures } = outputs;
  const floorOff = textures.floorHeightOffset.image.data;

  // Prefer the room the player actually spawns in, so the pit is right
  // there to see rather than somewhere the player has to go hunting for it.
  const rooms = Object.values(game.dungeon.rooms);
  const spawnRoom = rooms.find(
    (r) =>
      r.type === "room" &&
      game.player.x >= r.x &&
      game.player.x < r.x + r.w &&
      game.player.z >= r.z &&
      game.player.z < r.z + r.h &&
      r.w >= 9 &&
      r.h >= 9,
  );
  // The three-band pool needs a pit three steps deep (a 9x9 room); fall back
  // to the largest room if the spawn room is too small.
  const byArea = rooms
    .filter((r) => r.type === "room" && r.w >= 5 && r.h >= 5)
    .sort((a, b) => b.w * b.h - a.w * a.h);
  const room = spawnRoom ?? byArea[0];
  // A second room holds the lava and sand, away from the pit.
  const sideRoom = byArea.find((r) => r !== room);

  let pitCenter = null;
  let pitRadius = 0;
  if (room) {
    pitCenter = { x: room.cx, z: room.cz };
    pitRadius = Math.min(3, Math.floor(Math.min(room.w, room.h) / 2) - 1);
    for (let z = room.z + 1; z < room.z + room.h - 1; z++) {
      for (let x = room.x + 1; x < room.x + room.w - 1; x++) {
        const dx = x - room.cx;
        const dz = z - room.cz;
        const ring = Math.max(Math.abs(dx), Math.abs(dz));
        if (ring > pitRadius) continue;
        // Ring 0 (center) drops deepest; each ring out is one step shallower,
        // so the rim itself is always a full one-step drop (the fast pass's
        // steep-drop threshold) away from the surrounding flat floor.
        const stepsDown = pitRadius - ring + 1;
        floorOff[z * width + x] = Math.max(1, 128 - stepsDown);
      }
    }
    textures.floorHeightOffset.needsUpdate = true;
  }

  fluidField = fluidFieldFromDungeon(outputs, { evaporate: false, staticTypes: [SAND] });
  fluidSurface = createVoxelFluidSurface(renderer, fluidField, {
    tileSize: TILE_SIZE,
    packedAtlas,
    looks: { 1: WATER_LOOK, 2: LAVA_LOOK, [SAND]: SAND_LOOK },
  });

  // Lava (no bands: flat colour blocks) and a static sand heap side by
  // side in another room.
  if (sideRoom) {
    placeFluidCircle(fluidField, sideRoom.cx - 1, sideRoom.cz, 1, 2, 0.6);
    placeFluidCircle(fluidField, sideRoom.cx + 2, sideRoom.cz, 1, SAND, 0.4);
  }

  // Fill the pit to a level a quarter step below the rim: the outer ring
  // holds 0.25 (shallow band), the next 1.25 (medium), the rest 2.25 and up
  // (deep), one band per cell.
  if (pitCenter) {
    for (let dz = -pitRadius; dz <= pitRadius; dz++) {
      for (let dx = -pitRadius; dx <= pitRadius; dx++) {
        const stepsDown = pitRadius - Math.max(Math.abs(dx), Math.abs(dz)) + 1;
        placeFluidCircle(fluidField, pitCenter.x + dx + 0.5, pitCenter.z + dz + 0.5, 0.1, 1, stepsDown - 0.75);
      }
    }

    // Dim the renderer's ambient light and hang a point light over the pit
    // so the surface's lighting falloff is visible.
    renderer.scene.traverse((o) => {
      if (o.isAmbientLight) o.intensity = 0.15;
    });
    const light = new THREE.PointLight(0xfff0d0, 12, TILE_SIZE * 7, 1);
    light.position.set((pitCenter.x + 0.5) * TILE_SIZE, TILE_SIZE * 0.5, (pitCenter.z + 0.5) * TILE_SIZE);
    renderer.scene.add(light);
  }

  // placeFluidCircle happens outside the turn cycle (the fluid surface's own
  // construction already synced once, before this seed), so sync explicitly
  // rather than waiting for the next turn to make the seed visible.
  fluidSurface.sync();
});

// ---------------------------------------------------------------------------
// 3D renderer — baked texture atlas with named tiles (same atlas as the
// basic example; see loadTextureAtlas's docs for the packed-atlas flow).
// ---------------------------------------------------------------------------

async function init() {
  const atlasJson = await fetch("../textureAtlas.json").then((r) => r.json());
  const packed = await loadTextureAtlas("../textureAtlas.png", atlasJson, {
    showLoadingScreen: false,
  });
  const resolver = packedAtlasResolver(packed);
  packedAtlas = packed;

  renderer = createDungeonRenderer(viewportEl, game, {
    tileSize: TILE_SIZE,
    packedAtlas: packed,
    tileNameResolver: resolver,
    floorTile: "flagstone_floor_stone.png",
    ceilTile: "plaster_ceiling.png",
    wallTile: "brick_wall_stone.png",
  });

  game.generate();
}

init();

// ---------------------------------------------------------------------------
// Fluid step — once per game turn, not on a continuous RAF loop. atomic-core
// is turn-based (state only actually advances on game.turns.commit()), so
// ticking the CA every rendered frame regardless of player input doesn't
// match that model. A fixed simulated-seconds-per-turn constant (rather than
// real wall-clock time) keeps the result deterministic regardless of how
// fast the player presses keys.
// ---------------------------------------------------------------------------

const FLUID_DT_PER_TURN = 1.0;

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

game.events.on("turn", ({ turn }) => {
  turnEl.textContent = String(turn);
  updateStats();
  if (fluidField) {
    stepFluid(fluidField, FLUID_DT_PER_TURN);
    fluidSurface.sync();
  }
});

// ---------------------------------------------------------------------------
// Keyboard input — movement plus fluid pouring (1 = water, 2 = lava)
// ---------------------------------------------------------------------------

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
    if (!game.player.alive) {
      addLog("You are dead. Refresh to restart.", "death");
      return;
    }
    function relativeMove(forward, strafe) {
      const yaw = game.player.facing;
      const fx = Math.round(-Math.sin(yaw));
      const fz = Math.round(-Math.cos(yaw));
      const sx = Math.round(Math.cos(yaw));
      const sz = Math.round(-Math.sin(yaw));
      return game.player.move(
        forward * fx + strafe * sx,
        forward * fz + strafe * sz,
      );
    }
    let a;
    switch (action) {
      case "moveForward":
        a = relativeMove(1, 0);
        break;
      case "moveBackward":
        a = relativeMove(-1, 0);
        break;
      case "moveLeft":
        a = relativeMove(0, -1);
        break;
      case "moveRight":
        a = relativeMove(0, 1);
        break;
      case "turnLeft":
        a = game.player.rotate(Math.PI / 2);
        break;
      case "turnRight":
        a = game.player.rotate(-Math.PI / 2);
        break;
      case "wait":
        a = game.player.wait();
        break;
    }
    if (a && !renderer.isAnimating()) game.turns.commit(a);
  },
});

// A shallow splash amount, not a full cell (MAX_MASS): one mass unit rises
// a full floor-height step in this demo's render scale (see fluid.ts's
// STEEP_DROP_THRESHOLD comment), so a "pour" action reads as a puddle
// rather than an instant slab.
const POUR_AMOUNT = 0.3;

window.addEventListener("keydown", (event) => {
  if (!fluidField) return;
  if (event.key === "1") {
    placeFluidCircle(fluidField, game.player.x, game.player.z, 2, 1, POUR_AMOUNT);
    addLog("Poured water", "turn");
  } else if (event.key === "2") {
    placeFluidCircle(fluidField, game.player.x, game.player.z, 2, 2, POUR_AMOUNT);
    addLog("Poured lava", "turn");
  } else if (event.key === "3") {
    placeFluidCircle(fluidField, game.player.x, game.player.z, 2, SAND, POUR_AMOUNT);
    addLog("Poured sand", "turn");
  } else {
    return;
  }
  // Pouring happens outside the turn cycle, so sync immediately rather than
  // waiting for the next turn to make the splash visible.
  fluidSurface.sync();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function addLog(text, cls) {
  const div = document.createElement("div");
  div.className = "entry" + (cls ? " " + cls : "");
  div.textContent = text;
  logEl.prepend(div);
  while (logEl.children.length > 40) logEl.lastElementChild.remove();
}

function updateStats() {
  hpEl.textContent = `${game.player.hp} / ${game.player.maxHp}`;
  posEl.textContent = `${game.player.x}, ${game.player.z}`;
}

// ---------------------------------------------------------------------------
// Shade opacity and flow speed for water (setLook replaces the whole look).
// ---------------------------------------------------------------------------

shadeSliderEl.addEventListener("input", () => {
  WATER_LOOK.shadeOpacity = parseFloat(shadeSliderEl.value);
  shadeValueEl.textContent = WATER_LOOK.shadeOpacity.toFixed(2);
  fluidSurface?.setLook(1, WATER_LOOK);
});

speedSliderEl.addEventListener("input", () => {
  WATER_LOOK.frameMs = parseFloat(speedSliderEl.value);
  speedValueEl.textContent = String(WATER_LOOK.frameMs);
  fluidSurface?.setLook(1, WATER_LOOK);
});
