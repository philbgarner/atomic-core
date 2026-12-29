// src/lib/index.ts
//
// Public surface of atomic-core. Re-exports the full AtomicCore API.

export {
  createGame,
  attachMinimap,
  attachSpawner,
  attachDecorator,
  attachSurfacePainter,
  attachKeybindings,
} from './api/createGame'
export type { SurfacePaintTarget, PlaceAPI, SetCellOptions, ApplyTarget, ColliderFlags, DungeonHandle, CellData, DoorsHandle, TurnMode, TurnsHandle, TurnsOptions } from './api/createGame'

export { createEntity }                              from './entities/factory'
export type { EntityCoreOpts }                       from './entities/factory'
export { createItem }                                from './entities/inventory'
export { loadTiledMap }                              from './dungeon/tiled'

export { createDungeonRenderer } from './rendering/dungeonRenderer'

// Texture loader / sprite packer
export { loadTextureAtlas, loadMultiAtlas, resolveSprite, toFaceRotation, packedAtlasResolver, spriteToUvRect } from './rendering/textureLoader'
export type { AtlasFrameRect, AtlasFrame, TextureAtlasJson, AtlasSource, PackedSprite, PackedAtlas, LoadingOptions, UvRect } from './rendering/textureLoader'

// Themes
export { THEMES, THEME_KEYS, resolveTheme, registerTheme, getTheme } from './dungeon/themes'
export type { ThemeDef, ThemeSelector }                               from './dungeon/themes'
export type { DungeonRendererOptions, DungeonRenderer, CellInfo, FaceTileSpec, DirectionFaceMap, LayerTarget, LayerFaceResult, LayerSpec, LayerHandle, SpriteMap, SkyboxFaces, SkyboxOptions, CameraMode, CameraOffset, CameraTarget, TopVisibility } from './rendering/dungeonRenderer'
export { capCells, capSides, ceilingTopY } from './rendering/cellCaps'
export type { CapCell, CapCells, CapSide, CapSideDir } from './rendering/cellCaps'
export { packFaceTint, computeFaceCorners } from './rendering/atlasGeometry'
export { buildMipLevel } from './rendering/mipLevels'
export type { MipRect } from './rendering/mipLevels'
export { computeCellLighting, sampleCellLighting } from './rendering/cellLighting'
export type { CellLight, CellLightKind } from './rendering/cellLighting'
export { loadSkybox } from './rendering/skybox'
export type { SpriteLayer, AngleOverride, AngleKey } from './rendering/billboardSprites'
export { registerBillboardEffect, hasBillboardEffect, BILLBOARD_EFFECT_MAX_MARGIN } from './rendering/billboardEffects'
export type { BillboardEffectDef, BillboardEffectParamKind } from './rendering/billboardEffects'

// Palette-band (distance-banded texture lookup) lighting
export { resolvePaletteBands, bandsFromFog, buildVariantTable, variantFor, computeLightLevels, findOffPaletteColors, DEFAULT_VARIANT_PATTERN, DEFAULT_PALETTE_LEVELS } from './rendering/paletteBands'
export type { LightingMode, LightDistanceMetric, LightSource, PaletteBandsOptions, ResolvedPaletteBands, PaletteCheckResult } from './rendering/paletteBands'
export type { BillboardPalette, BillboardPlacementOffset } from './rendering/billboardSprites'

// Palette check post-process pass (off-palette pixels drawn magenta)
export { parsePaletteColors, clampPaletteTolerance, PALETTE_CHECK_MAX_COLORS } from './rendering/paletteCheck'
export type { PaletteCheckOptions } from './rendering/paletteCheck'
export { UNDERWATER_LENS, underwaterState } from './rendering/underwater'
export type { UnderwaterOptions, UnderwaterState } from './rendering/underwater'
export { createParticleSim, createParticleLayer, rampColor, parseHexColor } from './rendering/particles'
export type { ParticleEmitterSpec, EmitterHandle, ParticleVec, ParticlePoint, ParticleView, ParticleSim, ParticleLayer, ParticleLayerOptions, ParticleLighting } from './rendering/particles'

// Transport
export { createWebSocketTransport }                  from './transport/websocket'
export type { ActionTransport, ServerStateUpdate, PlayerNetState, DungeonInitPayload, DungeonSetPayload } from './transport/types'

// Mission system
export type { Mission, MissionStatus, MissionContext, MissionEvaluator, MissionCompleteCallback, MissionDef, MissionsHandle } from './missions/types'

// UI
export { showInventory }                             from './ui/inventoryDialog'
export type { InventoryOptions, InventoryHandle, InventoryHandleCore, EquipSlotDef, StatDef, IndicatorDef, ActionDef, IconDescriptor, BackgroundDef, DropTarget } from './ui/inventoryDialog'

// Animation system
export type { AnimationEventKind, AnimationEventMap, AnimationQueueEntry, AnimationHandler, AnimationsHandle } from './animations/types'

// Combat system
export type { CombatResolver, CombatResolverContext, CombatResult } from './combat/combat'
export { createFactionRegistry, createFactionRegistryFromTable }     from './combat/factions'
export type { FactionRegistry, FactionStance, FactionId }            from './combat/factions'

// Type exports
export type { GameEventMap, EventEmitter }           from './events/eventEmitter'
export type { DungeonOutputs, BspDungeonOutputs, RoomedDungeonOutputs } from './dungeon/bsp'
export { generateCellularDungeon }                   from './dungeon/cellular'
export type { CellularOptions, CellularDungeonOutputs } from './dungeon/cellular'
export type { SpawnChooserContext }                  from './api/createGame'

// Map file import/export
export { exportDungeonMap, dungeonMapToJson, importDungeonMap, dungeonMapFromJson } from './dungeon/mapFile'
export type { DungeonMapFile, DungeonMapMeta, SerializedRendererOptions, ExportOptions, ImportResult } from './dungeon/mapFile'
export { setFloorSkirtTiles, setCeilSkirtTiles, setSkyPanelCount, setCeilingPanelCount, setFloorHeightOffset, setCeilingHeightOffset } from './dungeon/bsp'
export { IS_WALKABLE, IS_BLOCKED, IS_LIGHT_PASSABLE, buildColliderFlags, colliderFlagsFromSolid, isWalkableCell, isBlockedCell, isLightPassableCell } from './dungeon/colliderFlags'
export type { EntityBase, HiddenPassage, ObjectPlacement, BillboardEffect } from './entities/types'
export type { Item, InventorySlot }                  from './entities/inventory'
export type { TurnAction, TurnActionKind }           from './turn/types'
export { makeRng }                                   from './utils/rng'

// Doors
export { findDoorCandidates, wallOffDoorGroup, computeDoorProgress } from './dungeon/doors'
export type { DoorCandidate, DoorRecord, DoorVisual, DoorAxis, DoorState, DoorAnimState } from './dungeon/doors'
export { createDoorMesh } from './rendering/doorRenderer'
export type { DoorMeshDeps, DoorHandle } from './rendering/doorRenderer'

// Easing
export { linear, easeInQuad, easeOutQuad, easeInOutQuad, easeInCubic, easeOutCubic, easeInOutCubic, EASINGS, resolveEasing } from './animations/easing'
export type { EasingFn, EasingName } from './animations/easing'

// Fluid simulation
export { createFluidField, fluidFieldFromDungeon, stepFluid, fluidCellAt, fluidDepthAt, placeFluidCircle, MAX_MASS, FLUID_VISIBLE_THRESHOLD, DEFAULT_STEP_HEIGHT, MAX_FLUID_BANDS, fluidLevel, DEFAULT_FLUID_LEVELS_PER_STEP } from './fluid/fluid'
export type { FluidField, FluidDef, FluidBand, CreateFluidFieldOptions } from './fluid/fluid'
export { createFluidMask, updateFluidMask, createFluidSurface } from './rendering/fluidMask'
export type { FluidMask, FluidSurfaceOptions, FluidSurfaceHandle } from './rendering/fluidMask'
export { createVoxelFluidSurface, normaliseVoxelBands, normaliseVoxelFoam, MAX_VOXEL_BANDS, MAX_VOXEL_FRAMES, DEFAULT_VOXEL_FOAM_FADE_MS, SHEET_SCROLL_FRAMES, FALL_FROM_N, FALL_FROM_S, FALL_FROM_W, FALL_FROM_E, VOXEL_POUR_WIDTH } from './rendering/fluidVoxels'
export type { VoxelFluidBand, VoxelFluidFoam, VoxelFluidLook, VoxelFluidSurfaceOptions, VoxelFluidSurfaceHandle, VoxelPour } from './rendering/fluidVoxels'
