// src/lib/fluid/fluid.ts
//
// Generic 2D fluid pooling for a top-down dungeon floor plan.
//
// Ported from a side-on cellular automaton (mass-conserving, Noita-style
// continuous liquids) where "down" was a literal grid direction. This grid
// has no such axis — the floor plan is already horizontal, and verticality
// is a per-cell scalar (`floorElevation`, e.g. from `floorHeightOffset`).
// The port generalizes the original left/right/up flow rules into a single
// 4-neighbor rule driven by `surfaceHeight = floorElevation + mass`, which
// is what makes the same "flat pools regardless of floor shape" guarantee
// hold on stepped/sloped floors instead of only flat ones.
//
// Two passes remain, run on independent fixed-tick schedules exactly like
// the source (see FAST_TICK_HZ / LEVEL_TICK_HZ below for why they're kept
// separate). Which pass handles a given neighbor is gated on the
// *structural* floor-elevation difference alone, not the combined
// surfaceHeight — gating on surfaceHeight would also fire between two
// same-elevation cells whenever one is full and the other empty (remaining
// mass alone can reach the threshold), incorrectly fast-falling sideways
// across flat ground instead of leaving lateral spreading to the damped pass:
//  - Fast pass: neighbors whose *floor* is at least one step below the
//    current cell's get a full-strength transfer, capped at one cell's mass
//    per tick — this is what makes fluid rush into a deep depression instead
//    of trickling in.
//  - Damped pass: every other neighbor moves a quarter of the surfaceHeight
//    difference per tick (a hard stability ceiling, not an arbitrary
//    slowness — see MAX_SPEED's comment) so pools settle to one flat
//    surface, including across the steps a deep pit is carved from.
//
// Deliberately dropped from the source: fluid-vs-fluid chemistry, status
// effects, and the vertical density-stacking swap. The stacking swap fixed
// a side-on-specific bug (denser fluid rendered on top of lighter fluid in
// the same column); there is no such column here — each cell holds exactly
// one fluid type, so two different fluids meeting at a cell boundary simply
// don't merge, which needs no special-casing. `FluidDef.density` is still
// exposed for consumer-side use (sound/visual cues, future extensions).
//
// One addition beyond the source: evaporation (see `evaporate` below), on by
// default and switchable per field (`FluidField.evaporate`). Fluid types can
// also be marked static (`FluidField.staticType`) so they never flow.
// Fluid spread thin across open flat ground, or the trailing residue of a
// shrinking puddle, never accumulates enough mass to matter and would
// otherwise sit there forever — real pools are naturally exempt since their
// low point holds mass near MAX_MASS by construction of the two passes above.

import type { DungeonOutputs } from "../dungeon/bsp";
import { isBlockedCell } from "../dungeon/colliderFlags";

// ─── Types ───────────────────────────────────────────────────────────────

export interface FluidField {
  width: number;
  height: number;
  /** Fluid type id per cell, row-major. 0 = empty/no fluid. */
  cellType: Uint8Array;
  /**
   * Continuous fluid quantity per cell: 0 = dry, otherwise the real depth of
   * fluid above this cell's own floor, in the same mass-equivalent units as
   * `floorElevation`. Unbounded above `MAX_MASS` — a deep pit's lowest cell
   * legitimately holds much more than one "full cell's worth" once its
   * connected pool has enough total volume to reach the rim (see
   * `stepFast`'s drop-aware target).
   */
  mass: Float32Array;
  /** World-scale elevation of each cell's floor, in mass-equivalent units (see DEFAULT_STEP_HEIGHT). */
  floorElevation: Float32Array;
  /** 1 where no fluid may ever exist (walls, doors, pit holes). */
  isSolid: Uint8Array;
  /** Bumped whenever cellType/mass changes; drives renderer repaint. */
  version: number;
  /** Seconds of unspent time toward the next damped leveling tick. */
  accumulator: number;
  /** Seconds of unspent time toward the next fast steep-drop tick. */
  fastAccumulator: number;
  /**
   * Engine-owned bookkeeping, not part of the public simulation API — do not
   * read or mutate. Row-major indices of non-solid cells, computed once at
   * construction so the fast/damped passes (run up to 300x/sec) can skip
   * solid cells without re-checking `isSolid` for every cell on every tick.
   * Stays valid only as long as `isSolid` itself is never mutated after
   * creation (true of every constructor below; there is no public API for
   * changing which cells are solid on a live field).
   */
  openCells: Int32Array;
  /**
   * Engine-owned bookkeeping, not part of the public simulation API — do not
   * read or mutate. Reused double-buffer for the fast/damped passes, so they
   * don't allocate a fresh `Float32Array` on every one of up to 300 ticks/sec.
   */
  scratch: Float32Array;
  /**
   * Whether thin fluid (under 0.15 mass) slowly evaporates in `stepFluid`.
   * Public and safe to read, copy onto a rebuilt field, or toggle live.
   * Set from `CreateFluidFieldOptions.evaporate` (default `true`).
   */
  evaporate: boolean;
  /**
   * Per fluid type id (index 0-15): 1 = static. A static type's cells never
   * give mass in the fast or damped pass, so it stays exactly where it was
   * placed (e.g. sand, mud). Other types still can't flow into its cells,
   * because types never mix. Public and safe to read, copy onto a rebuilt
   * field, or edit live. Set from `CreateFluidFieldOptions.staticTypes`.
   */
  staticType: Uint8Array;
}

/**
 * One depth band of a fluid type's surface texture: an atlas frame shown
 * wherever that cell's water depth is at least `minDepth`. See
 * `FluidDef.bands`.
 */
export interface FluidBand {
  /** `PackedAtlas` sprite name (rotation 0 only; rotated sprites are sampled unrotated). */
  tile: string;
  /**
   * Minimum water depth at which this band starts, in floor steps (the same
   * mass units as `FluidField.mass`). The first band always starts at 0.
   */
  minDepth: number;
}

/** Most depth bands a fluid type can use on the surface (extra bands are dropped with a warning). */
export const MAX_FLUID_BANDS = 4;

export interface FluidDef {
  /** Display name, e.g. for a HUD/tooltip. */
  name: string;
  color: [number, number, number];
  /** Relative density; not consumed by the simulation itself, exposed for consumer use. */
  density: number;
  /** Strength of the fake surface-ripple shading (see rendering/fluidMask.ts). 0 = off. Default 0. */
  refractionIndex?: number;
  /** Per-type alpha multiplier, 0-1. Default matches FluidSurfaceOptions.opacity (0.85). */
  opacity?: number;
  /** Additive glow tint, e.g. for radiation/magic. Default [0, 0, 0] (no glow). */
  glowColor?: [number, number, number];
  /** Additive glow strength. Default 0. */
  glowIntensity?: number;
  /**
   * Depth-banded surface textures (see `createFluidSurface`). Up to
   * `MAX_FLUID_BANDS`; sorted by `minDepth`, the first forced to 0, repeated
   * `minDepth`s dropped. Each cell of the surface shows exactly one band,
   * the last whose `minDepth` <= that cell's depth (hard switch at cell
   * edges, no blending), tinted by `color`. When set, the fixed
   * `refractionIndex` ripple is skipped for this type. Omit for the plain
   * colour + ripple look.
   */
  bands?: FluidBand[];
}

// ─── Tuning constants ───────────────────────────────────────────────────

/** One full cell's worth of fluid. Everything else scales off this. */
export const MAX_MASS = 1.0;
/** Below this, a cell counts as dry and its type resets to 0. */
const MIN_MASS = 0.0001;
/** Transfers smaller than this are dropped rather than applied, so near-equal cells stop nudging forever. */
const MIN_FLOW = 0.01;
/**
 * Upper bound on how much mass can cross a cell boundary in one damped-pass
 * tick. The damped pass moves a quarter of the imbalance per tick, and that
 * factor is a hard stability ceiling: for a single pair exchanging mass each
 * tick, the remaining difference scales by (1 - 2*fraction) per tick, so any
 * fraction above 1/2 flips the difference's sign and grows it every tick
 * instead of shrinking it. Raising this cap (or the 1/4 factor in
 * stepLevelFlow) reintroduces that oscillation. To make leveling faster,
 * raise LEVEL_TICK_HZ instead — running the same damped math more often per
 * real second has no such ceiling.
 */
const MAX_SPEED = 0.25;
/** Fast pass's own transfer cap — a full cell can move in one fast tick. */
const FAST_TRANSFER = MAX_MASS;
/**
 * How much mass-equivalent elevation counts as a "step" for
 * `floorElevation`, i.e. how much fluid a one-step-deep cell holds before
 * its surface reaches the same height as a neighboring cell one step up.
 * `fluidFieldFromDungeon` scales `floorHeightOffset` steps by this.
 */
export const DEFAULT_STEP_HEIGHT = 1.0;
/**
 * Minimum surfaceHeight imbalance between two neighbors before the fast
 * pass (rather than the damped pass) handles the flow between them.
 */
const STEEP_DROP_THRESHOLD = DEFAULT_STEP_HEIGHT;

/** Fast pass rate — independent of, and much slower than, the damped pass. */
const FAST_TICK_HZ = 15;
const FAST_TICK_DT = 1 / FAST_TICK_HZ;
/** Damped leveling rate — the only safe knob for making leveling faster (see MAX_SPEED). */
const LEVEL_TICK_HZ = 300;
const LEVEL_TICK_DT = 1 / LEVEL_TICK_HZ;

/** How much mass a cell needs before a renderer should draw it as fluid at all. */
export const FLUID_VISIBLE_THRESHOLD = 0.01;

/** Default number of drawn water levels per floor step (Dwarf Fortress's 1-7). */
export const DEFAULT_FLUID_LEVELS_PER_STEP = 7;

/**
 * A cell's drawn water level: whole levels, `levelsPerStep` per floor step
 * (one unit of mass). 0 when the cell is dry (at or below
 * `FLUID_VISIBLE_THRESHOLD`), otherwise `max(1, round(mass * levelsPerStep))`,
 * so any visible fluid is at least level 1. A cell holding one full step
 * (`MAX_MASS`) is level `levelsPerStep`; deeper water (pits) counts on past it.
 * The voxel surface (`createVoxelFluidSurface`) draws with this same rounding,
 * so gameplay that goes by it matches what is on screen.
 */
export function fluidLevel(mass: number, levelsPerStep: number = DEFAULT_FLUID_LEVELS_PER_STEP): number {
  if (!(mass > FLUID_VISIBLE_THRESHOLD)) return 0;
  return Math.max(1, Math.round(mass * levelsPerStep));
}

/**
 * Only cells strictly below this mass evaporate — this is what distinguishes
 * "spread too thin to collect" from an actual pool: a pool's low point holds
 * mass approaching MAX_MASS by construction of the fast/damped passes above
 * (they keep pushing mass toward the lowest reachable point until it's full
 * there), so real pools sit well above this threshold and are naturally
 * exempt. Only thin residue left spread across flat ground, or the trailing
 * edge of a shrinking puddle, ever drops this low. No separate slope/pooling
 * detection needed.
 */
const EVAPORATE_THRESHOLD = 0.15;
/** How fast sub-threshold mass drains away, in mass/sec. */
const EVAPORATE_RATE = 0.03;

/**
 * Target mass for the lower (`j`) cell of a steep-drop pair, given their
 * combined mass and the structural floor `drop` between them (always
 * >= STEEP_DROP_THRESHOLD — `stepFast` only calls this once that's already
 * confirmed). At equilibrium both cells share one surfaceHeight
 * (`floorElevation + mass`), and since `j`'s floor sits `drop` lower, it
 * needs exactly `drop` more mass than `i` to get there — hence splitting
 * the total as `(total + drop) / 2`. If the combined mass can't even cover
 * that gap, `i` drains completely and `j` just holds it all (physically: a
 * small amount of water pools at the bottom of a pit without yet reaching
 * back up to the rim it drained from).
 *
 * This has to scale with the actual `drop`, unlike the side-on original
 * this was ported from, where "lower neighbor" always meant exactly one
 * grid cell down and a fixed near-MAX_MASS resting cap made sense. Here a
 * pit can be arbitrarily deep, and pairs that gate into the fast pass once
 * (drop >= STEEP_DROP_THRESHOLD) stay there permanently — capping the
 * target at a constant near MAX_MASS regardless of `drop` would leave a
 * multi-step pit's deepest cell stuck there forever, never actually
 * reaching a shallower connected neighbor's true water level.
 */
function fastPassTarget(totalMass: number, drop: number): number {
  if (totalMass <= drop) return totalMass;
  return (totalMass + drop) / 2;
}

// ─── Construction ────────────────────────────────────────────────────────

export interface CreateFluidFieldOptions {
  isSolid?: Uint8Array;
  floorElevation?: Float32Array;
  /** Whether thin fluid evaporates (see `FluidField.evaporate`). Default `true`. */
  evaporate?: boolean;
  /** Fluid type ids (1-15) that never flow (see `FluidField.staticType`). Others are ignored. */
  staticTypes?: number[];
}

export function createFluidField(width: number, height: number, opts: CreateFluidFieldOptions = {}): FluidField {
  const size = width * height;
  const isSolid = opts.isSolid ?? new Uint8Array(size);
  const staticType = new Uint8Array(16);
  for (const id of opts.staticTypes ?? []) {
    if (Number.isInteger(id) && id >= 1 && id <= 15) staticType[id] = 1;
  }
  return {
    width,
    height,
    cellType: new Uint8Array(size),
    mass: new Float32Array(size),
    floorElevation: opts.floorElevation ?? new Float32Array(size),
    isSolid,
    version: 0,
    accumulator: 0,
    fastAccumulator: 0,
    openCells: computeOpenCells(isSolid),
    scratch: new Float32Array(size),
    evaporate: opts.evaporate ?? true,
    staticType,
  };
}

/** Row-major indices of every non-solid cell — see `FluidField.openCells`. */
function computeOpenCells(isSolid: Uint8Array): Int32Array {
  let count = 0;
  for (let i = 0; i < isSolid.length; i++) if (!isSolid[i]) count++;
  const openCells = new Int32Array(count);
  let k = 0;
  for (let i = 0; i < isSolid.length; i++) if (!isSolid[i]) openCells[k++] = i;
  return openCells;
}

/**
 * Builds a FluidField from a generated dungeon's raw per-cell textures —
 * `solid`/`colliderFlags` for blocking, `floorHeightOffset` (when present)
 * for elevation. A cell with no floor tile (raw offset byte 0, the "pit"
 * sentinel — see bsp.ts/cellular.ts) has nowhere to hold fluid and is
 * treated as solid for fluid purposes.
 *
 * `floorElevation` is populated in the same abstract mass-equivalent units
 * as `mass` (DEFAULT_STEP_HEIGHT per floor-height step) — deliberately
 * decoupled from any renderer's `tileSize`/`offsetFactor`, so the tuned CA
 * constants above stay valid regardless of world-space scale. Convert to
 * world Y only at render time — see `rendering/fluidMask.ts`.
 *
 * `opts.evaporate` and `opts.staticTypes` are passed through to
 * `createFluidField`.
 */
export function fluidFieldFromDungeon(
  outputs: DungeonOutputs,
  opts: Pick<CreateFluidFieldOptions, "evaporate" | "staticTypes"> = {},
): FluidField {
  const { width, height } = outputs;
  const size = width * height;

  const solidData = outputs.textures.solid.image.data as Uint8Array;
  const flagsData = outputs.textures.colliderFlags.image.data as Uint8Array;
  const offsetData = outputs.textures.floorHeightOffset?.image.data as Uint8Array | undefined;

  const isSolid = new Uint8Array(size);
  const floorElevation = new Float32Array(size);

  for (let i = 0; i < size; i++) {
    let blocked = solidData[i] !== 0 || isBlockedCell(flagsData[i]!);
    let elevation = 0;
    if (offsetData) {
      const raw = offsetData[i]!;
      if (raw === 0) blocked = true; // pit sentinel: no floor tile to hold fluid
      else elevation = (raw - 128) * DEFAULT_STEP_HEIGHT;
    }
    isSolid[i] = blocked ? 1 : 0;
    floorElevation[i] = elevation;
  }

  return createFluidField(width, height, { ...opts, isSolid, floorElevation });
}

// ─── Neighbor helpers ────────────────────────────────────────────────────

/** Grid-relative (dx, dz) offsets for the 4-neighborhood, in a fixed priority order. */
const NEIGHBOR_DX = [0, 0, -1, 1];
const NEIGHBOR_DZ = [-1, 1, 0, 0];

// ─── Fast pass (steep drop) ──────────────────────────────────────────────

function stepFast(f: FluidField): boolean {
  const { width, height, cellType, mass, floorElevation, isSolid, openCells, scratch, staticType } = f;
  scratch.set(mass);
  let changed = false;

  for (let k = 0; k < openCells.length; k++) {
    const i = openCells[k]!;
    const startMass = mass[i]!;
    if (startMass <= MIN_MASS) continue;
    const x = i % width;
    const z = (i - x) / width;
    const myType = cellType[i]!;
    // Static types (sand, mud) never give mass. They also never take any:
    // a flowing type only enters a cell that is dry or already its own type,
    // so an occupied static cell blocks it like any foreign fluid would.
    if (staticType[myType]) continue;
    let remaining = startMass;

    for (let n = 0; n < 4; n++) {
      if (remaining <= MIN_MASS) break;
      const nx = x + NEIGHBOR_DX[n]!;
      const nz = z + NEIGHBOR_DZ[n]!;
      if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
      const j = nz * width + nx;
      if (isSolid[j]) continue;
      const jMass = mass[j]!;
      if (!(cellType[j] === myType || jMass <= MIN_MASS)) continue;

      // Gate on the *structural* elevation difference alone, not the
      // combined surfaceHeight (elevation + mass) — otherwise a full cell
      // next to an empty same-elevation neighbor also reads as "steep"
      // (remaining alone can reach the threshold), incorrectly fast-falling
      // sideways across flat ground instead of leaving lateral spreading to
      // the damped pass below.
      const drop = floorElevation[i]! - floorElevation[j]!;
      if (drop < STEEP_DROP_THRESHOLD) continue;

      const target = fastPassTarget(remaining + jMass, drop);
      const flow = Math.min(Math.max(0, target - jMass), remaining, FAST_TRANSFER);
      if (flow > MIN_FLOW) {
        scratch[i]! -= flow;
        scratch[j]! += flow;
        if (jMass <= MIN_MASS) cellType[j] = myType;
        remaining -= flow;
        changed = true;
      }
    }
  }

  finalize(f, scratch);
  return changed;
}

// ─── Damped pass (leveling) ──────────────────────────────────────────────

function stepLevel(f: FluidField): boolean {
  const { width, height, cellType, mass, floorElevation, isSolid, openCells, scratch, staticType } = f;
  scratch.set(mass);
  let changed = false;

  for (let k = 0; k < openCells.length; k++) {
    const i = openCells[k]!;
    const startMass = mass[i]!;
    if (startMass <= MIN_MASS) continue;
    const x = i % width;
    const z = (i - x) / width;
    const myType = cellType[i]!;
    // Static types (sand, mud) never give mass. They also never take any:
    // a flowing type only enters a cell that is dry or already its own type,
    // so an occupied static cell blocks it like any foreign fluid would.
    if (staticType[myType]) continue;
    let remaining = startMass;

    for (let n = 0; n < 4; n++) {
      if (remaining <= MIN_MASS) break;
      const nx = x + NEIGHBOR_DX[n]!;
      const nz = z + NEIGHBOR_DZ[n]!;
      if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
      const j = nz * width + nx;
      if (isSolid[j]) continue;
      const jMass = mass[j]!;
      if (!(cellType[j] === myType || jMass <= MIN_MASS)) continue;

      // Steep structural drops are the fast pass's job — see stepFast's
      // comment on why this must gate on elevation alone, not surfaceHeight.
      if (floorElevation[i]! - floorElevation[j]! >= STEEP_DROP_THRESHOLD) continue;

      const delta = floorElevation[i]! + remaining - (floorElevation[j]! + jMass);
      const flow = Math.min(Math.max(0, delta / 4), remaining, MAX_SPEED);
      if (flow > MIN_FLOW) {
        scratch[i]! -= flow;
        scratch[j]! += flow;
        if (jMass <= MIN_MASS) cellType[j] = myType;
        remaining -= flow;
        changed = true;
      }
    }
  }

  finalize(f, scratch);
  return changed;
}

/**
 * Clamps sub-MIN_MASS results to a clean dry 0 and commits `newMass` into
 * `f.mass`, writing each open cell directly rather than clamping into
 * `newMass` and then bulk-copying it over `f.mass` — same result, one fewer
 * full-array pass per tick (this runs up to 300x/sec via stepLevel alone).
 */
function finalize(f: FluidField, newMass: Float32Array): void {
  const { openCells, cellType, mass } = f;
  for (let k = 0; k < openCells.length; k++) {
    const i = openCells[k]!;
    const v = newMass[i]!;
    if (v < MIN_MASS) {
      mass[i] = 0;
      cellType[i] = 0;
    } else {
      mass[i] = v;
    }
  }
}

// ─── Evaporation ─────────────────────────────────────────────────────────

/**
 * Drains mass from thin, unpooled cells at a slow real-time rate — run once
 * per `stepFluid` call using the real `dt`, like the source's `reactFluid`,
 * not inside the fixed-tick fast/damped loops (evaporation doesn't need
 * their precision, and doing it there would scale the rate with tick
 * frequency instead of wall-clock time).
 */
function evaporate(f: FluidField, dt: number): boolean {
  const { mass, cellType, openCells } = f;
  let changed = false;

  for (let k = 0; k < openCells.length; k++) {
    const i = openCells[k]!;
    const m = mass[i]!;
    if (m <= 0 || m >= EVAPORATE_THRESHOLD) continue;

    const next = m - EVAPORATE_RATE * dt;
    if (next < MIN_MASS) {
      mass[i] = 0;
      cellType[i] = 0;
    } else {
      mass[i] = next;
    }
    changed = true;
  }

  return changed;
}

// ─── Step ────────────────────────────────────────────────────────────────

export function stepFluid(field: FluidField, dt: number): void {
  field.fastAccumulator += dt;
  field.accumulator += dt;
  let changed = false;

  while (field.fastAccumulator >= FAST_TICK_DT) {
    changed = stepFast(field) || changed;
    field.fastAccumulator -= FAST_TICK_DT;
  }
  while (field.accumulator >= LEVEL_TICK_DT) {
    changed = stepLevel(field) || changed;
    field.accumulator -= LEVEL_TICK_DT;
  }
  if (field.evaporate) changed = evaporate(field, dt) || changed;

  if (changed) field.version++;
}

// ─── Query ───────────────────────────────────────────────────────────────

export function fluidCellAt(f: FluidField, x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  if (xi < 0 || xi >= f.width || zi < 0 || zi >= f.height) return 0;
  const i = zi * f.width + xi;
  return f.mass[i]! > MIN_MASS ? f.cellType[i]! : 0;
}

export function fluidDepthAt(f: FluidField, x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  if (xi < 0 || xi >= f.width || zi < 0 || zi >= f.height) return 0;
  return f.mass[zi * f.width + xi]!;
}

// ─── Mutation ────────────────────────────────────────────────────────────

/**
 * Fills non-solid cells within radius r to `amount` mass of `cellType`,
 * overwriting whatever fluid (if any) was already there.
 */
export function placeFluidCircle(
  f: FluidField,
  cx: number,
  cz: number,
  r: number,
  cellType: number,
  amount = MAX_MASS,
): void {
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(f.width - 1, Math.ceil(cx + r));
  const z0 = Math.max(0, Math.floor(cz - r));
  const z1 = Math.min(f.height - 1, Math.ceil(cz + r));
  const r2 = r * r;
  let changed = false;

  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dz = z + 0.5 - cz;
      if (dx * dx + dz * dz > r2) continue;
      const i = z * f.width + x;
      if (f.isSolid[i]) continue;
      f.cellType[i] = cellType;
      f.mass[i] = amount;
      changed = true;
    }
  }

  if (changed) f.version++;
}
