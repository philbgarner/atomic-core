// src/lib/api/createGame.ts
//
// Public API entry point: assembles all engine modules into the `game` handle.
//
// Usage:
//   const game = createGame(canvas, options)
//   attachSpawner(game, { onSpawn })
//   game.generate()
//
// See README §Script Tag Developer Guide for full option shapes.

import {
	generateBspDungeon,
	setSkyPanelCount,
	setCeilingPanelCount,
	setSolid,
	setColliderFlagsCell,
	setFloorHeightOffset,
	setCeilingHeightOffset,
} from "../dungeon/bsp";
import type {
	BspDungeonOptions,
	BspDungeonOutputs,
	RoomedDungeonOutputs,
	DungeonOutputs,
	RoomInfo,
} from "../dungeon/bsp";
import { generateCellularDungeon } from "../dungeon/cellular";
import type {
	CellularOptions,
	CellularDungeonOutputs,
} from "../dungeon/cellular";
import { loadTiledMap } from "../dungeon/tiled";
import type { TiledMapOptions, TiledMapOutputs } from "../dungeon/tiled";
import {
	createTurnSystemState,
	commitPlayerAction,
	tickUntilPlayer,
} from "../turn/system";
import type { TurnSystemState, TurnSystemDeps } from "../turn/system";
import { defaultComputeCost } from "../turn/system";
import type {
	PlayerActor,
	MonsterActor,
	ActorId,
	TurnAction,
} from "../turn/types";
import { createEventEmitter } from "../events/eventEmitter";
import type { EventEmitter } from "../events/eventEmitter";
import { createFactionRegistry } from "../combat/factions";
import type { FactionRegistry } from "../combat/factions";
import type { CombatResolver, CombatResult } from "../combat/combat";
import { decideChasePlayer } from "../ai/monsterAI";
import { computeFov } from "../ai/fov";
import { createMinimapState, updateExplored } from "../utils/minimap";
import type { MinimapState } from "../utils/minimap";
import {
	buildPassageMask,
	enablePassageInMask,
	disablePassageInMask,
} from "../passages/mask";
import type { HiddenPassage, ObjectPlacement } from "../entities/types";
import type { EntityBase } from "../entities/types";
import type { SpriteMap } from "../rendering/billboardSprites";
import type { FaceRotation } from "../rendering/tileAtlas";
import type { DoorRecord } from "../dungeon/doors";
import { createPlayerHandle } from "./player";
import type { PlayerHandle, PlayerState } from "./player";
import { createKeybindings } from "./keybindings";
import type { KeybindingsOptions, KeybindingsHandle } from "./keybindings";
import { makeRng } from "../utils/rng";
import { isWalkableCell, isLightPassableCell, IS_WALKABLE, IS_BLOCKED, IS_LIGHT_PASSABLE } from "../dungeon/colliderFlags";
import type { ActionTransport } from "../transport/types";
import { createMissionSystem } from "../missions/missionSystem";
import type { MissionsHandle } from "../missions/types";
import { createAnimationRegistry } from "../animations/animationRegistry";
import type { AnimationRegistry } from "../animations/animationRegistry";
import type {
	AnimationQueueEntry,
	AnimationsHandle,
} from "../animations/types";

// ---------------------------------------------------------------------------
// Public room shape (player-facing subset of RoomInfo)
// ---------------------------------------------------------------------------

export type PublicRoom = {
	/** Unique room identifier — pass this to `onChooseSpawn` to spawn the player here. */
	id: number;
	type: "room" | "corridor";
	/** Top-left cell column of the room's bounding rect. */
	x: number;
	/** Top-left cell row of the room's bounding rect. */
	z: number;
	w: number;
	h: number;
	/** Centre cell column (pre-computed as `Math.floor(x + w / 2)`). */
	cx: number;
	/** Centre cell row (pre-computed as `Math.floor(z + h / 2)`). */
	cz: number;
	/** IDs of rooms/corridors directly connected to this one. */
	connections: number[];
};

function toPublicRoom(id: number, info: RoomInfo): PublicRoom {
	return {
		id,
		type: info.type,
		x: info.rect.x,
		z: info.rect.y,
		w: info.rect.w,
		h: info.rect.h,
		cx: Math.floor(info.rect.x + info.rect.w / 2),
		cz: Math.floor(info.rect.y + info.rect.h / 2),
		connections: info.connections,
	};
}

// ---------------------------------------------------------------------------
// DungeonHandle — game.dungeon
// ---------------------------------------------------------------------------

export type DecorationList = {
	add(decoration: EntityBase): void;
	remove(id: string): void;
	list: EntityBase[];
};

export type PassageList = {
	toggle(id: number): void;
	list: HiddenPassage[];
};

/**
 * `game.dungeon.doors` — register and control animated door cells.
 *
 * Doors are rendered as a double-sided frame/pane/frame sandwich (see
 * `rendering/doorRenderer.ts`) and drive per-cell `colliderFlags` directly —
 * they never touch the `solid` texture, so no `renderer.rebuild()` is needed
 * when a door's state changes. Call `renderer.setDoors(game.dungeon.doors.list)`
 * once after `generate()` (and again after adding/removing doors) to sync the
 * render layer; open/closed/locked state changes are picked up automatically
 * each frame since `DoorRecord`s are mutated in place.
 */
export type DoorsHandle = {
	/** Live list of registered doors. Records are mutated in place on state changes. */
	readonly list: DoorRecord[];
	/** Register a door at a cell. `open` defaults to `false` (closed). */
	add(spec: Omit<DoorRecord, "open"> & { open?: boolean }): DoorRecord;
	/** Unregister a door. Does not restore the cell's collider flags. */
	remove(id: string): void;
	get(id: string): DoorRecord | undefined;
	/** Find the door registered at a given cell, if any. */
	at(x: number, z: number): DoorRecord | undefined;
	/** Open the door. No-op if locked or already open. */
	open(id: string): void;
	/** Close the door. No-op if already closed. */
	close(id: string): void;
	/** Lock the door (forces it closed). */
	lock(id: string): void;
	/** Unlock the door (leaves it closed; call `open()` separately). */
	unlock(id: string): void;
	/**
	 * Toggle open/closed. If the door is locked, no state change occurs and a
	 * `'door-state'` event fires with `reason: 'locked-attempt'` instead.
	 */
	toggle(id: string): void;
};

export type ApplyTarget = "floor" | "wall" | "ceiling";

export type ColliderFlags = {
	walkable?: boolean;
	blocked?: boolean;
	lightPassable?: boolean;
};

export type SetCellOptions = {
	/** Override which surfaces receive the texture. When omitted, defaults to floor+ceiling for open cells and wall for solid cells. */
	applyTextureTo?: ApplyTarget[];
	/** Make this cell solid (true) or passable (false). Phase 2. */
	solid?: boolean;
	/** Fine-grained collider flags. Phase 2. */
	colliderFlags?: ColliderFlags;
	/** Raise (+) or lower (-) the floor surface by this many offset steps. Phase 3. */
	floorHeightOffset?: number;
	/** Lower (+) or raise (-) the ceiling surface by this many offset steps. Phase 3. */
	ceilingHeightOffset?: number;
	/** Number of upward sky panels above the wall (open-sky cells). 0–4. */
	skyPanelCount?: number;
	/** Number of downward ceiling panels hanging below the ceiling. 0–4. */
	ceilingPanelCount?: number;
	/** Floor skirt slot tile names (up to 4). Null entries inherit the default. */
	floorSkirt?: (string | null)[];
	/** Ceiling skirt slot tile names (up to 4). Null entries inherit the default. */
	ceilingSkirt?: (string | null)[];
	/** Hazard ID to write into the hazards texture (0 = none). Phase 4. */
	hazard?: number;
	/** Temperature value (0–255; 127 = neutral). Phase 4. */
	temperature?: number;
	/**
	 * When true, skip syncing this change to the server. Defaults to false when a
	 * transport is configured. Set to true for bulk initialisation (e.g. generate
	 * callbacks) where the result is already deterministic across all clients.
	 */
	skipSync?: boolean;
};

export type CellData = {
	/** True if this is a solid wall cell. */
	solid: boolean;
	/** True if normal movement is permitted. */
	walkable: boolean;
	/** True if all movement (including forced) is prevented. */
	blocked: boolean;
	/** True if light/LOS rays pass through. */
	lightPassable: boolean;
	/** Room/region ID (0 = unassigned). */
	regionId: number;
	/**
	 * Floor height offset in steps (positive = raised, negative = lowered, 0 = default).
	 * `null` means a pit (no floor geometry). `undefined` when the texture is absent (tiled dungeon).
	 */
	floorHeightOffset: number | null | undefined;
	/**
	 * Ceiling height offset in steps (positive = lowered, negative = raised, 0 = default).
	 * Matches the `ceilingHeightOffset` convention in `SetCellOptions`.
	 * `null` means open sky (no ceiling geometry). `undefined` when the texture is absent (tiled dungeon).
	 */
	ceilingHeightOffset: number | null | undefined;
	/** Number of upward sky panels above the wall (0–4). `undefined` when the texture is absent. */
	skyPanelCount: number | undefined;
	/** Number of downward ceiling panels below the ceiling (0–4). `undefined` when the texture is absent. */
	ceilingPanelCount: number | undefined;
	/** Hazard ID (0 = none). */
	hazard: number;
	/** Temperature (0–255; 127 = neutral). */
	temperature: number;
	/** Floor type index from atlas.json floorTypes (0 = no floor). */
	floorType: number;
	/** Wall type index from atlas.json wallTypes (0 = no wall). */
	wallType: number;
	/** Ceiling type index from atlas.json ceilingTypes (0 = no ceiling type). */
	ceilingType: number;
	/** Surface overlay tile names applied via paint(). `undefined` if this cell has not been painted. */
	paint: SurfacePaintTarget | undefined;
};

export type DungeonHandle = {
	readonly width: number;
	readonly height: number;
	/** Available after generate(). */
	readonly rooms: Record<number, PublicRoom>;
	readonly outputs: DungeonOutputs | null;
	decorations: DecorationList;
	/** Read-only list of all stationary object placements (including billboard sprites). */
	readonly objects: readonly ObjectPlacement[];
	/**
	 * Move a billboard object placement to a new cell (e.g. a force effect or
	 * pushed furniture). Looks the placement up by `id` — objects placed via
	 * `place.billboard()` get one automatically; placements added by other
	 * means need an explicit `id` to be moveable. Emits `'object-move'` on
	 * `game.events`, which the renderer listens to internally to glide the
	 * billboard to its new cell instead of snapping (mirrors the entity
	 * `move` animation event). Returns `false` if no placement with that id
	 * exists.
	 */
	moveObject(id: string, x: number, z: number): boolean;
	passages: PassageList;
	passageNear(x: number, z: number, radius?: number): HiddenPassage | null;
	doors: DoorsHandle;
	/**
	 * Read all available per-cell state for the cell at grid coordinates `(x, z)`.
	 * Returns `null` if the dungeon has not been generated yet or the coordinates are out of bounds.
	 */
	getCell(x: number, z: number): CellData | null;
	/**
	 * Apply per-surface overlay tile names and/or texture rotations to a cell.
	 * Keys in `layers` are shallow-merged into the cell's existing paint (keys
	 * you omit keep their value). A cell may be painted with only a rotation
	 * (`floorRotation`, `wallRotation`, `ceilRotation`, `topRotation`) and no tile arrays.
	 * Emits `'cell-paint'` with the keys you passed. Tile-only changes update
	 * the overlay texture in place; a changed rotation rebuilds the dungeon meshes,
	 * as does gaining or losing `top` paint, changing its first tile, or changing `topHeight`.
	 */
	paint(x: number, z: number, layers: SurfacePaintTarget): void;
	/**
	 * Remove all paint from a cell, including any rotations. Emits
	 * `'cell-paint'` with every tile array empty and every rotation 0; the
	 * renderer rebuilds the meshes if the cell had a rotation or `top` paint.
	 */
	unpaint(x: number, z: number): void;
	/** Read-only view of the current per-cell surface paint map. Keys are "x,z" strings. */
	readonly paintMap: ReadonlyMap<string, SurfacePaintTarget>;
	/**
	 * Write a sprite name and optional cell-state overrides to the cell at grid
	 * coordinates `(x, y)`.  This is the primary high-level API for modifying
	 * individual dungeon cells at runtime after `generate()` has been called.
	 * It composes several lower-level texture writes into a single call.
	 *
	 * ---
	 *
	 * ### Texture / surface selection
	 *
	 * The `spriteName` is looked up in the tile atlas and written to one or more
	 * render surfaces.  Which surfaces are written depends on `options.applyTextureTo`:
	 *
	 * - **Omitted (default):** the function reads the cell's current `solid` flag.
	 *   - Solid cell (wall): writes `spriteName` to the **wall** surface only.
	 *   - Open cell (floor): writes `spriteName` to both **floor** and **ceiling**.
	 * - **Explicit `applyTextureTo`:** each entry in the array maps to one surface.
	 *   Allowed values are `'floor'`, `'wall'`, and `'ceiling'`.  You can write to
	 *   any combination in a single call, e.g. `['floor', 'ceiling']` or
	 *   `['wall', 'floor']`.  The auto-detection logic above is bypassed entirely
	 *   when this option is present.
	 *
	 * Internally, surface writes go through `dungeon.paint()`, which updates the
	 * internal `paintMap` and fires a `'cell-paint'` event so the renderer refreshes
	 * only the affected cell.
	 *
	 * ---
	 *
	 * ### Skirt tiles (`floorSkirt` / `ceilingSkirt`)
	 *
	 * Skirt tiles are thin decorative border strips that appear at the base of walls
	 * (floor skirt) or at the top of walls near the ceiling (ceiling skirt).  Each
	 * array holds up to four sprite-name slots corresponding to the four RGBA
	 * channels of the skirt DataTexture.
	 *
	 * - Pass a sprite name string to set that slot.
	 * - Pass `null` to leave the slot at its current/default value.
	 * - Arrays shorter than 4 leave trailing slots unchanged.
	 *
	 * Example — set only the first skirt slot, leave the rest alone:
	 * ```ts
	 * game.dungeon.set(3, 7, 'stone', { floorSkirt: ['trim', null, null, null] });
	 * ```
	 *
	 * ---
	 *
	 * ### Panel counts (`skyPanelCount` / `ceilingPanelCount`)
	 *
	 * These control how many extra vertical panel rows are rendered above or below
	 * a cell's geometry edge, using the skirt base-tile system as a source for tile
	 * IDs.
	 *
	 * - `skyPanelCount` (0–4): number of upward-facing panels above the wall top,
	 *   intended for open-sky cells where the wall needs to extend visually through
	 *   the sky opening.
	 * - `ceilingPanelCount` (0–4): number of downward-facing panels hanging below
	 *   the ceiling surface.
	 *
	 * Values are clamped to `[0, 4]` by the underlying helpers.
	 *
	 * ---
	 *
	 * ### Solid flag and collider flags (`solid` / `colliderFlags`)
	 *
	 * `solid` writes the single-byte `solid` DataTexture channel, which the renderer
	 * uses to decide whether to build wall geometry for a cell.
	 *
	 * When `solid` is set, sensible collider flag defaults are automatically derived
	 * and written to the `colliderFlags` DataTexture:
	 *
	 * | `solid` value | Derived `walkable` | Derived `blocked` | Derived `lightPassable` |
	 * |---|---|---|---|
	 * | `true`  | `false` | `true`  | `false` |
	 * | `false` | `true`  | `false` | `true`  |
	 *
	 * Any `colliderFlags` you provide **override** the derived values on a per-flag
	 * basis.  This allows combinations like a see-through wall:
	 * ```ts
	 * // Solid wall that still lets light pass (e.g. glass)
	 * game.dungeon.set(4, 4, 'glass', {
	 *   solid: true,
	 *   colliderFlags: { lightPassable: true },
	 * });
	 * ```
	 *
	 * If you only provide `colliderFlags` without `solid`, only the specified flag
	 * bits are merged into the existing byte; `solid` is left untouched.
	 *
	 * The three flag bit-masks exported from the library are:
	 * - `IS_WALKABLE`       (`0x01`) — normal movement permitted
	 * - `IS_BLOCKED`        (`0x02`) — movement blocked (wall/obstacle)
	 * - `IS_LIGHT_PASSABLE` (`0x04`) — line-of-sight and light passes through
	 *
	 * ---
	 *
	 * ### Height offsets (`floorHeightOffset` / `ceilingHeightOffset`)
	 *
	 * Both values are **signed step counts** relative to the cell's default height.
	 * Positive raises the floor / lowers the ceiling; negative does the opposite.
	 * The values are encoded as unsigned bytes centred on `128` (= no offset) before
	 * being written to the respective R8 DataTexture:
	 *
	 * - `floorHeightOffset`: stored as `clamp(128 + steps, 1, 255)`.  Raw `0` is
	 *   reserved for pit cells (no floor geometry) and is never written by this
	 *   function.
	 * - `ceilingHeightOffset`: stored as `clamp(128 + steps, 0, 255)`.  The
	 *   encoding convention is inverted in the shader — a positive `steps` value
	 *   here lowers the ceiling, matching the intuitive idea of "shrinking the room
	 *   from the top".
	 *
	 * Both textures are optional fields on `DungeonOutputs`; if they are absent
	 * (e.g. for tiled dungeon outputs that don't generate them) the write is a
	 * silent no-op.
	 *
	 * ```ts
	 * // Raise the floor by one step — creates a raised platform effect
	 * game.dungeon.set(5, 5, 'stone', { floorHeightOffset: 1 });
	 *
	 * // Raise the ceiling by two steps — makes a taller room section
	 * game.dungeon.set(5, 5, 'stone', { ceilingHeightOffset: -2 });
	 * ```
	 *
	 * ---
	 *
	 * ### Not-yet-wired options (`hazard` / `temperature`)
	 *
	 * `hazard` and `temperature` are defined on `SetCellOptions` for forward
	 * compatibility but are **not written** by this function in the current version
	 * (Phase 4, not yet implemented).  Passing them has no effect.
	 *
	 * ---
	 *
	 * ### Prerequisites
	 *
	 * `generate()` must have been called before `set()`.  If no dungeon has been
	 * generated yet, the function returns silently without writing anything.
	 *
	 * @param x - Cell column index (0-based, left-to-right).
	 * @param y - Cell row index (0-based, top-to-bottom).
	 * @param spriteName - Name of the sprite as defined in the tile atlas JSON.
	 *   Must match an entry in `atlas.json`; unrecognised names are treated as
	 *   transparent / empty.
	 * @param options - Optional overrides.  All fields are independent; you can
	 *   combine any subset in a single call.
	 */
	set(x: number, y: number, spriteName: string, options?: SetCellOptions): void;
};

// ---------------------------------------------------------------------------
// TurnsHandle — game.turns
// ---------------------------------------------------------------------------

/**
 * How the simulation advances.
 *   - `"turnBased"` — time only advances when the player commits an action.
 *   - `"realtime"`  — a turn advances every `tickMs` milliseconds whether or not
 *     the player acts; input is sampled on each tick and never speeds time up.
 */
export type TurnMode = "turnBased" | "realtime";

export type TurnsHandle = {
	/** Current turn counter. */
	readonly turn: number;
	/** Current simulation mode. Change with `setMode()`. */
	readonly mode: TurnMode;
	/** Realtime tick interval in milliseconds. Change with `setTickMs()`. */
	readonly tickMs: number;
	/**
	 * Commit a player action and run all other actors until the player's next turn.
	 * Resolves after all registered animation handlers have completed.
	 * In multiplayer mode resolves immediately after the action is forwarded to
	 * the server; animation handlers fire from the onStateUpdate reconciliation path.
	 *
	 * In realtime mode the action is not applied immediately: it is queued
	 * (replacing any previously queued action) and executed on the next tick,
	 * and the promise resolves once that tick completes. `rotate` actions cost
	 * no time and are still applied immediately.
	 */
	commit(action: TurnAction): Promise<void>;
	/**
	 * Switch between `"turnBased"` and `"realtime"` simulation on the fly.
	 * Starts or stops the tick timer immediately and switches every keybindings
	 * handle installed via `attachKeybindings` to the matching dispatch mode.
	 * Switching to turn-based discards any queued realtime action.
	 */
	setMode(mode: TurnMode): void;
	/**
	 * Set the realtime tick interval in milliseconds (minimum 16). Takes effect
	 * from the next scheduled tick.
	 */
	setTickMs(ms: number): void;
	addActor(entity: EntityBase): void;
	removeActor(id: string): void;
};

// ---------------------------------------------------------------------------
// createGame options
// ---------------------------------------------------------------------------

export type PlayerOptions = {
	/** Override the auto-generated player ID. Required when using a transport
	 *  so the local ID matches the server-assigned one. */
	id?: string;
	x?: number;
	z?: number;
	hp?: number;
	maxHp?: number;
	attack?: number;
	defense?: number;
	speed?: number;
	spriteName?: string;
	faction?: string;
	blocksMove?: boolean;
	facing?: number;
};

export type OnPlaceContext = {
	rooms: PublicRoom[];
	endRoom: PublicRoom;
	startRoom: PublicRoom;
	rng: { next(): number; chance(p: number): boolean };
	place: PlaceAPI;
};

export type PlaceAPI = {
	object(
		x: number,
		z: number,
		type: string,
		meta?: Record<string, unknown>,
	): void;
	/**
	 * Place a stationary camera-facing billboard sprite at a grid cell.
	 * The placement is stored in `game.dungeon.objects` and rendered when passed
	 * to `renderer.setObjects(game.dungeon.objects)`.
	 */
	billboard(
		x: number,
		z: number,
		type: string,
		spriteMap: SpriteMap,
		opts?: Pick<
			ObjectPlacement,
			| "id"
			| "offsetX"
			| "offsetZ"
			| "offsetY"
			| "yaw"
			| "scale"
			| "meta"
			| "flipX"
			| "forcedYaw"
			| "effects"
			| "tint"
			| "tintStrength"
		>,
	): void;
	npc(x: number, z: number, type: string, opts?: Record<string, unknown>): void;
	enemy(
		x: number,
		z: number,
		type: string,
		opts?: Record<string, unknown>,
	): void;
	decoration(
		x: number,
		z: number,
		type: string,
		opts?: Record<string, unknown>,
	): void;
	surface(x: number, z: number, layers: SurfacePaintTarget): void;
};

/**
 * Passed to `onChooseSpawn` so you can inspect the dungeon layout before
 * committing to a spawn room.
 *
 * `rooms` contains every room and corridor in the dungeon.
 * `startRoom` is the default player-start room (furthest from the exit).
 * `endRoom` is the exit room.
 *
 * Return any `room.id` from the list and the player will be placed at that
 * room's centre cell.
 */
export type SpawnChooserContext = {
	rooms: PublicRoom[];
	startRoom: PublicRoom;
	endRoom: PublicRoom;
};

export type DungeonOptions =
	| (BspDungeonOptions & {
		cellular?: never;
		tiled?: never;
		onPlace?: (ctx: OnPlaceContext) => void;
		/**
		 * Override where the player spawns.
		 *
		 * Called during `game.generate()` **before** the player position is written
		 * and before FOV / minimap exploration is computed, so returning a different
		 * room here has no side-effects on the explored state.
		 *
		 * Ignored if `player.x` / `player.z` are set explicitly in `createGame` options.
		 *
		 * Return the `id` of any room from `ctx.rooms` (only rooms with
		 * `type === "room"` are included — corridors are filtered out).
		 * The player will be placed at that room's centre cell.
		 *
		 * @example
		 * onChooseSpawn({ rooms }) {
		 *   // spawn in the largest room
		 *   return rooms.reduce((best, r) =>
		 *     r.w * r.h > best.w * best.h ? r : best
		 *   ).id;
		 * }
		 */
		onChooseSpawn?: (ctx: SpawnChooserContext) => number;
		/**
		 * Minimum downward step count between two cells' `floorHeightOffset`
		 * values that triggers a `'fall-damage'` event when a player or entity
		 * moves between them. Same unit as `CellData.floorHeightOffset` /
		 * `SetCellOptions.floorHeightOffset` (signed step count, not world units).
		 *
		 * Default `0` — fall damage detection is disabled entirely: no event
		 * ever fires and no per-cell height data is read on the move path.
		 *
		 * The engine only detects and reports the drop; it never applies damage
		 * itself. Apply whatever damage/logic you want in your own
		 * `game.events.on('fall-damage', ...)` handler.
		 */
		fallDamageHeight?: number;
	})
	| (CellularOptions & {
		cellular: true;
		tiled?: never;
		onPlace?: (ctx: OnPlaceContext) => void;
		/**
		 * Override where the player spawns.
		 *
		 * Called during `game.generate()` **before** the player position is written
		 * and before FOV / minimap exploration is computed, so returning a different
		 * room here has no side-effects on the explored state.
		 *
		 * Ignored if `player.x` / `player.z` are set explicitly in `createGame` options.
		 *
		 * Return the `id` of any room from `ctx.rooms`.
		 * The player will be placed at that room's centre cell.
		 */
		onChooseSpawn?: (ctx: SpawnChooserContext) => number;
		/** Same as the BSP variant's `fallDamageHeight` — see there for details. Default `0` (disabled). */
		fallDamageHeight?: number;
	})
	| {
		tiled: { map: unknown } & Omit<TiledMapOptions, "layers"> & {
			layers?: TiledMapOptions["layers"];
		};
		cellular?: never;
		onPlace?: (ctx: OnPlaceContext) => void;
		onChooseSpawn?: never;
		/** Same as the BSP variant's `fallDamageHeight` — see there for details. Default `0` (disabled). */
		fallDamageHeight?: number;
	};

export type CombatOptions = {
	/**
	 * Custom combat resolver. Receives attacker, defender, and engine context;
	 * returns a CombatResult. The engine applies hp reduction and alive flag
	 * from the result. When omitted, the engine performs a faction-stance check
	 * only — non-hostile attacks are blocked, hostile attacks produce no damage.
	 */
	resolver?: CombatResolver;
	onDamage?: (args: {
		attacker: EntityBase;
		defender: EntityBase;
		amount: number;
	}) => void;
	onDeath?: (args: { entity: EntityBase; killer?: EntityBase }) => void;
	onMiss?: (args: { attacker: EntityBase; defender: EntityBase }) => void;
};

export type PassagesOptions = {
	traversalFactor?: number;
	onToggle?: (args: { passage: HiddenPassage; enabled: boolean }) => void;
	onTraverse?: (args: { passage: HiddenPassage; progress: number }) => void;
};

export type TurnsOptions = {
	onAdvance?: (args: { turn: number; dt: number }) => void;
	/**
	 * Initial simulation mode. Defaults to `"turnBased"`. In `"realtime"` mode a
	 * turn advances every `tickMs` (the player waits if no input is held); held
	 * keybindings are sampled on each tick. In multiplayer (`transport` set) ticks
	 * only forward queued actions — idle waits are not sent and the server keeps
	 * its own turn cadence. Change at runtime with `game.turns.setMode()`.
	 */
	mode?: TurnMode;
	/** Realtime tick interval in milliseconds. Defaults to 250, minimum 16. */
	tickMs?: number;
};

export type RenderingOptions = {
	atlas?: string;
	atlasJson?: string;
	characterAtlas?: string;
	characterAtlasJson?: string;
	tileSize?: number;
	torch?: {
		color?: string;
		intensity?: number;
		fogNear?: number;
		fogFar?: number;
	};
};

export type GameOptions = {
	dungeon: DungeonOptions;
	player?: PlayerOptions;
	combat?: CombatOptions;
	passages?: PassagesOptions;
	turns?: TurnsOptions;
	rendering?: RenderingOptions;
	/**
	 * Optional action transport. When set, game.turns.commit() forwards actions
	 * to the server instead of applying them locally. The server validates each
	 * action and broadcasts a state update; createGame() reconciles that update
	 * back into the local turn state automatically.
	 *
	 * Omit for single-player — no runtime overhead at all.
	 */
	transport?: ActionTransport;
};

// ---------------------------------------------------------------------------
// GameHandle — the developer-facing game object
// ---------------------------------------------------------------------------

export type GameHandle = {
	player: PlayerHandle;
	turns: TurnsHandle;
	dungeon: DungeonHandle;
	events: EventEmitter;
	/** Faction registry — set stances at runtime before or after generate(). */
	factions: FactionRegistry;
	/** Mission/quest system. Add evaluator-driven missions that auto-complete each turn. */
	missions: MissionsHandle;
	/**
	 * Register async animation handlers that fire after each turn, before entity
	 * positions are synced to the render layer. Works in both single-player and
	 * multiplayer (multiplayer events are reconstructed from state diffs).
	 */
	animations: AnimationsHandle;
	/** Generate the dungeon and start the game. Call after attaching all callbacks. */
	generate(): Promise<void>;
	/**
	 * Tear down the current dungeon, reset all spawned actors and decorations,
	 * restore the player to full health, and regenerate from the current dungeon
	 * config (including any seed change made before calling this).
	 */
	regenerate(): Promise<void>;
	/** Unmount and clean up all listeners. */
	destroy(): void;
};

// ---------------------------------------------------------------------------
// Attach callback registrations
// ---------------------------------------------------------------------------

type SpawnCallback = (ctx: {
	dungeon: DungeonHandle;
	roomId: number;
	x: number;
	y: number;
}) => EntityBase | EntityBase[] | null | undefined;

type DecoratorCallback = (ctx: {
	dungeon: DungeonHandle;
	roomId: number;
	x: number;
	y: number;
}) => EntityBase | EntityBase[] | null | undefined;

/** Per-surface overlay tile names for a single cell. Each key is optional. */
export type SurfacePaintTarget = {
	/** Tile names to overlay on the floor face of this cell. Up to 4. */
	floor?: string[];
	/** Tile names to overlay on wall faces of this cell. Up to 4. */
	wall?: string[];
	/** Tile names to overlay on the ceiling face of this cell. Up to 4. */
	ceil?: string[];
	/** Base tile name per ceiling-skirt row. Index 0 = row closest to the wall top. Null entries inherit the default base. */
	ceilSkirtBase?: (string | null)[];
	/** Base tile name per floor-skirt row. Index 0 = row closest to the wall bottom. Null entries inherit the default base. */
	floorSkirtBase?: (string | null)[];
	/** Tile names for sky panels above the wall (open-sky cells). Index 0 = immediately above the wall top. Null entries use default. */
	skyPanels?: (string | null)[];
	/** Tile names for ceiling panels hanging below the ceiling. Index 0 = immediately below the ceiling. Null entries use default. */
	ceilingPanels?: (string | null)[];
	/**
	 * Turn this cell's floor texture by quarter turns, counter-clockwise as seen
	 * looking at the face (the same convention as `FaceTileSpec.rotation`).
	 * Turns the whole floor stack of the base floor face: base tile, `floor`
	 * overlays and the level's base texture. Floor skirts (step faces) stay
	 * upright. Values outside 0–3 are masked with `& 3`; absent = 0.
	 *
	 * Changing it through `dungeon.paint()` / `dungeon.unpaint()` rebuilds the
	 * dungeon meshes (not just the overlay texture), so avoid changing it every frame.
	 */
	floorRotation?: FaceRotation;
	/**
	 * Turn this solid cell's wall texture by quarter turns, counter-clockwise as
	 * seen looking at the face. Applies to every base wall face that belongs to
	 * this solid cell (all four sides) and is added to any per-direction
	 * `wallTiles` rotation. Only read from solid cells. Wall skirts stay upright.
	 * Changing it rebuilds the dungeon meshes, like `floorRotation`.
	 */
	wallRotation?: FaceRotation;
	/**
	 * Turn this cell's ceiling texture by quarter turns, counter-clockwise as
	 * seen looking at the face. Turns the base ceiling face and its `ceil`
	 * overlays. Ceiling skirts, sky panels and ceiling panels stay upright.
	 * Changing it rebuilds the dungeon meshes, like `floorRotation`.
	 */
	ceilRotation?: FaceRotation;
	/**
	 * Tile names for this cell's top cap (a quad facing up, seen from above),
	 * up to 4, bottom first. A solid cell's cap sits on top of its walls, an
	 * open cell's on the outside of its ceiling; open-sky cells get none. A
	 * cell draws a cap only when it has `top` paint or the renderer has a
	 * `topTile` default. Changing whether a cell has `top`, its first (base)
	 * tile, or its `topRotation`, rebuilds the meshes; other stack changes only
	 * update the overlay texture. See `DungeonRendererOptions.topTile`.
	 */
	top?: string[];
	/**
	 * Turn this cell's top cap texture (the whole `top` stack) by quarter
	 * turns, counter-clockwise as seen from above. Values outside 0–3 are
	 * masked with `& 3`; absent = 0. Changing it rebuilds the dungeon meshes,
	 * like `floorRotation`.
	 */
	topRotation?: FaceRotation;
	/**
	 * How high this solid cell's top sits, in height steps signed like
	 * `CellData.ceilingHeightOffset`: 0 = the base ceiling, above 0 lower, below
	 * 0 higher. Absent or null = automatic (the highest ceiling beside it). The
	 * sides that show where it stands over its neighbours use its wall texture,
	 * and are drawn even when the cell has no `top` paint. Only read from solid
	 * cells. Changing it rebuilds the dungeon meshes, like `floorRotation`.
	 */
	topHeight?: number | null;
};

type SurfacePainterCallback = (ctx: {
	dungeon: DungeonHandle;
	roomId: number;
	x: number;
	y: number;
}) => SurfacePaintTarget | null | undefined;

// ---------------------------------------------------------------------------
// Internal state (shared mutable bag)
// ---------------------------------------------------------------------------

type GameInternal = {
	options: GameOptions;
	canvas: HTMLElement;
	events: EventEmitter;
	factions: FactionRegistry;

	// Set during generate()
	dungeonOutputs: RoomedDungeonOutputs | TiledMapOutputs | null;
	solidData: Uint8Array | null;
	colliderFlagsData: Uint8Array | null;
	turnState: TurnSystemState | null;
	playerActorId: string;

	// Player
	playerState: PlayerState;
	playerHandle: PlayerHandle;

	// Entities (EntityBase by id — includes player + all actors)
	entityById: Map<string, EntityBase>;

	// Decorations
	decorations: EntityBase[];

	// Stationary object placements (including billboard sprites)
	objectPlacements: ObjectPlacement[];

	// Surface paint map: "${x},${z}" -> per-surface overlay tile names
	paintMap: Map<string, SurfacePaintTarget>;

	// Passages
	passages: HiddenPassage[];
	passageMask: Uint8Array | null;

	// Doors (id -> record; records are mutated in place, live references may be
	// held by the renderer for animation, so identity is preserved across state changes)
	doors: Map<string, DoorRecord>;

	// Turn counter
	turnCounter: number;

	// Minimap
	minimapState: MinimapState | null;

	// Registered callbacks (set by attach* functions before generate)
	spawnerCb: SpawnCallback | null;
	decoratorCb: DecoratorCallback | null;
	surfacePainterCb: SurfacePainterCallback | null;
	keybindingsHandles: KeybindingsHandle[];

	// Missions
	missions: MissionsHandle;

	// Animation registry
	animationRegistry: AnimationRegistry;

	// Cleanup
	destroyed: boolean;

	// Set to true after the first runGenerate() fires its initial "turn" event.
	// The transport onStateUpdate handler ignores incoming state until this is true,
	// preventing pre-generation network state from overwriting the dungeon spawn.
	generationReady: boolean;

	// Realtime mode
	turnMode: TurnMode;
	tickMs: number;
	tickTimer: ReturnType<typeof setTimeout> | null;
	/** Action queued by commit() in realtime mode, consumed on the next tick. */
	pendingAction: TurnAction | null;
	/** Resolvers for commit() promises waiting on the next tick. */
	pendingResolvers: Array<() => void>;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isSolid(
	x: number,
	y: number,
	solidData: Uint8Array,
	width: number,
	height: number,
): boolean {
	if (x < 0 || y < 0 || x >= width || y >= height) return true;
	return (solidData[y * width + x] ?? 0) > 0;
}

function getCellFlags(
	x: number,
	y: number,
	flagsData: Uint8Array,
	width: number,
	height: number,
): number {
	if (x < 0 || y < 0 || x >= width || y >= height) return 0x02; // IS_BLOCKED for OOB
	return flagsData[y * width + x] ?? 0x02;
}

/**
 * Decode a cell's `floorHeightOffset` texture value into signed steps.
 * `null` means a pit (no floor geometry); `undefined` means the texture is
 * absent entirely (e.g. tiled dungeons).
 */
function readFloorHeightSteps(
	dungeon: RoomedDungeonOutputs | TiledMapOutputs,
	x: number,
	z: number,
): number | null | undefined {
	const tex = dungeon.textures;
	if (!tex.floorHeightOffset) return undefined;
	const { width, height } = dungeon;
	if (x < 0 || z < 0 || x >= width || z >= height) return undefined;
	const raw = (tex.floorHeightOffset.image.data as Uint8Array)[z * width + x]!;
	return raw === 0 ? null : raw - 128;
}

function syncEntityFromActor(
	entity: EntityBase,
	actor: PlayerActor | MonsterActor,
): void {
	entity.x = actor.x;
	entity.z = actor.y;
	(entity as Record<string, unknown>).hp = actor.hp;
	entity.alive = actor.alive;
}

function buildPlayerActor(id: string, opts: PlayerOptions): PlayerActor {
	return {
		id,
		kind: "player",
		x: opts.x ?? 1,
		y: opts.z ?? 1,
		speed: opts.speed ?? 5,
		alive: true,
		blocksMove: true,
		hp: opts.hp ?? 30,
		maxHp: opts.maxHp ?? opts.hp ?? 30,
		attack: opts.attack ?? 3,
		defense: opts.defense ?? 1,
	};
}

function entityToMonsterActor(e: EntityBase): MonsterActor {
	const ev = e as Record<string, unknown>;
	return {
		id: e.id,
		kind: "monster",
		name: (ev.type as string | undefined) ?? e.kind,
		glyph: (ev.type as string | undefined)?.[0] ?? e.kind[0] ?? "?",
		x: e.x,
		y: e.z,
		speed: e.speed > 0 ? e.speed : 5,
		alive: e.alive,
		blocksMove: e.blocksMove,
		hp: (ev.hp as number | undefined) ?? 0,
		maxHp: (ev.maxHp as number | undefined) ?? 0,
		attack: (ev.attack as number | undefined) ?? 0,
		defense: (ev.defense as number | undefined) ?? 0,
		xp: (ev.xp as number | undefined) ?? 0,
		danger: (ev.danger as number | undefined) ?? 1,
		alertState: "idle",
		rpsEffect: "none",
		searchTurnsLeft: 0,
		lastKnownPlayerPos: null,
	};
}

// ---------------------------------------------------------------------------
// Fallback combat — stance-check only, no damage
// ---------------------------------------------------------------------------

function fallbackCombat(
	attacker: EntityBase,
	defender: EntityBase,
	factions: FactionRegistry,
): CombatResult {
	if (!factions.isHostile(attacker.faction, defender.faction)) {
		return { outcome: "blocked" };
	}
	return { outcome: "miss" };
}

// ---------------------------------------------------------------------------
// Custom applyAction — wires combat
// ---------------------------------------------------------------------------

function makeApplyAction(
	internal: GameInternal,
	combatOpts: CombatOptions | undefined,
	onAnimEvent?: (entry: AnimationQueueEntry) => void,
) {
	return function customApplyAction(
		state: TurnSystemState,
		actorId: ActorId,
		action: TurnAction,
		deps: TurnSystemDeps,
	): TurnSystemState {
		// Rotation — update player facing, don't advance grid position
		if (action.kind === "rotate" && action.meta?.rotate !== undefined) {
			if (actorId === internal.playerActorId) {
				internal.playerState.facing =
					internal.playerState.facing + (action.meta.rotate as number);
				// was but this doesn't match curYaw code - ((internal.playerState.facing + (action.meta.rotate as number)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
			}
			return state;
		}

		// Handle non-rotate interact actions: pickup, chest-open, door-open
		if (action.kind === "interact") {
			const actor = state.actors[actorId];
			if (actor) {
				if (action.meta?.pickup !== undefined) {
					const itemId = action.meta.pickup as string;
					const actorEntity = internal.entityById.get(actorId);
					if (actorEntity) {
						internal.events.emit("item-pickup", {
							item: { id: itemId },
							entity: actorEntity,
						});
					}
					internal.events.emit("audio", {
						name: "item-pickup",
						position: [actor.x, actor.y],
					});
				}
				if (action.targetId !== undefined) {
					const door = internal.doors.get(action.targetId);
					if (door) {
						if (door.locked) {
							internal.events.emit("door-state", {
								door,
								reason: "locked-attempt",
							});
						} else {
							setDoorOpen(internal, door, !door.open);
						}
					} else {
						const target = internal.entityById.get(action.targetId);
						if (target) {
							const targetType = (target as Record<string, unknown>).type as
								| string
								| undefined;
							if (targetType === "chest") {
								internal.events.emit("chest-open", { chest: target, loot: [] });
								internal.events.emit("audio", {
									name: "chest-open",
									position: [target.x, target.z],
								});
							}
						}
					}
				}
			}
			return state;
		}

		if (action.kind !== "move" || action.dx == null || action.dy == null) {
			return state;
		}

		const actor = state.actors[actorId];
		if (!actor || !actor.alive) return state;

		const nx = actor.x + action.dx;
		const ny = actor.y + action.dy;

		// Collision check against other alive actors
		const targetActor = Object.values(state.actors).find(
			(a) =>
				a.id !== actorId &&
				a.alive &&
				a.blocksMove &&
				a.x === nx &&
				a.y === ny,
		);

		if (targetActor) {
			const attackerEntity = internal.entityById.get(actorId);
			const defenderEntity = internal.entityById.get(targetActor.id);

			if (attackerEntity && defenderEntity) {
				const ctx = { emit: internal.events, factions: internal.factions };
				const result = combatOpts?.resolver
					? combatOpts.resolver(attackerEntity, defenderEntity, ctx)
					: fallbackCombat(attackerEntity, defenderEntity, internal.factions);

				if (result.outcome === "hit") {
					const defEv = defenderEntity as Record<string, unknown>;
					const currentHp = (defEv.hp as number | undefined) ?? 0;
					defEv.hp = Math.max(0, currentHp - result.damage);
					if (result.defenderDied) defenderEntity.alive = false;

					onAnimEvent?.({
						kind: "attack",
						entity: attackerEntity,
						actor: defenderEntity,
					});
					onAnimEvent?.({
						kind: "damage",
						entity: defenderEntity,
						actor: attackerEntity,
						amount: result.damage,
					});

					combatOpts?.onDamage?.({
						attacker: attackerEntity,
						defender: defenderEntity,
						amount: result.damage,
					});
					if (result.defenderDied) {
						onAnimEvent?.({
							kind: "death",
							entity: defenderEntity,
							actor: attackerEntity,
						});
						combatOpts?.onDeath?.({
							entity: defenderEntity,
							killer: attackerEntity,
						});
						if (actorId === internal.playerActorId) {
							const xp = (defEv.xp as number | undefined) ?? 0;
							if (xp > 0) {
								onAnimEvent?.({
									kind: "xp-gain",
									entity: attackerEntity,
									amount: xp,
								});
								internal.events.emit("xp-gain", {
									amount: xp,
									x: defenderEntity.x,
									z: defenderEntity.z,
								});
							}
							internal.events.emit("audio", {
								name: "xp-pickup",
								position: [defenderEntity.x, defenderEntity.z],
							});
						}
					}

					const updatedDefender = {
						...state.actors[targetActor.id]!,
						hp: (defEv.hp as number | undefined) ?? 0,
						alive: defenderEntity.alive,
					};
					return {
						...state,
						actors: {
							...state.actors,
							[targetActor.id]: updatedDefender as typeof targetActor,
						},
					};
				} else if (result.outcome === "miss") {
					onAnimEvent?.({
						kind: "miss",
						entity: defenderEntity,
						actor: attackerEntity,
					});
					combatOpts?.onMiss?.({
						attacker: attackerEntity,
						defender: defenderEntity,
					});
				}
			}
			return state;
		}

		// Door bump-to-open: walking into a closed-but-unlocked door opens it in the
		// same action (matches the existing "walk into a chest" style of interaction).
		// A locked door is left alone here — its colliderFlags already carry
		// IS_BLOCKED, so the walkability check below rejects the move as usual.
		// Entities with `opensDoors === false` (e.g. mindless monsters) are blocked
		// by a closed-but-unlocked door without mutating the door's shared state.
		if (internal.dungeonOutputs) {
			const door = findDoorAt(internal, nx, ny);
			if (door && !door.locked && !door.open) {
				const mover = internal.entityById.get(actorId);
				if (mover?.opensDoors === false) return state;
				setDoorOpen(internal, door, true);
			}
		}

		// Walkability check
		if (!internal.colliderFlagsData || !internal.dungeonOutputs) return state;
		if (
			!isWalkableCell(
				getCellFlags(
					nx,
					ny,
					internal.colliderFlagsData,
					internal.dungeonOutputs.width,
					internal.dungeonOutputs.height,
				),
			)
		) {
			return state;
		}

		// Decoration block check
		const blockedByDecoration = internal.decorations.some(
			(d) => d.blocksMove && d.x === nx && d.z === ny,
		);
		if (blockedByDecoration) return state;

		if (actorId === internal.playerActorId) {
			internal.events.emit("audio", { name: "footstep", position: [nx, ny] });
		}

		const movingEntity = internal.entityById.get(actorId);
		if (movingEntity) {
			onAnimEvent?.({
				kind: "move",
				entity: movingEntity,
				from: { x: actor.x, z: actor.y },
				to: { x: nx, z: ny },
			});
		}

		const fallDamageHeight = internal.options.dungeon.fallDamageHeight;
		if (fallDamageHeight && internal.dungeonOutputs && movingEntity) {
			const fromSteps = readFloorHeightSteps(internal.dungeonOutputs, actor.x, actor.y);
			const toSteps = readFloorHeightSteps(internal.dungeonOutputs, nx, ny);
			if (fromSteps != null && toSteps != null) {
				const drop = fromSteps - toSteps;
				if (drop >= fallDamageHeight) {
					internal.events.emit("fall-damage", {
						entity: movingEntity,
						height: drop,
						from: { x: actor.x, z: actor.y },
						to: { x: nx, z: ny },
					});
				}
			}
		}

		return {
			...state,
			actors: { ...state.actors, [actorId]: { ...actor, x: nx, y: ny } },
		};
	};
}

// ---------------------------------------------------------------------------
// FOV + minimap update after each player move
// ---------------------------------------------------------------------------

const FOV_RADIUS = 12;

function updateFovAndMinimap(internal: GameInternal): void {
	//console.trace("updateFovAndMinimap()",JSON.stringify(internal?.entityById?.get("player_1") ?? null),);
	if (!internal.minimapState) {
		console.warn("[minimap] no minimapState");
		return;
	}
	if (!internal.dungeonOutputs) {
		console.warn("[minimap] no dungeonOutputs");
		return;
	}
	if (!internal.colliderFlagsData) {
		console.warn("[minimap] no colliderFlagsData");
		return;
	}

	const { width, height } = internal.dungeonOutputs;
	const flags = internal.colliderFlagsData;
	const player = internal.playerState.entity;
	if (player.x < 0 || player.z < 0) {
		console.warn("[minimap] player out of bounds", player.x, player.z);
		return;
	}

	const fovMask = new Uint8Array(width * height);
	computeFov(player.x, player.z, {
		isOpaque: (x, y) =>
			!isLightPassableCell(getCellFlags(x, y, flags, width, height)),
		visit: (x, y) => {
			if (x >= 0 && y >= 0 && x < width && y < height) {
				fovMask[y * width + x] = 1;
			}
		},
		radius: FOV_RADIUS,
	});

	const visCount = fovMask.reduce((n, v) => n + v, 0);
	//if (visCount < 50)
	//console.trace(`[minimap] FOV at (${player.x},${player.z}) — ${visCount} cells visible (SUSPICIOUS)`,);
	//else
	//console.trace(`[minimap] FOV at (${player.x},${player.z}) — ${visCount} cells visible`,);
	updateExplored(internal.minimapState, fovMask);
}

// ---------------------------------------------------------------------------
// Post-commit sync: bring EntityBase in line with actor state
// ---------------------------------------------------------------------------

function syncAllEntitiesFromTurnState(internal: GameInternal): void {
	if (!internal.turnState) return;
	for (const [id, actor] of Object.entries(internal.turnState.actors)) {
		const entity = internal.entityById.get(id);
		if (entity) syncEntityFromActor(entity, actor);
	}
}

// ---------------------------------------------------------------------------
// Door helpers — shared by the DoorsHandle and the movement bump-to-open path
// ---------------------------------------------------------------------------

/** Write the collider flags implied by a door's current locked/open state. */
function applyDoorColliderFlags(internal: GameInternal, door: DoorRecord): void {
	if (!internal.dungeonOutputs) return;
	const flags = door.locked
		? { walkable: false, blocked: true, lightPassable: false }
		: door.open
			? { walkable: true, blocked: false, lightPassable: true }
			: { walkable: true, blocked: false, lightPassable: false };
	setColliderFlagsCell(internal.dungeonOutputs, door.x, door.z, flags);
}

function findDoorAt(
	internal: GameInternal,
	x: number,
	z: number,
): DoorRecord | undefined {
	for (const door of internal.doors.values()) {
		if (door.x === x && door.z === z) return door;
	}
	return undefined;
}

function setDoorOpen(
	internal: GameInternal,
	door: DoorRecord,
	open: boolean,
): void {
	if (door.locked || door.open === open) return;
	door.open = open;
	applyDoorColliderFlags(internal, door);
	internal.events.emit("door-state", { door, reason: open ? "open" : "close" });
	internal.events.emit("audio", {
		name: open ? "door-open" : "door-close",
		position: [door.x, door.z],
	});
}

// ---------------------------------------------------------------------------
// Dungeon handle factory
// ---------------------------------------------------------------------------

function makeDungeonHandle(internal: GameInternal): DungeonHandle {
	let _roomsCache: Record<number, PublicRoom> | null = null;

	return {
		get width() {
			return internal.dungeonOutputs?.width ?? 0;
		},
		get height() {
			return internal.dungeonOutputs?.height ?? 0;
		},
		get rooms() {
			if (
				!_roomsCache &&
				internal.dungeonOutputs &&
				"rooms" in internal.dungeonOutputs
			) {
				_roomsCache = {};
				for (const [id, info] of (
					internal.dungeonOutputs as RoomedDungeonOutputs
				).rooms) {
					_roomsCache[id] = toPublicRoom(id, info);
				}
			}
			return _roomsCache ?? {};
		},
		get outputs() {
			return internal.dungeonOutputs;
		},

		get objects(): readonly ObjectPlacement[] {
			return internal.objectPlacements;
		},

		moveObject(id, x, z) {
			const obj = internal.objectPlacements.find((o) => o.id === id);
			if (!obj) return false;
			const from = { x: obj.x, z: obj.z };
			obj.x = x;
			obj.z = z;
			internal.events.emit("object-move", { object: obj, from, to: { x, z } });
			return true;
		},

		decorations: {
			get list() {
				return internal.decorations;
			},
			add(decoration: EntityBase) {
				internal.decorations.push(decoration);
			},
			remove(id: string) {
				const idx = internal.decorations.findIndex((d) => d.id === id);
				if (idx !== -1) internal.decorations.splice(idx, 1);
			},
		},

		passages: {
			get list() {
				return internal.passages;
			},
			toggle(id: number) {
				const passage = internal.passages.find((p) => p.id === id);
				if (!passage || !internal.passageMask || !internal.dungeonOutputs)
					return;
				passage.enabled = !passage.enabled;
				if (passage.enabled) {
					enablePassageInMask(
						internal.passageMask,
						internal.dungeonOutputs.width,
						passage,
					);
				} else {
					disablePassageInMask(
						internal.passageMask,
						internal.dungeonOutputs.width,
						passage,
					);
				}
				internal.options.passages?.onToggle?.({
					passage,
					enabled: passage.enabled,
				});
				internal.events.emit("audio", {
					name: "passage-toggle",
					position: [passage.start.x, passage.start.y],
				});
			},
		},

		passageNear(x: number, z: number, radius = 1.5): HiddenPassage | null {
			let best: HiddenPassage | null = null;
			let bestDist = Infinity;
			for (const p of internal.passages) {
				const ds = Math.hypot(p.start.x - x, p.start.y - z);
				const de = Math.hypot(p.end.x - x, p.end.y - z);
				const d = Math.min(ds, de);
				if (d <= radius && d < bestDist) {
					bestDist = d;
					best = p;
				}
			}
			return best;
		},

		doors: {
			get list() {
				return Array.from(internal.doors.values());
			},
			add(spec) {
				const door: DoorRecord = { ...spec, open: spec.open ?? false };
				internal.doors.set(door.id, door);
				applyDoorColliderFlags(internal, door);
				return door;
			},
			remove(id: string) {
				internal.doors.delete(id);
			},
			get(id: string) {
				return internal.doors.get(id);
			},
			at(x: number, z: number) {
				return findDoorAt(internal, x, z);
			},
			open(id: string) {
				const door = internal.doors.get(id);
				if (door) setDoorOpen(internal, door, true);
			},
			close(id: string) {
				const door = internal.doors.get(id);
				if (door) setDoorOpen(internal, door, false);
			},
			lock(id: string) {
				const door = internal.doors.get(id);
				if (!door || door.locked) return;
				door.locked = true;
				door.open = false;
				applyDoorColliderFlags(internal, door);
				internal.events.emit("door-state", { door, reason: "lock" });
				internal.events.emit("audio", { name: "door-lock", position: [door.x, door.z] });
			},
			unlock(id: string) {
				const door = internal.doors.get(id);
				if (!door || !door.locked) return;
				door.locked = false;
				applyDoorColliderFlags(internal, door);
				internal.events.emit("door-state", { door, reason: "unlock" });
				internal.events.emit("audio", { name: "door-unlock", position: [door.x, door.z] });
			},
			toggle(id: string) {
				const door = internal.doors.get(id);
				if (!door) return;
				if (door.locked) {
					internal.events.emit("door-state", { door, reason: "locked-attempt" });
					return;
				}
				setDoorOpen(internal, door, !door.open);
			},
		},

		getCell(x: number, z: number): CellData | null {
			const dungeon = internal.dungeonOutputs;
			if (!dungeon) return null;
			const { width, height } = dungeon;
			if (x < 0 || z < 0 || x >= width || z >= height) return null;

			const idx = z * width + x;
			const tex = dungeon.textures;

			const solidRaw = (tex.solid.image.data as Uint8Array)[idx]!;
			const flagsRaw = (tex.colliderFlags.image.data as Uint8Array)[idx]!;
			const regionRaw = (tex.regionId.image.data as Uint8Array)[idx]!;
			const hazardRaw = (tex.hazards.image.data as Uint8Array)[idx]!;
			const tempRaw = (tex.temperature.image.data as Uint8Array)[idx]!;
			const floorTypeRaw = (tex.floorType.image.data as Uint8Array)[idx]!;
			const wallTypeRaw = (tex.wallType.image.data as Uint8Array)[idx]!;
			const ceilingTypeRaw = (tex.ceilingType.image.data as Uint8Array)[idx]!;

			const floorHeightOffset = readFloorHeightSteps(dungeon, x, z);

			let ceilingHeightOffset: number | null | undefined;
			if (tex.ceilingHeightOffset) {
				const raw = (tex.ceilingHeightOffset.image.data as Uint8Array)[idx]!;
				ceilingHeightOffset = raw === 0 ? null : raw - 128;
			}

			const skyPanelCount = tex.skyPanelCount
				? (tex.skyPanelCount.image.data as Uint8Array)[idx]!
				: undefined;
			const ceilingPanelCount = tex.ceilingPanelCount
				? (tex.ceilingPanelCount.image.data as Uint8Array)[idx]!
				: undefined;

			return {
				solid: solidRaw !== 0,
				walkable: (flagsRaw & IS_WALKABLE) !== 0 && (flagsRaw & IS_BLOCKED) === 0,
				blocked: (flagsRaw & IS_BLOCKED) !== 0,
				lightPassable: (flagsRaw & IS_LIGHT_PASSABLE) !== 0,
				regionId: regionRaw,
				floorHeightOffset,
				ceilingHeightOffset,
				skyPanelCount,
				ceilingPanelCount,
				hazard: hazardRaw,
				temperature: tempRaw,
				floorType: floorTypeRaw,
				wallType: wallTypeRaw,
				ceilingType: ceilingTypeRaw,
				paint: internal.paintMap.get(`${x},${z}`),
			};
		},

		paint(x: number, z: number, layers: SurfacePaintTarget) {
			const existing = internal.paintMap.get(`${x},${z}`) ?? {};
			const merged: SurfacePaintTarget = { ...existing, ...layers };
			internal.paintMap.set(`${x},${z}`, merged);
			writePaintToOverlayTexture(internal, x, z);
			internal.events.emit("cell-paint", { x, z, ...layers });
		},

		unpaint(x: number, z: number) {
			internal.paintMap.delete(`${x},${z}`);
			writePaintToOverlayTexture(internal, x, z);
			internal.events.emit("cell-paint", {
				x,
				z,
				floor: [],
				wall: [],
				ceil: [],
				ceilSkirtBase: [],
				floorSkirtBase: [],
				skyPanels: [],
				ceilingPanels: [],
				floorRotation: 0,
				wallRotation: 0,
				ceilRotation: 0,
				top: [],
				topRotation: 0,
				topHeight: null,
			});
		},

		set(x: number, y: number, spriteName: string, options?: SetCellOptions) {
			const dungeon = internal.dungeonOutputs;
			if (!dungeon) return;

			const layers: SurfacePaintTarget = {};

			if (options?.applyTextureTo?.length) {
				for (const target of options.applyTextureTo) {
					if (target === "floor") layers.floor = [spriteName];
					else if (target === "wall") layers.wall = [spriteName];
					else if (target === "ceiling") layers.ceil = [spriteName];
				}
			} else {
				const isSolid =
					(dungeon.textures.solid.image.data as Uint8Array)[
					y * dungeon.width + x
					] !== 0;
				if (isSolid) {
					layers.wall = [spriteName];
				} else {
					layers.floor = [spriteName];
					layers.ceil = [spriteName];
				}
			}

			if (options?.floorSkirt !== undefined)
				layers.floorSkirtBase = options.floorSkirt;
			if (options?.ceilingSkirt !== undefined)
				layers.ceilSkirtBase = options.ceilingSkirt;

			this.paint(x, y, layers);

			if (options?.skyPanelCount !== undefined)
				setSkyPanelCount(dungeon, x, y, options.skyPanelCount);
			if (options?.ceilingPanelCount !== undefined)
				setCeilingPanelCount(dungeon, x, y, options.ceilingPanelCount);

			// Phil, not sure where you were going with the max/min change, it breaks everything? reverted it for now..
			if (options?.floorHeightOffset !== undefined)
				setFloorHeightOffset(dungeon, x, y, options.floorHeightOffset);	//Math.max(1, Math.min(255, 128 + options.floorHeightOffset)));
			if (options?.ceilingHeightOffset !== undefined)
				setCeilingHeightOffset(dungeon, x, y, options.ceilingHeightOffset); //Math.max(0, Math.min(255, 128 + options.ceilingHeightOffset)));

			if (options?.solid !== undefined) {
				setSolid(dungeon, x, y, options.solid);
				if (!options?.colliderFlags)	// only if we're not seting it some other way
					options.colliderFlags = options.solid
						? { walkable: false, blocked: true, lightPassable: false }
						: { walkable: true, blocked: false, lightPassable: true };
				// the idea is right, but if we're modding the map, we'll get one for every single cell change
				// and the engine will hang under the pressure. the user will need to call doRebuild() when ready instead
				//internal.events.emit("cell-solid-changed", { x, z: y });
			}
			if (options?.colliderFlags !== undefined) {
				setColliderFlagsCell(dungeon, x, y, options.colliderFlags);
			}

			if (!options?.skipSync && internal.options.transport?.sendDungeonSet) {
				const { skipSync: _skip, ...syncOptions } = options ?? {};
				const payload = Object.keys(syncOptions).length
					? { x, y, spriteName, options: syncOptions }
					: { x, y, spriteName };
				internal.options.transport.sendDungeonSet(payload);
			}
		},

		get paintMap(): ReadonlyMap<string, SurfacePaintTarget> {
			return internal.paintMap;
		},
	};
}

// ---------------------------------------------------------------------------
// Overlay texture paint helper
// ---------------------------------------------------------------------------

function writePaintToOverlayTexture(
	internal: GameInternal,
	x: number,
	z: number,
): void {
	const dungeon = internal.dungeonOutputs;
	if (!dungeon) return;
	const { width, height } = dungeon;
	if (x < 0 || z < 0 || x >= width || z >= height) return;

	const tex = dungeon.textures.overlays;
	if (tex) tex.needsUpdate = true;
}

/**
 * Forward a player action to the server, bundling developer-defined entity
 * fields. Used by `turns.commit()` and the realtime tick in multiplayer.
 */
function sendTransportAction(internal: GameInternal, action: TurnAction): void {
	// Collect developer-defined entity fields. Server-managed fields are
	// excluded — the server is authoritative for those and will ignore them
	// anyway, but we skip them here to avoid sending stale values.
	const serverKeys = new Set([
		"id",
		"x",
		"z",
		"alive",
		"hp",
		"maxHp",
		"facing",
	]);
	const entityState: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(internal.playerState.entity)) {
		if (!serverKeys.has(k) && typeof v !== "function") entityState[k] = v;
	}
	internal.options.transport?.send(action, entityState);
}

/**
 * Apply a player action locally (single-player): run the turn loop until the
 * player's next turn, flush animation handlers, then sync entities and FOV.
 */
async function runLocalCommit(
	internal: GameInternal,
	action: TurnAction,
): Promise<void> {
	if (!internal.turnState || !internal.dungeonOutputs) return;

	const flags = internal.colliderFlagsData!;
	const { width, height } = internal.dungeonOutputs;
	const dungOut = internal.dungeonOutputs;

	const onAnimEvent = (e: AnimationQueueEntry) =>
		internal.animationRegistry._enqueue(e);

	const deps: TurnSystemDeps = {
		isWalkable: (x, y) =>
			isWalkableCell(getCellFlags(x, y, flags, width, height)),
		monsterDecide: (state, monsterId) =>
			decideChasePlayer(
				state,
				monsterId,
				dungOut,
				(x, y) => isWalkableCell(getCellFlags(x, y, flags, width, height)),
				(x, y) =>
					!isLightPassableCell(getCellFlags(x, y, flags, width, height)),
			),
		computeCost: (actorId, a) =>
			defaultComputeCost(actorId, a, internal.turnState!.actors),
		applyAction: makeApplyAction(
			internal,
			internal.options.combat,
			onAnimEvent,
		),
		onTimeAdvanced: ({ nextTime, prevTime, state }) => {
			if (nextTime > prevTime) internal.turnCounter += 1;
			const playerActor = state.actors[internal.playerActorId];
			if (playerActor)
				syncEntityFromActor(internal.playerState.entity, playerActor);
			internal.events.emit("turn", { turn: internal.turnCounter });
			internal.options.turns?.onAdvance?.({
				turn: internal.turnCounter,
				dt: nextTime - prevTime,
			});

		},
	};

	internal.turnState = commitPlayerAction(internal.turnState, deps, action);
	await internal.animationRegistry._flush();
	syncAllEntitiesFromTurnState(internal);
	updateFovAndMinimap(internal);
}

// ---------------------------------------------------------------------------
// Realtime tick loop
// ---------------------------------------------------------------------------

const DEFAULT_TICK_MS = 250;
const MIN_TICK_MS = 16;

function clampTickMs(ms: number): number {
	return Number.isFinite(ms) ? Math.max(MIN_TICK_MS, ms) : DEFAULT_TICK_MS;
}

function resolvePending(internal: GameInternal): void {
	const resolvers = internal.pendingResolvers;
	internal.pendingResolvers = [];
	for (const r of resolvers) r();
}

/**
 * Start the realtime tick loop. Uses a self-rescheduling setTimeout so a tick
 * never overlaps the previous one while animation handlers are being awaited;
 * the next tick is scheduled relative to the start of the current one.
 */
function startRealtimeTicks(internal: GameInternal): void {
	if (internal.tickTimer !== null || internal.destroyed) return;

	const schedule = (delay: number) => {
		internal.tickTimer = setTimeout(runTick, Math.max(0, delay));
	};

	const runTick = async () => {
		if (internal.destroyed || internal.turnMode !== "realtime") {
			internal.tickTimer = null;
			return;
		}
		const tickStart = performance.now();
		try {
			await realtimeTick(internal);
		} catch (err) {
			console.error("[atomic-core] realtime tick failed:", err);
		}
		if (internal.destroyed || internal.turnMode !== "realtime") {
			internal.tickTimer = null;
			return;
		}
		schedule(tickStart + internal.tickMs - performance.now());
	};

	schedule(internal.tickMs);
}

function stopRealtimeTicks(internal: GameInternal): void {
	if (internal.tickTimer !== null) clearTimeout(internal.tickTimer);
	internal.tickTimer = null;
}

/**
 * One realtime tick: sample held keybindings (which queue an action via
 * commit()), then execute the queued action — or a wait if none — locally.
 * In multiplayer only a queued action is forwarded; idle waits are not sent.
 */
async function realtimeTick(internal: GameInternal): Promise<void> {
	if (!internal.generationReady || !internal.turnState) return;
	if (!internal.playerState.entity.alive) {
		internal.pendingAction = null;
		resolvePending(internal);
		return;
	}

	for (const h of internal.keybindingsHandles) h.pollHeld();

	const action = internal.pendingAction;
	internal.pendingAction = null;
	const resolvers = internal.pendingResolvers;
	internal.pendingResolvers = [];

	try {
		if (internal.options.transport) {
			if (action) sendTransportAction(internal, action);
		} else {
			await runLocalCommit(internal, action ?? { kind: "wait" });
		}
	} finally {
		for (const r of resolvers) r();
	}
}

// ---------------------------------------------------------------------------
// TurnsHandle factory
// ---------------------------------------------------------------------------

function makeTurnsHandle(
	internal: GameInternal,
	dungeonHandle: DungeonHandle,
): TurnsHandle {
	return {
		get turn() {
			return internal.turnCounter;
		},

		get mode() {
			return internal.turnMode;
		},

		get tickMs() {
			return internal.tickMs;
		},

		async commit(action: TurnAction): Promise<void> {
			if (internal.turnMode === "realtime" && action.kind !== "rotate") {
				internal.pendingAction = action;
				return new Promise<void>((resolve) =>
					internal.pendingResolvers.push(resolve),
				);
			}

			if (internal.options.transport) {
				sendTransportAction(internal, action);
				return;
			}

			await runLocalCommit(internal, action);
		},

		setMode(mode: TurnMode) {
			if (mode === internal.turnMode) return;
			internal.turnMode = mode;
			for (const h of internal.keybindingsHandles)
				h.setRealtime(mode === "realtime");
			if (mode === "realtime") {
				startRealtimeTicks(internal);
			} else {
				stopRealtimeTicks(internal);
				internal.pendingAction = null;
				resolvePending(internal);
			}
		},

		setTickMs(ms: number) {
			internal.tickMs = clampTickMs(ms);
		},

		addActor(entity: EntityBase) {
			if (!internal.turnState) {
				internal.entityById.set(entity.id, entity);
				return;
			}
			const actor = entityToMonsterActor(entity);
			internal.entityById.set(entity.id, entity);
			internal.turnState = {
				...internal.turnState,
				actors: { ...internal.turnState.actors, [entity.id]: actor },
			};
			internal.turnState.scheduler.add(
				entity.id,
				actor.speed > 0 ? Math.floor(100 / actor.speed) : 10,
			);
		},

		removeActor(id: string) {
			internal.entityById.delete(id);
			if (!internal.turnState) return;
			internal.turnState.scheduler.remove(id);
			const { [id]: _removed, ...rest } = internal.turnState.actors;
			internal.turnState = {
				...internal.turnState,
				actors: rest as typeof internal.turnState.actors,
			};
		},
	};
}

// ---------------------------------------------------------------------------
// generate() — build dungeon + init turn system
// ---------------------------------------------------------------------------

async function runGenerate(
	internal: GameInternal,
	dungeonHandle: DungeonHandle,
	turnsHandle: TurnsHandle,
): Promise<void> {
	const dungeonOpts = internal.options.dungeon;

	// 1. Build dungeon
	let dungeonOut: RoomedDungeonOutputs | TiledMapOutputs;
	if ("tiled" in dungeonOpts && dungeonOpts.tiled) {
		const tiledCfg = dungeonOpts.tiled;
		dungeonOut = loadTiledMap(tiledCfg.map, {
			layers: tiledCfg.layers ?? {},
			tilesetMap: tiledCfg.tilesetMap ?? {},
			objectTypes: tiledCfg.objectTypes ?? {},
			...(tiledCfg.objectLayer !== undefined
				? { objectLayer: tiledCfg.objectLayer }
				: {}),
			...(tiledCfg.seed !== undefined ? { seed: tiledCfg.seed } : {}),
		});
	} else if ("cellular" in dungeonOpts && dungeonOpts.cellular) {
		dungeonOut = generateCellularDungeon(dungeonOpts as CellularOptions);
	} else {
		dungeonOut = generateBspDungeon(dungeonOpts as BspDungeonOptions);
	}

	internal.dungeonOutputs = dungeonOut;

	const rawSolid = dungeonOut.textures.solid.image.data as Uint8Array;
	internal.solidData = rawSolid;
	internal.colliderFlagsData = dungeonOut.textures.colliderFlags.image
		.data as Uint8Array;

	// 2. Place player at the spawn room centre (default: startRoomId, overridable via onChooseSpawn)
	const playerOpts = internal.options.player ?? {};
	let playerX = playerOpts.x ?? 1;
	let playerZ = playerOpts.z ?? 1;

	if ("startRoomId" in dungeonOut && dungeonOut.rooms && playerOpts.x == null) {
		const rOut = dungeonOut as RoomedDungeonOutputs;
		let spawnRoomId = rOut.startRoomId;

		const onChooseSpawn = (
			dungeonOpts as { onChooseSpawn?: (ctx: SpawnChooserContext) => number }
		).onChooseSpawn;
		if (onChooseSpawn) {
			const roomList: PublicRoom[] = [];
			for (const [id, info] of rOut.rooms) {
				if (info.type === "room") roomList.push(toPublicRoom(id, info));
			}
			const startRoom = toPublicRoom(
				rOut.startRoomId,
				rOut.rooms.get(rOut.startRoomId)!,
			);
			const endRoom = toPublicRoom(
				rOut.endRoomId,
				rOut.rooms.get(rOut.endRoomId)!,
			);
			spawnRoomId = onChooseSpawn({ rooms: roomList, startRoom, endRoom });
		}

		const spawnRoom = rOut.rooms.get(spawnRoomId);
		if (spawnRoom) {
			playerX = Math.floor(spawnRoom.rect.x + spawnRoom.rect.w / 2);
			playerZ = Math.floor(spawnRoom.rect.y + spawnRoom.rect.h / 2);
		}
	}

	internal.playerState.entity.x = playerX;
	internal.playerState.entity.z = playerZ;

	// 3. Init passages
	if ("startRoomId" in dungeonOut) {
		internal.passageMask = buildPassageMask(
			dungeonOut.width,
			dungeonOut.height,
			internal.passages,
		);
	} else {
		internal.passageMask = new Uint8Array(dungeonOut.width * dungeonOut.height);
	}

	// 4. Build player actor and init turn system
	const playerActor = buildPlayerActor(internal.playerActorId, {
		...playerOpts,
		x: playerX,
		z: playerZ,
	});
	internal.entityById.set(internal.playerActorId, internal.playerState.entity);

	const preActors: MonsterActor[] = [];
	for (const [id, entity] of internal.entityById) {
		if (id === internal.playerActorId) continue;
		if (entity.alive && entity.speed > 0) {
			preActors.push(entityToMonsterActor(entity));
		}
	}

	internal.turnState = createTurnSystemState(playerActor, preActors);

	// 6. Run onPlace callback (roomed dungeons)
	if ("startRoomId" in dungeonOut && dungeonOpts.onPlace) {
		const rOut = dungeonOut as RoomedDungeonOutputs;
		const rngFn = makeRng(
			typeof rOut.seed === "number" ? rOut.seed : 0x12345678,
		);
		const rng = {
			next: rngFn,
			chance: (p: number) => rngFn() < p,
		};

		const roomList: PublicRoom[] = [];
		for (const [id, info] of rOut.rooms) {
			if (info.type === "room") roomList.push(toPublicRoom(id, info));
		}

		const endRoom = toPublicRoom(
			rOut.endRoomId,
			rOut.rooms.get(rOut.endRoomId)!,
		);
		const startRoom = toPublicRoom(
			rOut.startRoomId,
			rOut.rooms.get(rOut.startRoomId)!,
		);

		const place: PlaceAPI = {
			object(x, z, type, meta) {
				dungeonHandle.decorations.add({
					id: `obj_${type}_${x}_${z}`,
					kind: "decoration",
					spriteName: type,
					faction: "none",
					x,
					z,
					speed: 0,
					alive: false,
					blocksMove: false,
					tick: 0,
					type,
					...(meta ?? {}),
				});
			},
			billboard(x, z, type, spriteMap, opts) {
				internal.objectPlacements.push({
					id: `billboard_${type}_${x}_${z}`,
					x,
					z,
					type,
					spriteMap,
					...(opts ?? {}),
				});
			},
			npc(x, z, type, opts) {
				const entity: EntityBase = {
					id: `npc_${type}_${x}_${z}`,
					kind: "npc",
					spriteName: (opts?.spriteName as string | undefined) ?? type,
					faction: (opts?.faction as string | undefined) ?? "npc",
					x,
					z,
					speed: (opts?.speed as number | undefined) ?? 5,
					alive: true,
					blocksMove: true,
					tick: 0,
					type,
					...opts,
				};
				turnsHandle.addActor(entity);
			},
			enemy(x, z, type, opts) {
				const entity: EntityBase = {
					id: `enemy_${type}_${x}_${z}`,
					kind: "enemy",
					spriteName: (opts?.spriteName as string | undefined) ?? type,
					faction: (opts?.faction as string | undefined) ?? "enemy",
					x,
					z,
					speed: (opts?.speed as number | undefined) ?? 7,
					alive: true,
					blocksMove: true,
					tick: 0,
					type,
					...opts,
				};
				turnsHandle.addActor(entity);
			},
			decoration(x, z, type, opts) {
				dungeonHandle.decorations.add({
					id: `deco_${type}_${x}_${z}`,
					kind: "decoration",
					spriteName: (opts?.spriteName as string | undefined) ?? type,
					faction: "none",
					x,
					z,
					speed: 0,
					alive: false,
					blocksMove: (opts?.blocksMove as boolean | undefined) ?? false,
					tick: 0,
					type,
					...opts,
				});
			},
			surface(x, z, layers: SurfacePaintTarget) {
				dungeonHandle.paint(x, z, layers);
			},
		};

		(dungeonOpts as { onPlace?: (ctx: OnPlaceContext) => void }).onPlace!({
			rooms: roomList,
			endRoom,
			startRoom,
			rng,
			place,
		});
	}

	// 7. Run spawner callback per room
	if (internal.spawnerCb && "startRoomId" in dungeonOut) {
		const rOut = dungeonOut as RoomedDungeonOutputs;
		for (const [id, info] of rOut.rooms) {
			if (info.type !== "room") continue;
			const result = internal.spawnerCb({
				dungeon: dungeonHandle,
				roomId: id,
				x: Math.floor(info.rect.x + info.rect.w / 2),
				y: Math.floor(info.rect.y + info.rect.h / 2),
			});
			if (result) {
				const entities = Array.isArray(result) ? result : [result];
				for (const e of entities) turnsHandle.addActor(e);
			}
		}
	}

	// 8. Run decorator callback per floor cell
	if (internal.decoratorCb && internal.solidData) {
		const { width, height } = dungeonOut;
		const solid = internal.solidData;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (solid[y * width + x] !== 0) continue;

				const roomId =
					"startRoomId" in dungeonOut
						? ((dungeonOut.textures.regionId.image.data as Uint8Array)[
							y * width + x
						] ?? 0)
						: 0;

				const result = internal.decoratorCb({
					dungeon: dungeonHandle,
					roomId,
					x,
					y,
				});
				if (result) {
					const decos = Array.isArray(result) ? result : [result];
					for (const d of decos) dungeonHandle.decorations.add(d);
				}
			}
		}
	}

	// 9. Run surface painter callback per floor cell
	if (internal.surfacePainterCb && internal.solidData) {
		const { width, height } = dungeonOut;
		const solid = internal.solidData;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (solid[y * width + x] !== 0) continue;

				const roomId =
					"startRoomId" in dungeonOut
						? ((dungeonOut.textures.regionId.image.data as Uint8Array)[
							y * width + x
						] ?? 0)
						: 0;

				const layers = internal.surfacePainterCb({
					dungeon: dungeonHandle,
					roomId,
					x,
					y,
				});
				if (
					layers &&
					(layers.floor?.length ||
						layers.wall?.length ||
						layers.ceil?.length ||
						layers.ceilSkirtBase?.length ||
						layers.floorSkirtBase?.length ||
						layers.skyPanels?.length ||
						layers.ceilingPanels?.length)
				) {
					dungeonHandle.paint(x, y, layers);
				}
			}
		}
	}

	// 10. Minimap state (roomed dungeons only) — after all middleware has run
	if ("startRoomId" in dungeonOut) {
		internal.minimapState = createMinimapState(
			dungeonOut as RoomedDungeonOutputs,
		);
	}

	// 11. Tick until player's first turn
	if (internal.turnState) {
		const deps: TurnSystemDeps = {
			isWalkable: (x, y) =>
				isWalkableCell(
					getCellFlags(
						x,
						y,
						internal.colliderFlagsData!,
						dungeonOut.width,
						dungeonOut.height,
					),
				),
			monsterDecide: (state, monsterId) =>
				decideChasePlayer(
					state,
					monsterId,
					dungeonOut,
					(x, y) =>
						isWalkableCell(
							getCellFlags(
								x,
								y,
								internal.colliderFlagsData!,
								dungeonOut.width,
								dungeonOut.height,
							),
						),
					(x, y) =>
						!isLightPassableCell(
							getCellFlags(
								x,
								y,
								internal.colliderFlagsData!,
								dungeonOut.width,
								dungeonOut.height,
							),
						),
				),
			computeCost: (actorId, a) =>
				defaultComputeCost(actorId, a, internal.turnState!.actors),
			applyAction: makeApplyAction(internal, internal.options.combat),
		};
		internal.turnState = tickUntilPlayer(internal.turnState, deps);
	}

	// 12. Sync entity positions from turn state + initial FOV + minimap.
	// Must run before "generate" so subscribers and the renderer see correct state.
	syncAllEntitiesFromTurnState(internal);
	//updateFovAndMinimap(internal); NO! see comment below..

	// 13. Let subscribers post-process dungeon data before geometry is built.
	await internal.events.emit("generate");

	// 14. Emit initial turn event (renderer builds geometry on this).
	internal.events.emit("turn", { turn: internal.turnCounter });

	// must do the minimap HERE because the generate event can be used to modify the map data.
	// it's possible the entity sync should be here too, but i haven't tested it so left where it was for now.
	updateFovAndMinimap(internal);

	// For local (no-transport) games, mark ready immediately.
	// Transport games wait for the server's first authoritative state update instead.
	if (!internal.options.transport) {
		internal.generationReady = true;
	}
}

// ---------------------------------------------------------------------------
// Minimap drawing
// ---------------------------------------------------------------------------

export type MinimapOptions = {
	/** Canvas size in pixels. Default: 196. */
	size?: number;
	/** Whether to draw entity positions. Default: true. */
	showEntities?: boolean;
	colors?: {
		/** Floor in current LOS. Default: "#aab" */
		floor?: string;
		/** Floor explored but outside LOS. Default: "#445" */
		floorDim?: string;
		/** Wall adjacent to a visible cell. Default: "#777" */
		wall?: string;
		/** Wall adjacent to explored-only cells. Default: "#333" */
		wallDim?: string;
		player?: string;
		npc?: string;
		enemy?: string;
	};
};

function drawMinimap(
	internal: GameInternal,
	canvas: HTMLCanvasElement,
	opts: MinimapOptions,
): void {
	const minimap = internal.minimapState;
	if (!minimap || !internal.dungeonOutputs) return;

	const ctx = canvas.getContext("2d");
	if (!ctx) return;

	const size = opts.size ?? 196;
	const { width, height } = minimap;
	const cellW = size / width;
	const cellH = size / height;

	const colors = opts.colors ?? {};
	const floorColor = colors.floor ?? "#aab";
	const floorDimColor = colors.floorDim ?? "#445";
	const wallColor = colors.wall ?? "#777";
	const wallDimColor = colors.wallDim ?? "#333";
	const playerColor = colors.player ?? "#0f0";
	const npcColor = colors.npc ?? "#08f";
	const enemyColor = colors.enemy ?? "#f44";

	ctx.clearRect(0, 0, size, size);

	const flags = internal.colliderFlagsData;

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = y * width + x;
			const isVisible = minimap.visible[i] !== 0;
			const isExplored = minimap.explored[i] !== 0;
			if (!isVisible && !isExplored) continue;

			const isFloor = !flags || isWalkableCell(flags[i] ?? 0x02);
			if (isFloor) {
				ctx.fillStyle = isVisible ? floorColor : floorDimColor;
			} else {
				ctx.fillStyle = isVisible ? wallColor : wallDimColor;
			}
			ctx.fillRect(x * cellW, y * cellH, Math.ceil(cellW), Math.ceil(cellH));
		}
	}

	if (opts.showEntities !== false && internal.turnState) {
		for (const actor of Object.values(internal.turnState.actors)) {
			if (!actor.alive) continue;
			const entity = internal.entityById.get(actor.id);
			if (!entity) continue;

			if (actor.id === internal.playerActorId) {
				ctx.fillStyle = playerColor;
			} else if (entity.kind === "npc") {
				ctx.fillStyle = npcColor;
			} else {
				ctx.fillStyle = enemyColor;
			}

			ctx.fillRect(
				actor.x * cellW,
				actor.y * cellH,
				Math.max(2, Math.ceil(cellW)),
				Math.max(2, Math.ceil(cellH)),
			);
		}
	}
}

// ---------------------------------------------------------------------------
// createGame
// ---------------------------------------------------------------------------

/**
 * Create a game handle. Does not generate the dungeon — call `game.generate()`
 * after attaching callbacks.
 */
export function createGame(
	canvas: HTMLElement,
	options: GameOptions,
): GameHandle {
	//console.trace("[minimap] createGame()", Date.now());
	const events = createEventEmitter();

	// Faction registry starts empty — dev defines all stances via game.factions
	const factions = createFactionRegistry();

	// Player entity
	const playerOpts = options.player ?? {};
	const playerActorId = playerOpts.id ?? "player";
	const playerEntity: EntityBase = {
		id: playerActorId,
		kind: "player",
		spriteName: "player",
		faction: "player",
		x: -1,
		z: -1,
		speed: playerOpts.speed ?? 5,
		alive: true,
		blocksMove: true,
		tick: 0,
		hp: playerOpts.hp ?? 30,
		maxHp: playerOpts.maxHp ?? playerOpts.hp ?? 30,
		attack: playerOpts.attack ?? 3,
		defense: playerOpts.defense ?? 1,
	};

	const playerState: PlayerState = {
		entity: playerEntity,
		facing: playerOpts.facing ?? 0,
		inventory: [],
	};

	const missionsHandle = createMissionSystem(events, options.transport);
	const animationRegistry = createAnimationRegistry();

	const internal: GameInternal = {
		options,
		canvas,
		events,
		factions,
		dungeonOutputs: null,
		solidData: null,
		colliderFlagsData: null,
		turnState: null,
		playerActorId,
		playerState,
		playerHandle: createPlayerHandle(playerState),
		entityById: new Map([[playerActorId, playerEntity]]),
		decorations: [],
		objectPlacements: [],
		paintMap: new Map(),
		passages: [],
		passageMask: null,
		doors: new Map(),
		turnCounter: 0,
		minimapState: null,
		spawnerCb: null,
		decoratorCb: null,
		surfacePainterCb: null,
		keybindingsHandles: [],
		missions: missionsHandle,
		animationRegistry,
		destroyed: false,
		generationReady: false,
		turnMode: options.turns?.mode ?? "turnBased",
		tickMs: clampTickMs(options.turns?.tickMs ?? DEFAULT_TICK_MS),
		tickTimer: null,
		pendingAction: null,
		pendingResolvers: [],
	};

	let dungeonHandle: DungeonHandle;
	let turnsHandle: TurnsHandle;
	let generated = false;

	dungeonHandle = makeDungeonHandle(internal);
	turnsHandle = makeTurnsHandle(internal, dungeonHandle);
	if (internal.turnMode === "realtime") startRealtimeTicks(internal);

	events.on("heal", ({ entity, amount }) => {
		if (internal.destroyed) return;
		const fullEntity = internal.entityById.get(entity.id);
		if (fullEntity)
			internal.animationRegistry._enqueue({
				kind: "heal",
				entity: fullEntity,
				amount,
			});
	});

	events.on("turn", ({ turn }) => {
		if (internal.destroyed) return;
		missionsHandle._tick({
			turn,
			player: internal.playerHandle,
			dungeon: dungeonHandle,
			events,
			mission: null as never,
		});
	});

	if (options.transport) {
		options.transport.onDungeonSet?.((payload) => {
			if (internal.destroyed || !internal.dungeonOutputs) return;
			dungeonHandle.set(payload.x, payload.y, payload.spriteName, {
				...(payload.options as SetCellOptions | undefined),
				skipSync: true,
			});
		});

		options.transport.onStateUpdate(async (update) => {
			if (internal.destroyed) return;
			// Skip updates that arrive before the dungeon has been generated locally.
			if (!internal.dungeonOutputs) return;
			// First update after generation = server's authoritative init (player coords etc.).
			const isServerInit = !internal.generationReady;

			if (internal.turnState) {
				const oldActors = internal.turnState.actors;

				for (const [pid, ps] of Object.entries(update.players)) {
					const old = oldActors[pid];
					if (!old) continue;
					const entity = internal.entityById.get(pid);
					if (!entity) continue;
					if (old.x !== ps.x || old.y !== ps.y) {
						internal.animationRegistry._enqueue({
							kind: "move",
							entity,
							from: { x: old.x, z: old.y },
							to: { x: ps.x, z: ps.y },
						});
					}
					if (ps.hp < old.hp) {
						internal.animationRegistry._enqueue({
							kind: "damage",
							entity,
							amount: old.hp - ps.hp,
						});
					}
					if (old.alive && !ps.alive) {
						internal.animationRegistry._enqueue({ kind: "death", entity });
					}
				}

				if (update.monsters) {
					for (const mn of update.monsters) {
						let entity = internal.entityById.get(mn.id);
						if (!entity) {
							entity = {
								id: mn.id,
								kind: "enemy",
								spriteName:
									mn.spriteName ??
									(mn.sprite as string | undefined) ??
									mn.type ??
									mn.id,
								faction: mn.faction,
								x: mn.x,
								z: mn.z,
								speed: mn.speed,
								alive: mn.alive,
								blocksMove: mn.blocksMove,
								tick: mn.tick,
								hp: mn.hp,
								maxHp: mn.maxHp,
								attack: mn.attack,
								defense: mn.defense,
								// backward-compat shims — present only when received from an older host
								...(mn.type !== undefined ? { type: mn.type } : {}),
								...(mn.sprite !== undefined ? { sprite: mn.sprite } : {}),
							};
							if (mn.spriteMap)
								(entity as Record<string, unknown>).spriteMap = mn.spriteMap;
							internal.entityById.set(mn.id, entity);
						}

						const old = oldActors[mn.id];
						if (old) {
							if (old.x !== mn.x || old.y !== mn.z) {
								internal.animationRegistry._enqueue({
									kind: "move",
									entity,
									from: { x: old.x, z: old.y },
									to: { x: mn.x, z: mn.z },
								});
							}
							const oldHp = (old as { hp: number }).hp;
							if (mn.hp < oldHp) {
								internal.animationRegistry._enqueue({
									kind: "damage",
									entity,
									amount: oldHp - mn.hp,
								});
							}
							if (old.alive && !mn.alive) {
								internal.animationRegistry._enqueue({ kind: "death", entity });
							}
						}

						entity.x = mn.x;
						entity.z = mn.z;
						(entity as Record<string, unknown>).hp = mn.hp;
						entity.alive = mn.alive;
					}
				}

				let actors = { ...oldActors };
				for (const [pid, ps] of Object.entries(update.players)) {
					const actor = actors[pid];
					if (actor) {
						actors[pid] = {
							...actor,
							x: ps.x,
							y: ps.y,
							hp: ps.hp,
							alive: ps.alive,
						};
					}
				}
				for (const mn of update.monsters ?? []) {
					const existing = actors[mn.id] as MonsterActor | undefined;
					if (existing) {
						actors[mn.id] = {
							...existing,
							x: mn.x,
							y: mn.z,
							hp: mn.hp,
							alive: mn.alive,
						};
					} else {
						actors[mn.id] = {
							id: mn.id,
							kind: "monster",
							name: mn.type ?? mn.spriteName,
							glyph: (mn.type ?? mn.spriteName)[0] ?? "?",
							x: mn.x,
							y: mn.z,
							speed: mn.speed,
							alive: mn.alive,
							blocksMove: mn.blocksMove,
							hp: mn.hp,
							maxHp: mn.maxHp,
							attack: mn.attack,
							defense: mn.defense,
							xp: 0,
							danger: 1,
							alertState: "idle",
							rpsEffect: "none",
							searchTurnsLeft: 0,
							lastKnownPlayerPos: null,
						} as MonsterActor;
					}
				}
				internal.turnState = {
					...internal.turnState,
					actors,
					awaitingPlayerInput: true,
				};
			}

			await internal.animationRegistry._flush();

			const myState = update.players[internal.playerActorId];
			if (myState) {
				// Spread all fields from the server snapshot onto the entity so
				// developer-defined attributes (mp, stamina, spriteName, etc.) are
				// always in sync without any manual unwrapping.
				const { x, y, hp, maxHp, alive, facing, ...extra } = myState;
				internal.playerState.entity.x = x;
				internal.playerState.entity.z = y;
				(internal.playerState.entity as Record<string, unknown>).hp = hp;
				(internal.playerState.entity as Record<string, unknown>).maxHp = maxHp;
				internal.playerState.entity.alive = alive;
				if (facing !== undefined) internal.playerState.facing = facing;
				Object.assign(internal.playerState.entity, extra);
			}

			syncAllEntitiesFromTurnState(internal);
			internal.turnCounter = update.turn;
			if (isServerInit) internal.generationReady = true;
			internal.events.emit("turn", { turn: update.turn });
			internal.events.emit(
				"network-state" as Parameters<typeof internal.events.emit>[0],
				update as never,
			);
			updateFovAndMinimap(internal);
		});

		options.transport.onMissionComplete?.((msg) => {
			if (internal.destroyed) return;
			internal.events.emit("mission-peer-complete", {
				missionId: msg.missionId,
				name: msg.name,
				playerId: msg.playerId,
			});
		});
	}

	const game: GameHandle = {
		get player() {
			return internal.playerHandle;
		},
		get turns() {
			return turnsHandle;
		},
		get dungeon() {
			return dungeonHandle;
		},
		get events() {
			return events;
		},
		get factions() {
			return internal.factions;
		},
		get missions() {
			return internal.missions;
		},
		get animations() {
			return internal.animationRegistry;
		},

		async generate() {
			if (generated) return;
			generated = true;
			return runGenerate(internal, dungeonHandle, turnsHandle);
		},

		async regenerate() {
			internal.entityById.clear();
			internal.entityById.set(
				internal.playerActorId,
				internal.playerState.entity,
			);
			internal.decorations.length = 0;
			internal.objectPlacements.length = 0;
			internal.paintMap.clear();
			internal.doors.clear();
			internal.turnCounter = 0;
			const playerOpts = internal.options.player ?? {};
			const maxHp = playerOpts.maxHp ?? playerOpts.hp ?? 30;
			(internal.playerState.entity as Record<string, unknown>).hp = maxHp;
			internal.playerState.entity.alive = true;
			internal.playerState.facing = 0;
			generated = false;
			generated = true;
			internal.generationReady = false;
			return runGenerate(internal, dungeonHandle, turnsHandle);
		},

		destroy() {
			if (internal.destroyed) return;
			internal.destroyed = true;
			stopRealtimeTicks(internal);
			for (const h of internal.keybindingsHandles) h.destroy();
			internal.keybindingsHandles.length = 0;
		},
	};

	Object.defineProperty(game, "_internal", {
		value: internal,
		enumerable: false,
	});

	return game;
}

// ---------------------------------------------------------------------------
// Attach functions
// ---------------------------------------------------------------------------

/**
 * Wire up a 2D canvas minimap that redraws on every `turn` event.
 */
export function attachMinimap(
	game: GameHandle,
	canvas: HTMLCanvasElement,
	opts: MinimapOptions = {},
): void {
	const _internal: GameInternal | undefined = (game as Record<string, unknown>)
		._internal as GameInternal | undefined;
	if (!_internal) return;

	function redraw() {
		drawMinimap(_internal!, canvas, opts);
	}

	game.events.on("turn", redraw);
	redraw();
}

/**
 * Register a spawn callback. Called per room during `generate()`.
 */
export function attachSpawner(
	game: GameHandle,
	opts: { onSpawn: SpawnCallback },
): void {
	const _internal = (game as Record<string, unknown>)._internal as
		| GameInternal
		| undefined;
	if (_internal) _internal.spawnerCb = opts.onSpawn;
}

/**
 * Register a decorator callback. Called per floor tile during `generate()`.
 */
export function attachDecorator(
	game: GameHandle,
	opts: { onDecorate: DecoratorCallback },
): void {
	const _internal = (game as Record<string, unknown>)._internal as
		| GameInternal
		| undefined;
	if (_internal) _internal.decoratorCb = opts.onDecorate;
}

/**
 * Register a surface painter callback. Called per floor tile during `generate()`.
 */
export function attachSurfacePainter(
	game: GameHandle,
	opts: { onPaint: SurfacePainterCallback },
): void {
	const _internal = (game as Record<string, unknown>)._internal as
		| GameInternal
		| undefined;
	if (_internal) _internal.surfacePainterCb = opts.onPaint;
}

/**
 * Install keyboard bindings. Wraps `createKeybindings` and registers the
 * handle with the game so it is cleaned up on `destroy()`.
 */
export function attachKeybindings(
	game: GameHandle,
	opts: KeybindingsOptions,
): void {
	const handle = createKeybindings(opts);
	const _internal = (game as Record<string, unknown>)._internal as
		| GameInternal
		| undefined;
	if (_internal) {
		handle.setRealtime(_internal.turnMode === "realtime");
		_internal.keybindingsHandles.push(handle);
	}
}
