import { DoorRecord } from '../dungeon/doors';
import { PackedAtlas } from './textureLoader';
import { computeFaceAO } from './atlasGeometry';
import * as THREE from "three";
export interface DoorMeshDeps {
    scene: THREE.Scene;
    tileSize: number;
    floor: number;
    doorHeight: number;
    packedAtlas: PackedAtlas | undefined;
    resolver: ((name: string) => number) | undefined;
    /** Solid-cell predicate, used to compute AO for the two frame faces. */
    isSolid: (x: number, z: number) => boolean;
    /** Per-corner AO for the frame faces. Default: `computeFaceAO`. */
    faceAO?: typeof computeFaceAO;
    /** Build a single-sided atlas material shared by both frame faces. */
    createFrameMaterial: () => THREE.Material;
    /** Build a double-sided atlas material for the sliding pane. */
    createPaneMaterial: () => THREE.Material;
}
export interface DoorHandle {
    /** Advance the slide animation and re-sync from the live DoorRecord. Call every RAF frame. */
    update(now: number): void;
    /** Invisible pick target for raycasting (hover/click), matching the billboard pick-mesh pattern. */
    getPickObject(): THREE.Mesh;
    /** Remove meshes from the scene and release GPU resources. */
    dispose(): void;
}
/** True for a door you pass going north or south, false for one you pass going east or west. */
export declare function doorFacesZ(yaw: number): boolean;
/** Build the renderable meshes for one door and return its control handle. */
export declare function createDoorMesh(door: DoorRecord, deps: DoorMeshDeps): DoorHandle;
//# sourceMappingURL=doorRenderer.d.ts.map