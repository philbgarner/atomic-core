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
export declare const UNDERWATER_LENS = 0.5;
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
    apply(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, width: number, height: number, timeMs: number): void;
    /** Change the settings (uniforms only, no rebuild). */
    set(options: UnderwaterOptions): void;
    /** Release the textures, material and geometry. */
    dispose(): void;
};
/** Checks and clamps the settings; throws an `Error` for a value the pass can't draw with. */
export declare function normaliseUnderwater(o: UnderwaterOptions): UnderwaterOptions;
/**
 * Where a surface at world height `surfaceY` stands in `camera`'s view. Uses
 * `camera.matrixWorld` as it is: call it after the camera's matrices are updated.
 */
export declare function underwaterState(camera: THREE.PerspectiveCamera, surfaceY: number): UnderwaterState;
/** Build the pass. `options` must be valid (see {@link normaliseUnderwater}). */
export declare function createUnderwaterPass(options: UnderwaterOptions): UnderwaterPass;
//# sourceMappingURL=underwater.d.ts.map