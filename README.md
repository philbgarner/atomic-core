# Atomic-Core

A dungeon crawler library.

---

A composable JavaScript library built on [Three.js](https://threejs.org/) for building first-person 3D dungeon crawl games in the browser.

Game logic lives entirely in your JS layer - the library provides the rendering engine, turn system, entity model, and dungeon tools. You wire them together however you like. No React, no JSX, no build step required.

---

## Table of Contents

- [Features](#features)
- [Installation](#installation)
  - [`<script>` tag (no build step)](#script-tag-no-build-step)
  - [npm run (localhost dev server)](#npm-run-localhost-dev-server)
- [Examples](#examples)
  - [localhost examples](#localhost-examples)
  - [standalone examples](#standalone-examples)
- [Quick Start](#quick-start)
- [Realtime mode](#realtime-mode)
- [API Documentation](#api-documentation)

---

## Features

- First-person 3D tile-based dungeon rendering with linear fog and per-cell lighting (plain Three.js - no React/R3F required)
- **Fixed render resolution** — `renderSize: { width, height }` on `createDungeonRenderer` keeps the drawing buffer at that size (e.g. 320x200) whatever the container's size and leaves the canvas's CSS size to the host (scale it up with `image-rendering: pixelated`); `pixelRatio` overrides `window.devicePixelRatio`; `canvas` renders into an existing host-owned `<canvas>` (left in place on `destroy()`, so later renderers can reuse it); `renderer.canvas` is the canvas in use
- BSP dungeon generator or cellular automata generator or **Tiled map import** (`.tmj` / `.tsj` JSON exports)
- Built-in dungeon themes (`dungeon`, `crypt`, `catacomb`, `industrial`, `ruins`) with `registerTheme()` for custom themes
- Ceiling and floor height offsets; pit markers that omit floor tiles
- Fall damage notification — `fallDamageHeight` dungeon option (floor-height steps, default `0`/disabled) emits a `'fall-damage'` event when a player or entity drops between cells by at least that many steps; the engine only reports the drop, you apply the damage
- Dungeon serialization - save and restore `DungeonOutputs` to/from JSON
- Renderer layer system - stack additional instanced meshes on floors, ceilings, walls, or skirts with per-face filtering
- Per-direction tile specs for walls, floor skirts, and ceiling skirts
- Turn-based scheduler with priority queue
- **Realtime mode** — `turns: { mode: 'realtime', tickMs: 250 }` (or `game.turns.setMode()` / `setTickMs()` at runtime) advances a turn every `tickMs` ms even without input; held keys are sampled on each tick, so input never speeds time up and a key released before the tick does nothing (single-player; with a transport, ticks only forward queued actions)
- Entity system: player, NPCs, enemies, items, chests
- **Billboard sprite rendering** — `spriteMap` field on any entity activates camera-facing billboard quads with layered atlas tiles, x/y offsets, per-layer opacity, per-placement world offsets (`ObjectPlacement.offsetX`/`offsetZ`/`offsetY`, in cells) and `scale`, and up to 8 viewing angles (N/NE/E/SE/S/SW/W/NW) with per-layer tile overrides; box geometry fallback when `spriteMap` is absent
- Active status effects with configurable stacking modes
- Three-faction combat model: `player`, `npc`, `enemy`
- Minimap with entity overlays
- Chest drops and item pickups
- Hidden passage traversal
- **Doors** — `game.dungeon.doors` registers lockable, animated doors rendered as a double-sided frame/pane/frame sandwich using the exact wall shader (matching lighting, AO, and fog); `open()`/`close()`/`lock()`/`unlock()`/`toggle()` drive per-cell collider flags so movement and line-of-sight update automatically for player and monsters alike; walking into a closed-but-unlocked door opens it ("bump to open"); configurable slide axis, distance, duration, and easing
- Callback-driven enemy spawning
- Stationary decoration entities (props, furniture, fixtures)
- Atlas surface painting - apply tile layers to walls, floors, and ceilings per-tile; per-row base-tile overrides for skirt rows, sky panels, and ceiling panels via `SurfacePaintTarget`; per-cell texture rotation in quarter turns (`floorRotation`, `wallRotation`, `ceilRotation`, counter-clockwise like `FaceTileSpec.rotation`) turns the base floor, wall and ceiling faces with their overlays while skirts stay upright. `dungeon.paint(x, z, { floorRotation: 1 })` works with no tile arrays; changing a rotation rebuilds the dungeon meshes (one coalesced rebuild per synchronous batch of `paint()` calls)
- **Cell top caps** — a "top" surface seen from above, so a level looks covered instead of open to the void over its walls and ceilings: one quad facing up per cell, on top of a solid cell's walls (at the highest ceiling of its open N/S/W/E neighbours, or the base ceiling with none) and on the outside of an open cell's ceiling (open-sky cells get none). A cell gets a cap when it has `top` paint (`dungeon.paint(x, z, { top: ['grass.png'], topRotation: 1 })`, up to 4 tiles bottom first, turned by `topRotation` quarter turns) or the renderer has a `topTile` default. `topVisibility: { solid?, open? }` (both default `true`) or `renderer.setTopVisibility()` shows/hides the solid and open caps (kept across rebuilds; hidden caps aren't pickable); `surfaceLighting.top` (default `1`) sets their brightness. Caps are one-sided, so the first-person view from inside never sees them. Gaining or losing `top` paint, changing its first tile or `topRotation` rebuilds the meshes; other stack changes only update the overlay. The which-cells/how-high rules are the pure exported `capCells()` / `ceilingTopY()`. A solid cell can be given its own top height with `dungeon.paint(x, z, { topHeight: -4 })` (steps signed like `ceilingHeightOffset`: 0 = the base ceiling, below 0 higher; `null` = automatic). Where a cap stands higher than what is beside it, upright sides in the higher cell's wall texture close the gap (`capSides()`), also seen from inside over the walls around open sky; `allTopSides: true` draws them for solid cells without a cap as well. See `examples/localhost/cell-tops/`
- Sky panels and ceiling panels — `setSkyPanelCount()` / `setCeilingPanelCount()` emit stacked vertical quads above walls on open-sky cells or below the ceiling; up to 4 rows per cell, each row independently tiled
- Configurable keybindings
- **Inventory dialog UI** - `showInventory()` renders a two-column RPG inventory screen (character profile, item grid, equipment paper-doll, stat bars, indicators, action buttons) with full drag-and-drop support; pass `customLayout: true` for a bare `<dialog>` you control
- Mission / quest system — `game.missions.add()` registers evaluator-driven missions that auto-complete each turn, emit `mission-complete` events, and optionally broadcast completions to multiplayer peers
- Turn-animation callback system — register async handlers on `game.animations` for `damage`, `death`, `move`, `attack`, `miss`, `heal`, and `xp-gain`; engine awaits all handlers between turn resolution and entity-position sync
- Entity move glide — entities visually glide to their new grid cell over a short tween instead of snapping instantly; tunable via `moveAnimMs` (default `130`, `0` disables) and `moveAnimEasing` on `createDungeonRenderer`; the same glide applies to `ObjectPlacement`s moved via `game.dungeon.moveObject(id, x, z)` (force effects, pushed furniture)
- Audio hooks (Howler.js compatible)
- Optional multiplayer transport layer (WebSocket-based, server-authoritative)
- **6-texture skybox** — `skybox` option on `createDungeonRenderer` or `renderer.setSkybox()` at runtime; accepts 6 image URL strings or a pre-loaded `THREE.CubeTexture`; optional `rotationY` aligns the front face to the dungeon's north axis
- **Ambient occlusion** — `ambientOcclusion` (`true` or `0`..`1`) on `createDungeonRenderer` darkens where walls, floors and ceilings meet, and `renderer.setAmbientOcclusion()` changes it live. `ambientOcclusionMode: 'corners'` darkens only real inner corners (where two walls meet, and the floor and ceiling there), so flat walls and corridor floors keep full brightness; pass `ambientOcclusion: 0` with it to start at no shading and turn it up later without a rebuild. `computeFaceCorners()` gives the per-corner values
- **Placed lights** — `renderer.setCellLighting({ ambient, lights })` lights the level from lights standing in grid cells (`CellLight`: cell, colour, brightness, radius), without THREE lights. `ambient` (0..1) dims the level and the lights fill the darkness back in, up to full brightness. Solid cells and closed doors block light, with no leaks around diagonal gaps or under doors; opening a door updates it. Lights walls, floors, ceilings, doors, layers, sprites and voxel fluid (not particles, the sky or box entities). `renderer.cellLightAt(x, z)` reads the light at a point, `renderer.cellLightUniforms` lets a custom material share the map, and `computeCellLighting()` / `sampleCellLighting()` are the pure versions. Shaded lighting only
- **Palette-safe lighting (`'paletteBands'`)** — `lightingMode: 'paletteBands'` on `createDungeonRenderer` (or `renderer.setLightingMode()`) replaces shader shading with a distance-banded texture lookup for fixed-palette art: every tile is drawn with a pre-made light-level variant chosen from the light level of its grid cell, and AO, surface/scene lighting, smooth fog, overlay alpha blending and sprite shading are all switched off, so only palette colours reach the screen. Variants are grouped into brushes automatically by name (`variantPattern`, default `'light{n}/{name}'`) or listed explicitly (`brushes`); `bands` sets how many cells each level reaches (in cells, defaulting to `fogNear`/`fogFar`); `metric` picks round, square or diamond falloff; `occlusion` stops light at walls; `wallDistanceOffset` (cells, default 0) makes wall faces fall off slightly before the floor in front of them so corridor-end walls band with their neighbours. The player, any entity/object whose `spriteMap.lightBands` is set, and `renderer.setLightSources()` all light cells, with each cell taking the brightest level; `spriteMap.emissive` keeps a sprite (e.g. a flame) at full brightness. A door's pane takes its level from the cell on the side it is seen from, so a door looks the same from both sides when the party stands next to it. `renderer.validatePalette(colours)` counts off-palette pixels in a rendered frame
- **Palette check pass** — `paletteCheck: { palette, tolerance? }` on `createDungeonRenderer` (or `renderer.setPaletteCheck(palette | null, tolerance?)` at runtime) draws every final screen pixel whose colour isn't in `palette` (1-256 CSS colours or `0xRRGGBB` numbers) as magenta `#ff00ff`, after lighting, fog, sprites and particles, for checking that art obeys a fixed palette. `tolerance` (default `0`, exact match) is the most any one 0-255 channel may differ from a palette colour. On-palette pixels look exactly the same with the check on or off (the finished frame is copied byte for byte, no colour-space conversion), and with the check off nothing extra is drawn. Put editor or debug overlays (selection highlights, placement ghosts) in `renderer.overlayScene`: it is drawn after the check with the same camera and depth buffer, so overlays are never checked. Turning the check off with `null` releases its GPU resources. See `examples/localhost/palette-check/`
- **Underwater view** — `renderer.setUnderwater({ surfaceY, color, murkDistance, strength, swayPixels })` draws the part of the picture below a fluid's surface tinted, murky with distance and slowly swaying, with a water line where the surface cuts the view (`null` = off). You give it the surface's height at the camera; `underwaterState(camera, surfaceY)` says whether the view is above, split or below. While it is on, call the voxel fluid surface's `setLensCut(UNDERWATER_LENS)`. The scene is drawn twice while some of the picture is under
- **Normal-mapped bump lighting** — `normalAtlas` on `createDungeonRenderer` (a canvas in exactly the layout of `packedAtlas.texture`, or `renderer.setNormalAtlas(canvas | null)` at runtime) lights every atlas-shader surface (walls, floors, ceilings, skirts, cell tops, doors and `addLayer()` decals) by tangent-space normals: R = 128 + round(x·127), G = 128 + round(y·127), +x = texture right, +y = texture up (the image's −y), B/A ignored, (128,128) = flat. The light is a torch `bumpLightRise` world units above the camera in its own up direction (default `tileSize * 0.5`); per texel `color *= clamp(1 + dot(n, L) − dot(face, L), 0, 2)`, smooth, after the directional surface lighting. Overlay stacks blend normals by the overlay's alpha like the colour; a two-sided door pane flips its normals from behind. `bumpAmount` (default `1`, clamped to ≥ 0, non-finite = 1) scales every tilt; change it with `renderer.setBumpAmount(n)` / read it with `getBumpAmount()`; `0` is flat. Flat texels, amount 0 and no `normalAtlas` (or `null`) all draw exactly as without the feature (no `normalAtlas` = the unchanged shader). Only the `'shaded'` lighting mode applies it; `'paletteBands'` ignores it. Billboards, fluid surfaces and parallax are not bumped. See `examples/localhost/normal-maps/`
- **Mipmaps on solid surfaces** — `mipmaps: true` on `createDungeonRenderer` (default `false`), or `renderer.setMipmaps(on)` / `getMipmaps()` at runtime, samples every atlas-shader surface (walls, floors, ceilings, skirts, cell tops, doors and `addLayer()` decals, with their normals) from half- and quarter-size levels at distance, so far surfaces sparkle less and look softer. Levels are averages of one sprite's own pixels (alpha-weighted, no bleeding between sprites), blended between texels and levels, with up to 4 samples per pixel along the direction a surface is squashed in, so distant surfaces show in-between colours; near texels stay nearest. Not for `lightingMode: 'paletteBands'`. Billboards and fluid surfaces are unaffected. `buildMipLevel()` is the pure level builder
- **Billboard effect stacks and tint** — `ObjectPlacement.effects` is an ordered list of `{ type, enabled?, params? }` applied in list order (each effect works on the output of the ones before it); register effect types as GLSL snippets with `registerBillboardEffect(type, { params: { name: 'float' | 'vec3' }, glsl, margin? })`, using the `$prev(uv)`, `$param(name)`, `$time` and `$texel` tokens and returning `Fx(colour, e)` where `e = 1` means unlit (still fogged). Toggling `enabled` or changing `params` only writes uniforms; the quad grows by the largest enabled `margin()` so outlines and glows aren't clipped. `ObjectPlacement.tint` (`"#rrggbb"`) and `tintStrength` (0..1) multiply the sprite before the stack. `effectClock` on `createDungeonRenderer` drives `$time` (default `performance.now`); pass a pausable clock to freeze effects. `place.billboard()` opts also accept `flipX`, `forcedYaw`, `effects`, `tint` and `tintStrength`
- **Particle effects** — `renderer.addEmitter(spec)` starts palette-safe particles (square points in exact colours from a ramp, no blending) for gas, flames, sparks, dust or projectiles (`path` + `onArrive`); they follow `'paletteBands'` light levels unless `emissive`, and animate in real time between turns. `renderer.clearEmitters()` removes them all
- **Camera modes** — `cameraMode` option (`'firstPerson'` default, `'thirdPerson'`, `'topDown'`, `'free'`) and `renderer.setCameraMode()` at runtime; `thirdPerson`/`topDown` place the camera at a configurable offset from a target cell (auto-follows the player unless overridden via `setCameraTarget()`/`followPlayer()`); `free` hands the camera to mouse-driven orbit/pan/zoom (three.js `OrbitControls`) for inspecting the level; the `firstPerson` downward pitch is set with `cameraPitch` (radians, default -0.1) or `renderer.setCameraPitch()`; `firstPersonOffset` (world units `{x, y, z}` in the camera's frame: right, up, back; default 0,0,0) or `renderer.setFirstPersonOffset()` moves the first-person camera away from the default eye position; `renderer.getCameraPosition()` returns the tweened party position and yaw the camera follows (`{x, z, yaw}`), for placing things that must move in step with it
- **Texture Loader / Sprite Packer** — `loadTextureAtlas()` fetches a TexturePacker-format atlas, shelf-packs sprites into a power-of-two `OffscreenCanvas`, and returns a `PackedAtlas` with UV data accessible by name or id
- **Fluid simulation** — mass-conserving cellular automaton for water/lava/any fluid pooling on the dungeon floor plan, following real `floorHeightOffset` steps (fast-fills steep drops, then levels out flat across stepped or sloped pits); `fluidFieldFromDungeon()` builds a field from generated dungeon data, `stepFluid()` advances it, `createFluidSurface()` renders it as a live mesh with cross-cell-smoothed surfaces (no stair-stepping between connected cells at different heights) and optional per-fluid-type `refractionIndex`/`opacity`/`glowColor`/`glowIntensity` (live-editable via `setFluidProperty()`) for a wavy-surface look and danger/magic glow telegraphing. Fluid types can have up to 4 depth-banded atlas textures (`FluidDef.bands`, `{ tile, minDepth }` with `minDepth` in floor steps; needs `packedAtlas` on the surface options): each cell shows exactly one band's frame by its water depth (hard switch at cell edges), static and tinted by the type's colour, and the ripple is skipped for banded types. The surface is lit like a shaded floor (`surfaceLight`, default 0.85, × ambient + point lights) and fogged; the handle adds `setFluidBands()`, `setFluidColor()`, `setFog()` and `setSurfaceLight()`. Field options `evaporate: false` (keep thin residue) and `staticTypes` (types that never flow, e.g. sand) are accepted by `createFluidField()` and `fluidFieldFromDungeon(outputs, opts)`. `createVoxelFluidSurface()` draws the same field the Dwarf Fortress ASCII way instead: whole levels (`fluidLevel()`, 7 per floor step by default), flat tops with sharp cliffs between cells, atlas textures on the tops only, picked by level range (`bands: { fromLevel, frames }`, up to 8 each) and cycled every `frameMs` as a flow animation on a pausable `clock`, each band's foreground `color` tinting its glyph, an optional background `shadeColor` drawn beneath the glyph at `shadeOpacity` (no shade = transparent texels cut out), plain darkened sides, lit and fogged like the floor, and optional foam under falling water (`foam: { frames?, color?, opacity?, frameMs? }` per look, cleaned by `normaliseVoxelFoam()`): the host passes one `FALL_FROM_N/S/W/E` bitmask per cell to `setFoam()`, and marked cells show animated foam on their tops plus a falling sheet down the cliff from the upper cell scrolling the same frames downward (one tile per `SHEET_SCROLL_FRAMES` × `frameMs`), fading out over `foamFadeMs` (default `DEFAULT_VOXEL_FOAM_FADE_MS`, 600) on the clock once a cell stops being marked; `setPours()` draws source streams (`VoxelPour { cell, type, height, edge? }`) falling inside a cell from a height down to its fluid top with the same foam look, in the middle (two crossed quads `VOXEL_POUR_WIDTH` of a tile wide) or down one edge, fading the same way; the handle has `sync()`, `setLook()`, `setFoam()`, `setPours()`, `setFog()`, `setSurfaceLight()` and `remove()`
- Script tag API - no build step required
- localhost friendly - if you want to serve it with Node.

---

## Installation

### `<script>` tag (no build step)

Load Three.js, then the library IIFE bundle. All exports are available on `window.AtomicCore`.

```html
<!-- Three.js (required) -->
<script type="module">
  import * as THREE from '/node_modules/three/build/three.module.js';
  window.THREE = THREE;
</script>

<!-- atomic-core IIFE bundle -->
<script src="/dist/atomic-core.iife.js" defer></script>
```

Once loaded, `window.AtomicCore` exposes the full imperative API you can use from any HTML page without JSX or a build toolchain.

### `npm run` (localhost dev server)

If you have the repo checked out, you can serve all examples locally with a single command:

```bash
npm install
npm run examples
```

This starts a static file server at `http://localhost:3000` (or the next available port). Navigate to `examples/localhost/` to browse the example index. Because files are served over HTTP, images load without the Base64 workaround — see [localhost examples](#localhost-examples) below.

---

## Examples

The `examples/` directory contains two sets of identical demos organized by how you intend to open them.

### localhost examples

**`examples/localhost/`** — designed for use with a local HTTP server (e.g. `npm run examples`). Atlas images are loaded as ordinary `<img>` tags pointing directly to `.png` files on disk. This is the **recommended starting point for development** because:

- No Base64 conversion step required.
- You can swap out atlas images instantly without regenerating an embedded data file.
- Editing the JS and refreshing the browser is the full workflow.

### standalone examples

**`examples/standalone/`** — designed to open directly from the filesystem (`file://`) without any server. Atlas images are pre-embedded as Base64 data URLs to work around the WebGL cross-origin restriction that blocks local image files under `file://`. Use these when you want to share a zero-setup demo or drop files into an environment where running a server is not an option.

Available standalone examples:

| Directory | What it shows |
|---|---|
| `basic/` | Core rendering, movement, combat events |
| `billboard-sprites/` | `spriteMap` billboard rendering — goblin (2-layer body + weapon), skeleton (4-angle variants), slime (single tile) |
| `layering/` | `renderer.addLayer()` instanced mesh overlays, with per-face `tint` / `tintStrength` |
| `minimap/` | `attachMinimap()` canvas overlay |
| `themes/` | Built-in dungeon theme presets |
| `inventory/` | `showInventory()` dialog UI |

---

## Quick Start

`AtomicCore.createGame()` sets up game logic and returns a `game` handle. Call `AtomicCore.createDungeonRenderer()` separately to mount the 3D viewport - this lets you attach event callbacks and a spawner before generating the dungeon.

```html
<!DOCTYPE html>
<html>
<head>
  <style>
    #viewport { width: 100vw; height: 100vh; display: block; }
  </style>
</head>
<body>
  <div id="viewport"></div>

  <script type="module">
    import * as THREE from '/node_modules/three/build/three.module.js';
    window.THREE = THREE;
  </script>
  <script src="/dist/atomic-core.iife.js" defer></script>
  <script defer>
    const { createGame, createEntity, attachSpawner, attachKeybindings, createDungeonRenderer } = AtomicCore

    const game = createGame(document.body, {
      dungeon: {
        seed:        0xdeadbeef,
        width:       40,
        height:      40,
        minRoomSize: 5,
        maxRoomSize: 11,
      },
      player: { hp: 30, maxHp: 30, attack: 5, defense: 2, speed: 5 },
      combat: {
        onDamage({ attacker, defender, amount }) {
          console.log(`${attacker.spriteName} hits ${defender.spriteName} for ${amount}`)
        },
        onDeath({ entity }) {
          console.log(`${entity.spriteName} is slain!`)
        },
      },
    })

    // Load the tile atlas image, then create the 3D renderer
    const atlasImg = new Image()
    atlasImg.onload = () => {
      const renderer = createDungeonRenderer(
        document.getElementById('viewport'),
        game,
        {
          atlas: {
            image:       atlasImg,
            tileWidth:   64,
            tileHeight:  64,
            sheetWidth:  512,
            sheetHeight: 1024,
            columns:     8,
          },
          floorTileId: 20,  // row-major tile index into the atlas sheet
          ceilTileId:  19,
          wallTileId:  16,
        },
      )

      // Generate the dungeon - must be called after attaching all callbacks
      game.generate()
    }
    atlasImg.src = './atlas.png'

    // Keyboard input
    attachKeybindings(game, {
      bindings: {
        moveForward:  ['w', 'ArrowUp'],
        moveBackward: ['s', 'ArrowDown'],
        moveLeft:     ['a', 'ArrowLeft'],
        moveRight:    ['d', 'ArrowRight'],
        turnLeft:     ['q', 'Q'],
        turnRight:    ['e', 'E'],
        wait:         [' '],
      },
      onAction(action, event) {
        event.preventDefault()
        if (!game.player.alive) return
        const yaw = game.player.facing
        const fx = Math.round(-Math.sin(yaw))
        const fz = Math.round(-Math.cos(yaw))
        const sx = Math.round( Math.cos(yaw))
        const sz = Math.round(-Math.sin(yaw))
        let a
        switch (action) {
          case 'moveForward':  a = game.player.move( fx,  fz); break
          case 'moveBackward': a = game.player.move(-fx, -fz); break
          case 'moveLeft':     a = game.player.move(-sx, -sz); break
          case 'moveRight':    a = game.player.move( sx,  sz); break
          case 'turnLeft':     a = game.player.rotate( Math.PI / 2); break
          case 'turnRight':    a = game.player.rotate(-Math.PI / 2); break
          case 'wait':         a = game.player.wait(); break
        }
        if (a) game.turns.commit(a)
      },
    })
  </script>
</body>
</html>
```

---

## Realtime mode

By default the simulation is turn-based: time only advances when `game.turns.commit()` is called. Realtime mode advances one player turn every `tickMs` milliseconds whether or not the player acts.

```js
const game = createGame(document.body, {
  dungeon: { /* ... */ },
  turns: { mode: 'realtime', tickMs: 250 },
})

// Switch on the fly
game.turns.setMode('turnBased')   // or 'realtime'
game.turns.setTickMs(400)         // takes effect from the next tick (min 16)
```

In realtime mode:

- If no action is queued when a tick fires, the player waits and monsters still act.
- `game.turns.commit(action)` queues the action (the latest one wins) instead of applying it. The returned promise resolves after the tick that runs it. `rotate` costs no time and still applies immediately.
- Keybindings installed with `attachKeybindings` no longer dispatch on keydown. On each tick, `onAction` fires for the most recently pressed key that is **still held**. Holding a key moves one step per tick, mashing it does not move faster, and a key tapped and released between ticks does nothing.
- If your `onAction` drops input while `renderer.isAnimating()`, skip that check in realtime mode, because the tick rate already limits input.
- With a multiplayer `transport`, ticks only forward queued actions and never send idle waits. The server keeps its own turn cadence.

`examples/localhost/basic/` has a "Realtime" toggle and a "Tick ms" input for trying it out.

---

## API Documentation

Full API reference — types, functions, and options — is in the [`/docs`](./docs/README.md) folder.
