(function(global, factory) {
	typeof exports === "object" && typeof module !== "undefined" ? factory(exports, require("three")) : typeof define === "function" && define.amd ? define(["exports", "three"], factory) : (global = typeof globalThis !== "undefined" ? globalThis : global || self, factory(global.AtomicCore = {}, global.THREE));
})(this, function(exports, three) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	//#region \0rolldown/runtime.js
	var __create = Object.create;
	var __defProp = Object.defineProperty;
	var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
	var __getOwnPropNames = Object.getOwnPropertyNames;
	var __getProtoOf = Object.getPrototypeOf;
	var __hasOwnProp = Object.prototype.hasOwnProperty;
	var __copyProps = (to, from, except, desc) => {
		if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
			key = keys[i];
			if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
				get: ((k) => from[k]).bind(null, key),
				enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
			});
		}
		return to;
	};
	var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", {
		value: mod,
		enumerable: true
	}) : target, mod));
	//#endregion
	three = __toESM(three, 1);
	//#region src/lib/dungeon/colliderFlags.ts
	/** Normal volitional movement (walk, run) is permitted on this cell. */
	var IS_WALKABLE = 1;
	/**
	* No entity may enter this cell by any means — forced or voluntary.
	* Solid walls carry this flag.  Pits do NOT: they can be entered via forced
	* movement (e.g. a shove) even though they are not IS_WALKABLE.
	*/
	var IS_BLOCKED = 2;
	/** Light and line-of-sight rays pass through this cell unobstructed. */
	var IS_LIGHT_PASSABLE = 4;
	/**
	* Derive a collider-flags byte from a legacy `solid` mask value.
	*   solid === 0  →  floor:  IS_WALKABLE | IS_LIGHT_PASSABLE  (0x05)
	*   solid  > 0  →  wall:   IS_BLOCKED                        (0x02)
	*/
	function colliderFlagsFromSolid(solid) {
		return solid === 0 ? 5 : 2;
	}
	/**
	* Build a colliderFlags Uint8Array from a solid mask of the same length.
	* This is the default derivation used by all dungeon generators.
	*/
	function buildColliderFlags(solidMask) {
		const flags = new Uint8Array(solidMask.length);
		for (let i = 0; i < solidMask.length; i++) flags[i] = colliderFlagsFromSolid(solidMask[i]);
		return flags;
	}
	/** Returns true when the cell may be entered by normal walking movement. */
	function isWalkableCell(flags) {
		return (flags & 1) !== 0 && (flags & 2) === 0;
	}
	/** Returns true when no entity may enter this cell by any means. */
	function isBlockedCell(flags) {
		return (flags & 2) !== 0;
	}
	/** Returns true when light/LOS passes through this cell. */
	function isLightPassableCell(flags) {
		return (flags & 4) !== 0;
	}
	//#endregion
	//#region src/lib/dungeon/bsp.ts
	/**
	* Convert a seed value to a 32-bit unsigned integer for use with mulberry32.
	* Strings are hashed with FNV-1a (32-bit): XOR each char code into a running hash,
	* then multiply by the FNV prime 0x01000193. Numbers are used directly (0 falls back
	* to 0x12345678). `undefined` also falls back to 0x12345678.
	*/
	function hashSeedToUint32(seed) {
		if (seed === void 0) return 305419896;
		if (typeof seed === "number") return seed >>> 0 || 305419896;
		let h = 2166136261;
		for (let i = 0; i < seed.length; i++) {
			h ^= seed.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
		return h >>> 0;
	}
	/**
	* Mulberry32 — a fast, high-quality 32-bit PRNG.
	* Returns a closure that yields uniformly distributed floats in [0, 1).
	* State is a single 32-bit integer advanced each call by the Weyl constant 0x6d2b79f5,
	* then mixed through a series of multiply-and-shift rounds.
	*/
	function mulberry32(seed) {
		let t = seed >>> 0;
		return function rand() {
			t += 1831565813;
			let x = t;
			x = Math.imul(x ^ x >>> 15, x | 1);
			x ^= x + Math.imul(x ^ x >>> 7, x | 61);
			return ((x ^ x >>> 14) >>> 0) / 4294967296;
		};
	}
	/**
	* Wrap a mulberry32 seed into a convenience RNG object with:
	* - `next()` — float in [0, 1)
	* - `int(min, max)` — inclusive integer in [min, max]; arguments are clamped so min ≤ max
	* - `chance(p)` — true with probability p
	*/
	function makeRng$2(seedU32) {
		const r = mulberry32(seedU32);
		return {
			next: () => r(),
			int: (minIncl, maxIncl) => {
				const lo = Math.min(minIncl, maxIncl);
				const hi = Math.max(minIncl, maxIncl);
				return lo + Math.floor(r() * (hi - lo + 1));
			},
			chance: (p) => r() < p
		};
	}
	function inBounds(x, y, W, H) {
		return x >= 0 && y >= 0 && x < W && y < H;
	}
	function idx$1(x, y, w) {
		return y * w + x;
	}
	/**
	* Clear all cells within rect `r` to floor (solid=0).
	* Out-of-bounds cells are silently skipped.
	* When `keepOuterWalls` is true, the outermost row/column border is never cleared.
	*/
	function carveRect(solid, W, H, r, keepOuterWalls) {
		for (let y = r.y; y <= r.y + r.h - 1; y++) for (let x = r.x; x <= r.x + r.w - 1; x++) {
			if (!inBounds(x, y, W, H)) continue;
			if (keepOuterWalls && (x === 0 || y === 0 || x === W - 1 || y === H - 1)) continue;
			solid[idx$1(x, y, W)] = 0;
		}
	}
	/**
	* Clear a single cell at `p` to floor (solid=0).
	* No-ops if `p` is out of bounds or if `keepOuterWalls` is true and the cell
	* is on the outermost row or column.
	*/
	function carvePoint(solid, W, H, p, keepOuterWalls) {
		if (!inBounds(p.x, p.y, W, H)) return;
		if (keepOuterWalls && (p.x === 0 || p.y === 0 || p.x === W - 1 || p.y === H - 1)) return;
		solid[idx$1(p.x, p.y, W)] = 0;
	}
	/**
	* Carve a straight corridor from `a` to `b` with a square cross-section of
	* `corridorWidth` cells. At each step a `corridorWidth × corridorWidth` square
	* centred on the current position is cleared. Movement advances one cell per step
	* along the dominant axis (Chebyshev walk without diagonals), so use two calls
	* with a shared midpoint to produce L- or Z-shaped bends.
	*/
	function carveCorridor(solid, W, H, a, b, corridorWidth, keepOuterWalls) {
		const w = Math.max(1, corridorWidth);
		const dx = Math.sign(b.x - a.x);
		const dy = Math.sign(b.y - a.y);
		const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
		let x = a.x;
		let y = a.y;
		for (let i = 0; i <= steps; i++) {
			const half = Math.floor(w / 2);
			for (let oy = -half; oy <= half; oy++) for (let ox = -half; ox <= half; ox++) carvePoint(solid, W, H, {
				x: x + ox,
				y: y + oy
			}, keepOuterWalls);
			x += dx;
			y += dy;
		}
	}
	function rectCenter(r) {
		return {
			x: r.x + Math.floor(r.w / 2),
			y: r.y + Math.floor(r.h / 2)
		};
	}
	function clampInt(v, lo, hi) {
		return Math.max(lo, Math.min(hi, v));
	}
	/**
	* Recursively partition `rect` using Binary Space Partitioning.
	*
	* Split axis selection (per node):
	* - w/h > 1.25 → vertical split (cut along X)
	* - w/h < 0.80 → horizontal split (cut along Y)
	* - otherwise  → 50/50 random
	*
	* The split position is drawn uniformly from
	* [start + splitPadding + minLeafSize, end − splitPadding − minLeafSize].
	* If that range is empty the node becomes a leaf with no further splits.
	* Recursion also stops when `depth >= maxDepth` AND the rect fits within `maxLeafSize`
	* on both axes.
	*
	* Returns the root BspNode and the maximum depth actually reached.
	*/
	function buildBsp(rect, depth, opts, rng) {
		const node = {
			rect,
			depth
		};
		const canSplitBySize = rect.w > opts.maxLeafSize || rect.h > opts.maxLeafSize;
		if (!(depth < opts.maxDepth) && !canSplitBySize) return {
			node,
			maxDepthReached: depth
		};
		const aspect = rect.w / rect.h;
		let splitVertical;
		if (aspect > 1.25) splitVertical = true;
		else if (aspect < .8) splitVertical = false;
		else splitVertical = rng.chance(.5);
		if (splitVertical) {
			const minSplitX = rect.x + opts.splitPadding + opts.minLeafSize;
			const maxSplitX = rect.x + rect.w - opts.splitPadding - opts.minLeafSize;
			if (minSplitX > maxSplitX) return {
				node,
				maxDepthReached: depth
			};
			const splitX = rng.int(minSplitX, maxSplitX);
			const L = buildBsp({
				x: rect.x,
				y: rect.y,
				w: splitX - rect.x,
				h: rect.h
			}, depth + 1, opts, rng);
			const R = buildBsp({
				x: splitX,
				y: rect.y,
				w: rect.x + rect.w - splitX,
				h: rect.h
			}, depth + 1, opts, rng);
			node.left = L.node;
			node.right = R.node;
			return {
				node,
				maxDepthReached: Math.max(L.maxDepthReached, R.maxDepthReached)
			};
		} else {
			const minSplitY = rect.y + opts.splitPadding + opts.minLeafSize;
			const maxSplitY = rect.y + rect.h - opts.splitPadding - opts.minLeafSize;
			if (minSplitY > maxSplitY) return {
				node,
				maxDepthReached: depth
			};
			const splitY = rng.int(minSplitY, maxSplitY);
			const L = buildBsp({
				x: rect.x,
				y: rect.y,
				w: rect.w,
				h: splitY - rect.y
			}, depth + 1, opts, rng);
			const R = buildBsp({
				x: rect.x,
				y: splitY,
				w: rect.w,
				h: rect.y + rect.h - splitY
			}, depth + 1, opts, rng);
			node.left = L.node;
			node.right = R.node;
			return {
				node,
				maxDepthReached: Math.max(L.maxDepthReached, R.maxDepthReached)
			};
		}
	}
	/**
	* Call `fn` for every leaf node in a BSP tree (nodes with no children).
	* Traversal is depth-first, left then right.
	*/
	function forEachLeaf(node, fn) {
		if (!node.left && !node.right) {
			fn(node);
			return;
		}
		if (node.left) forEachLeaf(node.left, fn);
		if (node.right) forEachLeaf(node.right, fn);
	}
	function pickRandomPointInRect(r, rng) {
		return {
			x: rng.int(r.x, r.x + r.w - 1),
			y: rng.int(r.y, r.y + r.h - 1)
		};
	}
	/**
	* Write `idVal` into every in-bounds cell of rect `r` in the flat `regionId` array.
	* Used to label all cells of a newly carved room with that room's region ID.
	*/
	function writeRegionRect(regionId, W, H, r, idVal) {
		for (let y = r.y; y <= r.y + r.h - 1; y++) for (let x = r.x; x <= r.x + r.w - 1; x++) {
			if (!inBounds(x, y, W, H)) continue;
			regionId[idx$1(x, y, W)] = idVal;
		}
	}
	/**
	* Place one room rectangle inside each BSP leaf and carve it into `solid`.
	*
	* For each leaf the available area is the leaf rect shrunk by `roomPadding` on all sides.
	* Room dimensions are drawn from [minRoomSize, maxRoomSize] clamped to the available area.
	* When `rng.chance(roomFillLeafChance)` is true the room fills the entire available area.
	* The room origin is placed at a random position that keeps it within the padded leaf.
	*
	* Side effects (all written in-place):
	* - `solid`: room cells set to 0 (floor)
	* - `regionId`: room cells labelled with an auto-incrementing ID (1–255, wraps at 256)
	* - `floorType`: room cells set to 1 (default floor type; override via theme painting)
	* - `leaf.room`, `leaf.roomId`, `leaf.rep` populated on every leaf node
	*/
	function createRooms(root, solid, regionId, floorType, W, H, opts, rng) {
		let nextRoomId = 1;
		forEachLeaf(root, (leaf) => {
			const pad = Math.max(0, opts.roomPadding);
			const availW = Math.max(1, leaf.rect.w - pad * 2);
			const availH = Math.max(1, leaf.rect.h - pad * 2);
			let rw;
			let rh;
			if (rng.chance(opts.roomFillLeafChance)) {
				rw = clampInt(availW, Math.min(opts.minRoomSize, availW), availW);
				rh = clampInt(availH, Math.min(opts.minRoomSize, availH), availH);
			} else {
				rw = clampInt(rng.int(opts.minRoomSize, opts.maxRoomSize), 1, availW);
				rh = clampInt(rng.int(opts.minRoomSize, opts.maxRoomSize), 1, availH);
			}
			const minX = leaf.rect.x + pad;
			const minY = leaf.rect.y + pad;
			const room = {
				x: rng.int(minX, Math.max(minX, leaf.rect.x + leaf.rect.w - pad - rw)),
				y: rng.int(minY, Math.max(minY, leaf.rect.y + leaf.rect.h - pad - rh)),
				w: rw,
				h: rh
			};
			leaf.room = room;
			leaf.roomId = nextRoomId;
			leaf.rep = pickRandomPointInRect(room, rng);
			nextRoomId++;
			if (nextRoomId > 255) nextRoomId = 1;
			carveRect(solid, W, H, room, opts.keepOuterWalls);
			writeRegionRect(regionId, W, H, room, leaf.roomId);
			for (let y = room.y; y <= room.y + room.h - 1; y++) for (let x = room.x; x <= room.x + room.w - 1; x++) {
				if (!inBounds(x, y, W, H)) continue;
				floorType[idx$1(x, y, W)] = 1;
			}
		});
	}
	/**
	* Recursively connect BSP sibling subtrees with corridors, bottom-up.
	*
	* At each internal node the representative points of the left (L) and right (R)
	* subtrees are connected:
	* - If L and R share an X or Y coordinate, a single straight corridor is carved.
	* - Otherwise a Z-bend is used: with 50/50 probability either
	*   L→(R.x, L.y)→R  or  L→(L.x, R.y)→R  (two perpendicular straight segments).
	*
	* The adjacency graph receives a bidirectional edge between the two subtree room IDs.
	*
	* Returns the merged subtree's representative point and room ID (randomly chosen from
	* L or R), which propagates upward for the next level's connection.
	*/
	function connectSiblings(node, solid, W, H, opts, rng, adjacency) {
		if (!node.left && !node.right) {
			if (!node.rep) node.rep = node.room ? rectCenter(node.room) : rectCenter(node.rect);
			return {
				rep: node.rep,
				roomId: node.roomId
			};
		}
		const L = connectSiblings(node.left, solid, W, H, opts, rng, adjacency);
		const R = connectSiblings(node.right, solid, W, H, opts, rng, adjacency);
		if (L.roomId !== R.roomId) {
			if (!adjacency.has(L.roomId)) adjacency.set(L.roomId, /* @__PURE__ */ new Set());
			if (!adjacency.has(R.roomId)) adjacency.set(R.roomId, /* @__PURE__ */ new Set());
			adjacency.get(L.roomId).add(R.roomId);
			adjacency.get(R.roomId).add(L.roomId);
		}
		if (L.rep.x === R.rep.x || L.rep.y === R.rep.y) carveCorridor(solid, W, H, L.rep, R.rep, opts.corridorWidth, opts.keepOuterWalls);
		else if (rng.chance(.5)) {
			const mid = {
				x: R.rep.x,
				y: L.rep.y
			};
			carveCorridor(solid, W, H, L.rep, mid, opts.corridorWidth, opts.keepOuterWalls);
			carveCorridor(solid, W, H, mid, R.rep, opts.corridorWidth, opts.keepOuterWalls);
		} else {
			const mid = {
				x: L.rep.x,
				y: R.rep.y
			};
			carveCorridor(solid, W, H, L.rep, mid, opts.corridorWidth, opts.keepOuterWalls);
			carveCorridor(solid, W, H, mid, R.rep, opts.corridorWidth, opts.keepOuterWalls);
		}
		const useLeft = rng.chance(.5);
		node.rep = useLeft ? L.rep : R.rep;
		return {
			rep: node.rep,
			roomId: useLeft ? L.roomId : R.roomId
		};
	}
	/**
	* Build the public `rooms` Map from BSP leaf nodes and the room adjacency graph.
	* Each leaf with a room gets a `RoomInfo` entry (type="room") whose `connections`
	* array lists all room IDs connected to it via corridors.
	* Corridor segment entries are appended separately by `assignCorridorRegions`.
	*/
	function buildRoomsMap(root, adjacency) {
		const rooms = /* @__PURE__ */ new Map();
		forEachLeaf(root, (leaf) => {
			if (leaf.roomId === void 0 || !leaf.room) return;
			rooms.set(leaf.roomId, {
				id: leaf.roomId,
				type: "room",
				rect: {
					x: leaf.room.x,
					y: leaf.room.y,
					w: leaf.room.w,
					h: leaf.room.h
				},
				connections: Array.from(adjacency.get(leaf.roomId) ?? [])
			});
		});
		return rooms;
	}
	/**
	* Flood-fills corridor floor cells (regionId === 0) into unique connected
	* components, assigning IDs starting from `firstId`. Returns:
	* - `fullRegionIds` - copy of `regionIdData` with corridor cells re-labelled
	* - `corridorRooms`  - a `RoomInfo` entry for every corridor segment, with
	*    its bounding rect and the room IDs it borders in `connections`
	*/
	function assignCorridorRegions(regionIdData, solidData, W, H, firstId) {
		const full = new Uint8Array(regionIdData);
		const visited = new Uint8Array(W * H);
		const corridorRooms = [];
		let nextId = firstId;
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const i = y * W + x;
			if (solidData[i] !== 0) continue;
			if (regionIdData[i] !== 0) continue;
			if (visited[i]) continue;
			const corridorId = (nextId - 1 & 255) + 1;
			nextId++;
			let minX = x, minY = y, maxX = x, maxY = y;
			const adjacentRooms = /* @__PURE__ */ new Set();
			const queue = [i];
			visited[i] = 1;
			let head = 0;
			while (head < queue.length) {
				const ci = queue[head++];
				full[ci] = corridorId;
				const cx = ci % W;
				const cy = ci / W | 0;
				if (cx < minX) minX = cx;
				if (cx > maxX) maxX = cx;
				if (cy < minY) minY = cy;
				if (cy > maxY) maxY = cy;
				for (const [dx, dy] of [
					[-1, 0],
					[1, 0],
					[0, -1],
					[0, 1]
				]) {
					const nx = cx + dx;
					const ny = cy + dy;
					if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
					const ni = ny * W + nx;
					const nReg = regionIdData[ni];
					if (nReg !== 0) {
						if (solidData[ni] === 0) adjacentRooms.add(nReg);
						continue;
					}
					if (visited[ni] || solidData[ni] !== 0) continue;
					visited[ni] = 1;
					queue.push(ni);
				}
			}
			corridorRooms.push({
				id: corridorId,
				type: "corridor",
				rect: {
					x: minX,
					y: minY,
					w: maxX - minX + 1,
					h: maxY - minY + 1
				},
				connections: Array.from(adjacentRooms)
			});
		}
		return {
			fullRegionIds: full,
			corridorRooms
		};
	}
	/**
	* Choose start and end room IDs from a room adjacency graph so they are
	* maximally far apart, preferring dead-end rooms (rooms with exactly one neighbour).
	*
	* Algorithm:
	* 1. Collect dead-end candidates (degree = 1). If none exist, use all rooms.
	* 2. Run BFS-furthest from every candidate; the one that yields the longest
	*    shortest-path distance to any other room becomes `endRoomId`.
	* 3. Run BFS-furthest from `endRoomId`; the room reached last becomes `startRoomId`.
	*
	* Edge cases: returns `{ startRoomId: 1, endRoomId: 1 }` when the graph is empty;
	* returns the sole room ID for both when there is only one room.
	*/
	function pickStartEndRooms$1(adjacency) {
		const allRooms = Array.from(adjacency.keys());
		if (allRooms.length === 0) return {
			startRoomId: 1,
			endRoomId: 1
		};
		if (allRooms.length === 1) return {
			startRoomId: allRooms[0],
			endRoomId: allRooms[0]
		};
		const deadEnds = allRooms.filter((id) => (adjacency.get(id)?.size ?? 0) === 1);
		const candidates = deadEnds.length > 0 ? deadEnds : allRooms;
		function bfsFurthest(startId) {
			const dist = /* @__PURE__ */ new Map();
			dist.set(startId, 0);
			const queue = [startId];
			let furthestId = startId;
			let furthestDist = 0;
			let head = 0;
			while (head < queue.length) {
				const cur = queue[head++];
				const d = dist.get(cur);
				for (const nb of adjacency.get(cur) ?? []) if (!dist.has(nb)) {
					dist.set(nb, d + 1);
					queue.push(nb);
					if (d + 1 > furthestDist) {
						furthestDist = d + 1;
						furthestId = nb;
					}
				}
			}
			return {
				id: furthestId,
				dist: furthestDist
			};
		}
		let endRoomId = candidates[0];
		let bestDist = -1;
		for (const cand of candidates) {
			const { dist: d } = bfsFurthest(cand);
			if (d > bestDist) {
				bestDist = d;
				endRoomId = cand;
			}
		}
		const { id: startRoomId } = bfsFurthest(endRoomId);
		return {
			startRoomId,
			endRoomId
		};
	}
	/**
	* Multi-source BFS from all wall cells (solid !== 0).
	* Each floor cell receives the Manhattan distance to its nearest wall cell.
	* Values are clamped to [0, 255] and returned as a Uint8Array (same length as `solid`).
	* Floor cells on maps with no reachable wall (degenerate input) get value 255.
	*/
	function computeDistanceToWall$1(solid, W, H) {
		const dist = new Uint16Array(W * H);
		const INF = 65535;
		dist.fill(INF);
		const q = new Int32Array(W * H);
		let qh = 0;
		let qt = 0;
		for (let i = 0; i < W * H; i++) if (solid[i] === 255) {
			dist[i] = 0;
			q[qt++] = i;
		}
		if (qt === 0) {
			const out = new Uint8Array(W * H);
			out.fill(255);
			return out;
		}
		const neighbors = [
			{
				dx: 1,
				dy: 0
			},
			{
				dx: -1,
				dy: 0
			},
			{
				dx: 0,
				dy: 1
			},
			{
				dx: 0,
				dy: -1
			}
		];
		while (qh < qt) {
			const i = q[qh++];
			const x = i % W;
			const y = i / W | 0;
			const next = dist[i] + 1;
			for (const n of neighbors) {
				const nx = x + n.dx;
				const ny = y + n.dy;
				if (!inBounds(nx, ny, W, H)) continue;
				const ni = idx$1(nx, ny, W);
				if (next < dist[ni]) {
					dist[ni] = next;
					q[qt++] = ni;
				}
			}
		}
		const out = new Uint8Array(W * H);
		for (let i = 0; i < W * H; i++) {
			const d = dist[i];
			out[i] = d === INF ? 255 : d > 255 ? 255 : d;
		}
		return out;
	}
	/**
	* Wrap a Uint8Array as an R8 THREE.DataTexture (one byte per texel).
	* The texture shares the buffer with `mask` — mutations to `mask` are visible
	* after setting `tex.needsUpdate = true`.
	* NearestFilter on both min/mag, ClampToEdge wrap, no mipmaps, no color-space
	* conversion, flipY=false.
	*/
	function maskToDataTextureR8$1(mask, W, H, name) {
		const tex = new three.DataTexture(mask, W, H, three.RedFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Wrap a Uint8Array as an RGBA8 THREE.DataTexture (4 bytes per texel).
	* The texture shares the buffer with `mask`.
	* NearestFilter on both min/mag, ClampToEdge wrap, no mipmaps, no color-space
	* conversion, flipY=false.
	*/
	function maskToDataTextureRGBA$1(mask, W, H, name) {
		const tex = new three.DataTexture(mask, W, H, three.RGBAFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Generate a BSP dungeon and return the full texture set as `BspDungeonOutputs`.
	*
	* Pipeline:
	* 1. Hash `options.seed` to a 32-bit integer (FNV-1a for strings); seed a mulberry32 PRNG.
	* 2. Recursively partition the map rect into a BSP tree (`buildBsp`). Split axis is chosen
	*    by aspect ratio; position is randomised within [minLeafSize, maxLeafSize] padding.
	* 3. Place one room per BSP leaf (`createRooms`); rooms are labelled 1..N in `regionId`
	*    and carved into `solid`.
	* 4. Connect sibling subtrees bottom-up with straight or Z-shaped corridors
	*    (`connectSiblings`); the adjacency graph records all room-to-room connections.
	* 5. Pick `startRoomId` / `endRoomId` via double-BFS on the room graph
	*    (`pickStartEndRooms`): furthest dead-end pair preferred.
	* 6. Flood-fill corridor floor cells into unique region IDs starting at `maxRoomId + 1`
	*    (`assignCorridorRegions`); bake those IDs back into the `regionId` texture so every
	*    floor cell has a non-zero region ID.
	* 7. BFS-propagate `floorType` from room cells into unassigned corridor cells; then
	*    propagate outward into wall cells for `wallType`.
	* 8. Compute `distanceToWall` (multi-source BFS from all wall cells; clamped to [0, 255]).
	* 9. Initialize remaining textures: `temperature` = 127 for floor cells, `ceilingType` = 1
	*    for floor cells, height offsets = 128 (no offset), `colliderFlags` derived from solid.
	*
	* @throws if width or height ≤ 2, or if minLeafSize < 4.
	*/
	function generateBspDungeon(options) {
		const opts = {
			width: options.width,
			height: options.height,
			seed: options.seed ?? 305419896,
			maxDepth: options.maxDepth ?? 6,
			minLeafSize: options.minLeafSize ?? 12,
			maxLeafSize: options.maxLeafSize ?? 28,
			splitPadding: options.splitPadding ?? 2,
			roomPadding: options.roomPadding ?? 1,
			minRoomSize: options.minRoomSize ?? 5,
			maxRoomSize: options.maxRoomSize ?? 14,
			roomFillLeafChance: options.roomFillLeafChance ?? .08,
			corridorWidth: options.corridorWidth ?? 1,
			corridorStyle: options.corridorStyle ?? "straight-or-z",
			keepOuterWalls: options.keepOuterWalls ?? true
		};
		if (opts.width <= 2 || opts.height <= 2) throw new Error("generateBspDungeon: width/height must be > 2");
		if (opts.minLeafSize < 4) throw new Error("generateBspDungeon: minLeafSize too small (recommend >= 4)");
		const seedUsed = hashSeedToUint32(opts.seed);
		const rng = makeRng$2(seedUsed);
		const W = opts.width;
		const H = opts.height;
		const solid = new Uint8Array(W * H);
		solid.fill(255);
		const regionId = new Uint8Array(W * H);
		const floorType = new Uint8Array(W * H);
		const wallType = new Uint8Array(W * H);
		const overlays = new Uint8Array(4 * W * H);
		const wallOverlays = new Uint8Array(4 * W * H);
		const ceilingType = new Uint8Array(W * H);
		const ceilingOverlays = new Uint8Array(4 * W * H);
		const floorSkirtType = new Uint8Array(4 * W * H);
		const ceilSkirtType = new Uint8Array(4 * W * H);
		const skyPanelCount = new Uint8Array(W * H);
		const ceilingPanelCount = new Uint8Array(W * H);
		const floorHeightOffset = new Uint8Array(W * H);
		floorHeightOffset.fill(128);
		const ceilingHeightOffset = new Uint8Array(W * H);
		ceilingHeightOffset.fill(128);
		const { node: root } = buildBsp({
			x: 0,
			y: 0,
			w: W,
			h: H
		}, 0, {
			maxDepth: opts.maxDepth,
			minLeafSize: opts.minLeafSize,
			maxLeafSize: opts.maxLeafSize,
			splitPadding: opts.splitPadding
		}, rng);
		createRooms(root, solid, regionId, floorType, W, H, {
			roomPadding: opts.roomPadding,
			minRoomSize: opts.minRoomSize,
			maxRoomSize: opts.maxRoomSize,
			roomFillLeafChance: opts.roomFillLeafChance,
			keepOuterWalls: opts.keepOuterWalls
		}, rng);
		const adjacency = /* @__PURE__ */ new Map();
		connectSiblings(root, solid, W, H, {
			corridorWidth: opts.corridorWidth,
			keepOuterWalls: opts.keepOuterWalls
		}, rng, adjacency);
		const { startRoomId, endRoomId } = pickStartEndRooms$1(adjacency);
		const rooms = buildRoomsMap(root, adjacency);
		const firstCorridorRegionId = (rooms.size > 0 ? Math.max(...rooms.keys()) : 0) + 1;
		const { fullRegionIds, corridorRooms } = assignCorridorRegions(regionId, solid, W, H, firstCorridorRegionId);
		for (const cr of corridorRooms) rooms.set(cr.id, cr);
		regionId.set(fullRegionIds);
		{
			const queue = [];
			for (let i = 0; i < W * H; i++) if (solid[i] === 0 && floorType[i] > 0) queue.push(i);
			let qh = 0;
			while (qh < queue.length) {
				const ci = queue[qh++];
				const cx = ci % W;
				const cy = ci / W | 0;
				const neighbors = [
					cy > 0 ? ci - W : -1,
					cy < H - 1 ? ci + W : -1,
					cx > 0 ? ci - 1 : -1,
					cx < W - 1 ? ci + 1 : -1
				];
				for (const ni of neighbors) {
					if (ni < 0) continue;
					if (solid[ni] !== 0 || floorType[ni] !== 0) continue;
					floorType[ni] = floorType[ci];
					queue.push(ni);
				}
			}
		}
		{
			const queue = [];
			for (let i = 0; i < W * H; i++) if (solid[i] === 0 && floorType[i] > 0) queue.push(i);
			let qh = 0;
			while (qh < queue.length) {
				const ci = queue[qh++];
				const cx = ci % W;
				const cy = ci / W | 0;
				const neighbors = [
					cy > 0 ? ci - W : -1,
					cy < H - 1 ? ci + W : -1,
					cx > 0 ? ci - 1 : -1,
					cx < W - 1 ? ci + 1 : -1
				];
				for (const ni of neighbors) {
					if (ni < 0) continue;
					if (solid[ni] === 0 || wallType[ni] !== 0) continue;
					wallType[ni] = solid[ci] === 0 ? floorType[ci] : wallType[ci];
					queue.push(ni);
				}
			}
		}
		for (let i = 0; i < W * H; i++) if (solid[i] === 0) ceilingType[i] = 1;
		const temperature = new Uint8Array(W * H);
		for (let i = 0; i < W * H; i++) if (solid[i] === 0) temperature[i] = 127;
		const distanceToWall = computeDistanceToWall$1(solid, W, H);
		const hazards = new Uint8Array(W * H);
		const colliderFlagsArr = buildColliderFlags(solid);
		return {
			width: W,
			height: H,
			seed: seedUsed,
			endRoomId,
			startRoomId,
			rooms,
			fullRegionIds,
			firstCorridorRegionId,
			textures: {
				solid: maskToDataTextureR8$1(solid, W, H, "bsp_dungeon_solid"),
				regionId: maskToDataTextureR8$1(regionId, W, H, "bsp_dungeon_region_id"),
				distanceToWall: maskToDataTextureR8$1(distanceToWall, W, H, "bsp_dungeon_distance_to_wall"),
				hazards: maskToDataTextureR8$1(hazards, W, H, "bsp_dungeon_hazards"),
				temperature: maskToDataTextureR8$1(temperature, W, H, "bsp_dungeon_temperature"),
				floorType: maskToDataTextureR8$1(floorType, W, H, "bsp_dungeon_floor_type"),
				overlays: maskToDataTextureRGBA$1(overlays, W, H, "bsp_dungeon_overlays"),
				wallType: maskToDataTextureR8$1(wallType, W, H, "bsp_dungeon_wall_type"),
				wallOverlays: maskToDataTextureRGBA$1(wallOverlays, W, H, "bsp_dungeon_wall_overlays"),
				ceilingType: maskToDataTextureR8$1(ceilingType, W, H, "bsp_dungeon_ceiling_type"),
				ceilingOverlays: maskToDataTextureRGBA$1(ceilingOverlays, W, H, "bsp_dungeon_ceiling_overlays"),
				floorSkirtType: maskToDataTextureRGBA$1(floorSkirtType, W, H, "bsp_dungeon_floor_skirt_type"),
				ceilSkirtType: maskToDataTextureRGBA$1(ceilSkirtType, W, H, "bsp_dungeon_ceil_skirt_type"),
				skyPanelCount: maskToDataTextureR8$1(skyPanelCount, W, H, "bsp_dungeon_sky_panel_count"),
				ceilingPanelCount: maskToDataTextureR8$1(ceilingPanelCount, W, H, "bsp_dungeon_ceiling_panel_count"),
				floorHeightOffset: maskToDataTextureR8$1(floorHeightOffset, W, H, "bsp_dungeon_floor_height_offset"),
				ceilingHeightOffset: maskToDataTextureR8$1(ceilingHeightOffset, W, H, "bsp_dungeon_ceiling_height_offset"),
				colliderFlags: maskToDataTextureR8$1(colliderFlagsArr, W, H, "bsp_dungeon_collider_flags")
			}
		};
	}
	/**
	* Write floor skirt overlay tile IDs for a single cell.
	* `tiles` is an array of up to 4 numeric tile IDs corresponding to RGBA slots 1–4.
	* Missing entries are left unchanged; pass 0 to clear a slot.
	*/
	function setFloorSkirtTiles(outputs, cx, cz, tiles) {
		const data = outputs.textures.floorSkirtType.image.data;
		const base = (cz * outputs.width + cx) * 4;
		for (let i = 0; i < 4 && i < tiles.length; i++) if (tiles[i] !== void 0) data[base + i] = tiles[i];
		outputs.textures.floorSkirtType.needsUpdate = true;
	}
	/**
	* Write ceiling skirt overlay tile IDs for a single cell.
	* `tiles` is an array of up to 4 numeric tile IDs corresponding to RGBA slots 1–4.
	* Missing entries are left unchanged; pass 0 to clear a slot.
	*/
	function setCeilSkirtTiles(outputs, cx, cz, tiles) {
		const data = outputs.textures.ceilSkirtType.image.data;
		const base = (cz * outputs.width + cx) * 4;
		for (let i = 0; i < 4 && i < tiles.length; i++) if (tiles[i] !== void 0) data[base + i] = tiles[i];
		outputs.textures.ceilSkirtType.needsUpdate = true;
	}
	/**
	* Set the number of sky panels (upward-facing vertical quads above the wall) for
	* a single cell. Panels are emitted on all wall faces (adjacent to solid neighbours)
	* going up from y = ceilingHeight; row 0 is immediately above the wall.
	*
	* Intended for open-sky cells (ceilingHeightOffset === 0) so the panels extend
	* visibly through the sky opening. Count is clamped to [0, 4].
	*/
	function setSkyPanelCount(outputs, cx, cz, count) {
		if (!outputs.textures.skyPanelCount) return;
		const data = outputs.textures.skyPanelCount.image.data;
		data[cz * outputs.width + cx] = Math.max(0, Math.min(4, count));
		outputs.textures.skyPanelCount.needsUpdate = true;
	}
	/**
	* Set the number of ceiling panels (downward-facing vertical quads below the ceiling)
	* for a single cell. Panels are emitted on all wall faces (adjacent to solid neighbours)
	* hanging down from y = ceilingHeight; row 0 is immediately below the ceiling.
	*
	* Count is clamped to [0, 4].
	*/
	function setCeilingPanelCount(outputs, cx, cz, count) {
		if (!outputs.textures.ceilingPanelCount) return;
		const data = outputs.textures.ceilingPanelCount.image.data;
		data[cz * outputs.width + cx] = Math.max(0, Math.min(4, count));
		outputs.textures.ceilingPanelCount.needsUpdate = true;
	}
	function setSolid(outputs, cx, cz, solid) {
		const data = outputs.textures.solid.image.data;
		data[cz * outputs.width + cx] = solid ? 1 : 0;
		outputs.textures.solid.needsUpdate = true;
	}
	function setColliderFlagsCell(outputs, cx, cz, flags) {
		const data = outputs.textures.colliderFlags.image.data;
		const idx = cz * outputs.width + cx;
		let byte = data[idx];
		if (flags.walkable !== void 0) byte = flags.walkable ? byte | 1 : byte & -2;
		if (flags.blocked !== void 0) byte = flags.blocked ? byte | 2 : byte & -3;
		if (flags.lightPassable !== void 0) byte = flags.lightPassable ? byte | 4 : byte & -5;
		data[idx] = byte;
		outputs.textures.colliderFlags.needsUpdate = true;
	}
	function setFloorHeightOffset(outputs, cx, cz, steps) {
		if (!outputs.textures.floorHeightOffset) return;
		const data = outputs.textures.floorHeightOffset.image.data;
		data[cz * outputs.width + cx] = steps;
		outputs.textures.floorHeightOffset.needsUpdate = true;
	}
	function setCeilingHeightOffset(outputs, cx, cz, steps) {
		if (!outputs.textures.ceilingHeightOffset) return;
		const data = outputs.textures.ceilingHeightOffset.image.data;
		data[cz * outputs.width + cx] = steps;
		outputs.textures.ceilingHeightOffset.needsUpdate = true;
	}
	//#endregion
	//#region src/lib/dungeon/cellular.ts
	/**
	* Convert a seed to a 32-bit unsigned integer for use with mulberry32.
	* Strings are hashed with FNV-1a (32-bit). Numbers are used directly.
	* `undefined` or `0` falls back to 0x12345678.
	*/
	function hashSeed(seed) {
		if (seed === void 0) return 305419896;
		if (typeof seed === "number") return seed >>> 0 || 305419896;
		let h = 2166136261;
		for (let i = 0; i < seed.length; i++) {
			h ^= seed.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
		return h >>> 0;
	}
	/**
	* Create a mulberry32 PRNG from a 32-bit seed.
	* Returns a bare `() => number` closure yielding floats uniformly in [0, 1).
	*/
	function makeRng$1(seedU32) {
		let t = seedU32 >>> 0;
		return () => {
			t += 1831565813;
			let x = t;
			x = Math.imul(x ^ x >>> 15, x | 1);
			x ^= x + Math.imul(x ^ x >>> 7, x | 61);
			return ((x ^ x >>> 14) >>> 0) / 4294967296;
		};
	}
	/**
	* Seeded 2D Perlin noise using a Fisher-Yates shuffled permutation table.
	* Returns a closure `(x, y) => number` with output approximately in [-0.7, 0.7].
	* The permutation table is derived from the given 32-bit seed via `makeRng`.
	*/
	function makePerlin2D(seed) {
		const rng = makeRng$1(seed);
		const p = new Uint8Array(256);
		for (let i = 0; i < 256; i++) p[i] = i;
		for (let i = 255; i > 0; i--) {
			const j = Math.floor(rng() * (i + 1));
			const tmp = p[i];
			p[i] = p[j];
			p[j] = tmp;
		}
		const perm = new Uint8Array(512);
		for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
		function fade(t) {
			return t * t * t * (t * (t * 6 - 15) + 10);
		}
		function lerp(a, b, t) {
			return a + t * (b - a);
		}
		function grad(h, x, y) {
			return (h & 1 ? -x : x) + (h & 2 ? -y : y);
		}
		return function(x, y) {
			const xi = Math.floor(x) & 255;
			const yi = Math.floor(y) & 255;
			const xf = x - Math.floor(x);
			const yf = y - Math.floor(y);
			const u = fade(xf);
			const v = fade(yf);
			const aa = perm[perm[xi] + yi];
			const ab = perm[perm[xi] + yi + 1];
			const ba = perm[perm[xi + 1] + yi];
			const bb = perm[perm[xi + 1] + yi + 1];
			return lerp(lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u), lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u), v);
		};
	}
	function idx(x, y, W) {
		return y * W + x;
	}
	/**
	* Count wall neighbours of cell (x, y) in the Moore (8-direction) neighbourhood.
	* Out-of-bounds positions are treated as walls, so the outer border of the grid
	* always appears fully walled during cellular-automata smoothing passes.
	*/
	function countWallNeighbours(solid, x, y, W, H) {
		let count = 0;
		for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
			if (dx === 0 && dy === 0) continue;
			const nx = x + dx;
			const ny = y + dy;
			if (nx < 0 || ny < 0 || nx >= W || ny >= H || solid[idx(nx, ny, W)] !== 0) count++;
		}
		return count;
	}
	/**
	* 4-connected BFS flood fill starting from cell index `startIdx`.
	* Expands into neighbouring floor cells (solid=0) that have not yet been visited.
	* Marks each visited cell in `visited` (caller-supplied Uint8Array) to prevent re-entry.
	* Returns the flat indices of all cells in the connected component.
	*/
	function floodFill(solid, W, H, startIdx, visited) {
		const region = [];
		const queue = [startIdx];
		visited[startIdx] = 1;
		let head = 0;
		while (head < queue.length) {
			const i = queue[head++];
			region.push(i);
			const x = i % W;
			const y = i / W | 0;
			const neighbours = [
				x - 1 >= 0 ? idx(x - 1, y, W) : -1,
				x + 1 < W ? idx(x + 1, y, W) : -1,
				y - 1 >= 0 ? idx(x, y - 1, W) : -1,
				y + 1 < H ? idx(x, y + 1, W) : -1
			];
			for (const ni of neighbours) if (ni !== -1 && !visited[ni] && solid[ni] === 0) {
				visited[ni] = 1;
				queue.push(ni);
			}
		}
		return region;
	}
	/**
	* Multi-source BFS from all wall cells (solid !== 0).
	* Each floor cell receives the Manhattan distance to its nearest wall.
	* Values are clamped to [0, 255] and returned as a Uint8Array (same length as `solid`).
	*/
	function computeDistanceToWall(solid, W, H) {
		const dist = new Uint16Array(W * H).fill(65535);
		const queue = new Int32Array(W * H);
		let qh = 0;
		let qt = 0;
		for (let i = 0; i < W * H; i++) if (solid[i] !== 0) {
			dist[i] = 0;
			queue[qt++] = i;
		}
		const DX = [
			1,
			-1,
			0,
			0
		];
		const DY = [
			0,
			0,
			1,
			-1
		];
		while (qh < qt) {
			const i = queue[qh++];
			const x = i % W;
			const y = i / W | 0;
			const next = dist[i] + 1;
			for (let d = 0; d < 4; d++) {
				const nx = x + DX[d];
				const ny = y + DY[d];
				if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
				const ni = idx(nx, ny, W);
				if (next < dist[ni]) {
					dist[ni] = next;
					queue[qt++] = ni;
				}
			}
		}
		const out = new Uint8Array(W * H);
		for (let i = 0; i < W * H; i++) {
			const d = dist[i];
			out[i] = d === 65535 ? 255 : d > 255 ? 255 : d;
		}
		return out;
	}
	/**
	* Subdivide each voronoi room region into `numSubSeeds` sub-regions by selecting
	* evenly-spaced cells from each region's cell list as sub-seeds, then running a
	* voronoi BFS expansion restricted to each parent region. Returns per-cell distance
	* to the nearest sub-region boundary (including the outer room/wall boundary).
	* Values are clamped to [0, 255]. Floor cells that could not be reached return 0.
	*
	* This distance field peaks at each sub-seed (interior "low point") and falls to zero
	* at all edges, producing cave-floor depression masks when applied inverted.
	*/
	function computeDistanceToSubRegionEdge(solid, regionIdArr, W, H, numSubSeeds) {
		const DX = [
			1,
			-1,
			0,
			0
		];
		const DY = [
			0,
			0,
			1,
			-1
		];
		const regionCells = /* @__PURE__ */ new Map();
		for (let i = 0; i < W * H; i++) {
			const rid = regionIdArr[i];
			if (rid === 0 || solid[i] !== 0) continue;
			let cells = regionCells.get(rid);
			if (cells === void 0) {
				cells = [];
				regionCells.set(rid, cells);
			}
			cells.push(i);
		}
		const subRegionId = new Uint32Array(W * H);
		const voroQueue = new Int32Array(W * H);
		let qh = 0, qt = 0;
		let globalSubId = 1;
		for (const [, cells] of regionCells) {
			const n = cells.length;
			const ns = Math.min(numSubSeeds, n);
			for (let s = 0; s < ns; s++) {
				const cellIdx = cells[Math.floor(s * n / ns)];
				subRegionId[cellIdx] = globalSubId++;
				voroQueue[qt++] = cellIdx;
			}
		}
		while (qh < qt) {
			const i = voroQueue[qh++];
			const x = i % W, y = i / W | 0;
			const srid = subRegionId[i];
			const rid = regionIdArr[i];
			for (let d = 0; d < 4; d++) {
				const nx = x + DX[d], ny = y + DY[d];
				if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
				const ni = idx(nx, ny, W);
				if (solid[ni] !== 0 || regionIdArr[ni] !== rid || subRegionId[ni] !== 0) continue;
				subRegionId[ni] = srid;
				voroQueue[qt++] = ni;
			}
		}
		const distU16 = new Uint16Array(W * H).fill(65535);
		const bfsQueue = new Int32Array(W * H);
		qh = 0;
		qt = 0;
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const i = idx(x, y, W);
			if (solid[i] !== 0) {
				distU16[i] = 0;
				continue;
			}
			const srid = subRegionId[i];
			let isBoundary = false;
			for (let d = 0; d < 4 && !isBoundary; d++) {
				const nx = x + DX[d], ny = y + DY[d];
				if (nx < 0 || ny < 0 || nx >= W || ny >= H) {
					isBoundary = true;
					break;
				}
				const ni = idx(nx, ny, W);
				if (solid[ni] !== 0 || subRegionId[ni] !== srid) isBoundary = true;
			}
			if (isBoundary) {
				distU16[i] = 0;
				bfsQueue[qt++] = i;
			}
		}
		while (qh < qt) {
			const i = bfsQueue[qh++];
			const x = i % W, y = i / W | 0;
			const srid = subRegionId[i];
			const next = distU16[i] + 1;
			for (let d = 0; d < 4; d++) {
				const nx = x + DX[d], ny = y + DY[d];
				if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
				const ni = idx(nx, ny, W);
				if (solid[ni] !== 0 || subRegionId[ni] !== srid) continue;
				if (next < distU16[ni]) {
					distU16[ni] = next;
					bfsQueue[qt++] = ni;
				}
			}
		}
		const out = new Uint8Array(W * H);
		for (let i = 0; i < W * H; i++) {
			const d = distU16[i];
			out[i] = d === 65535 ? 0 : d > 255 ? 255 : d;
		}
		return out;
	}
	/**
	* Wrap a Uint8Array as an R8 THREE.DataTexture (one byte per texel).
	* Shares the buffer with `mask`; set `tex.needsUpdate = true` after mutations.
	* NearestFilter, ClampToEdge, no mipmaps, no color-space conversion, flipY=false.
	*/
	function maskToDataTextureR8(mask, W, H, name) {
		const tex = new three.DataTexture(mask, W, H, three.RedFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Wrap a Uint8Array as an RGBA8 THREE.DataTexture (4 bytes per texel).
	* Shares the buffer with `mask`; set `tex.needsUpdate = true` after mutations.
	* NearestFilter, ClampToEdge, no mipmaps, no color-space conversion, flipY=false.
	*/
	function maskToDataTextureRGBA(mask, W, H, name) {
		const tex = new three.DataTexture(mask, W, H, three.RGBAFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Assign Voronoi room IDs by multi-source BFS seeded from strict local maxima of
	* the `distanceToWall` field.
	*
	* Seed selection: a floor cell is a seed if its `distanceToWall` value strictly exceeds
	* all four 4-connected neighbours AND is ≥ MIN_SEED_DIST (2). If no seeds pass that
	* threshold, the single cell with the highest `distanceToWall` is used as a fallback.
	* Room count is capped at 254 to keep region IDs within an R8 texture (0=wall, 1..254=room).
	*
	* Voronoi expansion: all seeds are enqueued simultaneously and BFS claims each unvisited
	* floor cell for the seed that reaches it first, producing contiguous Voronoi regions.
	* Because the cellular dungeon has no explicit corridors, `firstCorridorRegionId = N + 1`
	* and no corridor entries are added to the `rooms` map.
	*
	* Bounding rects and the adjacency graph (two regions are adjacent if they share a border
	* cell) are computed in a single scan pass after expansion.
	* `startRoomId` / `endRoomId` are then chosen via `pickStartEndRooms`.
	*/
	function buildVoronoiRooms(solid, dtw, W, H) {
		const MIN_SEED_DIST = 2;
		const DX = [
			1,
			-1,
			0,
			0
		];
		const DY = [
			0,
			0,
			1,
			-1
		];
		const seeds = [];
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const i = idx(x, y, W);
			if (solid[i] !== 0) continue;
			const d = dtw[i];
			if (d < MIN_SEED_DIST) continue;
			if (d > (x > 0 ? dtw[idx(x - 1, y, W)] : 0) && d > (x < W - 1 ? dtw[idx(x + 1, y, W)] : 0) && d > (y > 0 ? dtw[idx(x, y - 1, W)] : 0) && d > (y < H - 1 ? dtw[idx(x, y + 1, W)] : 0)) seeds.push(i);
		}
		if (seeds.length === 0) {
			let bestIdx = -1, bestDist = -1;
			for (let i = 0; i < W * H; i++) if (solid[i] === 0 && dtw[i] > bestDist) {
				bestDist = dtw[i];
				bestIdx = i;
			}
			if (bestIdx >= 0) seeds.push(bestIdx);
		}
		if (seeds.length > 254) seeds.length = 254;
		const N = seeds.length;
		const regionIdArr = new Uint8Array(W * H);
		const queue = new Int32Array(W * H);
		let qh = 0, qt = 0;
		for (let s = 0; s < N; s++) {
			const si = seeds[s];
			regionIdArr[si] = s + 1;
			queue[qt++] = si;
		}
		while (qh < qt) {
			const i = queue[qh++];
			const x = i % W, y = i / W | 0;
			const rid = regionIdArr[i];
			for (let d = 0; d < 4; d++) {
				const nx = x + DX[d], ny = y + DY[d];
				if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
				const ni = idx(nx, ny, W);
				if (solid[ni] !== 0 || regionIdArr[ni] !== 0) continue;
				regionIdArr[ni] = rid;
				queue[qt++] = ni;
			}
		}
		const minX = new Int32Array(N + 1).fill(W);
		const minY = new Int32Array(N + 1).fill(H);
		const maxX = new Int32Array(N + 1).fill(-1);
		const maxY = new Int32Array(N + 1).fill(-1);
		const adj = /* @__PURE__ */ new Map();
		for (let i = 1; i <= N; i++) adj.set(i, /* @__PURE__ */ new Set());
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const rid = regionIdArr[idx(x, y, W)] ?? 0;
			if (rid === 0) continue;
			if (x < (minX[rid] ?? W)) minX[rid] = x;
			if (x > (maxX[rid] ?? -1)) maxX[rid] = x;
			if (y < (minY[rid] ?? H)) minY[rid] = y;
			if (y > (maxY[rid] ?? -1)) maxY[rid] = y;
			if (x + 1 < W) {
				const nr = regionIdArr[idx(x + 1, y, W)] ?? 0;
				if (nr !== 0 && nr !== rid) {
					adj.get(rid).add(nr);
					adj.get(nr).add(rid);
				}
			}
			if (y + 1 < H) {
				const nr = regionIdArr[idx(x, y + 1, W)] ?? 0;
				if (nr !== 0 && nr !== rid) {
					adj.get(rid).add(nr);
					adj.get(nr).add(rid);
				}
			}
		}
		const rooms = /* @__PURE__ */ new Map();
		for (let i = 1; i <= N; i++) {
			const rx = minX[i] ?? 0, ry = minY[i] ?? 0;
			const rw = (maxX[i] ?? rx) - rx + 1, rh = (maxY[i] ?? ry) - ry + 1;
			rooms.set(i, {
				id: i,
				type: "room",
				rect: {
					x: rx,
					y: ry,
					w: rw,
					h: rh
				},
				connections: [...adj.get(i) ?? []]
			});
		}
		const { startRoomId, endRoomId } = pickStartEndRooms(adj);
		return {
			regionIdArr,
			rooms,
			firstCorridorRegionId: N + 1,
			startRoomId,
			endRoomId
		};
	}
	/**
	* Choose start and end room IDs from a room adjacency graph so they are maximally
	* far apart, preferring dead-end rooms (degree = 1).
	*
	* Algorithm (identical to BSP):
	* 1. Collect dead-end candidates (degree = 1); fall back to all rooms if none exist.
	* 2. BFS-furthest from every candidate; the one yielding the longest path becomes `endRoomId`.
	* 3. BFS-furthest from `endRoomId` gives `startRoomId`.
	*/
	function pickStartEndRooms(adjacency) {
		const allRooms = Array.from(adjacency.keys());
		if (allRooms.length === 0) return {
			startRoomId: 1,
			endRoomId: 1
		};
		if (allRooms.length === 1) return {
			startRoomId: allRooms[0],
			endRoomId: allRooms[0]
		};
		const deadEnds = allRooms.filter((id) => (adjacency.get(id)?.size ?? 0) === 1);
		const candidates = deadEnds.length > 0 ? deadEnds : allRooms;
		function bfsFurthest(startId) {
			const dist = /* @__PURE__ */ new Map();
			dist.set(startId, 0);
			const q = [startId];
			let head = 0, furthestId = startId, furthestDist = 0;
			while (head < q.length) {
				const cur = q[head++];
				const d = dist.get(cur);
				for (const nb of adjacency.get(cur) ?? []) if (!dist.has(nb)) {
					dist.set(nb, d + 1);
					q.push(nb);
					if (d + 1 > furthestDist) {
						furthestDist = d + 1;
						furthestId = nb;
					}
				}
			}
			return {
				id: furthestId,
				dist: furthestDist
			};
		}
		let endRoomId = candidates[0];
		let bestDist = -1;
		for (const cand of candidates) {
			const { dist: d } = bfsFurthest(cand);
			if (d > bestDist) {
				bestDist = d;
				endRoomId = cand;
			}
		}
		const { id: startRoomId } = bfsFurthest(endRoomId);
		return {
			startRoomId,
			endRoomId
		};
	}
	/**
	* Generate a cellular-automata cave dungeon and return the full texture set.
	*
	* Pipeline:
	* 1. Seed the mulberry32 PRNG from `options.seed` (FNV-1a for strings).
	* 2. Fill the grid randomly: each interior cell becomes wall with probability `fillProbability`.
	*    Outer border is always wall when `keepOuterWalls` is true.
	* 3. Smooth `iterations` times using Moore-neighbourhood rules:
	*    - Floor cell: becomes wall if wall-neighbour count ≥ `birthThreshold`.
	*    - Wall cell: stays wall if wall-neighbour count ≥ `survivalThreshold`; otherwise → floor.
	* 4. Identify all 4-connected floor regions via flood fill; keep only the largest and
	*    re-solidify all others (eliminates disconnected pockets).
	* 5. Compute `distanceToWall` (multi-source BFS from all wall cells), then derive Voronoi
	*    room IDs from its strict 4-connected local maxima (`buildVoronoiRooms`).
	*    `startRoomId` / `endRoomId` are chosen via double-BFS on the room adjacency graph.
	*
	* Output is compatible with `generateContent`, `aStar8`, `computeFov`, and all rendering
	* APIs. Unlike BSP, corridor entries are not added to `rooms`; `firstCorridorRegionId = N + 1`.
	* @throws if width or height ≤ 2.
	*/
	function generateCellularDungeon(options) {
		const W = options.width;
		const H = options.height;
		if (W <= 2 || H <= 2) throw new Error("generateCellularDungeon: width/height must be > 2");
		const fillProbability = options.fillProbability ?? .45;
		const iterations = options.iterations ?? 5;
		const birthThreshold = options.birthThreshold ?? 5;
		const survivalThreshold = options.survivalThreshold ?? 4;
		const keepOuterWalls = options.keepOuterWalls ?? true;
		const vaultedCeiling = options.vaultedCeiling ?? true;
		const vaultMaxSteps = options.vaultMaxSteps ?? 3;
		const noiseFrequency = options.noiseFrequency ?? .08;
		const noiseSteps = options.noiseSteps ?? 2;
		const vaultHeightScale = options.vaultHeightScale ?? 1;
		const distanceToWallWeight = options.distanceToWallWeight ?? 1;
		const noiseWeight = options.noiseWeight ?? 1;
		const vaultedFloor = options.vaultedFloor ?? false;
		const floorSubSeeds = options.floorSubSeeds ?? 2;
		const floorMaxSteps = options.floorMaxSteps ?? 3;
		const floorNoiseFrequency = options.floorNoiseFrequency ?? .08;
		const floorNoiseSteps = options.floorNoiseSteps ?? 2;
		const floorHeightScale = options.floorHeightScale ?? 1;
		const floorDistanceToEdgeWeight = options.floorDistanceToEdgeWeight ?? 1;
		const floorNoiseWeight = options.floorNoiseWeight ?? 1;
		const seedU32 = hashSeed(options.seed);
		const rand = makeRng$1(seedU32);
		let solid = new Uint8Array(W * H);
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (keepOuterWalls && (x === 0 || y === 0 || x === W - 1 || y === H - 1)) solid[idx(x, y, W)] = 255;
		else solid[idx(x, y, W)] = rand() < fillProbability ? 255 : 0;
		const next = new Uint8Array(W * H);
		for (let iter = 0; iter < iterations; iter++) {
			for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
				if (keepOuterWalls && (x === 0 || y === 0 || x === W - 1 || y === H - 1)) {
					next[idx(x, y, W)] = 255;
					continue;
				}
				const walls = countWallNeighbours(solid, x, y, W, H);
				const isWall = solid[idx(x, y, W)] !== 0;
				next[idx(x, y, W)] = isWall ? walls >= survivalThreshold ? 255 : 0 : walls >= birthThreshold ? 255 : 0;
			}
			solid.set(next);
		}
		const visited = new Uint8Array(W * H);
		let largestRegion = [];
		for (let i = 0; i < W * H; i++) if (solid[i] === 0 && !visited[i]) {
			const region = floodFill(solid, W, H, i, visited);
			if (region.length > largestRegion.length) largestRegion = region;
		}
		solid.fill(255);
		for (const i of largestRegion) solid[i] = 0;
		const distanceToWall = computeDistanceToWall(solid, W, H);
		const { regionIdArr, rooms, firstCorridorRegionId, startRoomId, endRoomId } = buildVoronoiRooms(solid, distanceToWall, W, H);
		const ceilingHeightOffsetArr = new Uint8Array(W * H);
		ceilingHeightOffsetArr.fill(128);
		if (vaultedCeiling) {
			let maxDtw = 0;
			for (let i = 0; i < W * H; i++) if (solid[i] === 0 && distanceToWall[i] > maxDtw) maxDtw = distanceToWall[i];
			if (maxDtw > 0) {
				const perlin = makePerlin2D(seedU32 ^ 3735928559);
				for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
					const i = idx(cx, cy, W);
					if (solid[i] !== 0) continue;
					const normalizedDtw = distanceToWall[i] / maxDtw;
					const noise = perlin(cx * noiseFrequency, cy * noiseFrequency);
					const raise = Math.max(0, vaultHeightScale * (normalizedDtw * vaultMaxSteps * distanceToWallWeight + noise * noiseSteps * noiseWeight));
					ceilingHeightOffsetArr[i] = Math.max(2, Math.min(128, 128 - Math.round(raise)));
				}
			}
		}
		const floorHeightOffsetArr = new Uint8Array(W * H);
		floorHeightOffsetArr.fill(128);
		if (vaultedFloor) {
			const distToSubEdge = computeDistanceToSubRegionEdge(solid, regionIdArr, W, H, floorSubSeeds);
			let maxDtse = 0;
			for (let i = 0; i < W * H; i++) if (solid[i] === 0 && distToSubEdge[i] > maxDtse) maxDtse = distToSubEdge[i];
			if (maxDtse > 0) {
				const perlin = makePerlin2D(seedU32 ^ 3405691582);
				for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
					const i = idx(cx, cy, W);
					if (solid[i] !== 0) continue;
					const normalizedDtse = distToSubEdge[i] / maxDtse;
					const noise = perlin(cx * floorNoiseFrequency, cy * floorNoiseFrequency);
					const drop = Math.max(0, floorHeightScale * (normalizedDtse * floorMaxSteps * floorDistanceToEdgeWeight + noise * floorNoiseSteps * floorNoiseWeight));
					floorHeightOffsetArr[i] = Math.max(1, Math.min(127, 128 - Math.round(drop)));
				}
			}
		}
		const hazards = new Uint8Array(W * H);
		const colliderFlagsArr = buildColliderFlags(solid);
		const temperature = new Uint8Array(W * H);
		for (let i = 0; i < W * H; i++) if (solid[i] === 0) temperature[i] = 127;
		const floorType = new Uint8Array(W * H);
		const wallType = new Uint8Array(W * H);
		const overlays = new Uint8Array(4 * W * H);
		const wallOverlays = new Uint8Array(4 * W * H);
		const ceilingType = new Uint8Array(W * H);
		const ceilingOverlays = new Uint8Array(4 * W * H);
		const floorSkirtType = new Uint8Array(4 * W * H);
		const ceilSkirtType = new Uint8Array(4 * W * H);
		for (let i = 0; i < W * H; i++) if (solid[i] === 0) ceilingType[i] = 1;
		return {
			width: W,
			height: H,
			seed: seedU32,
			startRoomId,
			endRoomId,
			rooms,
			fullRegionIds: regionIdArr,
			firstCorridorRegionId,
			textures: {
				solid: maskToDataTextureR8(solid, W, H, "cellular_solid"),
				regionId: maskToDataTextureR8(regionIdArr, W, H, "cellular_region_id"),
				distanceToWall: maskToDataTextureR8(distanceToWall, W, H, "cellular_distance_to_wall"),
				hazards: maskToDataTextureR8(hazards, W, H, "cellular_hazards"),
				temperature: maskToDataTextureR8(temperature, W, H, "cellular_temperature"),
				floorType: maskToDataTextureR8(floorType, W, H, "cellular_floor_type"),
				overlays: maskToDataTextureRGBA(overlays, W, H, "cellular_overlays"),
				wallType: maskToDataTextureR8(wallType, W, H, "cellular_wall_type"),
				wallOverlays: maskToDataTextureRGBA(wallOverlays, W, H, "cellular_wall_overlays"),
				ceilingType: maskToDataTextureR8(ceilingType, W, H, "cellular_ceiling_type"),
				ceilingOverlays: maskToDataTextureRGBA(ceilingOverlays, W, H, "cellular_ceiling_overlays"),
				ceilingHeightOffset: maskToDataTextureR8(ceilingHeightOffsetArr, W, H, "cellular_ceiling_height_offset"),
				floorHeightOffset: maskToDataTextureR8(floorHeightOffsetArr, W, H, "cellular_floor_height_offset"),
				colliderFlags: maskToDataTextureR8(colliderFlagsArr, W, H, "cellular_collider_flags"),
				floorSkirtType: maskToDataTextureRGBA(floorSkirtType, W, H, "cellular_floor_skirt_type"),
				ceilSkirtType: maskToDataTextureRGBA(ceilSkirtType, W, H, "cellular_ceil_skirt_type"),
				skyPanelCount: maskToDataTextureR8(new Uint8Array(W * H), W, H, "cellular_sky_panel_count"),
				ceilingPanelCount: maskToDataTextureR8(new Uint8Array(W * H), W, H, "cellular_ceiling_panel_count")
			}
		};
	}
	//#endregion
	//#region src/lib/dungeon/tiled.ts
	/**
	* Create an R8 DataTexture from a Uint8Array (one byte per texel).
	* NearestFilter, ClampToEdge, no mipmaps, no color-space conversion, flipY=false.
	* Shares the buffer with `data`; set `tex.needsUpdate = true` after mutations.
	*/
	function r8Texture(data, W, H, name) {
		const tex = new three.DataTexture(data, W, H, three.RedFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Create an RGBA DataTexture from a Uint8Array (4 bytes per texel).
	* NearestFilter, ClampToEdge, no mipmaps, no color-space conversion, flipY=false.
	* Shares the buffer with `data`; set `tex.needsUpdate = true` after mutations.
	*/
	function rgbaTexture(data, W, H, name) {
		const tex = new three.DataTexture(data, W, H, three.RGBAFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Convert a parsed Tiled JSON export to `TiledMapOutputs` (a `DungeonOutputs`
	* superset that also carries the parsed object placements).
	*
	* @param tiledJson  Raw object from `JSON.parse` of a Tiled .tmj / .json export.
	* @param options    Developer-supplied channel map, GID→value map, and object-type map.
	*/
	function loadTiledMap(tiledJson, options) {
		const json = tiledJson;
		const W = json.width;
		const H = json.height;
		const tileW = json.tilewidth ?? 1;
		const tileH = json.tileheight ?? 1;
		const { layers: layerMap, tilesetMap, objectTypes, objectLayer, seed = 0 } = options;
		const layersByName = /* @__PURE__ */ new Map();
		for (const layer of json.layers) layersByName.set(layer.name, layer);
		/** Build an R8 (1 byte/cell) channel from a named tile layer. */
		function buildR8(layerName) {
			const out = new Uint8Array(W * H);
			if (!layerName) return out;
			const layer = layersByName.get(layerName);
			if (!layer || layer.type !== "tilelayer" || !layer.data) return out;
			for (let i = 0; i < W * H; i++) {
				const gid = layer.data[i] ?? 0;
				out[i] = gid === 0 ? 0 : tilesetMap[gid] ?? 0;
			}
			return out;
		}
		/**
		* Build an RGBA (4 bytes/cell) channel from a named tile layer.
		* The mapped GID value is written into the R byte; G/B/A remain 0.
		* This matches how bsp.ts encodes the overlays/wallOverlays/ceilingOverlays channels.
		*/
		function buildRGBA(layerName) {
			const out = new Uint8Array(W * H * 4);
			if (!layerName) return out;
			const layer = layersByName.get(layerName);
			if (!layer || layer.type !== "tilelayer" || !layer.data) return out;
			for (let i = 0; i < W * H; i++) {
				const gid = layer.data[i] ?? 0;
				out[i * 4] = gid === 0 ? 0 : tilesetMap[gid] ?? 0;
			}
			return out;
		}
		const solidArr = buildR8(layerMap.solid);
		let tempArr;
		if (layerMap.temperature) tempArr = buildR8(layerMap.temperature);
		else {
			tempArr = new Uint8Array(W * H);
			for (let i = 0; i < W * H; i++) tempArr[i] = solidArr[i] === 0 ? 127 : 0;
		}
		const colliderFlagsArr = layerMap.colliderFlags ? buildR8(layerMap.colliderFlags) : buildColliderFlags(solidArr);
		const textures = {
			solid: r8Texture(solidArr, W, H, "solid"),
			regionId: r8Texture(buildR8(layerMap.regionId), W, H, "regionId"),
			distanceToWall: r8Texture(buildR8(layerMap.distanceToWall), W, H, "distanceToWall"),
			hazards: r8Texture(buildR8(layerMap.hazards), W, H, "hazards"),
			temperature: r8Texture(tempArr, W, H, "temperature"),
			floorType: r8Texture(buildR8(layerMap.floorType), W, H, "floorType"),
			overlays: rgbaTexture(buildRGBA(layerMap.overlays), W, H, "overlays"),
			wallType: r8Texture(buildR8(layerMap.wallType), W, H, "wallType"),
			wallOverlays: rgbaTexture(buildRGBA(layerMap.wallOverlays), W, H, "wallOverlays"),
			ceilingType: r8Texture(buildR8(layerMap.ceilingType), W, H, "ceilingType"),
			ceilingOverlays: rgbaTexture(buildRGBA(layerMap.ceilingOverlays), W, H, "ceilingOverlays"),
			colliderFlags: r8Texture(colliderFlagsArr, W, H, "colliderFlags"),
			floorSkirtType: rgbaTexture(new Uint8Array(W * H * 4), W, H, "floorSkirtType"),
			ceilSkirtType: rgbaTexture(new Uint8Array(W * H * 4), W, H, "ceilSkirtType")
		};
		const objectPlacements = [];
		if (objectLayer) {
			const layer = layersByName.get(objectLayer);
			if (layer && layer.type === "objectgroup" && layer.objects) for (const obj of layer.objects) {
				const placementType = objectTypes[obj.type];
				if (!placementType) continue;
				const gridX = Math.floor((obj.x + obj.width / 2) / tileW);
				const gridZ = Math.floor((obj.y + obj.height / 2) / tileH);
				const meta = {
					tiledId: obj.id,
					tiledName: obj.name
				};
				if (obj.properties) for (const prop of obj.properties) meta[prop.name] = prop.value;
				objectPlacements.push({
					x: gridX,
					z: gridZ,
					type: placementType,
					meta
				});
			}
		}
		return {
			width: W,
			height: H,
			seed,
			textures,
			objectPlacements
		};
	}
	//#endregion
	//#region src/lib/turn/scheduler.ts
	var MinHeap$1 = class {
		constructor(compare) {
			this.compare = compare;
			this._heap = [];
		}
		get size() {
			return this._heap.length;
		}
		push(value) {
			this._heap.push(value);
			this._bubbleUp(this._heap.length - 1);
		}
		pop() {
			if (this._heap.length === 0) return void 0;
			const top = this._heap[0];
			const last = this._heap.pop();
			if (this._heap.length > 0) {
				this._heap[0] = last;
				this._siftDown(0);
			}
			return top;
		}
		_bubbleUp(i) {
			while (i > 0) {
				const parent = i - 1 >> 1;
				if (this.compare(this._heap[parent], this._heap[i]) <= 0) break;
				[this._heap[parent], this._heap[i]] = [this._heap[i], this._heap[parent]];
				i = parent;
			}
		}
		_siftDown(i) {
			const n = this._heap.length;
			while (true) {
				let smallest = i;
				const l = 2 * i + 1;
				const r = 2 * i + 2;
				if (l < n && this.compare(this._heap[l], this._heap[smallest]) < 0) smallest = l;
				if (r < n && this.compare(this._heap[r], this._heap[smallest]) < 0) smallest = r;
				if (smallest === i) break;
				[this._heap[smallest], this._heap[i]] = [this._heap[i], this._heap[smallest]];
				i = smallest;
			}
		}
	};
	var TurnScheduler = class {
		constructor() {
			this.generation = 0;
			this.heap = new MinHeap$1((a, b) => {
				if (a.generation !== b.generation) return a.generation - b.generation;
				if (a.at !== b.at) return a.at - b.at;
				return a.seq - b.seq;
			});
			this.now = 0;
			this.seq = 0;
			this.cancelled = /* @__PURE__ */ new Set();
		}
		/** Schedule an actor to act at now + delay. */
		add(actorId, delay) {
			const generation = delay === 0 ? --this.generation : 0;
			this.heap.push({
				actorId,
				at: this.now + delay,
				seq: this.seq++,
				generation
			});
		}
		/** Lazily remove an actor from the schedule. */
		remove(actorId) {
			this.cancelled.add(actorId);
		}
		/** Re-add a cancelled actor (un-cancels it too). */
		restore(actorId) {
			this.cancelled.delete(actorId);
		}
		/**
		* Pop the next actor whose turn it is.
		* Advances now to the actor's scheduled time.
		* Returns null if the schedule is empty.
		*/
		next() {
			while (this.heap.size > 0) {
				const entry = this.heap.pop();
				if (this.cancelled.has(entry.actorId)) {
					this.cancelled.delete(entry.actorId);
					continue;
				}
				this.now = entry.at;
				return {
					actorId: entry.actorId,
					now: this.now
				};
			}
			return null;
		}
		/** Re-schedule an actor after it has acted. */
		reschedule(actorId, delay) {
			this.add(actorId, delay);
		}
		/** Return the current absolute time (updated by `next()`). */
		getNow() {
			return this.now;
		}
		get size() {
			return this.heap.size;
		}
	};
	var ACTION_MULTIPLIER = {
		wait: 1,
		move: 1,
		attack: 2,
		interact: 1.5,
		rotate: 0
	};
	/**
	* Compute the scheduler delay for an actor with the given speed performing the given action.
	* Faster actors (higher speed) get smaller delays.
	*/
	function actionDelay(speed, action) {
		const mult = ACTION_MULTIPLIER[action.kind] ?? 1;
		return 100 / speed * mult;
	}
	//#endregion
	//#region src/lib/turn/system.ts
	/**
	* Build the initial TurnSystemState from a player + monster list.
	*/
	function createTurnSystemState(player, monsters) {
		const actors = {};
		const scheduler = new TurnScheduler();
		actors[player.id] = player;
		scheduler.add(player.id, actionDelay(player.speed, { kind: "move" }));
		for (const m of monsters) {
			actors[m.id] = m;
			scheduler.add(m.id, actionDelay(m.speed, { kind: "move" }));
		}
		return {
			actors,
			playerId: player.id,
			scheduler,
			awaitingPlayerInput: false,
			activeActorId: null
		};
	}
	var MAX_MONSTER_TICKS_PER_CALL = 500;
	/**
	* Advance the schedule until it is the player's turn.
	* Mutates the scheduler in-place; returns new state for actors/flags.
	*/
	function tickUntilPlayer(state, deps) {
		let current = {
			...state,
			awaitingPlayerInput: false,
			activeActorId: null
		};
		let safetyCounter = 0;
		while (safetyCounter++ < MAX_MONSTER_TICKS_PER_CALL) {
			const prevT = current.scheduler.getNow();
			const evt = current.scheduler.next();
			if (!evt) break;
			const { actorId } = evt;
			const nextT = evt.now;
			if (nextT !== prevT) deps.onTimeAdvanced?.({
				prevTime: prevT,
				nextTime: nextT,
				activeActorId: actorId,
				state: current
			});
			const actor = current.actors[actorId];
			if (!actor || !actor.alive) continue;
			if (actorId === current.playerId) return {
				...current,
				awaitingPlayerInput: true,
				activeActorId: actorId
			};
			const { action, monsterPatch } = deps.monsterDecide(current, actorId);
			const cost = deps.computeCost(actorId, action);
			if (Object.keys(monsterPatch).length > 0) current = {
				...current,
				actors: {
					...current.actors,
					[actorId]: {
						...actor,
						...monsterPatch
					}
				}
			};
			current = deps.applyAction(current, actorId, action, deps);
			current.scheduler.reschedule(actorId, cost.time);
		}
		return current;
	}
	/**
	* Commit the player's chosen action, advance the turn, then run monsters until
	* the player's next turn.
	*
	* Precondition: state.awaitingPlayerInput === true
	*/
	function commitPlayerAction(state, deps, action) {
		if (!state.awaitingPlayerInput) return state;
		const cost_time = deps.computeCost(state.playerId, action).time;
		let next = deps.applyAction(state, state.playerId, action, deps);
		if (action.kind === "rotate") {
			const t = next.scheduler.getNow();
			deps.onTimeAdvanced?.({
				prevTime: t,
				nextTime: t,
				activeActorId: state.playerId,
				state: next
			});
			return next;
		}
		next = {
			...next,
			awaitingPlayerInput: false,
			activeActorId: null
		};
		next.scheduler.reschedule(state.playerId, cost_time);
		return tickUntilPlayer(next, deps);
	}
	/**
	* Default computeCost using actionDelay.
	*/
	function defaultComputeCost(actorId, action, actors) {
		const actor = actors[actorId];
		return { time: actionDelay(actor?.speed ?? 1, action) };
	}
	//#endregion
	//#region src/lib/events/eventEmitter.ts
	/** Create a typed event emitter that dispatches `GameEventMap` events. */
	function createEventEmitter() {
		const handlers = {};
		return {
			on(event, handler) {
				if (!handlers[event]) handlers[event] = /* @__PURE__ */ new Set();
				handlers[event].add(handler);
			},
			off(event, handler) {
				handlers[event]?.delete(handler);
			},
			emit(...args) {
				const [event, payload] = args;
				const set = handlers[event];
				if (!set) return Promise.resolve();
				const promises = [];
				for (const h of set) {
					const result = h(payload);
					if (result) promises.push(result);
				}
				return promises.length ? Promise.all(promises).then(() => void 0) : Promise.resolve();
			}
		};
	}
	//#endregion
	//#region src/lib/combat/factions.ts
	/** Create a new empty faction registry. */
	function createFactionRegistry() {
		const stances = /* @__PURE__ */ new Map();
		function key(from, to) {
			return `${from}\0${to}`;
		}
		return {
			setStance(from, to, stance) {
				stances.set(key(from, to), stance);
			},
			getStance(from, to) {
				return stances.get(key(from, to)) ?? "neutral";
			},
			isHostile(from, to) {
				return stances.get(key(from, to)) === "hostile";
			}
		};
	}
	/**
	* Convenience: build a registry from a stance table.
	*
	* Example:
	*   createFactionRegistryFromTable([
	*     ["player", "enemy", "hostile"],
	*     ["enemy", "player", "hostile"],
	*   ])
	*/
	function createFactionRegistryFromTable(table) {
		const registry = createFactionRegistry();
		for (const [from, to, stance] of table) registry.setStance(from, to, stance);
		return registry;
	}
	//#endregion
	//#region src/lib/utils/geometry.ts
	/**
	* A minimal binary min-heap keyed on a numeric priority.
	* Used by A* as the open-set priority queue.
	*/
	var MinHeap = class {
		constructor() {
			this._heap = [];
		}
		/** Number of elements currently in the heap. */
		get size() {
			return this._heap.length;
		}
		/** Insert a value with the given numeric priority. */
		push(priority, value) {
			this._heap.push({
				priority,
				value
			});
			this._bubbleUp(this._heap.length - 1);
		}
		/** Remove and return the value with the lowest priority, or `undefined` if empty. */
		pop() {
			if (this._heap.length === 0) return void 0;
			const top = this._heap[0].value;
			const last = this._heap.pop();
			if (this._heap.length > 0) {
				this._heap[0] = last;
				this._siftDown(0);
			}
			return top;
		}
		/** Return the lowest-priority value without removing it, or `undefined` if empty. */
		peek() {
			return this._heap[0]?.value;
		}
		/** Return the lowest priority value in the heap, or `Infinity` if empty. */
		peekPriority() {
			return this._heap[0]?.priority ?? Infinity;
		}
		_bubbleUp(i) {
			while (i > 0) {
				const parent = i - 1 >> 1;
				if (this._heap[parent].priority <= this._heap[i].priority) break;
				const tmp = this._heap[parent];
				this._heap[parent] = this._heap[i];
				this._heap[i] = tmp;
				i = parent;
			}
		}
		_siftDown(i) {
			const n = this._heap.length;
			while (true) {
				let smallest = i;
				const l = 2 * i + 1;
				const r = 2 * i + 2;
				if (l < n && this._heap[l].priority < this._heap[smallest].priority) smallest = l;
				if (r < n && this._heap[r].priority < this._heap[smallest].priority) smallest = r;
				if (smallest === i) break;
				const tmp = this._heap[smallest];
				this._heap[smallest] = this._heap[i];
				this._heap[i] = tmp;
				i = smallest;
			}
		}
	};
	/**
	* Octile distance heuristic for 8-directional grids.
	* Scaled to match integer movement costs: orthogonal=10, diagonal=14.
	*/
	function octile(ax, ay, bx, by) {
		const dx = Math.abs(ax - bx);
		const dy = Math.abs(ay - by);
		return 10 * (dx + dy) - 6 * Math.min(dx, dy);
	}
	//#endregion
	//#region src/lib/ai/astar.ts
	var DIRS = [
		[
			0,
			-1,
			10
		],
		[
			1,
			-1,
			14
		],
		[
			1,
			0,
			10
		],
		[
			1,
			1,
			14
		],
		[
			0,
			1,
			10
		],
		[
			-1,
			1,
			14
		],
		[
			-1,
			0,
			10
		],
		[
			-1,
			-1,
			14
		]
	];
	/**
	* Find the shortest 8-directional path from `start` to `goal`.
	*
	* @param dungeon     Dungeon outputs (used for grid dimensions only)
	* @param isWalkable  Walkability predicate
	* @param start       Starting grid position
	* @param goal        Target grid position
	* @param opts        Optional extra options (runtime blockers, per-cell costs)
	* @returns           Path from start to goal (inclusive) and total cost, or null if unreachable.
	*/
	function aStar8(dungeon, isWalkable, start, goal, opts = {}) {
		const W = dungeon.width;
		const H = dungeon.height;
		function cellOk(x, y) {
			if (x < 0 || y < 0 || x >= W || y >= H) return false;
			if (!isWalkable(x, y)) return false;
			if (opts.isBlocked?.(x, y)) return false;
			return true;
		}
		if (!cellOk(goal.x, goal.y)) return null;
		if (!cellOk(start.x, start.y)) return null;
		const gScore = new Int32Array(W * H).fill(2147483647);
		const cameFromX = new Int16Array(W * H).fill(-1);
		const cameFromY = new Int16Array(W * H).fill(-1);
		const startIdx = start.y * W + start.x;
		gScore[startIdx] = 0;
		const open = new MinHeap();
		open.push(octile(start.x, start.y, goal.x, goal.y), startIdx);
		while (open.size > 0) {
			const idx = open.pop();
			const cx = idx % W;
			const cy = idx / W | 0;
			if (cx === goal.x && cy === goal.y) {
				const path = [];
				let ni = idx;
				while (ni !== startIdx || path.length === 0) {
					path.push({
						x: ni % W,
						y: ni / W | 0
					});
					const px = cameFromX[ni];
					const py = cameFromY[ni];
					if (px === -1) break;
					ni = py * W + px;
				}
				if (path[path.length - 1].x !== start.x || path[path.length - 1].y !== start.y) path.push({
					x: start.x,
					y: start.y
				});
				path.reverse();
				return {
					path,
					cost: gScore[idx]
				};
			}
			const curG = gScore[idx];
			for (const [dx, dy, moveCost] of DIRS) {
				if (opts.fourDir && dx !== 0 && dy !== 0) continue;
				const nx = cx + dx;
				const ny = cy + dy;
				if (!cellOk(nx, ny)) continue;
				if (dx !== 0 && dy !== 0) {
					if (!cellOk(cx + dx, cy) || !cellOk(cx, cy + dy)) continue;
				}
				const ni = ny * W + nx;
				const tentativeG = curG + moveCost + (opts.cellCost?.(nx, ny) ?? 0);
				if (tentativeG < gScore[ni]) {
					gScore[ni] = tentativeG;
					cameFromX[ni] = cx;
					cameFromY[ni] = cy;
					open.push(tentativeG + octile(nx, ny, goal.x, goal.y), ni);
				}
			}
		}
		return null;
	}
	//#endregion
	//#region src/lib/ai/monsterAI.ts
	/**
	* Derive alert config from danger level.
	* danger 0  → detectionRadius 4,  giveUpTurns 3
	* danger 10 → detectionRadius 10, giveUpTurns 12
	*/
	function monsterAlertConfig(danger) {
		return {
			detectionRadius: Math.min(10, 4 + danger),
			giveUpTurns: Math.min(12, 3 + danger)
		};
	}
	/**
	* Bresenham line-of-sight check.
	* Returns true if there is an unobstructed path from (x0,y0) to (x1,y1).
	* Intermediate cells (not the endpoints) must all be non-opaque.
	*/
	function hasLineOfSight(x0, y0, x1, y1, isOpaque) {
		const dx = Math.abs(x1 - x0);
		const dy = Math.abs(y1 - y0);
		const stepX = x0 < x1 ? 1 : -1;
		const stepY = y0 < y1 ? 1 : -1;
		let err = dx - dy;
		let x = x0;
		let y = y0;
		while (x !== x1 || y !== y1) {
			const e2 = 2 * err;
			if (e2 > -dy) {
				err -= dy;
				x += stepX;
			}
			if (e2 < dx) {
				err += dx;
				y += stepY;
			}
			if (x === x1 && y === y1) break;
			if (isOpaque(x, y)) return false;
		}
		return true;
	}
	function canMonsterSeePlayer(monsterX, monsterY, playerX, playerY, playerVisRadius, isOpaque) {
		if (Math.hypot(monsterX - playerX, monsterY - playerY) > playerVisRadius) return false;
		return hasLineOfSight(monsterX, monsterY, playerX, playerY, isOpaque);
	}
	function _pathTo(sx, sy, gx, gy, dungeon, isWalkable, maxSteps, fourDir) {
		const opts = {};
		if (fourDir !== void 0) opts.fourDir = fourDir;
		const result = aStar8(dungeon, isWalkable, {
			x: sx,
			y: sy
		}, {
			x: gx,
			y: gy
		}, opts);
		if (!result || result.path.length < 2) return null;
		return maxSteps != null ? result.path.slice(0, maxSteps) : result.path;
	}
	function transitionAlertState(monster, playerX, playerY, playerVisRadius, config, isOpaque) {
		const canSeePlayer = canMonsterSeePlayer(monster.x, monster.y, playerX, playerY, playerVisRadius, isOpaque);
		const withinDetection = Math.hypot(monster.x - playerX, monster.y - playerY) <= config.detectionRadius;
		switch (monster.alertState) {
			case "idle":
				if (canSeePlayer && withinDetection) return {
					newAlertState: "chasing",
					newSearchTurnsLeft: 0,
					newLastKnownPlayerPos: {
						x: playerX,
						y: playerY
					}
				};
				return {
					newAlertState: "idle",
					newSearchTurnsLeft: 0,
					newLastKnownPlayerPos: null
				};
			case "chasing":
				if (canSeePlayer) return {
					newAlertState: "chasing",
					newSearchTurnsLeft: 0,
					newLastKnownPlayerPos: {
						x: playerX,
						y: playerY
					}
				};
				return {
					newAlertState: "searching",
					newSearchTurnsLeft: config.giveUpTurns,
					newLastKnownPlayerPos: monster.lastKnownPlayerPos
				};
			case "searching": {
				if (canSeePlayer) return {
					newAlertState: "chasing",
					newSearchTurnsLeft: 0,
					newLastKnownPlayerPos: {
						x: playerX,
						y: playerY
					}
				};
				const turnsLeft = monster.searchTurnsLeft - 1;
				if (turnsLeft <= 0) return {
					newAlertState: "idle",
					newSearchTurnsLeft: 0,
					newLastKnownPlayerPos: null
				};
				return {
					newAlertState: "searching",
					newSearchTurnsLeft: turnsLeft,
					newLastKnownPlayerPos: monster.lastKnownPlayerPos
				};
			}
		}
	}
	/**
	* Decide what a monster does this turn.
	*
	* @param playerVisRadius  FOV radius used by the renderer (default 8).
	*/
	function decideChasePlayer(state, monsterId, dungeon, isWalkable, isOpaque, playerVisRadius = 8, fourDir = false) {
		const monster = state.actors[monsterId];
		const player = state.actors[state.playerId];
		if (!monster || !player || !monster.alive || !player.alive) return {
			action: { kind: "wait" },
			monsterPatch: {}
		};
		const config = monsterAlertConfig(monster.danger);
		const transition = transitionAlertState(monster, player.x, player.y, playerVisRadius, config, isOpaque);
		const patch = {
			alertState: transition.newAlertState,
			searchTurnsLeft: transition.newSearchTurnsLeft,
			lastKnownPlayerPos: transition.newLastKnownPlayerPos
		};
		if (transition.newAlertState === "idle") return {
			action: { kind: "wait" },
			monsterPatch: patch
		};
		if (transition.newAlertState === "chasing") {
			const path = _pathTo(monster.x, monster.y, player.x, player.y, dungeon, isWalkable, void 0, fourDir);
			if (!path) return {
				action: { kind: "wait" },
				monsterPatch: patch
			};
			const next = path[1];
			return {
				action: {
					kind: "move",
					dx: next.x - monster.x,
					dy: next.y - monster.y
				},
				monsterPatch: patch
			};
		}
		const target = transition.newLastKnownPlayerPos;
		if (!target) return {
			action: { kind: "wait" },
			monsterPatch: patch
		};
		if (monster.x === target.x && monster.y === target.y) return {
			action: { kind: "wait" },
			monsterPatch: patch
		};
		const path = _pathTo(monster.x, monster.y, target.x, target.y, dungeon, isWalkable, void 0, fourDir);
		if (!path) return {
			action: { kind: "wait" },
			monsterPatch: patch
		};
		const next = path[1];
		return {
			action: {
				kind: "move",
				dx: next.x - monster.x,
				dy: next.y - monster.y
			},
			monsterPatch: patch
		};
	}
	//#endregion
	//#region src/lib/ai/fov.ts
	var OCTANTS = [
		[
			1,
			0,
			0,
			1
		],
		[
			0,
			1,
			1,
			0
		],
		[
			0,
			-1,
			1,
			0
		],
		[
			-1,
			0,
			0,
			1
		],
		[
			-1,
			0,
			0,
			-1
		],
		[
			0,
			-1,
			-1,
			0
		],
		[
			0,
			1,
			-1,
			0
		],
		[
			1,
			0,
			0,
			-1
		]
	];
	/**
	* Compute the set of cells visible from (originX, originY) using recursive
	* shadowcasting across all 8 octants.
	*
	* Example:
	*   computeFov(px, py, {
	*     isOpaque: (x, y) => x < 0 || y < 0 || x >= W || y >= H || solidData[y*W+x] !== 0,
	*     visit: (x, y) => visibilityMask[y * W + x] = 1,
	*     radius: 12,
	*   });
	*/
	function computeFov(originX, originY, options) {
		const { isOpaque, visit } = options;
		const radius = options.radius ?? 1024;
		const radiusSq = radius * radius;
		visit(originX, originY);
		for (const [xx, xy, yx, yy] of OCTANTS) castLight(originX, originY, 1, 1, 0, radius, radiusSq, xx, xy, yx, yy, isOpaque, visit);
	}
	function castLight(cx, cy, row, startSlope, endSlope, radius, radiusSq, xx, xy, yx, yy, isOpaque, visit) {
		if (startSlope < endSlope) return;
		for (let j = row; j <= radius; j++) {
			const dy = -j;
			let blocked = false;
			let newStartSlope = 0;
			for (let dx = -j; dx <= 0; dx++) {
				const lSlope = (dx - .5) / (dy + .5);
				const rSlope = (dx + .5) / (dy - .5);
				if (startSlope < rSlope) continue;
				if (endSlope > lSlope) break;
				const mapX = cx + dx * xx + dy * xy;
				const mapY = cy + dx * yx + dy * yy;
				if (dx * dx + dy * dy <= radiusSq) visit(mapX, mapY);
				if (blocked) if (isOpaque(mapX, mapY)) newStartSlope = rSlope;
				else {
					blocked = false;
					startSlope = newStartSlope;
				}
				else if (isOpaque(mapX, mapY) && j < radius) {
					blocked = true;
					castLight(cx, cy, j + 1, startSlope, lSlope, radius, radiusSq, xx, xy, yx, yy, isOpaque, visit);
					newStartSlope = rSlope;
				}
			}
			if (blocked) break;
		}
	}
	//#endregion
	//#region src/lib/utils/minimap.ts
	/**
	* Build the initial minimap state for a new dungeon.
	* Pre-explores the start room (endRoomId), the first monster's room, and the
	* corridor path connecting them — matching the classic roguelike "you know
	* where you started" reveal.
	* 
	* not convinced this is the right thing to do. we can't guarantee starting anywhere 
	* due to dev having control over spawn point. besides, the ttrpg solution here
	* is: you can see the steps you came down and the room you've entered.
	*/
	function createMinimapState(dungeon) {
		const { width, height } = dungeon;
		return {
			width,
			height,
			explored: new Uint8Array(width * height),
			visible: new Uint8Array(width * height)
		};
	}
	/**
	* Merge an FOV result into the minimap state (mutates in place).
	* Pass the visible mask produced by `computeFov` / `createVisibilityMask`.
	*/
	function updateExplored(state, fovResult) {
		const n = state.explored.length;
		for (let i = 0; i < n; i++) {
			state.visible[i] = fovResult[i] ?? 0;
			if (fovResult[i]) state.explored[i] = 1;
		}
	}
	/** Write all cells of a passage into the mask. Use PASSAGE_NONE to erase. */
	function stampPassageToMask(mask, width, passage, value) {
		for (const cell of passage.cells) mask[cell.y * width + cell.x] = value;
	}
	/** Enable a passage in the mask (stamp with PASSAGE_ENABLED). */
	function enablePassageInMask(mask, width, passage) {
		stampPassageToMask(mask, width, passage, 2);
	}
	/** Disable a passage in the mask (stamp with PASSAGE_DISABLED). */
	function disablePassageInMask(mask, width, passage) {
		stampPassageToMask(mask, width, passage, 1);
	}
	/**
	* Build the initial mask from an array of HiddenPassage objects.
	* All passages start disabled.
	*/
	function buildPassageMask(width, height, passages) {
		const mask = new Uint8Array(width * height);
		for (const passage of passages) stampPassageToMask(mask, width, passage, 1);
		return mask;
	}
	//#endregion
	//#region src/lib/api/player.ts
	/**
	* Wrap a live `PlayerState` in a `PlayerHandle`.
	* Mutate `state.entity`, `state.facing`, or `state.inventory` and the
	* getters will reflect those changes on the next read.
	*/
	function createPlayerHandle(state) {
		return {
			get x() {
				return state.entity.x;
			},
			get z() {
				return state.entity.z;
			},
			get hp() {
				return state.entity.hp ?? 0;
			},
			get maxHp() {
				return state.entity.maxHp ?? 0;
			},
			get facing() {
				return state.facing;
			},
			get alive() {
				return state.entity.alive;
			},
			get inventory() {
				return state.inventory;
			},
			move(dx, dz) {
				return {
					kind: "move",
					dx,
					dy: dz
				};
			},
			rotate(angle) {
				return {
					kind: "rotate",
					meta: { rotate: angle }
				};
			},
			interact(entityId) {
				return entityId != null ? {
					kind: "interact",
					targetId: entityId
				} : { kind: "interact" };
			},
			wait() {
				return { kind: "wait" };
			},
			pickup(itemId) {
				return {
					kind: "interact",
					meta: { pickup: itemId }
				};
			},
			useItem(slotIndex) {
				return {
					kind: "interact",
					meta: { useItem: slotIndex }
				};
			},
			dropItem(slotIndex) {
				return {
					kind: "interact",
					meta: { dropItem: slotIndex }
				};
			},
			_state: state
		};
	}
	//#endregion
	//#region src/lib/api/keybindings.ts
	/**
	* Install `keydown` / `keyup` listeners on `document` (plus a window `blur`
	* listener that releases all held keys) mapping key presses to named actions
	* using `options.bindings`.
	*
	* Returns a handle with `destroy()`, `setRealtime()` and `pollHeld()`.
	*/
	function createKeybindings(options) {
		const keyToAction = /* @__PURE__ */ new Map();
		for (const [action, keys] of Object.entries(options.bindings)) for (const key of keys) keyToAction.set(key, action);
		const repeatDelayMs = options.repeatDelayMs ?? 150;
		const lastFired = /* @__PURE__ */ new Map();
		const held = /* @__PURE__ */ new Map();
		let realtime = false;
		function handleKeydown(event) {
			const action = keyToAction.get(event.code);
			if (action === void 0) return;
			if (!event.repeat) held.delete(event.code);
			held.set(event.code, event);
			if (realtime) {
				event.preventDefault();
				return;
			}
			if (event.repeat && repeatDelayMs > 0) {
				const last = lastFired.get(event.code) ?? 0;
				if (event.timeStamp - last < repeatDelayMs) return;
			}
			lastFired.set(event.code, event.timeStamp);
			options.onAction(action, event);
		}
		function handleKeyup(event) {
			held.delete(event.code);
		}
		function handleBlur() {
			held.clear();
		}
		document.addEventListener("keydown", handleKeydown);
		document.addEventListener("keyup", handleKeyup);
		window.addEventListener("blur", handleBlur);
		return {
			destroy() {
				document.removeEventListener("keydown", handleKeydown);
				document.removeEventListener("keyup", handleKeyup);
				window.removeEventListener("blur", handleBlur);
				held.clear();
			},
			setRealtime(enabled) {
				realtime = enabled;
			},
			pollHeld() {
				let latest;
				for (const entry of held) latest = entry;
				if (!latest) return;
				const action = keyToAction.get(latest[0]);
				if (action !== void 0) options.onAction(action, latest[1]);
			}
		};
	}
	//#endregion
	//#region src/lib/utils/rng.ts
	/**
	* Create a seeded LCG pseudo-random number generator.
	* Uses Numerical Recipes constants. Returns a function that yields
	* deterministic values in [0, 1) for a given seed.
	*/
	function makeRng(seed) {
		let s = seed >>> 0;
		return () => {
			s = Math.imul(1664525, s) + 1013904223 >>> 0;
			return s / 4294967295;
		};
	}
	//#endregion
	//#region src/lib/missions/missionSystem.ts
	function recordToPublic(r) {
		return r;
	}
	/**
	* Create the mission system.
	*
	* @param events     Game event emitter — used to fire `mission-complete` on success.
	* @param transport  Optional multiplayer transport — used to broadcast completions to peers.
	* @returns          A `MissionsHandle` for adding, removing, and evaluating missions.
	*/
	function createMissionSystem(events, transport) {
		const records = /* @__PURE__ */ new Map();
		function completeRecord(record, turn) {
			record.status = "complete";
			record.completedAt = turn;
			events.emit("mission-complete", {
				missionId: record.id,
				name: record.name,
				turn,
				metadata: record.metadata
			});
			record.onComplete?.(recordToPublic(record));
			transport?.sendMissionComplete?.(record.id, record.name);
		}
		return {
			add(def) {
				if (records.has(def.id)) records.delete(def.id);
				records.set(def.id, {
					id: def.id,
					name: def.name,
					description: def.description ?? "",
					status: "active",
					completedAt: void 0,
					metadata: def.metadata ? { ...def.metadata } : {},
					evaluator: def.evaluator,
					onComplete: def.onComplete
				});
			},
			remove(id) {
				records.delete(id);
			},
			get(id) {
				const r = records.get(id);
				return r ? recordToPublic(r) : void 0;
			},
			get list() {
				return Array.from(records.values()).map(recordToPublic);
			},
			get active() {
				return Array.from(records.values()).filter((r) => r.status === "active").map(recordToPublic);
			},
			get completed() {
				return Array.from(records.values()).filter((r) => r.status === "complete").map(recordToPublic);
			},
			_tick(ctx) {
				for (const record of records.values()) {
					if (record.status !== "active") continue;
					const ctxWithRecord = {
						...ctx,
						mission: record
					};
					let result = false;
					try {
						result = record.evaluator(ctxWithRecord);
					} catch (err) {
						console.warn(`[missions] Evaluator for "${record.id}" threw:`, err);
					}
					if (result) completeRecord(record, ctx.turn);
				}
			}
		};
	}
	//#endregion
	//#region src/lib/animations/animationRegistry.ts
	function createAnimationRegistry() {
		const handlers = /* @__PURE__ */ new Map();
		const queue = [];
		return {
			on(kind, handler) {
				if (!handlers.has(kind)) handlers.set(kind, []);
				handlers.get(kind).push(handler);
			},
			off(kind, handler) {
				const list = handlers.get(kind);
				if (!list) return;
				const idx = list.indexOf(handler);
				if (idx !== -1) list.splice(idx, 1);
			},
			clear(kind) {
				handlers.delete(kind);
			},
			_enqueue(entry) {
				queue.push(entry);
			},
			async _flush() {
				const pending = queue.splice(0);
				for (const entry of pending) {
					const list = handlers.get(entry.kind);
					if (!list || list.length === 0) continue;
					for (const handler of list) await handler(entry);
				}
			}
		};
	}
	//#endregion
	//#region src/lib/api/createGame.ts
	function toPublicRoom(id, info) {
		return {
			id,
			type: info.type,
			x: info.rect.x,
			z: info.rect.y,
			w: info.rect.w,
			h: info.rect.h,
			cx: Math.floor(info.rect.x + info.rect.w / 2),
			cz: Math.floor(info.rect.y + info.rect.h / 2),
			connections: info.connections
		};
	}
	function getCellFlags(x, y, flagsData, width, height) {
		if (x < 0 || y < 0 || x >= width || y >= height) return 2;
		return flagsData[y * width + x] ?? 2;
	}
	/**
	* Decode a cell's `floorHeightOffset` texture value into signed steps.
	* `null` means a pit (no floor geometry); `undefined` means the texture is
	* absent entirely (e.g. tiled dungeons).
	*/
	function readFloorHeightSteps(dungeon, x, z) {
		const tex = dungeon.textures;
		if (!tex.floorHeightOffset) return void 0;
		const { width, height } = dungeon;
		if (x < 0 || z < 0 || x >= width || z >= height) return void 0;
		const raw = tex.floorHeightOffset.image.data[z * width + x];
		return raw === 0 ? null : raw - 128;
	}
	function syncEntityFromActor(entity, actor) {
		entity.x = actor.x;
		entity.z = actor.y;
		entity.hp = actor.hp;
		entity.alive = actor.alive;
	}
	function buildPlayerActor(id, opts) {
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
			defense: opts.defense ?? 1
		};
	}
	function entityToMonsterActor(e) {
		const ev = e;
		return {
			id: e.id,
			kind: "monster",
			name: ev.type ?? e.kind,
			glyph: ev.type?.[0] ?? e.kind[0] ?? "?",
			x: e.x,
			y: e.z,
			speed: e.speed > 0 ? e.speed : 5,
			alive: e.alive,
			blocksMove: e.blocksMove,
			hp: ev.hp ?? 0,
			maxHp: ev.maxHp ?? 0,
			attack: ev.attack ?? 0,
			defense: ev.defense ?? 0,
			xp: ev.xp ?? 0,
			danger: ev.danger ?? 1,
			alertState: "idle",
			rpsEffect: "none",
			searchTurnsLeft: 0,
			lastKnownPlayerPos: null
		};
	}
	function fallbackCombat(attacker, defender, factions) {
		if (!factions.isHostile(attacker.faction, defender.faction)) return { outcome: "blocked" };
		return { outcome: "miss" };
	}
	function makeApplyAction(internal, combatOpts, onAnimEvent) {
		return function customApplyAction(state, actorId, action, deps) {
			if (action.kind === "rotate" && action.meta?.rotate !== void 0) {
				if (actorId === internal.playerActorId) internal.playerState.facing = internal.playerState.facing + action.meta.rotate;
				return state;
			}
			if (action.kind === "interact") {
				const actor = state.actors[actorId];
				if (actor) {
					if (action.meta?.pickup !== void 0) {
						const itemId = action.meta.pickup;
						const actorEntity = internal.entityById.get(actorId);
						if (actorEntity) internal.events.emit("item-pickup", {
							item: { id: itemId },
							entity: actorEntity
						});
						internal.events.emit("audio", {
							name: "item-pickup",
							position: [actor.x, actor.y]
						});
					}
					if (action.targetId !== void 0) {
						const door = internal.doors.get(action.targetId);
						if (door) if (door.locked) internal.events.emit("door-state", {
							door,
							reason: "locked-attempt"
						});
						else setDoorOpen(internal, door, !door.open);
						else {
							const target = internal.entityById.get(action.targetId);
							if (target) {
								if (target.type === "chest") {
									internal.events.emit("chest-open", {
										chest: target,
										loot: []
									});
									internal.events.emit("audio", {
										name: "chest-open",
										position: [target.x, target.z]
									});
								}
							}
						}
					}
				}
				return state;
			}
			if (action.kind !== "move" || action.dx == null || action.dy == null) return state;
			const actor = state.actors[actorId];
			if (!actor || !actor.alive) return state;
			const nx = actor.x + action.dx;
			const ny = actor.y + action.dy;
			const targetActor = Object.values(state.actors).find((a) => a.id !== actorId && a.alive && a.blocksMove && a.x === nx && a.y === ny);
			if (targetActor) {
				const attackerEntity = internal.entityById.get(actorId);
				const defenderEntity = internal.entityById.get(targetActor.id);
				if (attackerEntity && defenderEntity) {
					const ctx = {
						emit: internal.events,
						factions: internal.factions
					};
					const result = combatOpts?.resolver ? combatOpts.resolver(attackerEntity, defenderEntity, ctx) : fallbackCombat(attackerEntity, defenderEntity, internal.factions);
					if (result.outcome === "hit") {
						const defEv = defenderEntity;
						const currentHp = defEv.hp ?? 0;
						defEv.hp = Math.max(0, currentHp - result.damage);
						if (result.defenderDied) defenderEntity.alive = false;
						onAnimEvent?.({
							kind: "attack",
							entity: attackerEntity,
							actor: defenderEntity
						});
						onAnimEvent?.({
							kind: "damage",
							entity: defenderEntity,
							actor: attackerEntity,
							amount: result.damage
						});
						combatOpts?.onDamage?.({
							attacker: attackerEntity,
							defender: defenderEntity,
							amount: result.damage
						});
						if (result.defenderDied) {
							onAnimEvent?.({
								kind: "death",
								entity: defenderEntity,
								actor: attackerEntity
							});
							combatOpts?.onDeath?.({
								entity: defenderEntity,
								killer: attackerEntity
							});
							if (actorId === internal.playerActorId) {
								const xp = defEv.xp ?? 0;
								if (xp > 0) {
									onAnimEvent?.({
										kind: "xp-gain",
										entity: attackerEntity,
										amount: xp
									});
									internal.events.emit("xp-gain", {
										amount: xp,
										x: defenderEntity.x,
										z: defenderEntity.z
									});
								}
								internal.events.emit("audio", {
									name: "xp-pickup",
									position: [defenderEntity.x, defenderEntity.z]
								});
							}
						}
						const updatedDefender = {
							...state.actors[targetActor.id],
							hp: defEv.hp ?? 0,
							alive: defenderEntity.alive
						};
						return {
							...state,
							actors: {
								...state.actors,
								[targetActor.id]: updatedDefender
							}
						};
					} else if (result.outcome === "miss") {
						onAnimEvent?.({
							kind: "miss",
							entity: defenderEntity,
							actor: attackerEntity
						});
						combatOpts?.onMiss?.({
							attacker: attackerEntity,
							defender: defenderEntity
						});
					}
				}
				return state;
			}
			if (internal.dungeonOutputs) {
				const door = findDoorAt(internal, nx, ny);
				if (door && !door.locked && !door.open) {
					if (internal.entityById.get(actorId)?.opensDoors === false) return state;
					setDoorOpen(internal, door, true);
				}
			}
			if (!internal.colliderFlagsData || !internal.dungeonOutputs) return state;
			if (!isWalkableCell(getCellFlags(nx, ny, internal.colliderFlagsData, internal.dungeonOutputs.width, internal.dungeonOutputs.height))) return state;
			if (internal.decorations.some((d) => d.blocksMove && d.x === nx && d.z === ny)) return state;
			if (actorId === internal.playerActorId) internal.events.emit("audio", {
				name: "footstep",
				position: [nx, ny]
			});
			const movingEntity = internal.entityById.get(actorId);
			if (movingEntity) onAnimEvent?.({
				kind: "move",
				entity: movingEntity,
				from: {
					x: actor.x,
					z: actor.y
				},
				to: {
					x: nx,
					z: ny
				}
			});
			const fallDamageHeight = internal.options.dungeon.fallDamageHeight;
			if (fallDamageHeight && internal.dungeonOutputs && movingEntity) {
				const fromSteps = readFloorHeightSteps(internal.dungeonOutputs, actor.x, actor.y);
				const toSteps = readFloorHeightSteps(internal.dungeonOutputs, nx, ny);
				if (fromSteps != null && toSteps != null) {
					const drop = fromSteps - toSteps;
					if (drop >= fallDamageHeight) internal.events.emit("fall-damage", {
						entity: movingEntity,
						height: drop,
						from: {
							x: actor.x,
							z: actor.y
						},
						to: {
							x: nx,
							z: ny
						}
					});
				}
			}
			return {
				...state,
				actors: {
					...state.actors,
					[actorId]: {
						...actor,
						x: nx,
						y: ny
					}
				}
			};
		};
	}
	var FOV_RADIUS = 12;
	function updateFovAndMinimap(internal) {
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
			isOpaque: (x, y) => !isLightPassableCell(getCellFlags(x, y, flags, width, height)),
			visit: (x, y) => {
				if (x >= 0 && y >= 0 && x < width && y < height) fovMask[y * width + x] = 1;
			},
			radius: FOV_RADIUS
		});
		fovMask.reduce((n, v) => n + v, 0);
		updateExplored(internal.minimapState, fovMask);
	}
	function syncAllEntitiesFromTurnState(internal) {
		if (!internal.turnState) return;
		for (const [id, actor] of Object.entries(internal.turnState.actors)) {
			const entity = internal.entityById.get(id);
			if (entity) syncEntityFromActor(entity, actor);
		}
	}
	/** Write the collider flags implied by a door's current locked/open state. */
	function applyDoorColliderFlags(internal, door) {
		if (!internal.dungeonOutputs) return;
		const flags = door.locked ? {
			walkable: false,
			blocked: true,
			lightPassable: false
		} : door.open ? {
			walkable: true,
			blocked: false,
			lightPassable: true
		} : {
			walkable: true,
			blocked: false,
			lightPassable: false
		};
		setColliderFlagsCell(internal.dungeonOutputs, door.x, door.z, flags);
	}
	function findDoorAt(internal, x, z) {
		for (const door of internal.doors.values()) if (door.x === x && door.z === z) return door;
	}
	function setDoorOpen(internal, door, open) {
		if (door.locked || door.open === open) return;
		door.open = open;
		applyDoorColliderFlags(internal, door);
		internal.events.emit("door-state", {
			door,
			reason: open ? "open" : "close"
		});
		internal.events.emit("audio", {
			name: open ? "door-open" : "door-close",
			position: [door.x, door.z]
		});
	}
	function makeDungeonHandle(internal) {
		let _roomsCache = null;
		return {
			get width() {
				return internal.dungeonOutputs?.width ?? 0;
			},
			get height() {
				return internal.dungeonOutputs?.height ?? 0;
			},
			get rooms() {
				if (!_roomsCache && internal.dungeonOutputs && "rooms" in internal.dungeonOutputs) {
					_roomsCache = {};
					for (const [id, info] of internal.dungeonOutputs.rooms) _roomsCache[id] = toPublicRoom(id, info);
				}
				return _roomsCache ?? {};
			},
			get outputs() {
				return internal.dungeonOutputs;
			},
			get objects() {
				return internal.objectPlacements;
			},
			moveObject(id, x, z) {
				const obj = internal.objectPlacements.find((o) => o.id === id);
				if (!obj) return false;
				const from = {
					x: obj.x,
					z: obj.z
				};
				obj.x = x;
				obj.z = z;
				internal.events.emit("object-move", {
					object: obj,
					from,
					to: {
						x,
						z
					}
				});
				return true;
			},
			decorations: {
				get list() {
					return internal.decorations;
				},
				add(decoration) {
					internal.decorations.push(decoration);
				},
				remove(id) {
					const idx = internal.decorations.findIndex((d) => d.id === id);
					if (idx !== -1) internal.decorations.splice(idx, 1);
				}
			},
			passages: {
				get list() {
					return internal.passages;
				},
				toggle(id) {
					const passage = internal.passages.find((p) => p.id === id);
					if (!passage || !internal.passageMask || !internal.dungeonOutputs) return;
					passage.enabled = !passage.enabled;
					if (passage.enabled) enablePassageInMask(internal.passageMask, internal.dungeonOutputs.width, passage);
					else disablePassageInMask(internal.passageMask, internal.dungeonOutputs.width, passage);
					internal.options.passages?.onToggle?.({
						passage,
						enabled: passage.enabled
					});
					internal.events.emit("audio", {
						name: "passage-toggle",
						position: [passage.start.x, passage.start.y]
					});
				}
			},
			passageNear(x, z, radius = 1.5) {
				let best = null;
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
					const door = {
						...spec,
						open: spec.open ?? false
					};
					internal.doors.set(door.id, door);
					applyDoorColliderFlags(internal, door);
					return door;
				},
				remove(id) {
					internal.doors.delete(id);
				},
				get(id) {
					return internal.doors.get(id);
				},
				at(x, z) {
					return findDoorAt(internal, x, z);
				},
				open(id) {
					const door = internal.doors.get(id);
					if (door) setDoorOpen(internal, door, true);
				},
				close(id) {
					const door = internal.doors.get(id);
					if (door) setDoorOpen(internal, door, false);
				},
				lock(id) {
					const door = internal.doors.get(id);
					if (!door || door.locked) return;
					door.locked = true;
					door.open = false;
					applyDoorColliderFlags(internal, door);
					internal.events.emit("door-state", {
						door,
						reason: "lock"
					});
					internal.events.emit("audio", {
						name: "door-lock",
						position: [door.x, door.z]
					});
				},
				unlock(id) {
					const door = internal.doors.get(id);
					if (!door || !door.locked) return;
					door.locked = false;
					applyDoorColliderFlags(internal, door);
					internal.events.emit("door-state", {
						door,
						reason: "unlock"
					});
					internal.events.emit("audio", {
						name: "door-unlock",
						position: [door.x, door.z]
					});
				},
				toggle(id) {
					const door = internal.doors.get(id);
					if (!door) return;
					if (door.locked) {
						internal.events.emit("door-state", {
							door,
							reason: "locked-attempt"
						});
						return;
					}
					setDoorOpen(internal, door, !door.open);
				}
			},
			getCell(x, z) {
				const dungeon = internal.dungeonOutputs;
				if (!dungeon) return null;
				const { width, height } = dungeon;
				if (x < 0 || z < 0 || x >= width || z >= height) return null;
				const idx = z * width + x;
				const tex = dungeon.textures;
				const solidRaw = tex.solid.image.data[idx];
				const flagsRaw = tex.colliderFlags.image.data[idx];
				const regionRaw = tex.regionId.image.data[idx];
				const hazardRaw = tex.hazards.image.data[idx];
				const tempRaw = tex.temperature.image.data[idx];
				const floorTypeRaw = tex.floorType.image.data[idx];
				const wallTypeRaw = tex.wallType.image.data[idx];
				const ceilingTypeRaw = tex.ceilingType.image.data[idx];
				const floorHeightOffset = readFloorHeightSteps(dungeon, x, z);
				let ceilingHeightOffset;
				if (tex.ceilingHeightOffset) {
					const raw = tex.ceilingHeightOffset.image.data[idx];
					ceilingHeightOffset = raw === 0 ? null : raw - 128;
				}
				const skyPanelCount = tex.skyPanelCount ? tex.skyPanelCount.image.data[idx] : void 0;
				const ceilingPanelCount = tex.ceilingPanelCount ? tex.ceilingPanelCount.image.data[idx] : void 0;
				return {
					solid: solidRaw !== 0,
					walkable: (flagsRaw & 1) !== 0 && (flagsRaw & 2) === 0,
					blocked: (flagsRaw & 2) !== 0,
					lightPassable: (flagsRaw & 4) !== 0,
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
					paint: internal.paintMap.get(`${x},${z}`)
				};
			},
			paint(x, z, layers) {
				const merged = {
					...internal.paintMap.get(`${x},${z}`) ?? {},
					...layers
				};
				internal.paintMap.set(`${x},${z}`, merged);
				writePaintToOverlayTexture(internal, x, z);
				internal.events.emit("cell-paint", {
					x,
					z,
					...layers
				});
			},
			unpaint(x, z) {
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
					topHeight: null
				});
			},
			set(x, y, spriteName, options) {
				const dungeon = internal.dungeonOutputs;
				if (!dungeon) return;
				const layers = {};
				if (options?.applyTextureTo?.length) {
					for (const target of options.applyTextureTo) if (target === "floor") layers.floor = [spriteName];
					else if (target === "wall") layers.wall = [spriteName];
					else if (target === "ceiling") layers.ceil = [spriteName];
				} else if (dungeon.textures.solid.image.data[y * dungeon.width + x] !== 0) layers.wall = [spriteName];
				else {
					layers.floor = [spriteName];
					layers.ceil = [spriteName];
				}
				if (options?.floorSkirt !== void 0) layers.floorSkirtBase = options.floorSkirt;
				if (options?.ceilingSkirt !== void 0) layers.ceilSkirtBase = options.ceilingSkirt;
				this.paint(x, y, layers);
				if (options?.skyPanelCount !== void 0) setSkyPanelCount(dungeon, x, y, options.skyPanelCount);
				if (options?.ceilingPanelCount !== void 0) setCeilingPanelCount(dungeon, x, y, options.ceilingPanelCount);
				if (options?.floorHeightOffset !== void 0) setFloorHeightOffset(dungeon, x, y, options.floorHeightOffset);
				if (options?.ceilingHeightOffset !== void 0) setCeilingHeightOffset(dungeon, x, y, options.ceilingHeightOffset);
				if (options?.solid !== void 0) {
					setSolid(dungeon, x, y, options.solid);
					if (!options?.colliderFlags) options.colliderFlags = options.solid ? {
						walkable: false,
						blocked: true,
						lightPassable: false
					} : {
						walkable: true,
						blocked: false,
						lightPassable: true
					};
				}
				if (options?.colliderFlags !== void 0) setColliderFlagsCell(dungeon, x, y, options.colliderFlags);
				if (!options?.skipSync && internal.options.transport?.sendDungeonSet) {
					const { skipSync: _skip, ...syncOptions } = options ?? {};
					const payload = Object.keys(syncOptions).length ? {
						x,
						y,
						spriteName,
						options: syncOptions
					} : {
						x,
						y,
						spriteName
					};
					internal.options.transport.sendDungeonSet(payload);
				}
			},
			get paintMap() {
				return internal.paintMap;
			}
		};
	}
	function writePaintToOverlayTexture(internal, x, z) {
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
	function sendTransportAction(internal, action) {
		const serverKeys = new Set([
			"id",
			"x",
			"z",
			"alive",
			"hp",
			"maxHp",
			"facing"
		]);
		const entityState = {};
		for (const [k, v] of Object.entries(internal.playerState.entity)) if (!serverKeys.has(k) && typeof v !== "function") entityState[k] = v;
		internal.options.transport?.send(action, entityState);
	}
	/**
	* Apply a player action locally (single-player): run the turn loop until the
	* player's next turn, flush animation handlers, then sync entities and FOV.
	*/
	async function runLocalCommit(internal, action) {
		if (!internal.turnState || !internal.dungeonOutputs) return;
		const flags = internal.colliderFlagsData;
		const { width, height } = internal.dungeonOutputs;
		const dungOut = internal.dungeonOutputs;
		const onAnimEvent = (e) => internal.animationRegistry._enqueue(e);
		const deps = {
			isWalkable: (x, y) => isWalkableCell(getCellFlags(x, y, flags, width, height)),
			monsterDecide: (state, monsterId) => decideChasePlayer(state, monsterId, dungOut, (x, y) => isWalkableCell(getCellFlags(x, y, flags, width, height)), (x, y) => !isLightPassableCell(getCellFlags(x, y, flags, width, height))),
			computeCost: (actorId, a) => defaultComputeCost(actorId, a, internal.turnState.actors),
			applyAction: makeApplyAction(internal, internal.options.combat, onAnimEvent),
			onTimeAdvanced: ({ nextTime, prevTime, state }) => {
				if (nextTime > prevTime) internal.turnCounter += 1;
				const playerActor = state.actors[internal.playerActorId];
				if (playerActor) syncEntityFromActor(internal.playerState.entity, playerActor);
				internal.events.emit("turn", { turn: internal.turnCounter });
				internal.options.turns?.onAdvance?.({
					turn: internal.turnCounter,
					dt: nextTime - prevTime
				});
			}
		};
		internal.turnState = commitPlayerAction(internal.turnState, deps, action);
		await internal.animationRegistry._flush();
		syncAllEntitiesFromTurnState(internal);
		updateFovAndMinimap(internal);
	}
	var DEFAULT_TICK_MS = 250;
	var MIN_TICK_MS = 16;
	function clampTickMs(ms) {
		return Number.isFinite(ms) ? Math.max(MIN_TICK_MS, ms) : DEFAULT_TICK_MS;
	}
	function resolvePending(internal) {
		const resolvers = internal.pendingResolvers;
		internal.pendingResolvers = [];
		for (const r of resolvers) r();
	}
	/**
	* Start the realtime tick loop. Uses a self-rescheduling setTimeout so a tick
	* never overlaps the previous one while animation handlers are being awaited;
	* the next tick is scheduled relative to the start of the current one.
	*/
	function startRealtimeTicks(internal) {
		if (internal.tickTimer !== null || internal.destroyed) return;
		const schedule = (delay) => {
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
	function stopRealtimeTicks(internal) {
		if (internal.tickTimer !== null) clearTimeout(internal.tickTimer);
		internal.tickTimer = null;
	}
	/**
	* One realtime tick: sample held keybindings (which queue an action via
	* commit()), then execute the queued action — or a wait if none — locally.
	* In multiplayer only a queued action is forwarded; idle waits are not sent.
	*/
	async function realtimeTick(internal) {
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
			} else await runLocalCommit(internal, action ?? { kind: "wait" });
		} finally {
			for (const r of resolvers) r();
		}
	}
	function makeTurnsHandle(internal, dungeonHandle) {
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
			async commit(action) {
				if (internal.turnMode === "realtime" && action.kind !== "rotate") {
					internal.pendingAction = action;
					return new Promise((resolve) => internal.pendingResolvers.push(resolve));
				}
				if (internal.options.transport) {
					sendTransportAction(internal, action);
					return;
				}
				await runLocalCommit(internal, action);
			},
			setMode(mode) {
				if (mode === internal.turnMode) return;
				internal.turnMode = mode;
				for (const h of internal.keybindingsHandles) h.setRealtime(mode === "realtime");
				if (mode === "realtime") startRealtimeTicks(internal);
				else {
					stopRealtimeTicks(internal);
					internal.pendingAction = null;
					resolvePending(internal);
				}
			},
			setTickMs(ms) {
				internal.tickMs = clampTickMs(ms);
			},
			addActor(entity) {
				if (!internal.turnState) {
					internal.entityById.set(entity.id, entity);
					return;
				}
				const actor = entityToMonsterActor(entity);
				internal.entityById.set(entity.id, entity);
				internal.turnState = {
					...internal.turnState,
					actors: {
						...internal.turnState.actors,
						[entity.id]: actor
					}
				};
				internal.turnState.scheduler.add(entity.id, actor.speed > 0 ? Math.floor(100 / actor.speed) : 10);
			},
			removeActor(id) {
				internal.entityById.delete(id);
				if (!internal.turnState) return;
				internal.turnState.scheduler.remove(id);
				const { [id]: _removed, ...rest } = internal.turnState.actors;
				internal.turnState = {
					...internal.turnState,
					actors: rest
				};
			}
		};
	}
	async function runGenerate(internal, dungeonHandle, turnsHandle) {
		const dungeonOpts = internal.options.dungeon;
		let dungeonOut;
		if ("tiled" in dungeonOpts && dungeonOpts.tiled) {
			const tiledCfg = dungeonOpts.tiled;
			dungeonOut = loadTiledMap(tiledCfg.map, {
				layers: tiledCfg.layers ?? {},
				tilesetMap: tiledCfg.tilesetMap ?? {},
				objectTypes: tiledCfg.objectTypes ?? {},
				...tiledCfg.objectLayer !== void 0 ? { objectLayer: tiledCfg.objectLayer } : {},
				...tiledCfg.seed !== void 0 ? { seed: tiledCfg.seed } : {}
			});
		} else if ("cellular" in dungeonOpts && dungeonOpts.cellular) dungeonOut = generateCellularDungeon(dungeonOpts);
		else dungeonOut = generateBspDungeon(dungeonOpts);
		internal.dungeonOutputs = dungeonOut;
		internal.solidData = dungeonOut.textures.solid.image.data;
		internal.colliderFlagsData = dungeonOut.textures.colliderFlags.image.data;
		const playerOpts = internal.options.player ?? {};
		let playerX = playerOpts.x ?? 1;
		let playerZ = playerOpts.z ?? 1;
		if ("startRoomId" in dungeonOut && dungeonOut.rooms && playerOpts.x == null) {
			const rOut = dungeonOut;
			let spawnRoomId = rOut.startRoomId;
			const onChooseSpawn = dungeonOpts.onChooseSpawn;
			if (onChooseSpawn) {
				const roomList = [];
				for (const [id, info] of rOut.rooms) if (info.type === "room") roomList.push(toPublicRoom(id, info));
				spawnRoomId = onChooseSpawn({
					rooms: roomList,
					startRoom: toPublicRoom(rOut.startRoomId, rOut.rooms.get(rOut.startRoomId)),
					endRoom: toPublicRoom(rOut.endRoomId, rOut.rooms.get(rOut.endRoomId))
				});
			}
			const spawnRoom = rOut.rooms.get(spawnRoomId);
			if (spawnRoom) {
				playerX = Math.floor(spawnRoom.rect.x + spawnRoom.rect.w / 2);
				playerZ = Math.floor(spawnRoom.rect.y + spawnRoom.rect.h / 2);
			}
		}
		internal.playerState.entity.x = playerX;
		internal.playerState.entity.z = playerZ;
		if ("startRoomId" in dungeonOut) internal.passageMask = buildPassageMask(dungeonOut.width, dungeonOut.height, internal.passages);
		else internal.passageMask = new Uint8Array(dungeonOut.width * dungeonOut.height);
		const playerActor = buildPlayerActor(internal.playerActorId, {
			...playerOpts,
			x: playerX,
			z: playerZ
		});
		internal.entityById.set(internal.playerActorId, internal.playerState.entity);
		const preActors = [];
		for (const [id, entity] of internal.entityById) {
			if (id === internal.playerActorId) continue;
			if (entity.alive && entity.speed > 0) preActors.push(entityToMonsterActor(entity));
		}
		internal.turnState = createTurnSystemState(playerActor, preActors);
		if ("startRoomId" in dungeonOut && dungeonOpts.onPlace) {
			const rOut = dungeonOut;
			const rngFn = makeRng(typeof rOut.seed === "number" ? rOut.seed : 305419896);
			const rng = {
				next: rngFn,
				chance: (p) => rngFn() < p
			};
			const roomList = [];
			for (const [id, info] of rOut.rooms) if (info.type === "room") roomList.push(toPublicRoom(id, info));
			const endRoom = toPublicRoom(rOut.endRoomId, rOut.rooms.get(rOut.endRoomId));
			const startRoom = toPublicRoom(rOut.startRoomId, rOut.rooms.get(rOut.startRoomId));
			dungeonOpts.onPlace({
				rooms: roomList,
				endRoom,
				startRoom,
				rng,
				place: {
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
							...meta ?? {}
						});
					},
					billboard(x, z, type, spriteMap, opts) {
						internal.objectPlacements.push({
							id: `billboard_${type}_${x}_${z}`,
							x,
							z,
							type,
							spriteMap,
							...opts ?? {}
						});
					},
					npc(x, z, type, opts) {
						const entity = {
							id: `npc_${type}_${x}_${z}`,
							kind: "npc",
							spriteName: opts?.spriteName ?? type,
							faction: opts?.faction ?? "npc",
							x,
							z,
							speed: opts?.speed ?? 5,
							alive: true,
							blocksMove: true,
							tick: 0,
							type,
							...opts
						};
						turnsHandle.addActor(entity);
					},
					enemy(x, z, type, opts) {
						const entity = {
							id: `enemy_${type}_${x}_${z}`,
							kind: "enemy",
							spriteName: opts?.spriteName ?? type,
							faction: opts?.faction ?? "enemy",
							x,
							z,
							speed: opts?.speed ?? 7,
							alive: true,
							blocksMove: true,
							tick: 0,
							type,
							...opts
						};
						turnsHandle.addActor(entity);
					},
					decoration(x, z, type, opts) {
						dungeonHandle.decorations.add({
							id: `deco_${type}_${x}_${z}`,
							kind: "decoration",
							spriteName: opts?.spriteName ?? type,
							faction: "none",
							x,
							z,
							speed: 0,
							alive: false,
							blocksMove: opts?.blocksMove ?? false,
							tick: 0,
							type,
							...opts
						});
					},
					surface(x, z, layers) {
						dungeonHandle.paint(x, z, layers);
					}
				}
			});
		}
		if (internal.spawnerCb && "startRoomId" in dungeonOut) {
			const rOut = dungeonOut;
			for (const [id, info] of rOut.rooms) {
				if (info.type !== "room") continue;
				const result = internal.spawnerCb({
					dungeon: dungeonHandle,
					roomId: id,
					x: Math.floor(info.rect.x + info.rect.w / 2),
					y: Math.floor(info.rect.y + info.rect.h / 2)
				});
				if (result) {
					const entities = Array.isArray(result) ? result : [result];
					for (const e of entities) turnsHandle.addActor(e);
				}
			}
		}
		if (internal.decoratorCb && internal.solidData) {
			const { width, height } = dungeonOut;
			const solid = internal.solidData;
			for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
				if (solid[y * width + x] !== 0) continue;
				const roomId = "startRoomId" in dungeonOut ? dungeonOut.textures.regionId.image.data[y * width + x] ?? 0 : 0;
				const result = internal.decoratorCb({
					dungeon: dungeonHandle,
					roomId,
					x,
					y
				});
				if (result) {
					const decos = Array.isArray(result) ? result : [result];
					for (const d of decos) dungeonHandle.decorations.add(d);
				}
			}
		}
		if (internal.surfacePainterCb && internal.solidData) {
			const { width, height } = dungeonOut;
			const solid = internal.solidData;
			for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
				if (solid[y * width + x] !== 0) continue;
				const roomId = "startRoomId" in dungeonOut ? dungeonOut.textures.regionId.image.data[y * width + x] ?? 0 : 0;
				const layers = internal.surfacePainterCb({
					dungeon: dungeonHandle,
					roomId,
					x,
					y
				});
				if (layers && (layers.floor?.length || layers.wall?.length || layers.ceil?.length || layers.ceilSkirtBase?.length || layers.floorSkirtBase?.length || layers.skyPanels?.length || layers.ceilingPanels?.length)) dungeonHandle.paint(x, y, layers);
			}
		}
		if ("startRoomId" in dungeonOut) internal.minimapState = createMinimapState(dungeonOut);
		if (internal.turnState) {
			const deps = {
				isWalkable: (x, y) => isWalkableCell(getCellFlags(x, y, internal.colliderFlagsData, dungeonOut.width, dungeonOut.height)),
				monsterDecide: (state, monsterId) => decideChasePlayer(state, monsterId, dungeonOut, (x, y) => isWalkableCell(getCellFlags(x, y, internal.colliderFlagsData, dungeonOut.width, dungeonOut.height)), (x, y) => !isLightPassableCell(getCellFlags(x, y, internal.colliderFlagsData, dungeonOut.width, dungeonOut.height))),
				computeCost: (actorId, a) => defaultComputeCost(actorId, a, internal.turnState.actors),
				applyAction: makeApplyAction(internal, internal.options.combat)
			};
			internal.turnState = tickUntilPlayer(internal.turnState, deps);
		}
		syncAllEntitiesFromTurnState(internal);
		await internal.events.emit("generate");
		internal.events.emit("turn", { turn: internal.turnCounter });
		updateFovAndMinimap(internal);
		if (!internal.options.transport) internal.generationReady = true;
	}
	function drawMinimap(internal, canvas, opts) {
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
		for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
			const i = y * width + x;
			const isVisible = minimap.visible[i] !== 0;
			const isExplored = minimap.explored[i] !== 0;
			if (!isVisible && !isExplored) continue;
			if (!flags || isWalkableCell(flags[i] ?? 2)) ctx.fillStyle = isVisible ? floorColor : floorDimColor;
			else ctx.fillStyle = isVisible ? wallColor : wallDimColor;
			ctx.fillRect(x * cellW, y * cellH, Math.ceil(cellW), Math.ceil(cellH));
		}
		if (opts.showEntities !== false && internal.turnState) for (const actor of Object.values(internal.turnState.actors)) {
			if (!actor.alive) continue;
			const entity = internal.entityById.get(actor.id);
			if (!entity) continue;
			if (actor.id === internal.playerActorId) ctx.fillStyle = playerColor;
			else if (entity.kind === "npc") ctx.fillStyle = npcColor;
			else ctx.fillStyle = enemyColor;
			ctx.fillRect(actor.x * cellW, actor.y * cellH, Math.max(2, Math.ceil(cellW)), Math.max(2, Math.ceil(cellH)));
		}
	}
	/**
	* Create a game handle. Does not generate the dungeon — call `game.generate()`
	* after attaching callbacks.
	*/
	function createGame(canvas, options) {
		const events = createEventEmitter();
		const factions = createFactionRegistry();
		const playerOpts = options.player ?? {};
		const playerActorId = playerOpts.id ?? "player";
		const playerEntity = {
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
			defense: playerOpts.defense ?? 1
		};
		const playerState = {
			entity: playerEntity,
			facing: playerOpts.facing ?? 0,
			inventory: []
		};
		const missionsHandle = createMissionSystem(events, options.transport);
		const animationRegistry = createAnimationRegistry();
		const internal = {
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
			paintMap: /* @__PURE__ */ new Map(),
			passages: [],
			passageMask: null,
			doors: /* @__PURE__ */ new Map(),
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
			pendingResolvers: []
		};
		let dungeonHandle;
		let turnsHandle;
		let generated = false;
		dungeonHandle = makeDungeonHandle(internal);
		turnsHandle = makeTurnsHandle(internal, dungeonHandle);
		if (internal.turnMode === "realtime") startRealtimeTicks(internal);
		events.on("heal", ({ entity, amount }) => {
			if (internal.destroyed) return;
			const fullEntity = internal.entityById.get(entity.id);
			if (fullEntity) internal.animationRegistry._enqueue({
				kind: "heal",
				entity: fullEntity,
				amount
			});
		});
		events.on("turn", ({ turn }) => {
			if (internal.destroyed) return;
			missionsHandle._tick({
				turn,
				player: internal.playerHandle,
				dungeon: dungeonHandle,
				events,
				mission: null
			});
		});
		if (options.transport) {
			options.transport.onDungeonSet?.((payload) => {
				if (internal.destroyed || !internal.dungeonOutputs) return;
				dungeonHandle.set(payload.x, payload.y, payload.spriteName, {
					...payload.options,
					skipSync: true
				});
			});
			options.transport.onStateUpdate(async (update) => {
				if (internal.destroyed) return;
				if (!internal.dungeonOutputs) return;
				const isServerInit = !internal.generationReady;
				if (internal.turnState) {
					const oldActors = internal.turnState.actors;
					for (const [pid, ps] of Object.entries(update.players)) {
						const old = oldActors[pid];
						if (!old) continue;
						const entity = internal.entityById.get(pid);
						if (!entity) continue;
						if (old.x !== ps.x || old.y !== ps.y) internal.animationRegistry._enqueue({
							kind: "move",
							entity,
							from: {
								x: old.x,
								z: old.y
							},
							to: {
								x: ps.x,
								z: ps.y
							}
						});
						if (ps.hp < old.hp) internal.animationRegistry._enqueue({
							kind: "damage",
							entity,
							amount: old.hp - ps.hp
						});
						if (old.alive && !ps.alive) internal.animationRegistry._enqueue({
							kind: "death",
							entity
						});
					}
					if (update.monsters) for (const mn of update.monsters) {
						let entity = internal.entityById.get(mn.id);
						if (!entity) {
							entity = {
								id: mn.id,
								kind: "enemy",
								spriteName: mn.spriteName ?? mn.sprite ?? mn.type ?? mn.id,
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
								...mn.type !== void 0 ? { type: mn.type } : {},
								...mn.sprite !== void 0 ? { sprite: mn.sprite } : {}
							};
							if (mn.spriteMap) entity.spriteMap = mn.spriteMap;
							internal.entityById.set(mn.id, entity);
						}
						const old = oldActors[mn.id];
						if (old) {
							if (old.x !== mn.x || old.y !== mn.z) internal.animationRegistry._enqueue({
								kind: "move",
								entity,
								from: {
									x: old.x,
									z: old.y
								},
								to: {
									x: mn.x,
									z: mn.z
								}
							});
							const oldHp = old.hp;
							if (mn.hp < oldHp) internal.animationRegistry._enqueue({
								kind: "damage",
								entity,
								amount: oldHp - mn.hp
							});
							if (old.alive && !mn.alive) internal.animationRegistry._enqueue({
								kind: "death",
								entity
							});
						}
						entity.x = mn.x;
						entity.z = mn.z;
						entity.hp = mn.hp;
						entity.alive = mn.alive;
					}
					let actors = { ...oldActors };
					for (const [pid, ps] of Object.entries(update.players)) {
						const actor = actors[pid];
						if (actor) actors[pid] = {
							...actor,
							x: ps.x,
							y: ps.y,
							hp: ps.hp,
							alive: ps.alive
						};
					}
					for (const mn of update.monsters ?? []) {
						const existing = actors[mn.id];
						if (existing) actors[mn.id] = {
							...existing,
							x: mn.x,
							y: mn.z,
							hp: mn.hp,
							alive: mn.alive
						};
						else actors[mn.id] = {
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
							lastKnownPlayerPos: null
						};
					}
					internal.turnState = {
						...internal.turnState,
						actors,
						awaitingPlayerInput: true
					};
				}
				await internal.animationRegistry._flush();
				const myState = update.players[internal.playerActorId];
				if (myState) {
					const { x, y, hp, maxHp, alive, facing, ...extra } = myState;
					internal.playerState.entity.x = x;
					internal.playerState.entity.z = y;
					internal.playerState.entity.hp = hp;
					internal.playerState.entity.maxHp = maxHp;
					internal.playerState.entity.alive = alive;
					if (facing !== void 0) internal.playerState.facing = facing;
					Object.assign(internal.playerState.entity, extra);
				}
				syncAllEntitiesFromTurnState(internal);
				internal.turnCounter = update.turn;
				if (isServerInit) internal.generationReady = true;
				internal.events.emit("turn", { turn: update.turn });
				internal.events.emit("network-state", update);
				updateFovAndMinimap(internal);
			});
			options.transport.onMissionComplete?.((msg) => {
				if (internal.destroyed) return;
				internal.events.emit("mission-peer-complete", {
					missionId: msg.missionId,
					name: msg.name,
					playerId: msg.playerId
				});
			});
		}
		const game = {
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
				internal.entityById.set(internal.playerActorId, internal.playerState.entity);
				internal.decorations.length = 0;
				internal.objectPlacements.length = 0;
				internal.paintMap.clear();
				internal.doors.clear();
				internal.turnCounter = 0;
				const playerOpts = internal.options.player ?? {};
				const maxHp = playerOpts.maxHp ?? playerOpts.hp ?? 30;
				internal.playerState.entity.hp = maxHp;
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
			}
		};
		Object.defineProperty(game, "_internal", {
			value: internal,
			enumerable: false
		});
		return game;
	}
	/**
	* Wire up a 2D canvas minimap that redraws on every `turn` event.
	*/
	function attachMinimap(game, canvas, opts = {}) {
		const _internal = game._internal;
		if (!_internal) return;
		function redraw() {
			drawMinimap(_internal, canvas, opts);
		}
		game.events.on("turn", redraw);
		redraw();
	}
	/**
	* Register a spawn callback. Called per room during `generate()`.
	*/
	function attachSpawner(game, opts) {
		const _internal = game._internal;
		if (_internal) _internal.spawnerCb = opts.onSpawn;
	}
	/**
	* Register a decorator callback. Called per floor tile during `generate()`.
	*/
	function attachDecorator(game, opts) {
		const _internal = game._internal;
		if (_internal) _internal.decoratorCb = opts.onDecorate;
	}
	/**
	* Register a surface painter callback. Called per floor tile during `generate()`.
	*/
	function attachSurfacePainter(game, opts) {
		const _internal = game._internal;
		if (_internal) _internal.surfacePainterCb = opts.onPaint;
	}
	/**
	* Install keyboard bindings. Wraps `createKeybindings` and registers the
	* handle with the game so it is cleaned up on `destroy()`.
	*/
	function attachKeybindings(game, opts) {
		const handle = createKeybindings(opts);
		const _internal = game._internal;
		if (_internal) {
			handle.setRealtime(_internal.turnMode === "realtime");
			_internal.keybindingsHandles.push(handle);
		}
	}
	//#endregion
	//#region src/lib/entities/factory.ts
	var _nextEntityId = 1;
	function nextId(prefix) {
		return `${prefix}_${_nextEntityId++}`;
	}
	/**
	* Create a game entity.
	*
	* Supply the engine-level fields via `EntityCoreOpts` plus any game-specific
	* attributes (hp, maxHp, attack, xp, …) as additional keys. All extra keys
	* are spread onto the returned entity verbatim and accessible via the index
	* signature on `EntityBase`.
	*
	* ```ts
	* const orc = createEntity({
	*   kind: "enemy", faction: "enemy", spriteName: "orc_idle", x: 8, z: 2,
	*   hp: 15, maxHp: 15, attack: 5, xp: 25,
	* });
	* ```
	*/
	function createEntity(opts) {
		const { kind, faction, spriteName, x, z, alive, blocksMove, speed, spriteMap, ...rest } = opts;
		return {
			id: nextId(kind),
			kind,
			faction,
			spriteName,
			x,
			z,
			alive: alive ?? true,
			blocksMove: blocksMove ?? false,
			speed: speed ?? 1,
			tick: 0,
			...spriteMap !== void 0 ? { spriteMap } : {},
			...rest
		};
	}
	//#endregion
	//#region src/lib/entities/inventory.ts
	var _nextItemId = 1;
	/** Create an item with an auto-generated id. */
	function createItem(opts) {
		const item = {
			id: `item_${_nextItemId++}`,
			name: opts.name,
			type: opts.type
		};
		if (opts.state !== void 0) item.state = opts.state;
		return item;
	}
	//#endregion
	//#region node_modules/three/examples/jsm/controls/OrbitControls.js
	/**
	* Fires when the camera has been transformed by the controls.
	*
	* @event OrbitControls#change
	* @type {Object}
	*/
	var _changeEvent = { type: "change" };
	/**
	* Fires when an interaction was initiated.
	*
	* @event OrbitControls#start
	* @type {Object}
	*/
	var _startEvent = { type: "start" };
	/**
	* Fires when an interaction has finished.
	*
	* @event OrbitControls#end
	* @type {Object}
	*/
	var _endEvent = { type: "end" };
	var _ray = new three.Ray();
	var _plane = new three.Plane();
	var _TILT_LIMIT = Math.cos(70 * three.MathUtils.DEG2RAD);
	var _v = new three.Vector3();
	var _twoPI = 2 * Math.PI;
	var _STATE = {
		NONE: -1,
		ROTATE: 0,
		DOLLY: 1,
		PAN: 2,
		TOUCH_ROTATE: 3,
		TOUCH_PAN: 4,
		TOUCH_DOLLY_PAN: 5,
		TOUCH_DOLLY_ROTATE: 6
	};
	var _EPS = 1e-6;
	/**
	* Orbit controls allow the camera to orbit around a target.
	*
	* OrbitControls performs orbiting, dollying (zooming), and panning. Unlike {@link TrackballControls},
	* it maintains the "up" direction `object.up` (+Y by default).
	*
	* - Orbit: Left mouse / touch: one-finger move.
	* - Zoom: Middle mouse, or mousewheel / touch: two-finger spread or squish.
	* - Pan: Right mouse, or left mouse + ctrl/meta/shiftKey, or arrow keys / touch: two-finger move.
	*
	* ```js
	* const controls = new OrbitControls( camera, renderer.domElement );
	*
	* // controls.update() must be called after any manual changes to the camera's transform
	* camera.position.set( 0, 20, 100 );
	* controls.update();
	*
	* function animate() {
	*
	* 	// required if controls.enableDamping or controls.autoRotate are set to true
	* 	controls.update();
	*
	* 	renderer.render( scene, camera );
	*
	* }
	* ```
	*
	* @augments Controls
	* @three_import import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
	*/
	var OrbitControls = class extends three.Controls {
		/**
		* Constructs a new controls instance.
		*
		* @param {Object3D} object - The object that is managed by the controls.
		* @param {?HTMLElement} domElement - The HTML element used for event listeners.
		*/
		constructor(object, domElement = null) {
			super(object, domElement);
			this.state = _STATE.NONE;
			/**
			* The focus point of the controls, the `object` orbits around this.
			* It can be updated manually at any point to change the focus of the controls.
			*
			* @type {Vector3}
			*/
			this.target = new three.Vector3();
			/**
			* The focus point of the `minTargetRadius` and `maxTargetRadius` limits.
			* It can be updated manually at any point to change the center of interest
			* for the `target`.
			*
			* @type {Vector3}
			*/
			this.cursor = new three.Vector3();
			/**
			* How far you can dolly in (perspective camera only).
			*
			* @type {number}
			* @default 0
			*/
			this.minDistance = 0;
			/**
			* How far you can dolly out (perspective camera only).
			*
			* @type {number}
			* @default Infinity
			*/
			this.maxDistance = Infinity;
			/**
			* How far you can zoom in (orthographic camera only).
			*
			* @type {number}
			* @default 0
			*/
			this.minZoom = 0;
			/**
			* How far you can zoom out (orthographic camera only).
			*
			* @type {number}
			* @default Infinity
			*/
			this.maxZoom = Infinity;
			/**
			* How close you can get the target to the 3D `cursor`.
			*
			* @type {number}
			* @default 0
			*/
			this.minTargetRadius = 0;
			/**
			* How far you can move the target from the 3D `cursor`.
			*
			* @type {number}
			* @default Infinity
			*/
			this.maxTargetRadius = Infinity;
			/**
			* How far you can orbit vertically, lower limit. Range is `[0, Math.PI]` radians.
			*
			* @type {number}
			* @default 0
			*/
			this.minPolarAngle = 0;
			/**
			* How far you can orbit vertically, upper limit. Range is `[0, Math.PI]` radians.
			*
			* @type {number}
			* @default Math.PI
			*/
			this.maxPolarAngle = Math.PI;
			/**
			* How far you can orbit horizontally, lower limit. If set, the interval `[ min, max ]`
			* must be a sub-interval of `[ - 2 PI, 2 PI ]`, with `( max - min < 2 PI )`.
			*
			* @type {number}
			* @default -Infinity
			*/
			this.minAzimuthAngle = -Infinity;
			/**
			* How far you can orbit horizontally, upper limit. If set, the interval `[ min, max ]`
			* must be a sub-interval of `[ - 2 PI, 2 PI ]`, with `( max - min < 2 PI )`.
			*
			* @type {number}
			* @default -Infinity
			*/
			this.maxAzimuthAngle = Infinity;
			/**
			* Set to `true` to enable damping (inertia), which can be used to give a sense of weight
			* to the controls. Note that if this is enabled, you must call `update()` in your animation
			* loop.
			*
			* @type {boolean}
			* @default false
			*/
			this.enableDamping = false;
			/**
			* The damping inertia used if `enableDamping` is set to `true`.
			*
			* Note that for this to work, you must call `update()` in your animation loop.
			*
			* @type {number}
			* @default 0.05
			*/
			this.dampingFactor = .05;
			/**
			* Enable or disable zooming (dollying) of the camera.
			*
			* @type {boolean}
			* @default true
			*/
			this.enableZoom = true;
			/**
			* Speed of zooming / dollying.
			*
			* @type {number}
			* @default 1
			*/
			this.zoomSpeed = 1;
			/**
			* Enable or disable horizontal and vertical rotation of the camera.
			*
			* Note that it is possible to disable a single axis by setting the min and max of the
			* `minPolarAngle` or `minAzimuthAngle` to the same value, which will cause the vertical
			* or horizontal rotation to be fixed at that value.
			*
			* @type {boolean}
			* @default true
			*/
			this.enableRotate = true;
			/**
			* Speed of rotation.
			*
			* @type {number}
			* @default 1
			*/
			this.rotateSpeed = 1;
			/**
			* How fast to rotate the camera when the keyboard is used.
			*
			* @type {number}
			* @default 1
			*/
			this.keyRotateSpeed = 1;
			/**
			* Enable or disable camera panning.
			*
			* @type {boolean}
			* @default true
			*/
			this.enablePan = true;
			/**
			* Speed of panning.
			*
			* @type {number}
			* @default 1
			*/
			this.panSpeed = 1;
			/**
			* Defines how the camera's position is translated when panning. If `true`, the camera pans
			* in screen space. Otherwise, the camera pans in the plane orthogonal to the camera's up
			* direction.
			*
			* @type {boolean}
			* @default true
			*/
			this.screenSpacePanning = true;
			/**
			* How fast to pan the camera when the keyboard is used in
			* pixels per keypress.
			*
			* @type {number}
			* @default 7
			*/
			this.keyPanSpeed = 7;
			/**
			* Setting this property to `true` allows to zoom to the cursor's position.
			*
			* @type {boolean}
			* @default false
			*/
			this.zoomToCursor = false;
			/**
			* Set to true to automatically rotate around the target
			*
			* Note that if this is enabled, you must call `update()` in your animation loop.
			* If you want the auto-rotate speed to be independent of the frame rate (the refresh
			* rate of the display), you must pass the time `deltaTime`, in seconds, to `update()`.
			*
			* @type {boolean}
			* @default false
			*/
			this.autoRotate = false;
			/**
			* How fast to rotate around the target if `autoRotate` is `true`. The default  equates to 30 seconds
			* per orbit at 60fps.
			*
			* Note that if `autoRotate` is enabled, you must call `update()` in your animation loop.
			*
			* @type {number}
			* @default 2
			*/
			this.autoRotateSpeed = 2;
			/**
			* This object contains references to the keycodes for controlling camera panning.
			*
			* ```js
			* controls.keys = {
			* 	LEFT: 'ArrowLeft', //left arrow
			* 	UP: 'ArrowUp', // up arrow
			* 	RIGHT: 'ArrowRight', // right arrow
			* 	BOTTOM: 'ArrowDown' // down arrow
			* }
			* ```
			* @type {Object}
			*/
			this.keys = {
				LEFT: "ArrowLeft",
				UP: "ArrowUp",
				RIGHT: "ArrowRight",
				BOTTOM: "ArrowDown"
			};
			/**
			* This object contains references to the mouse actions used by the controls.
			*
			* ```js
			* controls.mouseButtons = {
			* 	LEFT: THREE.MOUSE.ROTATE,
			* 	MIDDLE: THREE.MOUSE.DOLLY,
			* 	RIGHT: THREE.MOUSE.PAN
			* }
			* ```
			* @type {Object}
			*/
			this.mouseButtons = {
				LEFT: three.MOUSE.ROTATE,
				MIDDLE: three.MOUSE.DOLLY,
				RIGHT: three.MOUSE.PAN
			};
			/**
			* This object contains references to the touch actions used by the controls.
			*
			* ```js
			* controls.mouseButtons = {
			* 	ONE: THREE.TOUCH.ROTATE,
			* 	TWO: THREE.TOUCH.DOLLY_PAN
			* }
			* ```
			* @type {Object}
			*/
			this.touches = {
				ONE: three.TOUCH.ROTATE,
				TWO: three.TOUCH.DOLLY_PAN
			};
			/**
			* Used internally by `saveState()` and `reset()`.
			*
			* @type {Vector3}
			*/
			this.target0 = this.target.clone();
			/**
			* Used internally by `saveState()` and `reset()`.
			*
			* @type {Vector3}
			*/
			this.position0 = this.object.position.clone();
			/**
			* Used internally by `saveState()` and `reset()`.
			*
			* @type {number}
			*/
			this.zoom0 = this.object.zoom;
			this._cursorStyle = "auto";
			this._domElementKeyEvents = null;
			this._lastPosition = new three.Vector3();
			this._lastQuaternion = new three.Quaternion();
			this._lastTargetPosition = new three.Vector3();
			this._quat = new three.Quaternion().setFromUnitVectors(object.up, new three.Vector3(0, 1, 0));
			this._quatInverse = this._quat.clone().invert();
			this._spherical = new three.Spherical();
			this._sphericalDelta = new three.Spherical();
			this._scale = 1;
			this._panOffset = new three.Vector3();
			this._rotateStart = new three.Vector2();
			this._rotateEnd = new three.Vector2();
			this._rotateDelta = new three.Vector2();
			this._panStart = new three.Vector2();
			this._panEnd = new three.Vector2();
			this._panDelta = new three.Vector2();
			this._dollyStart = new three.Vector2();
			this._dollyEnd = new three.Vector2();
			this._dollyDelta = new three.Vector2();
			this._dollyDirection = new three.Vector3();
			this._mouse = new three.Vector2();
			this._performCursorZoom = false;
			this._pointers = [];
			this._pointerPositions = {};
			this._controlActive = false;
			this._onPointerMove = onPointerMove.bind(this);
			this._onPointerDown = onPointerDown.bind(this);
			this._onPointerUp = onPointerUp.bind(this);
			this._onContextMenu = onContextMenu.bind(this);
			this._onMouseWheel = onMouseWheel.bind(this);
			this._onKeyDown = onKeyDown.bind(this);
			this._onTouchStart = onTouchStart.bind(this);
			this._onTouchMove = onTouchMove.bind(this);
			this._onMouseDown = onMouseDown.bind(this);
			this._onMouseMove = onMouseMove.bind(this);
			this._interceptControlDown = interceptControlDown.bind(this);
			this._interceptControlUp = interceptControlUp.bind(this);
			if (this.domElement !== null) this.connect(this.domElement);
			this.update();
		}
		/**
		* Defines the visual representation of the cursor.
		*
		* @type {('auto'|'grab')}
		* @default 'auto'
		*/
		set cursorStyle(type) {
			this._cursorStyle = type;
			if (type === "grab") this.domElement.style.cursor = "grab";
			else this.domElement.style.cursor = "auto";
		}
		get cursorStyle() {
			return this._cursorStyle;
		}
		connect(element) {
			super.connect(element);
			this.domElement.addEventListener("pointerdown", this._onPointerDown);
			this.domElement.addEventListener("pointercancel", this._onPointerUp);
			this.domElement.addEventListener("contextmenu", this._onContextMenu);
			this.domElement.addEventListener("wheel", this._onMouseWheel, { passive: false });
			this.domElement.getRootNode().addEventListener("keydown", this._interceptControlDown, {
				passive: true,
				capture: true
			});
			this.domElement.style.touchAction = "none";
		}
		disconnect() {
			this.domElement.removeEventListener("pointerdown", this._onPointerDown);
			this.domElement.ownerDocument.removeEventListener("pointermove", this._onPointerMove);
			this.domElement.ownerDocument.removeEventListener("pointerup", this._onPointerUp);
			this.domElement.removeEventListener("pointercancel", this._onPointerUp);
			this.domElement.removeEventListener("wheel", this._onMouseWheel);
			this.domElement.removeEventListener("contextmenu", this._onContextMenu);
			this.stopListenToKeyEvents();
			this.domElement.getRootNode().removeEventListener("keydown", this._interceptControlDown, { capture: true });
			this.domElement.style.touchAction = "auto";
		}
		dispose() {
			this.disconnect();
		}
		/**
		* Get the current vertical rotation, in radians.
		*
		* @return {number} The current vertical rotation, in radians.
		*/
		getPolarAngle() {
			return this._spherical.phi;
		}
		/**
		* Get the current horizontal rotation, in radians.
		*
		* @return {number} The current horizontal rotation, in radians.
		*/
		getAzimuthalAngle() {
			return this._spherical.theta;
		}
		/**
		* Returns the distance from the camera to the target.
		*
		* @return {number} The distance from the camera to the target.
		*/
		getDistance() {
			return this.object.position.distanceTo(this.target);
		}
		/**
		* Adds key event listeners to the given DOM element.
		* `window` is a recommended argument for using this method.
		*
		* @param {HTMLElement} domElement - The DOM element
		*/
		listenToKeyEvents(domElement) {
			domElement.addEventListener("keydown", this._onKeyDown);
			this._domElementKeyEvents = domElement;
		}
		/**
		* Removes the key event listener previously defined with `listenToKeyEvents()`.
		*/
		stopListenToKeyEvents() {
			if (this._domElementKeyEvents !== null) {
				this._domElementKeyEvents.removeEventListener("keydown", this._onKeyDown);
				this._domElementKeyEvents = null;
			}
		}
		/**
		* Save the current state of the controls. This can later be recovered with `reset()`.
		*/
		saveState() {
			this.target0.copy(this.target);
			this.position0.copy(this.object.position);
			this.zoom0 = this.object.zoom;
		}
		/**
		* Reset the controls to their state from either the last time the `saveState()`
		* was called, or the initial state.
		*/
		reset() {
			this.target.copy(this.target0);
			this.object.position.copy(this.position0);
			this.object.zoom = this.zoom0;
			this.object.updateProjectionMatrix();
			this.dispatchEvent(_changeEvent);
			this.update();
			this.state = _STATE.NONE;
		}
		/**
		* Programmatically pan the camera.
		*
		* @param {number} deltaX - The horizontal pan amount in pixels.
		* @param {number} deltaY - The vertical pan amount in pixels.
		*/
		pan(deltaX, deltaY) {
			this._pan(deltaX, deltaY);
			this.update();
		}
		/**
		* Programmatically dolly in (zoom in for perspective camera).
		*
		* @param {number} dollyScale - The dolly scale factor.
		*/
		dollyIn(dollyScale) {
			this._dollyIn(dollyScale);
			this.update();
		}
		/**
		* Programmatically dolly out (zoom out for perspective camera).
		*
		* @param {number} dollyScale - The dolly scale factor.
		*/
		dollyOut(dollyScale) {
			this._dollyOut(dollyScale);
			this.update();
		}
		/**
		* Programmatically rotate the camera left (around the vertical axis).
		*
		* @param {number} angle - The rotation angle in radians.
		*/
		rotateLeft(angle) {
			this._rotateLeft(angle);
			this.update();
		}
		/**
		* Programmatically rotate the camera up (around the horizontal axis).
		*
		* @param {number} angle - The rotation angle in radians.
		*/
		rotateUp(angle) {
			this._rotateUp(angle);
			this.update();
		}
		update(deltaTime = null) {
			const position = this.object.position;
			_v.copy(position).sub(this.target);
			_v.applyQuaternion(this._quat);
			this._spherical.setFromVector3(_v);
			if (this.autoRotate && this.state === _STATE.NONE) this._rotateLeft(this._getAutoRotationAngle(deltaTime));
			if (this.enableDamping) {
				this._spherical.theta += this._sphericalDelta.theta * this.dampingFactor;
				this._spherical.phi += this._sphericalDelta.phi * this.dampingFactor;
			} else {
				this._spherical.theta += this._sphericalDelta.theta;
				this._spherical.phi += this._sphericalDelta.phi;
			}
			let min = this.minAzimuthAngle;
			let max = this.maxAzimuthAngle;
			if (isFinite(min) && isFinite(max)) {
				if (min < -Math.PI) min += _twoPI;
				else if (min > Math.PI) min -= _twoPI;
				if (max < -Math.PI) max += _twoPI;
				else if (max > Math.PI) max -= _twoPI;
				if (min <= max) this._spherical.theta = Math.max(min, Math.min(max, this._spherical.theta));
				else this._spherical.theta = this._spherical.theta > (min + max) / 2 ? Math.max(min, this._spherical.theta) : Math.min(max, this._spherical.theta);
			}
			this._spherical.phi = Math.max(this.minPolarAngle, Math.min(this.maxPolarAngle, this._spherical.phi));
			this._spherical.makeSafe();
			if (this.enableDamping === true) this.target.addScaledVector(this._panOffset, this.dampingFactor);
			else this.target.add(this._panOffset);
			this.target.sub(this.cursor);
			this.target.clampLength(this.minTargetRadius, this.maxTargetRadius);
			this.target.add(this.cursor);
			let zoomChanged = false;
			if (this.zoomToCursor && this._performCursorZoom || this.object.isOrthographicCamera) this._spherical.radius = this._clampDistance(this._spherical.radius);
			else {
				const prevRadius = this._spherical.radius;
				this._spherical.radius = this._clampDistance(this._spherical.radius * this._scale);
				zoomChanged = prevRadius != this._spherical.radius;
			}
			_v.setFromSpherical(this._spherical);
			_v.applyQuaternion(this._quatInverse);
			position.copy(this.target).add(_v);
			this.object.lookAt(this.target);
			if (this.enableDamping === true) {
				this._sphericalDelta.theta *= 1 - this.dampingFactor;
				this._sphericalDelta.phi *= 1 - this.dampingFactor;
				this._panOffset.multiplyScalar(1 - this.dampingFactor);
			} else {
				this._sphericalDelta.set(0, 0, 0);
				this._panOffset.set(0, 0, 0);
			}
			if (this.zoomToCursor && this._performCursorZoom) {
				let newRadius = null;
				if (this.object.isPerspectiveCamera) {
					const prevRadius = _v.length();
					newRadius = this._clampDistance(prevRadius * this._scale);
					const radiusDelta = prevRadius - newRadius;
					this.object.position.addScaledVector(this._dollyDirection, radiusDelta);
					this.object.updateMatrixWorld();
					zoomChanged = !!radiusDelta;
				} else if (this.object.isOrthographicCamera) {
					const mouseBefore = new three.Vector3(this._mouse.x, this._mouse.y, 0);
					mouseBefore.unproject(this.object);
					const prevZoom = this.object.zoom;
					this.object.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.object.zoom / this._scale));
					this.object.updateProjectionMatrix();
					zoomChanged = prevZoom !== this.object.zoom;
					const mouseAfter = new three.Vector3(this._mouse.x, this._mouse.y, 0);
					mouseAfter.unproject(this.object);
					this.object.position.sub(mouseAfter).add(mouseBefore);
					this.object.updateMatrixWorld();
					newRadius = _v.length();
				} else {
					console.warn("WARNING: OrbitControls.js encountered an unknown camera type - zoom to cursor disabled.");
					this.zoomToCursor = false;
				}
				if (newRadius !== null) if (this.screenSpacePanning) this.target.set(0, 0, -1).transformDirection(this.object.matrix).multiplyScalar(newRadius).add(this.object.position);
				else {
					_ray.origin.copy(this.object.position);
					_ray.direction.set(0, 0, -1).transformDirection(this.object.matrix);
					if (Math.abs(this.object.up.dot(_ray.direction)) < _TILT_LIMIT) this.object.lookAt(this.target);
					else {
						_plane.setFromNormalAndCoplanarPoint(this.object.up, this.target);
						_ray.intersectPlane(_plane, this.target);
					}
				}
			} else if (this.object.isOrthographicCamera) {
				const prevZoom = this.object.zoom;
				this.object.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.object.zoom / this._scale));
				if (prevZoom !== this.object.zoom) {
					this.object.updateProjectionMatrix();
					zoomChanged = true;
				}
			}
			this._scale = 1;
			this._performCursorZoom = false;
			if (zoomChanged || this._lastPosition.distanceToSquared(this.object.position) > _EPS || 8 * (1 - this._lastQuaternion.dot(this.object.quaternion)) > _EPS || this._lastTargetPosition.distanceToSquared(this.target) > _EPS) {
				this.dispatchEvent(_changeEvent);
				this._lastPosition.copy(this.object.position);
				this._lastQuaternion.copy(this.object.quaternion);
				this._lastTargetPosition.copy(this.target);
				return true;
			}
			return false;
		}
		_getAutoRotationAngle(deltaTime) {
			if (deltaTime !== null) return _twoPI / 60 * this.autoRotateSpeed * deltaTime;
			else return _twoPI / 60 / 60 * this.autoRotateSpeed;
		}
		_getZoomScale(delta) {
			const normalizedDelta = Math.abs(delta * .01);
			return Math.pow(.95, this.zoomSpeed * normalizedDelta);
		}
		_rotateLeft(angle) {
			this._sphericalDelta.theta -= angle;
		}
		_rotateUp(angle) {
			this._sphericalDelta.phi -= angle;
		}
		_panLeft(distance, objectMatrix) {
			_v.setFromMatrixColumn(objectMatrix, 0);
			_v.multiplyScalar(-distance);
			this._panOffset.add(_v);
		}
		_panUp(distance, objectMatrix) {
			if (this.screenSpacePanning === true) _v.setFromMatrixColumn(objectMatrix, 1);
			else {
				_v.setFromMatrixColumn(objectMatrix, 0);
				_v.crossVectors(this.object.up, _v);
			}
			_v.multiplyScalar(distance);
			this._panOffset.add(_v);
		}
		_pan(deltaX, deltaY) {
			const element = this.domElement;
			if (this.object.isPerspectiveCamera) {
				const position = this.object.position;
				_v.copy(position).sub(this.target);
				let targetDistance = _v.length();
				targetDistance *= Math.tan(this.object.fov / 2 * Math.PI / 180);
				this._panLeft(2 * deltaX * targetDistance / element.clientHeight, this.object.matrix);
				this._panUp(2 * deltaY * targetDistance / element.clientHeight, this.object.matrix);
			} else if (this.object.isOrthographicCamera) {
				this._panLeft(deltaX * (this.object.right - this.object.left) / this.object.zoom / element.clientWidth, this.object.matrix);
				this._panUp(deltaY * (this.object.top - this.object.bottom) / this.object.zoom / element.clientHeight, this.object.matrix);
			} else {
				console.warn("WARNING: OrbitControls.js encountered an unknown camera type - pan disabled.");
				this.enablePan = false;
			}
		}
		_dollyOut(dollyScale) {
			if (this.object.isPerspectiveCamera || this.object.isOrthographicCamera) this._scale /= dollyScale;
			else {
				console.warn("WARNING: OrbitControls.js encountered an unknown camera type - dolly/zoom disabled.");
				this.enableZoom = false;
			}
		}
		_dollyIn(dollyScale) {
			if (this.object.isPerspectiveCamera || this.object.isOrthographicCamera) this._scale *= dollyScale;
			else {
				console.warn("WARNING: OrbitControls.js encountered an unknown camera type - dolly/zoom disabled.");
				this.enableZoom = false;
			}
		}
		_updateZoomParameters(x, y) {
			if (!this.zoomToCursor) return;
			this._performCursorZoom = true;
			const rect = this.domElement.getBoundingClientRect();
			const dx = x - rect.left;
			const dy = y - rect.top;
			const w = rect.width;
			const h = rect.height;
			this._mouse.x = dx / w * 2 - 1;
			this._mouse.y = -(dy / h) * 2 + 1;
			this._dollyDirection.set(this._mouse.x, this._mouse.y, 1).unproject(this.object).sub(this.object.position).normalize();
		}
		_clampDistance(dist) {
			return Math.max(this.minDistance, Math.min(this.maxDistance, dist));
		}
		_handleMouseDownRotate(event) {
			this._rotateStart.set(event.clientX, event.clientY);
		}
		_handleMouseDownDolly(event) {
			this._updateZoomParameters(event.clientX, event.clientX);
			this._dollyStart.set(event.clientX, event.clientY);
		}
		_handleMouseDownPan(event) {
			this._panStart.set(event.clientX, event.clientY);
		}
		_handleMouseMoveRotate(event) {
			this._rotateEnd.set(event.clientX, event.clientY);
			this._rotateDelta.subVectors(this._rotateEnd, this._rotateStart).multiplyScalar(this.rotateSpeed);
			const element = this.domElement;
			this._rotateLeft(_twoPI * this._rotateDelta.x / element.clientHeight);
			this._rotateUp(_twoPI * this._rotateDelta.y / element.clientHeight);
			this._rotateStart.copy(this._rotateEnd);
			this.update();
		}
		_handleMouseMoveDolly(event) {
			this._dollyEnd.set(event.clientX, event.clientY);
			this._dollyDelta.subVectors(this._dollyEnd, this._dollyStart);
			if (this._dollyDelta.y > 0) this._dollyOut(this._getZoomScale(this._dollyDelta.y));
			else if (this._dollyDelta.y < 0) this._dollyIn(this._getZoomScale(this._dollyDelta.y));
			this._dollyStart.copy(this._dollyEnd);
			this.update();
		}
		_handleMouseMovePan(event) {
			this._panEnd.set(event.clientX, event.clientY);
			this._panDelta.subVectors(this._panEnd, this._panStart).multiplyScalar(this.panSpeed);
			this._pan(this._panDelta.x, this._panDelta.y);
			this._panStart.copy(this._panEnd);
			this.update();
		}
		_handleMouseWheel(event) {
			this._updateZoomParameters(event.clientX, event.clientY);
			if (event.deltaY < 0) this._dollyIn(this._getZoomScale(event.deltaY));
			else if (event.deltaY > 0) this._dollyOut(this._getZoomScale(event.deltaY));
			this.update();
		}
		_handleKeyDown(event) {
			let needsUpdate = false;
			switch (event.code) {
				case this.keys.UP:
					if (event.ctrlKey || event.metaKey || event.shiftKey) {
						if (this.enableRotate) this._rotateUp(_twoPI * this.keyRotateSpeed / this.domElement.clientHeight);
					} else if (this.enablePan) this._pan(0, this.keyPanSpeed);
					needsUpdate = true;
					break;
				case this.keys.BOTTOM:
					if (event.ctrlKey || event.metaKey || event.shiftKey) {
						if (this.enableRotate) this._rotateUp(-_twoPI * this.keyRotateSpeed / this.domElement.clientHeight);
					} else if (this.enablePan) this._pan(0, -this.keyPanSpeed);
					needsUpdate = true;
					break;
				case this.keys.LEFT:
					if (event.ctrlKey || event.metaKey || event.shiftKey) {
						if (this.enableRotate) this._rotateLeft(_twoPI * this.keyRotateSpeed / this.domElement.clientHeight);
					} else if (this.enablePan) this._pan(this.keyPanSpeed, 0);
					needsUpdate = true;
					break;
				case this.keys.RIGHT:
					if (event.ctrlKey || event.metaKey || event.shiftKey) {
						if (this.enableRotate) this._rotateLeft(-_twoPI * this.keyRotateSpeed / this.domElement.clientHeight);
					} else if (this.enablePan) this._pan(-this.keyPanSpeed, 0);
					needsUpdate = true;
					break;
			}
			if (needsUpdate) {
				event.preventDefault();
				this.update();
			}
		}
		_handleTouchStartRotate(event) {
			if (this._pointers.length === 1) this._rotateStart.set(event.pageX, event.pageY);
			else {
				const position = this._getSecondPointerPosition(event);
				const x = .5 * (event.pageX + position.x);
				const y = .5 * (event.pageY + position.y);
				this._rotateStart.set(x, y);
			}
		}
		_handleTouchStartPan(event) {
			if (this._pointers.length === 1) this._panStart.set(event.pageX, event.pageY);
			else {
				const position = this._getSecondPointerPosition(event);
				const x = .5 * (event.pageX + position.x);
				const y = .5 * (event.pageY + position.y);
				this._panStart.set(x, y);
			}
		}
		_handleTouchStartDolly(event) {
			const position = this._getSecondPointerPosition(event);
			const dx = event.pageX - position.x;
			const dy = event.pageY - position.y;
			const distance = Math.sqrt(dx * dx + dy * dy);
			this._dollyStart.set(0, distance);
		}
		_handleTouchStartDollyPan(event) {
			if (this.enableZoom) this._handleTouchStartDolly(event);
			if (this.enablePan) this._handleTouchStartPan(event);
		}
		_handleTouchStartDollyRotate(event) {
			if (this.enableZoom) this._handleTouchStartDolly(event);
			if (this.enableRotate) this._handleTouchStartRotate(event);
		}
		_handleTouchMoveRotate(event) {
			if (this._pointers.length == 1) this._rotateEnd.set(event.pageX, event.pageY);
			else {
				const position = this._getSecondPointerPosition(event);
				const x = .5 * (event.pageX + position.x);
				const y = .5 * (event.pageY + position.y);
				this._rotateEnd.set(x, y);
			}
			this._rotateDelta.subVectors(this._rotateEnd, this._rotateStart).multiplyScalar(this.rotateSpeed);
			const element = this.domElement;
			this._rotateLeft(_twoPI * this._rotateDelta.x / element.clientHeight);
			this._rotateUp(_twoPI * this._rotateDelta.y / element.clientHeight);
			this._rotateStart.copy(this._rotateEnd);
		}
		_handleTouchMovePan(event) {
			if (this._pointers.length === 1) this._panEnd.set(event.pageX, event.pageY);
			else {
				const position = this._getSecondPointerPosition(event);
				const x = .5 * (event.pageX + position.x);
				const y = .5 * (event.pageY + position.y);
				this._panEnd.set(x, y);
			}
			this._panDelta.subVectors(this._panEnd, this._panStart).multiplyScalar(this.panSpeed);
			this._pan(this._panDelta.x, this._panDelta.y);
			this._panStart.copy(this._panEnd);
		}
		_handleTouchMoveDolly(event) {
			const position = this._getSecondPointerPosition(event);
			const dx = event.pageX - position.x;
			const dy = event.pageY - position.y;
			const distance = Math.sqrt(dx * dx + dy * dy);
			this._dollyEnd.set(0, distance);
			this._dollyDelta.set(0, Math.pow(this._dollyEnd.y / this._dollyStart.y, this.zoomSpeed));
			this._dollyOut(this._dollyDelta.y);
			this._dollyStart.copy(this._dollyEnd);
			const centerX = (event.pageX + position.x) * .5;
			const centerY = (event.pageY + position.y) * .5;
			this._updateZoomParameters(centerX, centerY);
		}
		_handleTouchMoveDollyPan(event) {
			if (this.enableZoom) this._handleTouchMoveDolly(event);
			if (this.enablePan) this._handleTouchMovePan(event);
		}
		_handleTouchMoveDollyRotate(event) {
			if (this.enableZoom) this._handleTouchMoveDolly(event);
			if (this.enableRotate) this._handleTouchMoveRotate(event);
		}
		_addPointer(event) {
			this._pointers.push(event.pointerId);
		}
		_removePointer(event) {
			delete this._pointerPositions[event.pointerId];
			for (let i = 0; i < this._pointers.length; i++) if (this._pointers[i] == event.pointerId) {
				this._pointers.splice(i, 1);
				return;
			}
		}
		_isTrackingPointer(event) {
			for (let i = 0; i < this._pointers.length; i++) if (this._pointers[i] == event.pointerId) return true;
			return false;
		}
		_trackPointer(event) {
			let position = this._pointerPositions[event.pointerId];
			if (position === void 0) {
				position = new three.Vector2();
				this._pointerPositions[event.pointerId] = position;
			}
			position.set(event.pageX, event.pageY);
		}
		_getSecondPointerPosition(event) {
			const pointerId = event.pointerId === this._pointers[0] ? this._pointers[1] : this._pointers[0];
			return this._pointerPositions[pointerId];
		}
		_customWheelEvent(event) {
			const mode = event.deltaMode;
			const newEvent = {
				clientX: event.clientX,
				clientY: event.clientY,
				deltaY: event.deltaY
			};
			switch (mode) {
				case 1:
					newEvent.deltaY *= 16;
					break;
				case 2:
					newEvent.deltaY *= 100;
					break;
			}
			if (event.ctrlKey && !this._controlActive) newEvent.deltaY *= 10;
			return newEvent;
		}
	};
	function onPointerDown(event) {
		if (this.enabled === false) return;
		if (this._pointers.length === 0) {
			this.domElement.setPointerCapture(event.pointerId);
			this.domElement.ownerDocument.addEventListener("pointermove", this._onPointerMove);
			this.domElement.ownerDocument.addEventListener("pointerup", this._onPointerUp);
		}
		if (this._isTrackingPointer(event)) return;
		this._addPointer(event);
		if (event.pointerType === "touch") this._onTouchStart(event);
		else this._onMouseDown(event);
		if (this._cursorStyle === "grab") this.domElement.style.cursor = "grabbing";
	}
	function onPointerMove(event) {
		if (this.enabled === false) return;
		if (event.pointerType === "touch") this._onTouchMove(event);
		else this._onMouseMove(event);
	}
	function onPointerUp(event) {
		this._removePointer(event);
		switch (this._pointers.length) {
			case 0:
				this.domElement.releasePointerCapture(event.pointerId);
				this.domElement.ownerDocument.removeEventListener("pointermove", this._onPointerMove);
				this.domElement.ownerDocument.removeEventListener("pointerup", this._onPointerUp);
				this.dispatchEvent(_endEvent);
				this.state = _STATE.NONE;
				if (this._cursorStyle === "grab") this.domElement.style.cursor = "grab";
				break;
			case 1:
				const pointerId = this._pointers[0];
				const position = this._pointerPositions[pointerId];
				this._onTouchStart({
					pointerId,
					pageX: position.x,
					pageY: position.y
				});
				break;
		}
	}
	function onMouseDown(event) {
		let mouseAction;
		switch (event.button) {
			case 0:
				mouseAction = this.mouseButtons.LEFT;
				break;
			case 1:
				mouseAction = this.mouseButtons.MIDDLE;
				break;
			case 2:
				mouseAction = this.mouseButtons.RIGHT;
				break;
			default: mouseAction = -1;
		}
		switch (mouseAction) {
			case three.MOUSE.DOLLY:
				if (this.enableZoom === false) return;
				this._handleMouseDownDolly(event);
				this.state = _STATE.DOLLY;
				break;
			case three.MOUSE.ROTATE:
				if (event.ctrlKey || event.metaKey || event.shiftKey) {
					if (this.enablePan === false) return;
					this._handleMouseDownPan(event);
					this.state = _STATE.PAN;
				} else {
					if (this.enableRotate === false) return;
					this._handleMouseDownRotate(event);
					this.state = _STATE.ROTATE;
				}
				break;
			case three.MOUSE.PAN:
				if (event.ctrlKey || event.metaKey || event.shiftKey) {
					if (this.enableRotate === false) return;
					this._handleMouseDownRotate(event);
					this.state = _STATE.ROTATE;
				} else {
					if (this.enablePan === false) return;
					this._handleMouseDownPan(event);
					this.state = _STATE.PAN;
				}
				break;
			default: this.state = _STATE.NONE;
		}
		if (this.state !== _STATE.NONE) this.dispatchEvent(_startEvent);
	}
	function onMouseMove(event) {
		switch (this.state) {
			case _STATE.ROTATE:
				if (this.enableRotate === false) return;
				this._handleMouseMoveRotate(event);
				break;
			case _STATE.DOLLY:
				if (this.enableZoom === false) return;
				this._handleMouseMoveDolly(event);
				break;
			case _STATE.PAN:
				if (this.enablePan === false) return;
				this._handleMouseMovePan(event);
				break;
		}
	}
	function onMouseWheel(event) {
		if (this.enabled === false || this.enableZoom === false || this.state !== _STATE.NONE) return;
		event.preventDefault();
		this.dispatchEvent(_startEvent);
		this._handleMouseWheel(this._customWheelEvent(event));
		this.dispatchEvent(_endEvent);
	}
	function onKeyDown(event) {
		if (this.enabled === false) return;
		this._handleKeyDown(event);
	}
	function onTouchStart(event) {
		this._trackPointer(event);
		switch (this._pointers.length) {
			case 1:
				switch (this.touches.ONE) {
					case three.TOUCH.ROTATE:
						if (this.enableRotate === false) return;
						this._handleTouchStartRotate(event);
						this.state = _STATE.TOUCH_ROTATE;
						break;
					case three.TOUCH.PAN:
						if (this.enablePan === false) return;
						this._handleTouchStartPan(event);
						this.state = _STATE.TOUCH_PAN;
						break;
					default: this.state = _STATE.NONE;
				}
				break;
			case 2:
				switch (this.touches.TWO) {
					case three.TOUCH.DOLLY_PAN:
						if (this.enableZoom === false && this.enablePan === false) return;
						this._handleTouchStartDollyPan(event);
						this.state = _STATE.TOUCH_DOLLY_PAN;
						break;
					case three.TOUCH.DOLLY_ROTATE:
						if (this.enableZoom === false && this.enableRotate === false) return;
						this._handleTouchStartDollyRotate(event);
						this.state = _STATE.TOUCH_DOLLY_ROTATE;
						break;
					default: this.state = _STATE.NONE;
				}
				break;
			default: this.state = _STATE.NONE;
		}
		if (this.state !== _STATE.NONE) this.dispatchEvent(_startEvent);
	}
	function onTouchMove(event) {
		this._trackPointer(event);
		switch (this.state) {
			case _STATE.TOUCH_ROTATE:
				if (this.enableRotate === false) return;
				this._handleTouchMoveRotate(event);
				this.update();
				break;
			case _STATE.TOUCH_PAN:
				if (this.enablePan === false) return;
				this._handleTouchMovePan(event);
				this.update();
				break;
			case _STATE.TOUCH_DOLLY_PAN:
				if (this.enableZoom === false && this.enablePan === false) return;
				this._handleTouchMoveDollyPan(event);
				this.update();
				break;
			case _STATE.TOUCH_DOLLY_ROTATE:
				if (this.enableZoom === false && this.enableRotate === false) return;
				this._handleTouchMoveDollyRotate(event);
				this.update();
				break;
			default: this.state = _STATE.NONE;
		}
	}
	function onContextMenu(event) {
		if (this.enabled === false) return;
		event.preventDefault();
	}
	function interceptControlDown(event) {
		if (event.key === "Control") {
			this._controlActive = true;
			this.domElement.getRootNode().addEventListener("keyup", this._interceptControlUp, {
				passive: true,
				capture: true
			});
		}
	}
	function interceptControlUp(event) {
		if (event.key === "Control") {
			this._controlActive = false;
			this.domElement.getRootNode().removeEventListener("keyup", this._interceptControlUp, {
				passive: true,
				capture: true
			});
		}
	}
	//#endregion
	//#region src/lib/rendering/cellLighting.ts
	/**
	* Alpha of a closed door cell's texels, which tells the shader (and
	* `sampleCellLighting`) to switch sides at the middle of the cell instead of
	* blending across the pane. Every other texel has alpha 1.
	*/
	var DOOR_NS_ALPHA = 0;
	var DOOR_EW_ALPHA = -1;
	var CORNER_DX = [
		-1,
		1,
		-1,
		1
	];
	var CORNER_DZ = [
		-1,
		-1,
		1,
		1
	];
	/**
	* Fill `out` (RGBA floats, `2*width` by `2*height` texels) with the light at
	* each open cell's four corners. Cell (x, z) owns texels (2x, 2z) north-west,
	* (2x+1, 2z) north-east, (2x, 2z+1) south-west and (2x+1, 2z+1) south-east.
	* Solid cells get 0. Alpha is 1, except in closed doors (see `CellLightKind`).
	*
	* A corner is shared by up to four cells. Its light is the falloff at that
	* point, scaled by how many of the cells there can see the light, counting only
	* cells joined to this one by a shared side. So neighbouring open cells agree
	* on their shared corners (no seams), and two cells that touch only diagonally
	* between two blocking ones stay apart (no leaks). A closed door's
	* corners are those of the open cell on that side of it.
	*
	* Lights outside the grid, or whose brightness or radius isn't a finite number
	* above 0, are skipped. A light's own cell never blocks it. `kindAt` is only
	* called for cells inside the grid.
	*/
	function computeCellLighting(out, width, height, lights, kindAt) {
		out.fill(0);
		for (let i = 3; i < out.length; i += 4) out[i] = 1;
		const usable = lights.filter((l) => l.x >= 0 && l.z >= 0 && l.x < width && l.z < height && Number.isFinite(l.brightness) && l.brightness > 0 && Number.isFinite(l.radius) && l.radius > 0);
		if (usable.length === 0) return;
		const W = width + 2;
		const blocks = new Uint8Array(W * (height + 2)).fill(1);
		const doors = [];
		for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) {
			const kind = kindAt(x, z);
			blocks[(z + 1) * W + x + 1] = kind === "open" ? 0 : 1;
			if (kind === "doorNS" || kind === "doorEW") doors.push({
				x,
				z,
				ns: kind === "doorNS"
			});
		}
		const seen = new Int32Array(blocks.length);
		const lit = new Int32Array(blocks.length);
		const queue = [];
		usable.forEach((light, index) => {
			const n = index + 1;
			const lx = Math.floor(light.x);
			const lz = Math.floor(light.z);
			const reach = Math.ceil(light.radius) + 1;
			computeFov(lx, lz, {
				radius: Math.min(reach, width + height),
				isOpaque: (x, z) => x < 0 || z < 0 || x >= width || z >= height || blocks[(z + 1) * W + x + 1] === 1,
				visit: (x, z) => {
					if (x >= 0 && z >= 0 && x < width && z < height) seen[(z + 1) * W + x + 1] = n;
				}
			});
			const start = (lz + 1) * W + lx + 1;
			lit[start] = n;
			queue.length = 0;
			queue.push(start);
			for (let q = 0; q < queue.length; q++) {
				const c = queue[q];
				for (const next of [
					c - 1,
					c + 1,
					c - W,
					c + W
				]) {
					if (seen[next] !== n || lit[next] === n || blocks[next]) continue;
					lit[next] = n;
					queue.push(next);
				}
			}
			const [r, g, b] = light.color.map((c) => Number.isFinite(c) ? Math.max(0, c) * light.brightness : 0);
			const x0 = Math.max(0, lx - reach), x1 = Math.min(width - 1, lx + reach);
			const z0 = Math.max(0, lz - reach), z1 = Math.min(height - 1, lz + reach);
			for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
				const c = (z + 1) * W + x + 1;
				if (blocks[c]) continue;
				for (let k = 0; k < 4; k++) {
					const dx = CORNER_DX[k];
					const dz = CORNER_DZ[k] * W;
					const sideX = blocks[c + dx] === 0;
					const sideZ = blocks[c + dz] === 0;
					const diag = (sideX || sideZ) && blocks[c + dx + dz] === 0;
					let cells = 1;
					let count = lit[c] === n ? 1 : 0;
					if (sideX) {
						cells++;
						if (lit[c + dx] === n) count++;
					}
					if (sideZ) {
						cells++;
						if (lit[c + dz] === n) count++;
					}
					if (diag) {
						cells++;
						if (lit[c + dx + dz] === n) count++;
					}
					if (count === 0) continue;
					const px = x + (k & 1) - (lx + .5);
					const pz = z + (k >> 1) - (lz + .5);
					const t = 1 - Math.sqrt(px * px + pz * pz) / light.radius;
					if (t <= 0) continue;
					const f = t * t * (3 - 2 * t) * count / cells;
					const o = ((2 * z + (k >> 1)) * 2 * width + 2 * x + (k & 1)) * 4;
					out[o] = out[o] + r * f;
					out[o + 1] = out[o + 1] + g * f;
					out[o + 2] = out[o + 2] + b * f;
				}
			}
		});
		const texel = (x, z) => (z * 2 * width + x) * 4;
		for (const { x, z, ns } of doors) for (let k = 0; k < 4; k++) {
			const tx = 2 * x + (k & 1);
			const tz = 2 * z + (k >> 1);
			const to = texel(tx, tz);
			out[to + 3] = ns ? DOOR_NS_ALPHA : DOOR_EW_ALPHA;
			const fx = ns ? tx : tx + CORNER_DX[k];
			const fz = ns ? tz + CORNER_DZ[k] : tz;
			if (blocks[((fz >> 1) + 1) * W + (fx >> 1) + 1]) continue;
			const from = texel(fx, fz);
			for (let ch = 0; ch < 3; ch++) out[to + ch] = out[from + ch];
		}
	}
	/**
	* The light at a point, from a map filled by `computeCellLighting`. `x` and `z`
	* are in cells (2.5 is the middle of cell 2). Blends the cell's own four
	* corners only; in a closed door, only those on the point's side of the pane.
	* Outside the grid gives `[0, 0, 0]`.
	*/
	function sampleCellLighting(map, width, height, x, z) {
		if (!(x >= 0 && z >= 0 && x < width && z < height)) return [
			0,
			0,
			0
		];
		const cx = Math.floor(x);
		const cz = Math.floor(z);
		let u = x - cx;
		let v = z - cz;
		const nw = (2 * cz * 2 * width + 2 * cx) * 4;
		const sw = nw + 2 * width * 4;
		const alpha = map[nw + 3];
		if (alpha === DOOR_NS_ALPHA) v = v < .5 ? 0 : 1;
		else if (alpha === DOOR_EW_ALPHA) u = u < .5 ? 0 : 1;
		const at = (ch) => (map[nw + ch] * (1 - u) + map[nw + 4 + ch] * u) * (1 - v) + (map[sw + ch] * (1 - u) + map[sw + 4 + ch] * u) * v;
		return [
			at(0),
			at(1),
			at(2)
		];
	}
	/**
	* GLSL: `vec3 cellLightRgb(vec2 uv)` reads the light map at a UV that stays
	* inside one cell's four texels. Closed doors (see `DOOR_NS_ALPHA`) are read a
	* second time, snapped to the fragment's side of the pane.
	* Needs `uCellLight` and `uCellLightGrid`.
	*/
	var CELL_LIGHT_GLSL = `
vec3 cellLightRgb(vec2 uv) {
  vec4 lit = texture2D(uCellLight, uv);
  if (lit.a > 0.5) return lit.rgb;
  vec2 size = 2.0 * uCellLightGrid;
  vec2 p    = uv * size - 0.5;             // 2 * cell + place in the cell (0..1)
  vec2 base = 2.0 * floor(p * 0.5 + 0.25);
  vec2 at   = p - base;
  if (lit.a > -0.5) at.y = step(0.5, at.y);
  else              at.x = step(0.5, at.x);
  return texture2D(uCellLight, (base + at + 0.5) / size).rgb;
}
`;
	//#endregion
	//#region src/lib/rendering/basicLighting.ts
	/**
	* basicLighting.ts
	*
	* GLSL shader chunks for the dungeon atlas renderer. Two lighting passes run
	* in sequence in the fragment shader, both always active when an atlas is used:
	*
	*   1. Ambient occlusion (AO) — baked per-face corner values darken geometry
	*      where walls, floors, and ceilings meet. Intensity is controlled by the
	*      uAoIntensity uniform (0 = disabled, 1 = maximum darkening). Set via
	*      ambientOcclusion option on createDungeonRenderer. With uAoCornerMode = 1
	*      (ambientOcclusionMode: "corners") the corner values are 0 only at real
	*      inner corners and the shade is worked out per fragment, fading out over
	*      half a cell, so flat walls and corridor floors keep full brightness.
	*
	*   2. Directional surface lighting — a per-surface brightness multiplier that
	*      makes depth and orientation readable without dynamic lights:
	*        - Walls: 0.9–1.1, scaled by abs(dot(face_normal, camera_forward)).
	*          Walls you face head-on are brighter (1.1); side walls are darker (0.9).
	*        - Floor: fixed 0.85
	*        - Ceiling: fixed 0.95
	*      This is always on; there is no runtime toggle.
	*
	*   3. Bump lighting (only when the material defines NORMAL_MAP) — a torch
	*      raised above the camera shades each texel by its tangent-space normal
	*      from uNormalAtlas (scaled by uBumpAmount) relative to the flat face.
	*      Flat texels and amount 0 are an exact no-op. Without the define the
	*      shader is the same as before.
	*
	* When the material defines PALETTE_BANDS ('paletteBands' lighting mode), all
	* of the above — plus scene lights, sky tint and smooth fog — are skipped.
	* Every sampled tile is instead swapped for its light-level variant (see
	* paletteBands.ts), overlays composite with a binary alpha test, and dark
	* cells are drawn flat in uFogColor, so only palette colours reach the screen.
	*
	* WebGL attribute slot budget: 16 total.
	*   Built-ins used by Three.js InstancedMesh:
	*     position (1) + uv (1) + instanceMatrix/mat4 (4) = 6
	*   Custom attributes: aUvRect(1) + aSurface(1) + aAoCorners(1) + aCellFace(1) + aRowIndex(1) + aTileId(1) = 6
	*   Total used: 12 / 16 — 4 slots remain for future attributes.
	*   (NORMAL_MAP adds no attributes: its tangent frame comes from the instance
	*   matrix, passed to the fragment shader as 3 vec3 varyings.)
	*   Each vec2/vec3/vec4 attribute occupies exactly 1 WebGL slot regardless of component count.
	*/
	/**
	* Atlas vertex shader.
	*
	* Responsibilities (in order):
	*   1. Clip UV height for partial-height skirt panels (aSurface.z = uvHeightScale).
	*   2. Select the AO corner value for this vertex from aAoCorners, and pass all
	*      four corners and the raw UV through for the per-fragment corner mode.
	*   3. Rotate the tile UV in 90° steps (aSurface.y = uvRotation).
	*   4. Map local UV into the atlas rect (aUvRect.xy = origin, aUvRect.zw = size).
	*   5. Compute cell-relative overlay UV (aCellFace.xy / uDungeonSize).
	*   6. (Height offset removed — now baked into instance matrices upstream.)
	*   7. Compute vFacingLight: fixed for floors/ceilings, dot-product for walls.
	*   8. Output fog distance as eye-space length.
	*   9. Pass the row index through for per-row base overrides.
	*  10. Pass the base tile ID, the light-grid UV (the open cell the face is
	*      lit from) and a wall flag through for 'paletteBands' lighting.
	*  11. With NORMAL_MAP defined: the view-space tangent frame (texture +u,
	*      texture +v, face normal) for the bump shade, turned by the UV rotation.
	*/
	var BASIC_ATLAS_VERT = `
// ── Per-instance atlas UV rect ────────────────────────────────────────────────
// Atlas tile UV rect packed as a single vec4 (1 slot).
//   .xy = rect origin (uvX, uvY)   .zw = rect size (uvW, uvH)
// Packing four floats into one vec4 saves 3 attribute slots vs. separate floats.
attribute vec4 aUvRect;

// ── Per-instance geometry + UV transform ─────────────────────────────────────
// Three per-face scalars packed into one vec3 (1 slot, saves 2 vs. 3 floats).
//   .x = heightOffset   — formerly a world-space Y shift; now baked into instance matrix (not read by shader)
//   .y = uvRotation     — UV rotation index: 0=0°, 1=90°CCW, 2=180°, 3=270°CCW
//   .z = uvHeightScale  — fraction of tile height to show, top-aligned [0,1];
//                         skirt panels use < 1 so brick rows keep aspect ratio
attribute vec4 aSurface;

// ── Per-instance overlay / lighting data ─────────────────────────────────────
// Pre-baked ambient-occlusion corner values in face-local UV order:
//   .x = top-left (uv 0,1), .y = top-right (uv 1,1)
//   .z = bot-left (uv 0,0), .w = bot-right (uv 1,0)
// Each component in [0,1]: 1 = fully lit, 0 = fully occluded.
// Computed once at dungeon-build time from the solid map; see computeFaceAO().
// Floors/ceilings use 8-neighbour sampling; walls use the two horizontal
// neighbours on each side. Skirt faces default to 1.0 (always fully lit).
attribute vec4 aAoCorners;

// Grid cell + face normal packed as a single vec4 (1 slot, saves 1 vs. 2×vec2).
//   .xy = grid cell (column, row) — used to index into uOverlayLookup
//   .zw = XZ outward face normal  — non-zero only for wall faces:
//           North (0, 1)  South (0,-1)  West (1, 0)  East (-1, 0)
//         Floor/ceiling carry (0,0) and use uSurfaceLight directly.
attribute vec4 aCellFace;

// Per-instance row index for skirt and panel geometry (1 slot).
// 0 = row closest to the anchor point (wall top for sky panels and ceil skirts,
// wall bottom for floor skirts, ceiling for ceiling panels). Unused faces get 0.
// Used by the fragment shader to select the base override for that row.
attribute float aRowIndex;

// Per-instance atlas tile ID of the base texture (1 slot). -1 = unknown.
// Only read when PALETTE_BANDS is defined, to swap in light-level variants.
attribute float aTileId;

// Per-instance multiply tint (1 slot): .rgb = colour 0..1, .a = strength 0..1.
// Zero strength = untinted. buildInstancedMesh always supplies it (zeros).
attribute vec4 aTint;

// ── Uniforms ──────────────────────────────────────────────────────────────────
// Width and height of the dungeon grid in cells. Used to normalise aCellFace.xy
// into [0,1] UV space for the overlay lookup texture.
uniform vec2 uDungeonSize;

// Dungeon grid size for the palette-band light-level lookup. Kept separate from
// uDungeonSize because door materials never receive a real uDungeonSize.
uniform vec2 uLightGridSize;

// Camera forward direction projected onto the XZ plane, updated every RAF tick.
// Computed in dungeonRenderer.ts as (-sin(curYaw), -cos(curYaw)).
// Only read by the directional-lighting branch (uSurfaceLight < 0).
uniform vec2 uCamDir;

// Directional surface lighting mode per material:
//   >= 0 : fixed brightness multiplier applied to all pixels on this surface
//           (floor and ceiling use this path; value set via surfaceLighting option)
//    < 0 : use the camera-angle formula for walls/skirts (see uWallLightMin/Max)
uniform float uSurfaceLight;

// Wall directional lighting range. Only used when uSurfaceLight < 0.
//   uWallLightMin : brightness when wall normal is perpendicular to camera (side wall)
//   uWallLightMax : brightness when wall normal is parallel   to camera (facing wall)
// Formula: vFacingLight = uWallLightMin + abs(dot(aCellFace.zw, uCamDir)) * (uWallLightMax - uWallLightMin)
// Defaults: min=0.9, max=1.1  →  range [0.9, 1.1]
uniform float uWallLightMin;
uniform float uWallLightMax;

// 1 = this material's faces are seen from both sides (a door pane): the
// palette-band light cell is taken on whichever side of each face the camera
// is on, by flipping the face normal per instance when the camera is behind it.
// 0 (default) = always the normal's side (walls; their backs are culled).
uniform float uLightFromViewSide;

// Placed-light map (cellLighting.ts): the level size in cells and the world
// size of a cell, to find this vertex's place inside its lit cell.
uniform vec2  uCellLightGrid;
uniform float uCellTileSize;

// ── Varyings ──────────────────────────────────────────────────────────────────
varying vec2  vAtlasUv;     // Final atlas UV after rect mapping + rotation
varying vec2  vTileOrigin;  // Top-left corner of the atlas tile rect (for clamping)
varying vec2  vTileSize;    // Width/height of the atlas tile rect (for clamping)
varying vec2  vLocalUv;     // Local UV within the tile [0,1]² after rotation
varying vec2  vOverlayUv;   // UV into the overlay lookup texture
varying float vFogDist;     // Eye-space distance used for linear fog
varying float vAo;          // Interpolated AO value for this fragment [0,1]
varying vec4  vAoCorners;   // All four AO corners: tl, tr, bl, br (corner mode)
varying vec3  vFaceUv;      // Raw face UV (before clip and rotation); .z = 1 on a vertical face
varying float vFacingLight; // Directional surface brightness multiplier
varying vec3  vViewPos;     // Eye-space position for scene point light attenuation
varying float vRowIndex;    // Row index forwarded to fragment for per-row base override
varying float vTileId;      // Base atlas tile ID (palette-band variant lookup)
varying vec2  vLightUv;     // UV into the palette-band light-level texture
varying vec4  vTint;        // Per-instance multiply tint (rgb) + strength (a)
varying float vIsWall;      // 1 for wall/skirt faces (read the G wall level), 0 for floor/ceiling
varying vec2  vCellLightUv; // UV into the placed-light map, inside the lit cell's own four texels
#ifdef NORMAL_MAP
varying vec3 vBumpT; // view-space texture +u axis (after the UV rotation)
varying vec3 vBumpB; // view-space texture +v axis
varying vec3 vBumpN; // view-space face normal (plane +Z)
#endif

void main() {
  // ── 1. Clip UV height for partial skirt panels ─────────────────────────────
  // Scale the Y axis of the UV BEFORE any rotation so the clip always acts on
  // the physical vertical axis of the face, regardless of rotation.
  float hs = clamp(aSurface.z, 0.0, 1.0);
  float uvOffset = aSurface.w;
  vec2 localUv = vec2(uv.x, uv.y * hs + uvOffset);

  // ── 2. Select per-corner AO value for this vertex ─────────────────────────
  // aAoCorners stores one float per corner in face-local UV space.
  // We select by raw (pre-rotation) UV quadrant so corners stay consistent
  // across all rotation modes. The GPU then interpolates vAo between vertices.
  if      (uv.x < 0.5 && uv.y >= 0.5) vAo = aAoCorners.x; // top-left
  else if (uv.x >= 0.5 && uv.y >= 0.5) vAo = aAoCorners.y; // top-right
  else if (uv.x < 0.5 && uv.y <  0.5) vAo = aAoCorners.z; // bottom-left
  else                                  vAo = aAoCorners.w; // bottom-right
  // Vertical faces are told by the instance's own normal: skirts carry no
  // aCellFace normal, so vIsWall doesn't cover them.
  vAoCorners = aAoCorners;
  vFaceUv    = vec3(uv, abs(normalize((instanceMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz).y) < 0.5 ? 1.0 : 0.0);

  // ── 3. Rotate UV within the tile (0=0°, 1=90°CCW, 2=180°, 3=270°CCW) ──────
  int iRot = int(floor(aSurface.y + 0.5));
  if (iRot == 1)      localUv = vec2(localUv.y, 1.0 - localUv.x);
  else if (iRot == 2) localUv = vec2(1.0 - localUv.x, 1.0 - localUv.y);
  else if (iRot == 3) localUv = vec2(1.0 - localUv.y, localUv.x);

  vLocalUv = localUv;

  // ── 4. Map local UV into the atlas rect ────────────────────────────────────
  vTileOrigin = aUvRect.xy;
  vTileSize   = aUvRect.zw;
  vAtlasUv    = vTileOrigin + localUv * vTileSize;

  // ── 5. Overlay UV: cell-centre in normalised dungeon-grid space ────────────
  // Adding 0.5 moves from corner to centre of the cell so the lookup texture
  // is sampled at the right texel for this grid cell.
  vOverlayUv = (aCellFace.xy + 0.5) / uDungeonSize;

  // ── 6. World position ─────────────────────────────────────────────────────
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);

  // ── 7. Fog distance (eye-space length) ────────────────────────────────────
  vec4 eyePos = viewMatrix * worldPos;
  vFogDist    = length(eyePos.xyz);
  vViewPos    = eyePos.xyz;

  // ── 8. Directional surface lighting ───────────────────────────────────────
  // For walls (uSurfaceLight < 0): brightness depends on how directly the wall
  // faces the camera. abs() makes back-facing walls identical to front-facing.
  //   dot = ±1 → wall perpendicular to view → uWallLightMax (e.g. 1.1, bright)
  //   dot =  0 → wall parallel to view      → uWallLightMin (e.g. 0.9, dim)
  // For flat surfaces (uSurfaceLight >= 0): uSurfaceLight is used directly
  // (floor=0.85, ceiling=0.95 by default; configurable via surfaceLighting option).
  if (uSurfaceLight < 0.0) {
    vFacingLight = uWallLightMin + abs(dot(aCellFace.zw, uCamDir)) * (uWallLightMax - uWallLightMin);
  } else {
    vFacingLight = uSurfaceLight;
  }

  // ── 9. Row index pass-through ──────────────────────────────────────────────
  vRowIndex = aRowIndex;

  // ── 10. Palette-band light cell ────────────────────────────────────────────
  // Walls store the solid cell behind them; stepping along the outward normal
  // gives the open cell the face is seen (and lit) from. Floors/ceilings have
  // a zero normal and use their own cell. Walls read the wall-face level (G),
  // which includes PaletteBandsOptions.wallDistanceOffset.
  // A two-sided face (uLightFromViewSide) seen from behind is lit from the
  // cell on the camera's side instead. Decided per instance (from the face's
  // centre), so every vertex of one face reads the same cell.
  vec2 lightN = aCellFace.zw;
  if (uLightFromViewSide > 0.5) {
    vec3 faceCentre = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    if (dot(cameraPosition.xz - faceCentre.xz, lightN) < 0.0) lightN = -lightN;
  }
  vTileId  = aTileId;
  vTint    = aTint;
  vLightUv = (aCellFace.xy + lightN + 0.5) / uLightGridSize;
  vIsWall  = (aCellFace.z != 0.0 || aCellFace.w != 0.0) ? 1.0 : 0.0;

  // Placed lights read the same open cell. The map holds a 2x2 texel block per
  // cell; the UV stays between the block's texel centres, so the linear filter
  // never blends in another cell's light.
  // A floor step stands on the edge between its own cell and the lower one it is
  // seen from. Open neighbours have the same light along their shared edge, so
  // its own cell gives the lower cell's light there.
  vec2 litCell = aCellFace.xy + lightN;
  vec2 inCell  = clamp(worldPos.xz / uCellTileSize - litCell, 0.0, 1.0);
  vCellLightUv = (litCell * 2.0 + 0.5 + inCell) / (2.0 * uCellLightGrid);

  // ── 11. Bump tangent frame (NORMAL_MAP only) ───────────────────────────────
  // Every atlas mesh is an InstancedMesh of a unit PlaneGeometry (normal +Z),
  // and makeFaceMatrix composes rotation × scale (w, h, 1), so the matrix
  // columns are orthogonal and non-zero. The texture axes are the plane axes
  // turned by the same iRot that maps uv to localUv (step 3). The skirt UV
  // clip only scales and offsets v, so it doesn't change direction.
#ifdef NORMAL_MAP
  mat3 mv = mat3(viewMatrix * modelMatrix * instanceMatrix);
  vec3 pT = normalize(mv[0]);
  vec3 pB = normalize(mv[1]);
  vBumpN  = normalize(mv[2]);
  if      (iRot == 1) { vBumpT =  pB; vBumpB = -pT; }
  else if (iRot == 2) { vBumpT = -pT; vBumpB = -pB; }
  else if (iRot == 3) { vBumpT = -pB; vBumpB =  pT; }
  else                { vBumpT =  pT; vBumpB =  pB; }
#endif

  gl_Position = projectionMatrix * eyePos;
}
`;
	/**
	* Atlas fragment shader.
	*
	* Rendering pipeline (in order):
	*   1. Base tile sample    — atlas texture at the rect mapped by the vertex shader.
	*   2. Surface-painter overlays — up to 4 overlay tile IDs blended over the base
	*      (walls, floors, ceilings separately via uOverlayLookup).
	*   3. Skirt overlays      — up to 4 additional overlay IDs for skirt/edge panels
	*      (uSkirtLookup, same RGBA encoding as the surface-painter lookup).
	*   4. Ambient occlusion   — corner-darkening via vAo × uAoIntensity; with
	*                            uAoCornerMode = 1, a per-fragment shade from the
	*                            real inner corners (vAoCorners) instead of vAo.
	*   5. Directional lighting — surface-orientation brightness via vFacingLight.
	*   5.2 Bump               — only with NORMAL_MAP defined: a torch raised
	*                            uBumpLightRise above the camera shades the
	*                            texel's tangent-space normal (uNormalAtlas, scaled
	*                            by uBumpAmount, composited through the overlays
	*                            by their alpha) relative to the flat face.
	*                            Flat texels and amount 0 give exactly 1.0.
	*   5.5 Sky light tint     — multiplicative RGB tint (uSkyLightColor); white = no-op.
	*                            Non-white only on sky-panel faces (outsideLight option).
	*   6. Lights              — scene ambient (× uCellAmbient) plus the placed-light
	*                            map (uCellLight), capped at full brightness, then
	*                            scene point lights.
	*   7. Fog                 — linear blend to uFogColor over [uFogNear, uFogFar].
	*
	* With PALETTE_BANDS defined, steps 1–3 sample light-level variants of each
	* tile (looked up per cell from uLightLevel/uVariantLookup), overlays use a
	* binary alpha test, and steps 4–7 are replaced by a flat output: the variant
	* colour, or uFogColor for cells past the last band.
	*/
	var BASIC_ATLAS_FRAG = `
#include <common>
#include <lights_pars_begin>

// ── Uniforms ──────────────────────────────────────────────────────────────────
uniform sampler2D uAtlas;
// Half-texel size of the atlas texture, used to inset UV clamp bounds and
// prevent sampling the adjacent tile across a texel boundary.
uniform vec2  uTexelSize;
uniform vec3  uFogColor;
uniform float uFogNear;
uniform float uFogFar;

// Ambient occlusion intensity in [0,1].
//   0   = AO disabled (mix term is always 1.0; zero cost).
//   0.75 = default when ambientOcclusion: true.
//   1   = fully-occluded corners go black.
// Applied as: color *= mix(1 - uAoIntensity, 1.0, vAo)
uniform float uAoIntensity;
// 0 = soft: the interpolated vAo. 1 = corners: only real inner corners darken,
// worked out per fragment from vAoCorners.
uniform float uAoCornerMode;

// Sky / outside light color tint applied at step 5.5.
// Non-white only when outsideLight.color is set by the caller.
uniform vec3 uSkyLightColor;

// Per-cell ceiling height lookup for floor/skirt materials.
// Carries ceilingHeightOffset (R8 DataTexture): raw 0 = open-sky sentinel → 0.0 in sampler.
// Defaults to a 1×1 full-value (1.0) pixel — never triggers tinting on materials
// that don't need it (walls, ceiling, sky panels already handle their own tinting).
uniform sampler2D uCeilHeightLookup;
// 0.0 = apply uSkyLightColor unconditionally (sky panels — always tinted).
// 1.0 = gate by uCeilHeightLookup: only tint cells where ceilHeight ≈ 0 (open sky).
uniform float uSkyFromLookup;

// Placed lights: 2W×2H map of the light at each open cell's corners
// (cellLighting.ts), and the scale on the scene's ambient light. The defaults,
// a 1×1 zero texture and 1.0, change nothing.
uniform sampler2D uCellLight;
uniform vec2      uCellLightGrid;
uniform float     uCellAmbient;

// ── Surface-painter overlay system ───────────────────────────────────────────
// Each grid cell can have up to 4 atlas tile IDs composited over the base tile.
// uOverlayLookup: W×H Uint8 RGBA DataTexture — one texel per dungeon cell.
//   Each RGBA channel encodes one overlay tile ID (0 = empty slot).
//   Separate textures exist for floor, wall, and ceiling surfaces.
// uTileUvLookup:  1D Float RGBA DataTexture — one texel per tile ID.
//   Each texel stores (uvX, uvY, uvW, uvH) for that tile in atlas UV space.
//   Indexed by tile ID; enables the overlay system to look up any tile's UV.
// uTileUvCount:   width of uTileUvLookup (= max tile ID + 1).
uniform sampler2D uOverlayLookup;
uniform sampler2D uTileUvLookup;
uniform float     uTileUvCount;

// Per-cell skirt overlay slots — same RGBA encoding as uOverlayLookup.
// Applied only to skirt/edge panel meshes via a separate lookup texture.
// Defaults to a 1×1 zero texture (no-op) when skirt overrides are not in use.
uniform sampler2D uSkirtLookup;

// Per-cell per-row base texture override (W×H RGBA DataTexture).
//   Each RGBA channel = tile ID for rows 0–3. Non-zero: use that tile as the
//   base instead of the geometry's own aUvRect. Defaults to a 1×1 zero texture
//   (no-op) for surfaces that don't use per-row base overrides.
uniform sampler2D uBaseOverride;

// ── Palette-band lighting (only read when PALETTE_BANDS is defined) ──────────
// uLightLevel:    W×H Uint8 RGBA DataTexture — R = light level of each cell
//                 (0 = brightest variant, uLevelCount = dark → uFogColor),
//                 G = level for wall faces lit from that cell (R plus the
//                 wall distance offset).
// uVariantLookup: tileCount × levels Float RGBA DataTexture — R = variant
//                 tile ID + 1 for (tile ID, level); 0 = no variant, draw as-is.
// uLevelCount:    number of lit levels (height of uVariantLookup).
uniform sampler2D uLightLevel;
uniform sampler2D uVariantLookup;
uniform float     uLevelCount;

// ── Varyings (from vertex shader) ─────────────────────────────────────────────
varying vec2  vAtlasUv;     // Final atlas UV after rect mapping + rotation
varying vec2  vTileOrigin;  // Top-left of the atlas tile rect (for clamping)
varying vec2  vTileSize;    // Width/height of the atlas tile rect (for clamping)
varying vec2  vLocalUv;     // Local UV within the tile [0,1]² after rotation
varying vec2  vOverlayUv;   // UV into the overlay / skirt lookup textures
varying float vFogDist;     // Eye-space distance for fog
varying float vAo;          // Interpolated AO corner value [0,1]
varying vec4  vAoCorners;   // All four AO corners: tl, tr, bl, br (corner mode)
varying vec3  vFaceUv;      // Raw face UV; .z = 1 on a vertical face
varying float vFacingLight; // Directional surface brightness multiplier
varying vec3  vViewPos;     // Eye-space position for scene point light attenuation
varying float vRowIndex;    // Row index for per-row base override lookup
varying float vTileId;      // Base atlas tile ID (-1 = unknown)
varying vec2  vLightUv;     // UV into uLightLevel for this face's lit cell
varying vec4  vTint;        // Per-instance multiply tint rgb + strength (0 = none)
varying float vIsWall;      // 1 = wall/skirt face (use G wall level), 0 = floor/ceiling
varying vec2  vCellLightUv; // UV into uCellLight for this face's lit cell

#ifdef NORMAL_MAP
// ── Normal-mapped bump lighting (only when NORMAL_MAP is defined) ────────────
// uNormalAtlas:   tangent-space normals in the colour atlas's layout.
//                 R = 128 + x·127 (texture right), G = 128 + y·127 (texture
//                 up); 128 = exactly 0, so (128,128) is flat.
// uBumpAmount:    scales every normal's tilt (0 = flat, 1 = as encoded).
// uBumpLightRise: view-space height of the bump light above the camera.
uniform sampler2D uNormalAtlas;
uniform float     uBumpAmount;
uniform float     uBumpLightRise;
varying vec3 vBumpT; // view-space texture +u axis
varying vec3 vBumpB; // view-space texture +v axis
varying vec3 vBumpN; // view-space face normal
// Tangent-space normal xy of the current fragment, composited like the colour.
vec2 gBumpXY = vec2(0.0);
vec2 bumpXY(vec4 texel) { return (texel.rg * 255.0 - 128.0) / 127.0; }
vec2 decodeBump(vec2 uv) { return bumpXY(texture2D(uNormalAtlas, uv)); }
#endif

#ifdef MIPMAPS
// ── Smaller texture levels (only when MIPMAPS is defined) ────────────────────
// uAtlas then holds levels 0..2 with premultiplied alpha, uNormalAtlas levels
// 0..2. Magnified texels stay nearest. A minified fragment averages up to 4
// samples along the direction its surface is squashed in, each blended between
// texels and levels, so the level only has to suit the other direction.
#define MAX_TAPS 4
#define FADE_END 1.5 // base texels per pixel where the nearest look has fully faded out
vec2 gLocalDx; // screen derivatives of vLocalUv, taken before any branch or discard
vec2 gLocalDy;

// How to sample one tile at this fragment. Lengths are in base texels.
struct Mip {
  vec2  pos;   // vLocalUv in the atlas
  vec2  major; // the longer side of the pixel's footprint
  vec2  lo;    // bounds that keep blending on this tile's own texels
  vec2  hi;
  vec2  nearLo; // the same for a nearest base sample
  vec2  nearHi;
  float lod;
  float taps;
  float fade;  // 0 = nearest base texel, 1 = blended
};

Mip mipOf(vec4 rect) {
  Mip m;
  vec2 org  = rect.xy / uTexelSize;
  vec2 span = rect.zw / uTexelSize;
  vec2 dx   = gLocalDx * span;
  vec2 dy   = gLocalDy * span;
  float lx  = length(dx);
  float ly  = length(dy);
  float big = max(lx, ly);
  m.pos   = org + vLocalUv * span;
  m.major = lx > ly ? dx : dy;
  m.fade  = smoothstep(1.0, FADE_END, big);
  float want = max(max(min(lx, ly), big / float(MAX_TAPS)), 1e-4);
  m.taps = clamp(ceil(big / want - 0.01), 1.0, float(MAX_TAPS));
  // Never exactly 0, which would pick the nearest filter.
  m.lod  = clamp(log2(want), 0.001, 2.0);
  // A level texel covers s base texels. Stopping at the centre of the first and
  // last one holding this tile's pixels, on both levels involved, blends
  // nothing from outside the tile.
  vec2 p0  = floor(org + 0.5);              // first base texel
  vec2 p1  = floor(org + span + 0.5) - 1.0; // last
  float s0 = exp2(floor(m.lod));
  float s1 = exp2(ceil(m.lod));
  m.lo = max((floor(p0 / s0) + 0.5) * s0, (floor(p0 / s1) + 0.5) * s1);
  m.hi = min((floor(p1 / s0) + 0.5) * s0, (floor(p1 / s1) + 0.5) * s1);
  m.nearLo = org + 0.5;
  m.nearHi = org + span - 0.5;
  return m;
}

vec2 tapPos(Mip m, int i) {
  return m.pos + m.major * ((float(i) + 0.5) / m.taps - 0.5);
}

vec4 nearTexel(sampler2D tex, Mip m, vec2 pos) {
  return textureLod(tex, clamp(pos, m.nearLo, m.nearHi) * uTexelSize, 0.0);
}

vec4 sampleMip(sampler2D tex, Mip m) {
  vec4 near = vec4(0.0);
  if (m.fade < 1.0) near = nearTexel(tex, m, m.pos);
  if (m.fade <= 0.0) return near;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < MAX_TAPS; i++) {
    if (float(i) >= m.taps) break;
    sum += textureLod(tex, max(min(tapPos(m, i), m.hi), m.lo) * uTexelSize, m.lod);
  }
  return mix(near, sum / m.taps, m.fade);
}

vec4 sampleRect(vec4 rect) {
  vec4 c = sampleMip(uAtlas, mipOf(rect));
  return vec4(c.rgb / max(c.a, 1e-4), c.a);
}

#ifdef NORMAL_MAP
vec2 bumpRect(vec4 rect) { return bumpXY(sampleMip(uNormalAtlas, mipOf(rect))); }
#endif

// Whether alpha a, from sampleRect(rect), is a hole. An opaque surface draws
// any texel with some alpha, however faint, so a blended hole edge is cut where
// it is half covered: at half the alpha its base texels have there. What stays
// gets those texels' alpha: nothing blends an opaque surface, so a part-covered
// alpha would let the page behind the canvas show through.
bool isHole(inout float a, vec4 rect) {
  if (a < 0.01) return true;
#ifdef OPAQUE
  if (a > 0.999) return false;
  Mip m = mipOf(rect);
  if (m.fade <= 0.0) return false;
  float most = 0.0;
  for (int i = 0; i < MAX_TAPS; i++) {
    if (float(i) >= m.taps) break;
    most = max(most, nearTexel(uAtlas, m, tapPos(m, i)).a);
  }
  if (most < 0.01 || a < 0.5 * most) return true;
  a = most;
  return false;
#else
  return false;
#endif
}
#endif

#ifdef PALETTE_BANDS
// Light level of the current fragment's cell; set once at the top of main().
float gLevel = 0.0;

// Swap a tile ID for its variant at gLevel. Unknown IDs (< 0) and tiles with
// no brush are returned unchanged.
float paletteVariant(float id) {
  if (id < -0.5) return id;
  float lvl = min(gLevel, uLevelCount - 1.0);
  vec2  luv = vec2((id + 0.5) / uTileUvCount, (lvl + 0.5) / uLevelCount);
  float v   = floor(texture2D(uVariantLookup, luv).r + 0.5);
  return v > 0.5 ? v - 1.0 : id;
}
#define TILE_ID(id) paletteVariant(id)
#else
#define TILE_ID(id) (id)
#endif

// Composite an overlay sample over the base colour. Palette mode uses a binary
// alpha test so partially transparent edges can't blend into off-palette colours.
vec3 compositeOverlay(vec3 base, vec4 oc) {
#ifdef PALETTE_BANDS
  return oc.a > 0.5 ? oc.rgb : base;
#else
  return mix(base, oc.rgb, oc.a);
#endif
}

${CELL_LIGHT_GLSL}
// Tile ID's UV rect (uvX, uvY, uvW, uvH) from the 1D tileUvLookup.
vec4 tileRect(float id) {
  // Centre-sample the 1D texture to avoid filtering artifacts on the boundary.
  vec2 luv = vec2((id + 0.5) / uTileUvCount, 0.5);
  return texture2D(uTileUvLookup, luv);
}

// The atlas UV at vLocalUv within tile ID's rect (clamped half a texel inside it).
vec2 overlayTileUv(float id) {
  vec4 tr  = tileRect(id);
  // Inset by half a texel on each edge to prevent bleeding from adjacent tiles.
  vec2 ov  = clamp(
    tr.xy + vLocalUv * tr.zw,
    tr.xy + uTexelSize * 0.5,
    tr.xy + tr.zw    - uTexelSize * 0.5
  );
  return ov;
}

// Sample the atlas tile with ID id at vLocalUv. Used by the overlay passes.
vec4 sampleOverlayTile(float id) {
#ifdef MIPMAPS
  return sampleRect(tileRect(id));
#else
  return texture2D(uAtlas, overlayTileUv(id));
#endif
}

#ifdef NORMAL_MAP
vec2 sampleOverlayBump(float id) {
#ifdef MIPMAPS
  return bumpRect(tileRect(id));
#else
  return decodeBump(overlayTileUv(id));
#endif
}
#define BUMP_OVERLAY(id, oc) gBumpXY = mix(gBumpXY, sampleOverlayBump(TILE_ID(id)), (oc).a)
#else
#define BUMP_OVERLAY(id, oc)
#endif

void main() {
#ifdef MIPMAPS
  gLocalDx = dFdx(vLocalUv);
  gLocalDy = dFdy(vLocalUv);
#endif
#ifdef PALETTE_BANDS
  vec4 lightTexel = texture2D(uLightLevel, vLightUv);
  gLevel = floor((vIsWall > 0.5 ? lightTexel.g : lightTexel.r) * 255.0 + 0.5);
#endif

  // ── 1. Base tile sample (with optional per-row override) ───────────────────
  // Check uBaseOverride for a per-row base tile ID at this cell.
  // RGBA channels correspond to row indices 0–3. Non-zero replaces the default
  // base tile (aUvRect). uBaseOverride defaults to a 1×1 zero texture (no-op).
  // In palette mode every tile ID is first swapped for its light-level variant.
  vec4 baseSlots = texture2D(uBaseOverride, vOverlayUv);
  int  rowIdx    = int(vRowIndex + 0.5);
  float baseTileId = 0.0;
  if      (rowIdx == 0) baseTileId = floor(baseSlots.r + 0.5);
  else if (rowIdx == 1) baseTileId = floor(baseSlots.g + 0.5);
  else if (rowIdx == 2) baseTileId = floor(baseSlots.b + 0.5);
  else                  baseTileId = floor(baseSlots.a + 0.5);

  vec4 color;
  float variantBase = TILE_ID(vTileId);
  if (baseTileId > 0.5) {
    color = sampleOverlayTile(TILE_ID(baseTileId));
#ifdef MIPMAPS
    if (isHole(color.a, tileRect(TILE_ID(baseTileId)))) discard;
#else
    if (color.a < 0.01) discard;
#endif
#ifdef NORMAL_MAP
    gBumpXY = sampleOverlayBump(TILE_ID(baseTileId));
#endif
  } else if (variantBase != vTileId) {
    color = sampleOverlayTile(variantBase);
#ifdef MIPMAPS
    if (isHole(color.a, tileRect(variantBase))) discard;
#else
    if (color.a < 0.01) discard;
#endif
#ifdef NORMAL_MAP
    gBumpXY = sampleOverlayBump(variantBase);
#endif
  } else {
#ifdef MIPMAPS
    vec4 rect = vec4(vTileOrigin, vTileSize);
    color = sampleRect(rect);
    if (isHole(color.a, rect)) discard;
#ifdef NORMAL_MAP
    gBumpXY = bumpRect(rect);
#endif
#else
    vec2 uvMin   = vTileOrigin + uTexelSize * 0.5;
    vec2 uvMax   = vTileOrigin + vTileSize  - uTexelSize * 0.5;
    vec2 atlasUv = clamp(vAtlasUv, uvMin, uvMax);
    color = texture2D(uAtlas, atlasUv);
    if (color.a < 0.01) discard;
#ifdef NORMAL_MAP
    gBumpXY = decodeBump(atlasUv);
#endif
#endif
  }

  // Per-instance tint (layer faces): multiply the base texel's colours before
  // overlays, lighting, AO and fog. Zero strength is an exact no-op.
  color.rgb = mix(color.rgb, color.rgb * vTint.rgb, vTint.a);

  // ── 2. Surface-painter overlays (4 slots, RGBA-packed) ────────────────────
  // Each channel of the lookup texel is a tile ID (0 = no overlay for that slot).
  // IDs are stored as uint8 [0,255] in the texture and recovered via *255+0.5.
  vec4 slots = texture2D(uOverlayLookup, vOverlayUv);

  float id0 = floor(slots.r + 0.5);
  if (id0 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id0)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id0, oc); }

  float id1 = floor(slots.g + 0.5);
  if (id1 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id1)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id1, oc); }

  float id2 = floor(slots.b + 0.5);
  if (id2 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id2)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id2, oc); }

  float id3 = floor(slots.a + 0.5);
  if (id3 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(id3)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(id3, oc); }

  // ── 3. Skirt overlays (4 slots, same RGBA encoding) ───────────────────────
  // A separate lookup texture targets skirt/edge panels independently from
  // the main wall/floor/ceiling overlay, so skirt tile overrides don't bleed
  // onto the base surface.
  vec4 skirtSlots = texture2D(uSkirtLookup, vOverlayUv);
  float sk0 = floor(skirtSlots.r + 0.5);
  if (sk0 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk0)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk0, oc); }
  float sk1 = floor(skirtSlots.g + 0.5);
  if (sk1 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk1)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk1, oc); }
  float sk2 = floor(skirtSlots.b + 0.5);
  if (sk2 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk2)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk2, oc); }
  float sk3 = floor(skirtSlots.a + 0.5);
  if (sk3 > 0.5) { vec4 oc = sampleOverlayTile(TILE_ID(sk3)); color.rgb = compositeOverlay(color.rgb, oc); BUMP_OVERLAY(sk3, oc); }

#ifdef PALETTE_BANDS
  // ── Palette bands: no shading at all ──────────────────────────────────────
  // The variant texture already carries the brightness for this cell. Cells
  // past the last band are drawn flat in uFogColor (a palette colour).
  if (color.a < 0.5) discard;
  gl_FragColor = vec4(gLevel >= uLevelCount - 0.5 ? uFogColor : color.rgb, 1.0);
#else
  // ── 4. Ambient occlusion ──────────────────────────────────────────────────
  // vAo=1 (open corner) → multiplier = 1.0 (no change).
  // vAo=0 (fully boxed corner) → multiplier = (1 - uAoIntensity).
  // At uAoIntensity=0 the term is always 1.0; the pass costs a single multiply.
  //
  // Corner mode: each dark corner fades out over half a cell. Per fragment,
  // because interpolating corner values per vertex shades a quad's two
  // triangles unevenly and darkens all of a wall with a corner at both ends.
  float ao = vAo;
  if (uAoCornerMode > 0.5) {
    float l = clamp(1.0 - 2.0 * vFaceUv.x, 0.0, 1.0);
    float r = clamp(2.0 * vFaceUv.x - 1.0, 0.0, 1.0);
    float b = clamp(1.0 - 2.0 * vFaceUv.y, 0.0, 1.0);
    float t = clamp(2.0 * vFaceUv.y - 1.0, 0.0, 1.0);
    vec4 dark = 1.0 - vAoCorners; // tl, tr, bl, br
    float occ = vFaceUv.z > 0.5
      ? dark.x * l + dark.y * r
      : dark.x * l * t + dark.y * r * t + dark.z * l * b + dark.w * r * b;
    ao = 1.0 - occ;
  }
  color.rgb *= mix(1.0 - uAoIntensity, 1.0, ao);

  // ── 5. Directional surface lighting ───────────────────────────────────────
  // vFacingLight is computed per-vertex in the vertex shader and interpolated:
  //   Floor/ceiling: fixed uSurfaceLight value (configurable via surfaceLighting option;
  //                  defaults: floor=0.85, ceiling=0.95)
  //   Walls/skirts:  uWallLightMin + abs(dot(face_normal, cam_forward))
  //                                * (uWallLightMax - uWallLightMin)
  //                  defaults: min=0.9 (side walls), max=1.1 (facing walls)
  color.rgb *= vFacingLight;

  // ── 5.2. Bump (NORMAL_MAP only) ───────────────────────────────────────────
  // A torch uBumpLightRise above the camera lights the tangent-space normal
  // (scaled by uBumpAmount) relative to the flat face: the factor is
  // 1 + dot(bumped, L) - dot(face, L), so a flat texel (or amount 0) is
  // exactly 1.0 (skipped: GPU normalize() is approximate, so the formula
  // alone could round a flat texel by one step). Back faces (two-sided door
  // panes) flip both normals.
#ifdef NORMAL_MAP
  {
    vec2 bxy = gBumpXY * uBumpAmount;
    if (bxy.x != 0.0 || bxy.y != 0.0) {
      float z0 = sqrt(max(0.0, 1.0 - dot(gBumpXY, gBumpXY)));
      vec3 nT  = normalize(vec3(bxy, max(z0, 0.001)));
      vec3 nV  = normalize(vBumpT * nT.x + vBumpB * nT.y + vBumpN * nT.z);
      vec3 nF  = normalize(vBumpN);
      if (!gl_FrontFacing) { nV = -nV; nF = -nF; }
      vec3 L   = normalize(vec3(0.0, uBumpLightRise, 0.0) - vViewPos);
      color.rgb *= clamp(1.0 + dot(nV, L) - dot(nF, L), 0.0, 2.0);
    }
  }
#endif

  // ── 5.5. Sky light (additive) ─────────────────────────────────────────────
  // Adds uSkyLightColor to the surface, simulating light cast from the sky.
  // Additive rather than multiplicative: preserves the base texture colour and
  // brightens toward the sky tint instead of shifting/darkening it.
  // Default uSkyLightColor is vec3(0) — a no-op when no outside light is set.
  // uSkyFromLookup=0 (sky panels): always add — faces are exclusively sky-facing.
  // uSkyFromLookup=1 (floor/skirt): add only where ceilingHeightOffset ≈ 0
  //   (open-sky sentinel, raw byte 0 → 0.0 in sampler).
  {
    float skyFactor;
    if (uSkyFromLookup > 0.5) {
      float ceilH = texture2D(uCeilHeightLookup, vOverlayUv).r;
      skyFactor = 1.0 - step(0.01, ceilH);
    } else {
      skyFactor = 1.0;
    }
    color.rgb = clamp(color.rgb + uSkyLightColor * skyFactor, 0.0, 1.0);
  }

  // ── 6. Scene lights ────────────────────────────────────────────────────────
  // Requires lights: true on the ShaderMaterial. Three.js injects ambientLightColor
  // (sum of all AmbientLights) and pointLights[] (view-space position + color +
  // attenuation params) automatically. With the default AmbientLight(white, 1.0)
  // and no PointLights this step is a no-op — fully backward compatible.
  //
  // To use dynamic lighting: lower/remove the ambient, add THREE.PointLight objects
  // to renderer.scene. Attach a PointLight to renderer.camera for a player torch.
  {
    // Placed lights fill in the darkness: the ambient plus the map is capped at
    // full brightness. Scene point lights add on top, without a cap.
    vec3 lightAccum = ambientLightColor * uCellAmbient;
    lightAccum = min(lightAccum + cellLightRgb(vCellLightUv), max(ambientLightColor, vec3(1.0)));
    #if NUM_POINT_LIGHTS > 0
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        vec3  lVec  = pointLights[i].position - vViewPos;
        float atten = getDistanceAttenuation(
          length(lVec), pointLights[i].distance, pointLights[i].decay);
        lightAccum += pointLights[i].color * atten;
      }
    #endif
    color.rgb *= lightAccum;
  }

  // ── 7. Fog ────────────────────────────────────────────────────────────────
  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(color.rgb, uFogColor, fogFactor), color.a);
#endif
}
`;
	/**
	* Build the Three.js uniform map for `BASIC_ATLAS_VERT` / `BASIC_ATLAS_FRAG`.
	*
	* All overlay and skirt params are optional; when omitted a 1×1 zero-filled
	* DataTexture is substituted so the overlay pass is a no-op at zero cost.
	*
	* The `surfaceLight` and `camDir` params drive the directional surface lighting
	* pass. Pass `surfaceLight >= 0` for flat surfaces (floor = 0.85, ceil = 0.95)
	* or `surfaceLight < 0` for wall/skirt materials that need the camera-angle
	* formula. `camDir` must be updated every frame for the wall formula to track
	* player rotation; it has no effect on flat-surface materials.
	*/
	function makeBasicAtlasUniforms(params) {
		const defaultTex = makeSinglePixelTex();
		return {
			uAtlas: { value: params.atlas },
			uTexelSize: { value: params.texelSize },
			uFogColor: { value: params.fogColor },
			uFogNear: { value: params.fogNear },
			uFogFar: { value: params.fogFar },
			uAoIntensity: { value: params.aoIntensity ?? 0 },
			uAoCornerMode: { value: params.aoCornerMode ? 1 : 0 },
			uCamDir: { value: params.camDir ?? new three.Vector2(0, -1) },
			uSurfaceLight: { value: params.surfaceLight ?? 1 },
			uWallLightMin: { value: params.wallLightMin ?? .9 },
			uWallLightMax: { value: params.wallLightMax ?? 1.1 },
			uTileUvLookup: { value: params.tileUvLookup ?? defaultTex },
			uTileUvCount: { value: params.tileUvCount ?? 1 },
			uOverlayLookup: { value: params.overlayLookup ?? defaultTex },
			uSkirtLookup: { value: params.skirtLookup ?? defaultTex },
			uBaseOverride: { value: params.baseOverride ?? defaultTex },
			uDungeonSize: { value: params.dungeonSize ?? new three.Vector2(1, 1) },
			uSkyLightColor: { value: params.skyLightColor ?? new three.Color(0, 0, 0) },
			uCeilHeightLookup: { value: params.ceilHeightLookup ?? makeFullPixelTex() },
			uSkyFromLookup: { value: params.skyFromLookup ? 1 : 0 },
			uLightLevel: { value: params.lightLevel ?? defaultTex },
			uLightGridSize: { value: params.lightGridSize ?? new three.Vector2(1, 1) },
			uVariantLookup: { value: params.variantLookup ?? defaultTex },
			uLevelCount: { value: params.levelCount ?? 1 },
			uLightFromViewSide: { value: params.lightFromViewSide ? 1 : 0 },
			uNormalAtlas: { value: params.normalAtlas ?? makeFlatNormalTex() },
			uBumpAmount: { value: params.bumpAmount ?? 1 },
			uBumpLightRise: { value: params.bumpLightRise ?? 0 },
			uCellLight: { value: params.cellLight ?? defaultTex },
			uCellLightGrid: { value: params.cellLightGrid ?? new three.Vector2(1, 1) },
			uCellTileSize: { value: params.cellTileSize ?? 1 },
			uCellAmbient: { value: params.cellAmbient ?? 1 }
		};
	}
	/**
	* Returns a 1×1 flat tangent-space normal texture ([128,128,255,255], which
	* decodes to exactly (0, 0)): the default `uNormalAtlas`.
	*/
	function makeFlatNormalTex() {
		const tex = new three.DataTexture(new Uint8Array([
			128,
			128,
			255,
			255
		]), 1, 1, three.RGBAFormat);
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.colorSpace = three.NoColorSpace;
		tex.needsUpdate = true;
		return tex;
	}
	/** Returns a 1×1 transparent black DataTexture used as a no-op default. */
	function makeSinglePixelTex() {
		const tex = new three.DataTexture(new Uint8Array(4), 1, 1, three.RGBAFormat);
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.needsUpdate = true;
		return tex;
	}
	/**
	* Returns a 1×1 fully-lit (value=255) DataTexture used as the default for
	* `uCeilHeightLookup`. A sampled value of 1.0 means "not open sky" — the
	* sky tint step is a no-op for materials that receive this default.
	*/
	function makeFullPixelTex() {
		const tex = new three.DataTexture(new Uint8Array([
			255,
			255,
			255,
			255
		]), 1, 1, three.RGBAFormat);
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.needsUpdate = true;
		return tex;
	}
	//#endregion
	//#region src/lib/rendering/tileAtlas.ts
	/**
	* Resolve a tile specifier to a numeric ID.
	* If `tile` is already a number, return it as-is.
	* If `tile` is a string, call `resolver` to look it up.
	* Returns 0 when the resolver returns undefined (safe fallback).
	*/
	function resolveTile(tile, resolver) {
		if (typeof tile === "number") return tile;
		return resolver?.(tile) ?? 0;
	}
	//#endregion
	//#region src/lib/rendering/faceRotation.ts
	/**
	* Read the quarter-turn rotation of one surface from a cell's paint.
	* Returns 0 when the paint or the field is missing. Any other number is
	* masked to 0–3 with `& 3`.
	*/
	function paintRotation(paint, surface) {
		if (!paint) return 0;
		return ((surface === "floor" ? paint.floorRotation : surface === "wall" ? paint.wallRotation : surface === "ceil" ? paint.ceilRotation : paint.topRotation) ?? 0) & 3;
	}
	/** Add two quarter-turn rotations, wrapping to 0–3: `(a + b) & 3`. */
	function addRotation(a, b) {
		return a + b & 3;
	}
	//#endregion
	//#region src/lib/rendering/cellCaps.ts
	/**
	* World Y of an open cell's ceiling (and of its cap) for a raw
	* `ceilingHeightOffset` byte. Open sky (`0`) has no ceiling; this still
	* returns the formula's value, so check for `0` first.
	*/
	function ceilingTopY(ceilVal, ceilingH, offsetStep) {
		return -(ceilVal - 128) * offsetStep + ceilingH;
	}
	/**
	* Work out every cap of a level.
	*
	* - An open cell gets a cap at its own ceiling (`ceilingTopY`), except an
	*   open-sky cell (`ceilVal === 0`), which gets none.
	* - A solid cell gets a cap at the highest ceiling among its in-bounds open
	*   N/S/W/E neighbours (an open-sky neighbour counts as `ceilingH`: its wall
	*   still rises to the rim), or at `ceilingH` when it has no open neighbour.
	*   From straight down this lines up with the tops of its walls. A solid cell
	*   with its own `topHeight` sits there instead, whatever is beside it.
	* - Only cells where `hasTop(cx, cz)` is true are returned.
	*
	* @param width     Grid width in cells.
	* @param height    Grid height in cells.
	* @param solid     Row-major solid flags (`> 0` = solid), `width * height`.
	* @param ceilOff   Row-major raw `ceilingHeightOffset` bytes, or `undefined`
	*                  (every cell 128).
	* @param hasTop    Whether a cell draws a cap at all.
	* @param ceilingH  Base ceiling height (world units).
	* @param offsetStep World units per offset step.
	* @param topHeight A solid cell's own cap height in offset steps, signed like
	*                  `CellData.ceilingHeightOffset` (0 = `ceilingH`, above 0 is
	*                  lower, below 0 higher), or null/undefined for the automatic
	*                  height. Never called for open cells.
	*/
	function capCells(width, height, solid, ceilOff, hasTop, ceilingH, offsetStep, topHeight) {
		const out = {
			solid: [],
			open: []
		};
		const isSolid = (cx, cz) => (solid[cz * width + cx] ?? 0) > 0;
		const ceilVal = (cx, cz) => ceilOff ? ceilOff[cz * width + cx] ?? 128 : 128;
		const NEIGHBOURS = [
			[0, -1],
			[0, 1],
			[-1, 0],
			[1, 0]
		];
		for (let cz = 0; cz < height; cz++) for (let cx = 0; cx < width; cx++) {
			if (!hasTop(cx, cz)) continue;
			if (!isSolid(cx, cz)) {
				const v = ceilVal(cx, cz);
				if (v === 0) continue;
				out.open.push({
					cx,
					cz,
					y: ceilingTopY(v, ceilingH, offsetStep),
					lightDx: 0,
					lightDz: 0
				});
				continue;
			}
			let y = -Infinity;
			let lightDx = 0;
			let lightDz = 0;
			for (const [dx, dz] of NEIGHBOURS) {
				const nx = cx + dx;
				const nz = cz + dz;
				if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
				if (isSolid(nx, nz)) continue;
				const v = ceilVal(nx, nz);
				const ny = v === 0 ? ceilingH : ceilingTopY(v, ceilingH, offsetStep);
				if (ny > y) {
					y = ny;
					lightDx = dx;
					lightDz = dz;
				}
			}
			if (y === -Infinity) y = ceilingH;
			const own = topHeight?.(cx, cz);
			if (typeof own === "number" && Number.isFinite(own)) y = ceilingTopY(128 + own, ceilingH, offsetStep);
			out.solid.push({
				cx,
				cz,
				y,
				lightDx,
				lightDz
			});
		}
		return out;
	}
	var SIDES = [
		[
			"north",
			0,
			-1
		],
		[
			"south",
			0,
			1
		],
		[
			"west",
			-1,
			0
		],
		[
			"east",
			1,
			0
		]
	];
	/**
	* The sides that show where a cap stands higher than what is beside it, like
	* the skirts of a floor step. Each faces the lower cell.
	*
	* - A solid cell has one toward every lower neighbour, from the top of what is
	*   already drawn there (`wallTopY` for an open cell: its walls and ceiling;
	*   the cap height for a solid one) up to its own cap.
	* - An open cell has one only toward a lower solid neighbour. Between two open
	*   cells the ceiling skirt is there already.
	* - At the grid's edge what is outside counts as `outsideY`.
	*
	* `capY` gives a cell's cap height whether or not it draws a cap (null = open
	* sky), and `hasSides` whether a cell draws its sides.
	*/
	function capSides(width, height, solid, capY, wallTopY, hasSides, outsideY) {
		const out = {
			solid: [],
			open: []
		};
		const isSolid = (cx, cz) => (solid[cz * width + cx] ?? 0) > 0;
		for (let cz = 0; cz < height; cz++) for (let cx = 0; cx < width; cx++) {
			if (!hasSides(cx, cz)) continue;
			const y1 = capY(cx, cz);
			if (y1 === null) continue;
			const own = isSolid(cx, cz);
			for (const [dir, dx, dz] of SIDES) {
				const nx = cx + dx;
				const nz = cz + dz;
				let y0 = outsideY;
				if (nx >= 0 && nz >= 0 && nx < width && nz < height) if (isSolid(nx, nz)) y0 = capY(nx, nz) ?? outsideY;
				else if (own) y0 = wallTopY(nx, nz);
				else continue;
				if (y1 - y0 > .001) (own ? out.solid : out.open).push({
					cx,
					cz,
					dir,
					dx,
					dz,
					y0,
					y1
				});
			}
		}
		return out;
	}
	//#endregion
	//#region src/lib/rendering/textureLoader.ts
	/**
	* Convert a PackedSprite rotation (degrees CW) to a FaceRotation index
	* compatible with the FaceTileSpec / billboard shader pathway.
	*
	* FaceRotation: 0=0°, 1=90° CCW, 2=180°, 3=270° CCW
	* PackedSprite.rotation: 0=0°, 90=90° CW, 180=180°, 270=270° CW
	*/
	function toFaceRotation(rotation) {
		return {
			0: 0,
			90: 3,
			180: 2,
			270: 1
		}[rotation] ?? 0;
	}
	/**
	* Convert a PackedSprite's canvas UV coordinates to a GL-convention UV rect.
	* Three.js textures use flipY=true by default, so canvas y=0 (top) becomes
	* GL y=1 (top). The returned rect's y is the GL bottom-left corner of the sprite.
	*/
	function spriteToUvRect(sprite) {
		return {
			x: sprite.uvX,
			y: 1 - sprite.uvY - sprite.uvH,
			w: sprite.uvW,
			h: sprite.uvH
		};
	}
	/**
	* Create a tile-name resolver from a baked PackedAtlas.
	* Pass the returned function as `tileNameResolver` in DungeonRendererOptions.
	*
	* @example
	* const packed = await loadTextureAtlas(src, json);
	* const resolver = packedAtlasResolver(packed);
	* createDungeonRenderer(el, game, { ..., tileNameResolver: resolver });
	*/
	function packedAtlasResolver(atlas) {
		return (name) => atlas.getByName(name)?.id ?? 0;
	}
	/**
	* Resolve a sprite from a PackedAtlas by either name or insertion-order id.
	*/
	function resolveSprite(atlas, nameOrId) {
		return typeof nameOrId === "string" ? atlas.getByName(nameOrId) : atlas.getById(nameOrId);
	}
	var PADDING = 2;
	function computeLayout(frames) {
		const entries = Object.entries(frames).map(([name, af]) => ({
			name,
			frame: af,
			outW: af.sourceSize.w,
			outH: af.sourceSize.h,
			destX: 0,
			destY: 0
		}));
		const sorted = [...entries].sort((a, b) => b.outH - a.outH);
		for (let texSize = 512; texSize <= 4096; texSize *= 2) {
			let cursorX = 0;
			let cursorY = 0;
			let shelfH = 0;
			let fits = true;
			for (const e of sorted) {
				const cellW = e.outW + PADDING * 2;
				const cellH = e.outH + PADDING * 2;
				if (cellW > texSize) {
					fits = false;
					break;
				}
				if (cursorX + cellW > texSize) {
					cursorY += shelfH;
					cursorX = 0;
					shelfH = 0;
				}
				if (cursorY + cellH > texSize) {
					fits = false;
					break;
				}
				e.destX = cursorX + PADDING;
				e.destY = cursorY + PADDING;
				cursorX += cellW;
				shelfH = Math.max(shelfH, cellH);
			}
			if (fits) return {
				entries,
				texSize
			};
		}
		throw new Error("[textureLoader] Sprites cannot fit into a 4096×4096 texture.");
	}
	function blitSprite(ctx, source, e) {
		const { frame: af, destX, destY } = e;
		const src = af.frame;
		const sss = af.spriteSourceSize;
		ctx.save();
		if (af.rotated) {
			const cx = destX + sss.x + sss.w / 2;
			const cy = destY + sss.y + sss.h / 2;
			ctx.translate(cx, cy);
			ctx.rotate(-Math.PI / 2);
			ctx.drawImage(source, src.x, src.y, src.h, src.w, -src.h / 2, -src.w / 2, src.h, src.w);
		} else ctx.drawImage(source, src.x, src.y, src.w, src.h, destX + sss.x, destY + sss.y, src.w, src.h);
		ctx.restore();
	}
	function injectOverlay(text, container) {
		const el = document.createElement("div");
		el.style.cssText = "position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.75);color:#fff;font-family:monospace;font-size:16px;z-index:9999;";
		el.textContent = text;
		container.appendChild(el);
		return el;
	}
	/**
	* Load multiple TexturePacker-format sprite atlases, repack all sprites from
	* every source into a single power-of-two OffscreenCanvas, and return a
	* PackedAtlas with UV data and name/id lookups.
	*
	* Frames from later sources override same-named frames from earlier ones.
	*
	* @param sources  Array of { imageUrl, atlasJson } pairs.
	* @param options  Optional loading screen and progress options.
	*/
	async function loadMultiAtlas(sources, options = {}) {
		const { showLoadingScreen = true, loadingText = "Loading...", container = typeof document !== "undefined" ? document.body : void 0, onProgress } = options;
		let overlay = null;
		if (showLoadingScreen && container) overlay = injectOverlay(loadingText, container);
		try {
			const total = sources.length + 1;
			const mergedFrames = {};
			const frameSourceIdx = {};
			for (let i = 0; i < sources.length; i++) for (const [name, frame] of Object.entries(sources[i].atlasJson.frames)) {
				mergedFrames[name] = frame;
				frameSourceIdx[name] = i;
			}
			const { entries, texSize } = computeLayout(mergedFrames);
			const imageBitmaps = await Promise.all(sources.map(async (s, i) => {
				const blob = await (await fetch(s.imageUrl)).blob();
				onProgress?.(i + 1, total);
				return createImageBitmap(blob);
			}));
			let canvas;
			let ctx;
			if (typeof OffscreenCanvas !== "undefined") {
				canvas = new OffscreenCanvas(texSize, texSize);
				ctx = canvas.getContext("2d");
			} else {
				const el = document.createElement("canvas");
				el.width = texSize;
				el.height = texSize;
				canvas = el;
				ctx = el.getContext("2d");
			}
			for (const e of entries) blitSprite(ctx, imageBitmaps[frameSourceIdx[e.name]], e);
			for (const bmp of imageBitmaps) bmp.close();
			onProgress?.(total, total);
			const sprites = /* @__PURE__ */ new Map();
			const byId = [];
			entries.forEach((e, idx) => {
				const sprite = {
					name: e.name,
					id: idx,
					uvX: e.destX / texSize,
					uvY: e.destY / texSize,
					uvW: e.outW / texSize,
					uvH: e.outH / texSize,
					pivot: e.frame.pivot ?? {
						x: .5,
						y: .5
					},
					rotation: e.frame.rotation ?? 0
				};
				sprites.set(e.name, sprite);
				byId.push(sprite);
			});
			return {
				texture: canvas,
				sprites,
				getByName: (name) => sprites.get(name),
				getById: (id) => byId[id]
			};
		} finally {
			overlay?.remove();
		}
	}
	/**
	* Load a TexturePacker-format sprite atlas, repack all sprites into a
	* power-of-two OffscreenCanvas, and return a PackedAtlas with UV data and
	* name/id lookups.
	*
	* @param imageUrl  URL of the source sprite sheet image.
	* @param atlasJson Parsed TextureAtlasJson (frames + meta).
	* @param options   Optional loading screen and progress options.
	*/
	async function loadTextureAtlas(imageUrl, atlasJson, options = {}) {
		const { showLoadingScreen = true, loadingText = "Loading...", container = typeof document !== "undefined" ? document.body : void 0, onProgress } = options;
		let overlay = null;
		if (showLoadingScreen && container) overlay = injectOverlay(loadingText, container);
		try {
			const blob = await (await fetch(imageUrl)).blob();
			const source = await createImageBitmap(blob);
			onProgress?.(1, 2);
			const { entries, texSize } = computeLayout(atlasJson.frames);
			let canvas;
			let ctx;
			if (typeof OffscreenCanvas !== "undefined") {
				canvas = new OffscreenCanvas(texSize, texSize);
				ctx = canvas.getContext("2d");
			} else {
				const el = document.createElement("canvas");
				el.width = texSize;
				el.height = texSize;
				canvas = el;
				ctx = el.getContext("2d");
			}
			for (const e of entries) {
				blitSprite(ctx, source, e);
				e.frame.pivot.y = 1 - e.frame.sourceSize.h / 128;
			}
			source.close();
			onProgress?.(2, 2);
			const sprites = /* @__PURE__ */ new Map();
			const byId = [];
			entries.forEach((e, idx) => {
				const sprite = {
					name: e.name,
					id: idx,
					uvX: e.destX / texSize,
					uvY: e.destY / texSize,
					uvW: e.outW / texSize,
					uvH: e.outH / texSize,
					pivot: e.frame.pivot ?? {
						x: .5,
						y: .5
					},
					rotation: e.frame.rotation ?? 0
				};
				sprites.set(e.name, sprite);
				byId.push(sprite);
			});
			return {
				texture: canvas,
				sprites,
				getByName: (name) => sprites.get(name),
				getById: (id) => byId[id]
			};
		} finally {
			overlay?.remove();
		}
	}
	//#endregion
	//#region src/lib/rendering/billboardEffects.ts
	var registry$1 = /* @__PURE__ */ new Map();
	var versionCounter = 0;
	var warnedTypes = /* @__PURE__ */ new Set();
	var PARAM_NAME_RE = /^[A-Za-z][A-Za-z0-9]*$/;
	var PARAM_TOKEN_RE = /\$param\(\s*([A-Za-z0-9_]+)\s*\)/g;
	/** Largest quad margin, in sprite pixels, any stack may request. */
	var BILLBOARD_EFFECT_MAX_MARGIN = 64;
	/**
	* Register (or replace) a billboard effect type. Returns a function that
	* unregisters it (only if this registration is still the current one).
	* Throws on an invalid param name or a `$param()` token naming an
	* undeclared param.
	*/
	function registerBillboardEffect(type, def) {
		if (typeof type !== "string" || type.length === 0) throw new Error("registerBillboardEffect: type must be a non-empty string");
		if (!def || typeof def.glsl !== "string" || typeof def.params !== "object") throw new Error(`registerBillboardEffect(${type}): def needs params and glsl`);
		for (const [name, kind] of Object.entries(def.params)) {
			if (!PARAM_NAME_RE.test(name)) throw new Error(`registerBillboardEffect(${type}): bad param name "${name}"`);
			if (kind !== "float" && kind !== "vec3") throw new Error(`registerBillboardEffect(${type}): param "${name}" kind must be "float" or "vec3"`);
		}
		for (const m of def.glsl.matchAll(PARAM_TOKEN_RE)) {
			const name = m[1];
			if (!Object.prototype.hasOwnProperty.call(def.params, name)) throw new Error(`registerBillboardEffect(${type}): $param(${name}) is not declared in params`);
		}
		const entry = {
			def,
			version: ++versionCounter
		};
		registry$1.set(type, entry);
		warnedTypes.delete(type);
		return () => {
			if (registry$1.get(type) === entry) {
				registry$1.delete(type);
				versionCounter++;
			}
		};
	}
	/** True when `type` is currently registered. */
	function hasBillboardEffect(type) {
		return registry$1.has(type);
	}
	/**
	* Resolve a placement's stack against the registry. Unknown types are
	* skipped with one console warning per type. `signature` changes whenever
	* the compiled program would (type order or a re-registration).
	*/
	function resolveBillboardEffects(effects) {
		if (!effects || effects.length === 0) return {
			stages: [],
			signature: ""
		};
		const stages = [];
		const parts = [];
		for (const effect of effects) {
			if (!effect || typeof effect.type !== "string") continue;
			const reg = registry$1.get(effect.type);
			if (!reg) {
				if (!warnedTypes.has(effect.type)) {
					warnedTypes.add(effect.type);
					console.warn(`[atomic-core] unknown billboard effect type "${effect.type}" skipped`);
				}
				continue;
			}
			stages.push({
				effect,
				def: reg.def
			});
			parts.push(`${effect.type}#${reg.version}`);
		}
		return {
			stages,
			signature: parts.join("|")
		};
	}
	/** Largest margin (sprite pixels) over the enabled stages, clamped to 0..64. */
	function billboardEffectMargin(stages) {
		let m = 0;
		for (const { effect, def } of stages) {
			if (effect.enabled === false || !def.margin) continue;
			const v = def.margin(effect.params ?? {});
			if (Number.isFinite(v) && v > m) m = v;
		}
		return Math.min(m, 64);
	}
	/** Uniform name for stage `i` (1-based) param `name`. */
	function billboardEffectUniform(i, name) {
		return `uFx${i}_${name}`;
	}
	/** Shared head of every billboard fragment shader (uniforms, Fx, stage0). */
	var FRAG_HEAD = `
#include <common>
#include <lights_pars_begin>

uniform sampler2D uAtlas;
uniform float uUvX;
uniform float uUvY;
uniform float uUvW;
uniform float uUvH;
uniform float uOpacity;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
// 'paletteBands' lighting: 1 = skip all shading, binary alpha, opaque output.
uniform float uPaletteMode;
// 'paletteBands' lighting: 1 = sprite stands in a dark cell → flat uFogColor silhouette.
uniform float uDark;
// Per-placement tint: mix(base, base * uTint, uTintStrength).
uniform vec3 uTint;
uniform float uTintStrength;
// Quad growth for effect margins: tile uv = (vUv - 0.5) * uPadScale + 0.5.
uniform vec2 uPadScale;
// One sprite pixel in tile uv.
uniform vec2 uTexel;
// Effect clock, seconds.
uniform float uFxTime;
// Placed lights: ambient plus lights where the sprite stands (1,1,1 = fully lit).
uniform vec3 uCellLightRgb;

varying vec2 vUv;
varying float vFogDist;
varying vec3 vViewPos;

struct Fx { vec4 c; float e; };

float fxHash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float fxHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Atlas texel at tile-space uv; transparent outside 0..1, clamped half a texel
// inside the tile's rect so neighbouring atlas sprites never bleed in.
Fx stage0(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return Fx(vec4(0.0), 0.0);
  }
  vec2 h = uTexel * 0.5;
  vec2 cuv = clamp(uv, h, vec2(1.0) - h);
  vec4 col = texture2D(uAtlas, vec2(uUvX + cuv.x * uUvW, uUvY + cuv.y * uUvH));
  col.rgb = mix(col.rgb, col.rgb * uTint, uTintStrength);
  return Fx(col, 0.0);
}
`;
	function frag_main(last) {
		return `
void main() {
  vec2 uv = (vUv - 0.5) * uPadScale + 0.5;
  Fx fx = stage${last}(uv);
  vec4 color = fx.c;
  if (color.a < 0.01) discard;

  if (uPaletteMode > 0.5) {
    // Tile was already swapped for its light-level variant on the CPU.
    if (color.a < 0.5 || uOpacity < 0.5) discard;
    gl_FragColor = vec4(uDark > 0.5 ? uFogColor : color.rgb, 1.0);
    return;
  }

  vec3 lightAccum = ambientLightColor * uCellLightRgb;
  #if NUM_POINT_LIGHTS > 0
    for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
      vec3 lVec = pointLights[i].position - vViewPos;
      float atten = getDistanceAttenuation(
        length(lVec), pointLights[i].distance, pointLights[i].decay);
      lightAccum += pointLights[i].color * atten;
    }
  #endif
  vec3 rgb = mix(color.rgb * lightAccum, color.rgb, clamp(fx.e, 0.0, 1.0));

  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(rgb, uFogColor, fogFactor), color.a * uOpacity);
}
`;
	}
	/**
	* Build the billboard fragment shader for an ordered list of resolved
	* stages. With no stages it draws the plain (tinted) sprite.
	*/
	function composeBillboardFragment(stages) {
		const parts = [FRAG_HEAD];
		stages.forEach(({ def }, idx) => {
			const i = idx + 1;
			const decls = [`uniform float ${billboardEffectUniform(i, "on")};`];
			for (const [name, kind] of Object.entries(def.params)) decls.push(`uniform ${kind} ${billboardEffectUniform(i, name)};`);
			const body = def.glsl.replace(/\$prev\(/g, `stage${i - 1}(`).replace(PARAM_TOKEN_RE, (_m, name) => billboardEffectUniform(i, name)).replace(/\$time\b/g, "uFxTime").replace(/\$texel\b/g, "uTexel");
			parts.push(`${decls.join("\n")}\nFx stage${i}_body(vec2 uv) {\n${body}\n}\nFx stage${i}(vec2 uv) {\n  if (${billboardEffectUniform(i, "on")} < 0.5) return stage${i - 1}(uv);\n  return stage${i}_body(uv);\n}\n`);
		});
		parts.push(frag_main(stages.length));
		return parts.join("\n");
	}
	/** Parse "#rgb"/"#rrggbb" into 0..1 rgb; `null` when invalid. */
	function parseTintHex(hex) {
		if (typeof hex !== "string") return null;
		let m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
		let h;
		if (m) h = m[1];
		else {
			m = /^#?([0-9a-fA-F]{3})$/.exec(hex);
			if (!m) return null;
			h = m[1].split("").map((c) => c + c).join("");
		}
		const n = parseInt(h, 16);
		return [
			(n >> 16 & 255) / 255,
			(n >> 8 & 255) / 255,
			(n & 255) / 255
		];
	}
	//#endregion
	//#region src/lib/rendering/billboardSprites.ts
	var BILLBOARD_VERT = `
varying vec2 vUv;
varying float vFogDist;
varying vec3 vViewPos;

void main() {
  vUv = uv;
  vec4 eyePos = modelViewMatrix * vec4(position, 1.0);
  vFogDist = length(eyePos.xyz);
  vViewPos = eyePos.xyz;
  gl_Position = projectionMatrix * eyePos;
}
`;
	function finiteOr(v, fallback) {
		return typeof v === "number" && Number.isFinite(v) ? v : fallback;
	}
	function finiteOr0(v) {
		return finiteOr(v, 0);
	}
	var ANGLE_KEYS = [
		"N",
		"NE",
		"E",
		"SE",
		"S",
		"SW",
		"W",
		"NW"
	];
	function selectAngleKey(entityFacing, cameraYaw) {
		const rel = ((entityFacing - cameraYaw) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
		return ANGLE_KEYS[Math.round(rel / (Math.PI / 4)) % 8] ?? "N";
	}
	/**
	* Create a per-entity billboard handle. Call `handle.update()` each RAF frame.
	* The atlas texture should already be created and cached by the caller.
	*
	* Pass `palette` to support `'paletteBands'` lighting: each frame the sprite's
	* tiles are swapped for the variant matching the light level of the entity's
	* cell (level 0 when `spriteMap.emissive`), shading is skipped, and sprites in
	* dark cells draw as flat fog-colour silhouettes.
	*/
	var sharedAtlasTex;
	function createBillboard(tileSize, entity, packedAtlas, scene, resolver, expectedFrameSize = 64, fog = {}, palette) {
		const { spriteMap } = entity;
		const group = new three.Group();
		scene.add(group);
		const pickMesh = new three.Mesh(new three.PlaneGeometry(1, 1), new three.MeshBasicMaterial());
		pickMesh.visible = false;
		pickMesh.userData.entity = entity;
		group.add(pickMesh);
		if (!sharedAtlasTex) {
			sharedAtlasTex = new three.Texture(packedAtlas.texture);
			sharedAtlasTex.magFilter = three.NearestFilter;
			sharedAtlasTex.minFilter = three.NearestFilter;
		}
		sharedAtlasTex.needsUpdate = true;
		let opaqueBounds = computeOpaqueBounds(tileSize, spriteMap, packedAtlas, resolver);
		let fxSignature = "";
		const atlasW = packedAtlas.texture.width || 1;
		const atlasH = packedAtlas.texture.height || 1;
		/** Replace the stage uniforms of a layer's uniform set for `stages`. */
		function resetStageUniforms(uniforms, stages) {
			for (const k of Object.keys(uniforms)) if (k.startsWith("uFx") && k !== "uFxTime") delete uniforms[k];
			stages.forEach(({ def }, idx) => {
				const i = idx + 1;
				uniforms[billboardEffectUniform(i, "on")] = { value: 1 };
				for (const [name, kind] of Object.entries(def.params)) uniforms[billboardEffectUniform(i, name)] = { value: kind === "vec3" ? new three.Vector3() : 0 };
			});
		}
		function makeLayerMaterial(uniforms, stages) {
			return new three.ShaderMaterial({
				vertexShader: BILLBOARD_VERT,
				fragmentShader: composeBillboardFragment(stages),
				uniforms,
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				lights: true,
				userData: { underwaterDepth: true }
			});
		}
		/** Write every stage's on/param uniforms from its stack entry. */
		function writeStageUniforms(uniforms, stages) {
			stages.forEach(({ effect, def }, idx) => {
				const i = idx + 1;
				const on = uniforms[billboardEffectUniform(i, "on")];
				if (on) on.value = effect.enabled === false ? 0 : 1;
				const params = effect.params ?? {};
				for (const [name, kind] of Object.entries(def.params)) {
					const u = uniforms[billboardEffectUniform(i, name)];
					if (!u) continue;
					const raw = Object.prototype.hasOwnProperty.call(params, name) ? params[name] : void 0;
					if (kind === "vec3") {
						const v = u.value;
						if (Array.isArray(raw)) v.set(finiteOr0(raw[0]), finiteOr0(raw[1]), finiteOr0(raw[2]));
						else {
							const n = finiteOr0(raw);
							v.set(n, n, n);
						}
					} else u.value = Array.isArray(raw) ? finiteOr0(raw[0]) : finiteOr0(raw);
				}
			});
		}
		function getRect(tile) {
			const id = resolveTile(tile, resolver);
			const sprite = packedAtlas.getById(id);
			return sprite ? spriteToUvRect(sprite) : {
				x: 0,
				y: 0,
				w: 0,
				h: 0
			};
		}
		function getPivot(tile) {
			const id = resolveTile(tile, resolver);
			const sprite = packedAtlas.getById(id);
			return {
				x: sprite?.pivot?.x ?? .5,
				y: sprite?.pivot?.y ?? 0
			};
		}
		function computeOpaqueBounds(tileSize, spriteMap, packedAtlas, resolver) {
			let left = Infinity;
			let right = -Infinity;
			let top = -Infinity;
			let bottom = Infinity;
			const atlasCanvas = packedAtlas.texture;
			const atlasData = atlasCanvas.getContext("2d").getImageData(0, 0, atlasCanvas.width, atlasCanvas.height).data;
			for (const layer of spriteMap.layers) {
				const id = resolveTile(layer.tile, resolver);
				const sprite = packedAtlas.getById(id);
				if (!sprite) continue;
				const atlasW = atlasCanvas.width;
				const atlasH = atlasCanvas.height;
				const sx = Math.floor(sprite.uvX * atlasW);
				const sy = Math.floor(sprite.uvY * atlasH);
				const ex = Math.ceil((sprite.uvX + sprite.uvW) * atlasW);
				const ey = Math.ceil((sprite.uvY + sprite.uvH) * atlasH);
				const sw = ex - sx;
				const sh = ey - sy;
				if (sw === 0 || sh === 0) continue;
				let minX = Infinity;
				let minY = Infinity;
				let maxX = -Infinity;
				let maxY = -Infinity;
				for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if ((atlasData[((sy + y) * atlasCanvas.width + (sx + x)) * 4 + 3] ?? 0) > 0) {
					minX = Math.min(minX, x / sw);
					minY = Math.min(minY, y / sh);
					maxX = Math.max(maxX, (x + 1) / sw);
					maxY = Math.max(maxY, (y + 1) / sh);
				}
				if (minX === Infinity) continue;
				const scale = layer.scale ?? 1;
				const ox = (layer.offsetX ?? 0) / tileSize;
				const oy = (layer.offsetY ?? 0) / tileSize;
				const layerLeft = ox + (minX - .5) * scale;
				const layerRight = ox + (maxX - .5) * scale;
				const layerTop = oy + (.5 - minY) * scale;
				const layerBottom = oy + (.5 - maxY) * scale;
				left = Math.min(left, layerLeft);
				right = Math.max(right, layerRight);
				top = Math.max(top, layerTop);
				bottom = Math.min(bottom, layerBottom);
			}
			if (left === Infinity) return {
				left: -.5,
				right: .5,
				top: -.5,
				bottom: .5
			};
			return {
				left,
				right,
				top,
				bottom
			};
		}
		const layerEntries = spriteMap.layers.map((layer, layerIndex) => {
			const rect = getRect(layer.tile);
			const appUniforms = {
				uAtlas: { value: sharedAtlasTex },
				uUvX: { value: rect.x },
				uUvY: { value: rect.y },
				uUvW: { value: rect.w },
				uUvH: { value: rect.h },
				uOpacity: { value: layer.opacity ?? 1 },
				uFogColor: { value: fog.color ?? new three.Color(0, 0, 0) },
				uFogNear: { value: fog.near ?? 5 },
				uFogFar: { value: fog.far ?? 24 },
				uPaletteMode: { value: 0 },
				uDark: { value: 0 },
				uTint: { value: new three.Vector3(1, 1, 1) },
				uTintStrength: { value: 0 },
				uPadScale: { value: new three.Vector2(1, 1) },
				uTexel: { value: new three.Vector2(1 / 64, 1 / 64) },
				uFxTime: { value: 0 },
				uCellLightRgb: { value: new three.Vector3(1, 1, 1) }
			};
			const mat = makeLayerMaterial(three.UniformsUtils.merge([three.UniformsLib.lights, appUniforms]), []);
			const geo = new three.PlaneGeometry(1, 1);
			const mesh = new three.Mesh(geo, mat);
			mesh.renderOrder = 1;
			const s = layer.scale ?? 1;
			mesh.position.set(layer.offsetX ?? 0, layer.offsetY ?? 0, (layer.offsetX ?? 0) + layerIndex * .03);
			mesh.scale.set(s, s, 1);
			group.add(mesh);
			return {
				mesh,
				uniforms: appUniforms,
				baseLayer: layer,
				layerIndex
			};
		});
		return {
			update(ent, cameraYaw, tileSize, ceilingH, floorY, placement, effectTimeMs) {
				const useYaw = ent.forcedYaw ?? cameraYaw;
				const placeScale = placement?.scale ?? 1;
				const wx = (ent.x + .5 + (placement?.offsetX ?? 0)) * tileSize;
				const wz = (ent.z + .5 + (placement?.offsetZ ?? 0)) * tileSize;
				const wy = (1 - (spriteMap.layers[0] ? getPivot(spriteMap.layers[0].tile) : {
					x: .5,
					y: 0
				}).y + (placement?.offsetY ?? 0)) * tileSize + floorY;
				group.position.set(wx, wy, wz);
				group.rotation.set(0, useYaw, 0, "YXZ");
				const timerFlip = ent.flipTimer ? Math.floor(performance.now() / 1e3 / ent.flipTimer) % 2 === 0 ? 1 : -1 : 1;
				const sprW = (placement?.flipX ?? ent.flipX ? -1 : 1) * timerFlip * tileSize * (spriteMap.frameSize.w / expectedFrameSize);
				const sprH = tileSize * (spriteMap.frameSize.h / expectedFrameSize);
				const widthFrac = opaqueBounds.right - opaqueBounds.left;
				const heightFrac = opaqueBounds.bottom - opaqueBounds.top;
				pickMesh.scale.set(Math.abs(sprW) * widthFrac, sprH * heightFrac, 1);
				const centerX = (opaqueBounds.left + opaqueBounds.right) * .5;
				const centerY = (opaqueBounds.top + opaqueBounds.bottom) * .5;
				const l1 = layerEntries[0]?.baseLayer, sc = (l1?.scale ?? 1) * placeScale;
				pickMesh.position.set(centerX * sprW + sc * (l1?.offsetX ?? 0), centerY * sprH + sprH * (sc - 1) * .5, l1?.offsetZ ?? 0);
				const angleKey = selectAngleKey(ent.facing ?? 0, cameraYaw);
				const overrides = spriteMap.angles?.[angleKey];
				const rawLevel = palette?.levelAt(Math.round(ent.x), Math.round(ent.z)) ?? null;
				const level = rawLevel === null ? null : spriteMap.emissive ? 0 : rawLevel;
				const levelCount = palette?.levelCount() ?? 1;
				const cellLight = palette?.lightAt?.(ent.x + .5, ent.z + .5);
				const { stages, signature } = resolveBillboardEffects(placement?.effects);
				if (signature !== fxSignature) {
					fxSignature = signature;
					for (const entry of layerEntries) {
						const old = entry.mesh.material;
						resetStageUniforms(old.uniforms, stages);
						entry.mesh.material = makeLayerMaterial(old.uniforms, stages);
						old.dispose();
					}
				}
				const marginPx = billboardEffectMargin(stages);
				const tintRgb = parseTintHex(placement?.tint);
				const tintStrength = tintRgb ? Math.min(1, Math.max(0, finiteOr(placement?.tintStrength, 1))) : 0;
				const fxTime = finiteOr(effectTimeMs, performance.now()) / 1e3;
				for (const entry of layerEntries) {
					const override = overrides?.find((o) => o.layerIndex === entry.layerIndex);
					const rawTile = override?.tile ?? entry.baseLayer.tile;
					const rect = level === null ? getRect(rawTile) : getRect(palette.variant(resolveTile(rawTile, resolver), Math.min(level, levelCount - 1)));
					const layerMat = entry.mesh.material;
					layerMat.uniforms.uPaletteMode.value = level === null ? 0 : 1;
					layerMat.uniforms.uDark.value = level !== null && level >= levelCount ? 1 : 0;
					layerMat.uniforms.uUvX.value = rect.x;
					layerMat.uniforms.uUvY.value = rect.y;
					layerMat.uniforms.uUvW.value = rect.w;
					layerMat.uniforms.uUvH.value = rect.h;
					layerMat.uniforms.uOpacity.value = override?.opacity ?? entry.baseLayer.opacity ?? 1;
					layerMat.uniforms.uTint.value.set(tintRgb?.[0] ?? 1, tintRgb?.[1] ?? 1, tintRgb?.[2] ?? 1);
					layerMat.uniforms.uTintStrength.value = tintStrength;
					if (cellLight) layerMat.uniforms.uCellLightRgb.value.fromArray(cellLight);
					layerMat.uniforms.uFxTime.value = fxTime;
					writeStageUniforms(layerMat.uniforms, stages);
					const pxW = rect.w * atlasW > 0 ? rect.w * atlasW : spriteMap.frameSize.w;
					const pxH = rect.h * atlasH > 0 ? rect.h * atlasH : spriteMap.frameSize.h;
					layerMat.uniforms.uTexel.value.set(1 / pxW, 1 / pxH);
					const padX = (pxW + 2 * marginPx) / pxW;
					const padY = (pxH + 2 * marginPx) / pxH;
					layerMat.uniforms.uPadScale.value.set(padX, padY);
					const s = (entry.baseLayer.scale ?? 1) * placeScale;
					entry.mesh.scale.set(sprW * s * padX, sprH * s * padY, 1);
					const bob = entry.baseLayer.bob;
					const bobTheta = bob ? performance.now() / 1e3 * (bob.speed ?? 2) + (bob.phase ?? 0) : 0;
					const bobX = bob ? (bob.amplitudeX ?? 0) * Math.sin(bobTheta) : 0;
					const bobY = bob ? (bob.amplitudeY ?? 0) * (1 + Math.sin(bobTheta)) : 0;
					entry.mesh.position.set((entry.baseLayer.offsetX ?? 0) + bobX, (entry.baseLayer.offsetY ?? 0) + bobY + sprH * (s - 1) * .5, (entry.baseLayer.offsetZ ?? 0) + entry.layerIndex * .03);
				}
			},
			getPickObject() {
				return pickMesh;
			},
			setVisible(visible) {
				group.visible = visible;
			},
			setLayerTile(tileSize, layerIndex, tile) {
				const entry = layerEntries[layerIndex];
				if (!entry) return;
				entry.baseLayer.tile = tile;
				const rect = getRect(tile);
				const mat = entry.mesh.material;
				mat.uniforms.uUvX.value = rect.x;
				mat.uniforms.uUvY.value = rect.y;
				mat.uniforms.uUvW.value = rect.w;
				mat.uniforms.uUvH.value = rect.h;
				opaqueBounds = computeOpaqueBounds(tileSize, spriteMap, packedAtlas, resolver);
			},
			dispose() {
				scene.remove(group);
				for (const entry of layerEntries) {
					entry.mesh.geometry.dispose();
					entry.mesh.material.dispose();
				}
			}
		};
	}
	//#endregion
	//#region src/lib/rendering/paletteBands.ts
	var DEFAULT_VARIANT_PATTERN = "light{n}/{name}";
	var DEFAULT_PALETTE_LEVELS = 4;
	/**
	* Derive evenly spaced band thresholds (in cells) from world-unit fog
	* distances. The first band ends at `fogNear / tileSize` and the last at
	* `fogFar / tileSize`, both rounded to whole cells.
	*/
	function bandsFromFog(fogNear, fogFar, tileSize, levels = 4) {
		const n = Math.max(1, Math.floor(levels));
		const near = Math.max(0, Math.floor(fogNear / tileSize));
		const far = Math.max(near, Math.round(fogFar / tileSize));
		if (n === 1) return [far];
		const out = [];
		for (let i = 0; i < n; i++) out.push(near + Math.round(i * (far - near) / (n - 1)));
		return out;
	}
	/** Apply defaults to a {@link PaletteBandsOptions} object. */
	function resolvePaletteBands(opts, fogNear, fogFar, tileSize) {
		const o = opts ?? {};
		return {
			bands: o.bands && o.bands.length > 0 ? [...o.bands] : bandsFromFog(fogNear, fogFar, tileSize, o.levels),
			metric: o.metric ?? "euclidean",
			variantPattern: o.variantPattern ?? "light{n}/{name}",
			brushes: o.brushes ?? {},
			playerLight: o.playerLight ?? true,
			occlusion: o.occlusion ?? false,
			wallDistanceOffset: o.wallDistanceOffset ?? 0
		};
	}
	function patternToRegex(pattern) {
		const ni = pattern.indexOf("{n}");
		const mi = pattern.indexOf("{name}");
		if (ni < 0 || mi < 0) throw new Error(`paletteBands: variantPattern "${pattern}" must contain both {n} and {name}`);
		const src = pattern.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace("{n}", "(\\d+)").replace("{name}", "(.+)");
		return {
			re: new RegExp(`^${src}$`),
			nFirst: ni < mi
		};
	}
	/**
	* Build the brush lookup table: for each atlas tile ID and each level, the
	* tile ID to draw instead. Returned as a flat array indexed
	* `level * tileCount + id`, storing `variantId + 1` (0 = "no remap — draw the
	* tile as-is"), ready to upload as a `tileCount × levels` float texture.
	*
	* Brush members missing a level fall back to the nearest brighter level that
	* exists (or the tile itself).
	*/
	function buildVariantTable(atlas, tileCount, levels, settings, resolver) {
		const table = new Float32Array(tileCount * levels);
		const idOf = (t) => typeof t === "number" ? t : atlas.getByName(t)?.id ?? (resolver ? resolver(t) : void 0);
		const assign = (brush, members) => {
			for (const id of members) {
				if (id < 0 || id >= tileCount) continue;
				let fallback = id;
				for (let l = 0; l < levels; l++) {
					const v = brush.get(l);
					if (v !== void 0) fallback = v;
					table[l * tileCount + id] = fallback + 1;
				}
			}
		};
		const { re, nFirst } = patternToRegex(settings.variantPattern);
		const groups = /* @__PURE__ */ new Map();
		for (const sp of atlas.sprites.values()) {
			const m = re.exec(sp.name);
			if (!m) continue;
			const level = parseInt(nFirst ? m[1] : m[2], 10);
			const name = nFirst ? m[2] : m[1];
			let g = groups.get(name);
			if (!g) groups.set(name, g = /* @__PURE__ */ new Map());
			g.set(level, sp.id);
		}
		for (const g of groups.values()) assign(g, [...g.values()]);
		for (const [key, tiles] of Object.entries(settings.brushes)) {
			const brush = /* @__PURE__ */ new Map();
			const members = [];
			tiles.forEach((t, l) => {
				const id = idOf(t);
				if (id === void 0) return;
				brush.set(l, id);
				members.push(id);
			});
			const keyId = idOf(key);
			if (keyId !== void 0) members.push(keyId);
			assign(brush, members);
		}
		return table;
	}
	/** Remap a tile ID through a variant table built by {@link buildVariantTable}. */
	function variantFor(table, tileCount, id, level) {
		if (id < 0 || id >= tileCount) return id;
		const v = table[level * tileCount + id] ?? 0;
		return v > 0 ? v - 1 : id;
	}
	function cellDistance(dx, dz, metric) {
		const ax = Math.abs(dx);
		const az = Math.abs(dz);
		if (metric === "chebyshev") return Math.max(ax, az);
		if (metric === "manhattan") return ax + az;
		return Math.sqrt(dx * dx + dz * dz);
	}
	function levelForDistance(d, bands) {
		for (let i = 0; i < bands.length; i++) if (d <= bands[i] + 1e-6) return i;
		return -1;
	}
	/**
	* Fill `out` (length `width * height`) with the light level of every cell:
	* `0` = brightest variant, `levelCount` = dark (drawn in the fog colour).
	* Each cell takes the brightest level from any source.
	*
	* @param isOpaque When provided, light is shadowcast and blocked by cells for
	*                 which this returns `true` (out-of-bounds must return `true`).
	* @param wallOut  When provided, also filled with the level wall faces lit from
	*                 each cell take: the same lighting with `wallOffset` added to
	*                 every distance (see {@link PaletteBandsOptions.wallDistanceOffset}).
	* @param wallOffset Extra cells of distance for `wallOut`. Default: `0`.
	*/
	function computeLightLevels(out, width, height, sources, bands, metric, isOpaque, wallOut, wallOffset = 0) {
		const levelCount = bands.length;
		out.fill(levelCount);
		wallOut?.fill(levelCount);
		for (const src of sources) {
			const sb = src.bands && src.bands.length > 0 ? src.bands : bands;
			const radius = Math.ceil(sb[sb.length - 1] ?? 0);
			const light = (x, z) => {
				if (x < 0 || z < 0 || x >= width || z >= height) return;
				const d = cellDistance(x - src.x, z - src.z, metric);
				const i = z * width + x;
				if (wallOut) {
					const wl = levelForDistance(d + wallOffset, sb);
					if (wl >= 0 && wl < wallOut[i]) wallOut[i] = Math.min(wl, levelCount);
				}
				const lvl = levelForDistance(d, sb);
				if (lvl < 0) return;
				if (lvl < out[i]) out[i] = Math.min(lvl, levelCount);
			};
			if (isOpaque) computeFov(src.x, src.z, {
				isOpaque,
				visit: light,
				radius
			});
			else for (let z = src.z - radius; z <= src.z + radius; z++) for (let x = src.x - radius; x <= src.x + radius; x++) light(x, z);
		}
	}
	/**
	* W×H RGBA Uint8 DataTexture holding one light level per cell in the R
	* channel and the wall-face level in G (shader reads `floor(v * 255 + 0.5)`).
	*/
	function makeLightLevelTexture(width, height) {
		const rgba = new Uint8Array(Math.max(1, width * height) * 4);
		const tex = new three.DataTexture(rgba, Math.max(1, width), Math.max(1, height), three.RGBAFormat);
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.flipY = false;
		tex.needsUpdate = true;
		const n = Math.max(1, width * height);
		return {
			tex,
			levels: new Uint8Array(n),
			wallLevels: new Uint8Array(n),
			rgba
		};
	}
	/**
	* Copy per-cell levels into the R channel of a light-level texture and
	* wall-face levels into G (G = R when `wallLevels` is omitted).
	*/
	function uploadLightLevels(levels, rgba, tex, wallLevels) {
		for (let i = 0; i < levels.length; i++) {
			rgba[i * 4] = levels[i];
			rgba[i * 4 + 1] = wallLevels ? wallLevels[i] : levels[i];
		}
		tex.needsUpdate = true;
	}
	/** Upload a variant table as a `tileCount × levels` float DataTexture. */
	function makeVariantTexture(table, tileCount, levels) {
		const data = new Float32Array(tileCount * levels * 4);
		for (let i = 0; i < table.length; i++) data[i * 4] = table[i];
		const tex = new three.DataTexture(data, tileCount, levels, three.RGBAFormat, three.FloatType);
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.flipY = false;
		tex.needsUpdate = true;
		return tex;
	}
	/**
	* Count pixels in an RGBA byte buffer whose colour isn't in `palette`.
	* Palette entries are CSS colour strings or `0xRRGGBB` numbers.
	*/
	function findOffPaletteColors(pixels, palette) {
		const allowed = /* @__PURE__ */ new Set();
		const c = new three.Color();
		for (const p of palette) allowed.add(c.set(p).getHex());
		const samples = /* @__PURE__ */ new Set();
		let off = 0;
		const total = Math.floor(pixels.length / 4);
		for (let i = 0; i < total; i++) {
			const hex = pixels[i * 4] << 16 | pixels[i * 4 + 1] << 8 | pixels[i * 4 + 2];
			if (allowed.has(hex)) continue;
			off++;
			if (samples.size < 32) samples.add("#" + hex.toString(16).padStart(6, "0"));
		}
		return {
			offPalettePixels: off,
			totalPixels: total,
			samples: [...samples]
		};
	}
	//#endregion
	//#region src/lib/rendering/particles.ts
	/** Parse a CSS hex string (`#rgb` / `#rrggbb`) or `0xRRGGBB` number to `0xRRGGBB`. */
	function parseHexColor(c) {
		if (typeof c === "number") return c & 16777215;
		let s = c.trim().replace(/^#/, "");
		if (s.length === 3) s = s.split("").map((ch) => ch + ch).join("");
		const v = parseInt(s, 16);
		return Number.isNaN(v) ? 0 : v & 16777215;
	}
	/**
	* Pick a ramp colour for a particle at life fraction `t` (0..1), shifted
	* `shift` steps darker (clamped to the last entry). Returns `0xRRGGBB`.
	*/
	function rampColor(colors, t, shift = 0) {
		if (colors.length === 0) return 0;
		const i = Math.floor(Math.max(0, Math.min(.999999, t)) * colors.length) + Math.max(0, shift);
		return colors[Math.min(colors.length - 1, i)];
	}
	/**
	* Create a CPU particle simulation. `capacity` caps live particles (new
	* spawns are dropped when full); `rng` defaults to `Math.random`.
	*/
	function createParticleSim(capacity = 4096, rng = Math.random) {
		const emitters = /* @__PURE__ */ new Set();
		let particles = [];
		const range = (r) => r[0] + (r[1] - r[0]) * rng();
		const pm = (a) => (rng() * 2 - 1) * a;
		function spawn(em) {
			if (particles.length >= capacity) return;
			const s = em.spec;
			const [h0, h1] = s.height ?? [0, 1];
			let x;
			let y;
			let z;
			if (em.head) {
				const r = s.spread ?? .1;
				x = em.head.x + pm(r);
				y = em.head.y + pm(r);
				z = em.head.z + pm(r);
			} else {
				const cells = s.cells ?? [];
				if (cells.length === 0) return;
				const c = cells[Math.floor(rng() * cells.length)];
				const sp = Math.max(0, Math.min(1, s.spread ?? 1));
				x = c.x + .5 + (rng() - .5) * sp;
				z = c.z + .5 + (rng() - .5) * sp;
				y = h0 + (h1 - h0) * rng();
			}
			const v = s.velocity ?? {};
			const j = typeof s.jitter === "number" ? {
				x: s.jitter,
				y: s.jitter,
				z: s.jitter
			} : s.jitter ?? {};
			particles.push({
				em,
				x,
				y,
				z,
				vx: (v.x ?? 0) + pm(j.x ?? 0),
				vy: (v.y ?? 0) + pm(j.y ?? 0),
				vz: (v.z ?? 0) + pm(j.z ?? 0),
				age: 0,
				life: Math.max(.001, range(s.lifetime)),
				size: typeof s.size === "number" ? s.size : range(s.size)
			});
			em.live++;
		}
		return {
			addEmitter(spec) {
				const em = {
					spec,
					colors: spec.colors.map(parseHexColor),
					elapsed: 0,
					duration: spec.duration ?? (spec.rate ? Infinity : 0),
					carry: 0,
					spawning: true,
					live: 0,
					dead: false,
					head: spec.path ? {
						x: spec.path.from.x + .5,
						y: spec.path.from.y ?? .5,
						z: spec.path.from.z + .5
					} : null
				};
				emitters.add(em);
				for (let i = 0; i < (spec.burst ?? 0); i++) spawn(em);
				if (!spec.rate && !spec.path) em.spawning = false;
				return {
					stop() {
						em.spawning = false;
					},
					kill() {
						em.dead = true;
						em.spawning = false;
						emitters.delete(em);
						particles = particles.filter((p) => p.em !== em);
						em.live = 0;
					},
					get alive() {
						return !em.dead && (em.spawning || em.live > 0);
					}
				};
			},
			step(dt) {
				for (const em of emitters) {
					const s = em.spec;
					if (em.spawning && em.head && s.path) {
						const to = {
							x: s.path.to.x + .5,
							y: s.path.to.y ?? .5,
							z: s.path.to.z + .5
						};
						const dx = to.x - em.head.x;
						const dy = to.y - em.head.y;
						const dz = to.z - em.head.z;
						const dist = Math.hypot(dx, dy, dz);
						const move = s.path.speed * dt;
						if (dist <= move || dist === 0) {
							em.head = to;
							em.spawning = false;
							s.onArrive?.();
						} else {
							em.head.x += dx / dist * move;
							em.head.y += dy / dist * move;
							em.head.z += dz / dist * move;
						}
					}
					if (em.spawning && s.rate) {
						em.carry += s.rate * dt;
						while (em.carry >= 1) {
							em.carry -= 1;
							spawn(em);
						}
					}
					em.elapsed += dt;
					if (em.elapsed >= em.duration && !s.path) em.spawning = false;
				}
				const next = [];
				for (const p of particles) {
					p.age += dt;
					if (p.age >= p.life || p.em.dead) {
						p.em.live--;
						continue;
					}
					const s = p.em.spec;
					if (s.drag) {
						const k = Math.exp(-s.drag * dt);
						p.vx *= k;
						p.vy *= k;
						p.vz *= k;
					}
					if (s.gravity) p.vy -= s.gravity * dt;
					p.x += p.vx * dt;
					p.y += p.vy * dt;
					p.z += p.vz * dt;
					next.push(p);
				}
				particles = next;
				for (const em of emitters) if (!em.spawning && em.live <= 0) {
					em.dead = true;
					emitters.delete(em);
				}
			},
			forEach(fn) {
				for (const p of particles) fn({
					x: p.x,
					y: p.y,
					z: p.z,
					t: p.age / p.life,
					size: p.size,
					colors: p.em.colors,
					emissive: !!p.em.spec.emissive
				});
			},
			clear() {
				for (const em of emitters) {
					em.dead = true;
					em.spawning = false;
					em.live = 0;
				}
				emitters.clear();
				particles = [];
			},
			get count() {
				return particles.length;
			}
		};
	}
	var PARTICLE_VERT = `
attribute vec3 aColor;
attribute float aSize;
uniform float uPixelScale;
varying vec3 vColor;
varying float vFogDist;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vColor = aColor;
  vFogDist = length(mv.xyz);
  // Whole pixels keep particles crisp squares.
  gl_PointSize = max(1.0, floor(aSize * uPixelScale / max(-mv.z, 1e-3)));
  gl_Position = projectionMatrix * mv;
}
`;
	var PARTICLE_FRAG = `
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uPaletteMode;
varying vec3 vColor;
varying float vFogDist;

void main() {
  // Palette mode: exact ramp colour (light already applied on the CPU).
  if (uPaletteMode > 0.5) { gl_FragColor = vec4(vColor, 1.0); return; }
  float f = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(vColor, uFogColor, f), 1.0);
}
`;
	/** Create the particle layer used by the dungeon renderer. */
	function createParticleLayer(opts) {
		const capacity = opts.capacity ?? 4096;
		const sim = createParticleSim(capacity);
		const { tileSize, ceilingHeight } = opts;
		const positions = new Float32Array(capacity * 3);
		const colors = new Float32Array(capacity * 3);
		const sizes = new Float32Array(capacity);
		const geo = new three.BufferGeometry();
		const posAttr = new three.BufferAttribute(positions, 3).setUsage(three.DynamicDrawUsage);
		const colAttr = new three.BufferAttribute(colors, 3).setUsage(three.DynamicDrawUsage);
		const sizeAttr = new three.BufferAttribute(sizes, 1).setUsage(three.DynamicDrawUsage);
		geo.setAttribute("position", posAttr);
		geo.setAttribute("aColor", colAttr);
		geo.setAttribute("aSize", sizeAttr);
		geo.setDrawRange(0, 0);
		const mat = new three.ShaderMaterial({
			vertexShader: PARTICLE_VERT,
			fragmentShader: PARTICLE_FRAG,
			uniforms: {
				uPixelScale: { value: 1 },
				uFogColor: { value: opts.fogColor },
				uFogNear: { value: opts.fogNear },
				uFogFar: { value: opts.fogFar },
				uPaletteMode: { value: 0 }
			},
			transparent: false,
			depthTest: true,
			depthWrite: true
		});
		const points = new three.Points(geo, mat);
		points.frustumCulled = false;
		points.renderOrder = 1;
		opts.scene.add(points);
		return {
			sim,
			update(dt, pixelScale, lighting) {
				sim.step(dt);
				let n = 0;
				sim.forEach((p) => {
					const cx = Math.floor(p.x);
					const cz = Math.floor(p.z);
					let shift = 0;
					if (lighting.palette && !p.emissive) {
						const lvl = lighting.levelAt(cx, cz) ?? 0;
						if (lvl >= lighting.levelCount) return;
						shift = lvl;
					}
					const hex = rampColor(p.colors, p.t, shift);
					positions[n * 3] = p.x * tileSize;
					positions[n * 3 + 1] = opts.floorAt(cx, cz) + p.y * ceilingHeight;
					positions[n * 3 + 2] = p.z * tileSize;
					colors[n * 3] = (hex >> 16 & 255) / 255;
					colors[n * 3 + 1] = (hex >> 8 & 255) / 255;
					colors[n * 3 + 2] = (hex & 255) / 255;
					sizes[n] = p.size * tileSize;
					n++;
				});
				mat.uniforms["uPixelScale"].value = pixelScale;
				mat.uniforms["uPaletteMode"].value = lighting.palette ? 1 : 0;
				geo.setDrawRange(0, n);
				posAttr.needsUpdate = true;
				colAttr.needsUpdate = true;
				sizeAttr.needsUpdate = true;
			},
			dispose() {
				sim.clear();
				opts.scene.remove(points);
				geo.dispose();
				mat.dispose();
			}
		};
	}
	//#endregion
	//#region src/lib/rendering/skybox.ts
	/**
	* Load a `THREE.CubeTexture` from 6 face image URLs and apply an optional
	* Y-axis rotation. The returned texture is ready to assign to `scene.background`.
	*/
	function loadSkybox(opts) {
		if (opts.faces instanceof three.CubeTexture) {
			const tex = opts.faces;
			if (opts.rotationY) tex.rotation = opts.rotationY;
			return Promise.resolve(tex);
		}
		return new Promise((resolve, reject) => {
			const { px, nx, py, ny, pz, nz } = opts.faces;
			new three.CubeTextureLoader().load([
				px,
				nx,
				py,
				ny,
				pz,
				nz
			], (tex) => {
				if (opts.rotationY) tex.rotation = opts.rotationY;
				resolve(tex);
			}, void 0, reject);
		});
	}
	//#endregion
	//#region src/lib/rendering/paletteCheck.ts
	/**
	* Palette check post-process pass: draws every final screen pixel whose
	* colour is not in a palette as magenta (`#ff00ff`).
	*
	* Used by `createDungeonRenderer` (`paletteCheck` option and
	* `renderer.setPaletteCheck()`). The renderer draws the scene to the screen as
	* usual, copies the finished colour buffer into a texture, and draws a
	* fullscreen triangle with {@link createPaletteCheckPass}'s material over it.
	* Because the copy holds the exact bytes the unchecked frame put on screen,
	* the pass cannot change how on-palette pixels look (no colour-space
	* conversion happens anywhere on the way).
	*/
	/**
	* Most palette colours the pass can test against (the width of the 256×1
	* palette data texture the shader reads).
	*/
	var PALETTE_CHECK_MAX_COLORS = 256;
	/**
	* Parse palette entries (CSS colour strings or `0xRRGGBB` numbers) into
	* 0-255 `[r, g, b]` triplets, as written to an 8-bit sRGB canvas.
	* Throws an `Error` for an empty palette, more than
	* {@link PALETTE_CHECK_MAX_COLORS} entries, or an entry that isn't a colour.
	*/
	function parsePaletteColors(palette) {
		if (!Array.isArray(palette) || palette.length === 0) throw new Error("paletteCheck: palette must be a non-empty array of colours");
		if (palette.length > 256) throw new Error(`paletteCheck: palette has ${palette.length} colours, the most supported is 256`);
		const c = new three.Color();
		return palette.map((p, i) => {
			let hex;
			if (typeof p === "number") {
				if (!Number.isInteger(p) || p < 0 || p > 16777215) throw new Error(`paletteCheck: palette[${i}] (${p}) is not a 0xRRGGBB number`);
				hex = p;
			} else if (typeof p === "string" && p.trim() !== "") {
				c.setRGB(-1, -1, -1, three.LinearSRGBColorSpace);
				c.set(p);
				if (c.r < 0) throw new Error(`paletteCheck: palette[${i}] ("${p}") is not a CSS colour`);
				hex = c.getHex();
			} else throw new Error(`paletteCheck: palette[${i}] is not a colour string or number`);
			return [
				hex >> 16 & 255,
				hex >> 8 & 255,
				hex & 255
			];
		});
	}
	/**
	* Normalise a tolerance: whole number 0-255, with `undefined` and non-finite
	* values treated as 0 (exact match).
	*/
	function clampPaletteTolerance(tolerance) {
		if (typeof tolerance !== "number" || !Number.isFinite(tolerance)) return 0;
		return Math.min(255, Math.max(0, Math.round(tolerance)));
	}
	var VERTEX$1 = `
void main() {
  // Fullscreen triangle from the three vertex positions (-1,-1), (3,-1), (-1,3).
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
	var FRAGMENT$1 = `
precision highp float;
uniform sampler2D tFrame;
// 256×1 RGBA8 data texture (no colour space): texel i holds palette colour i.
uniform sampler2D uPaletteTex;
uniform int uCount;
uniform float uTolerance;

void main() {
  // texelFetch: the exact stored bytes of this pixel, no filtering or UV maths.
  vec4 src = texelFetch(tFrame, ivec2(gl_FragCoord.xy), 0);
  vec3 c = floor(src.rgb * 255.0 + 0.5);
  for (int i = 0; i < 256; i++) {
    if (i >= uCount) break;
    vec3 p = floor(texelFetch(uPaletteTex, ivec2(i, 0), 0).rgb * 255.0 + 0.5);
    vec3 d = abs(c - p);
    // Integer-valued floats: the 0.5 margin absorbs float rounding.
    if (max(d.r, max(d.g, d.b)) <= uTolerance + 0.5) {
      gl_FragColor = src;
      return;
    }
  }
  gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0);
}
`;
	/**
	* Build the fullscreen palette check pass. `colors` are 0-255 triplets from
	* {@link parsePaletteColors}; `tolerance` from {@link clampPaletteTolerance}.
	*/
	function createPaletteCheckPass(colors, tolerance) {
		const paletteData = new Uint8Array(256 * 4);
		const paletteTex = new three.DataTexture(paletteData, 256, 1, three.RGBAFormat, three.UnsignedByteType);
		paletteTex.minFilter = three.NearestFilter;
		paletteTex.magFilter = three.NearestFilter;
		paletteTex.generateMipmaps = false;
		paletteTex.colorSpace = three.NoColorSpace;
		paletteTex.flipY = false;
		paletteTex.unpackAlignment = 1;
		const material = new three.ShaderMaterial({
			vertexShader: VERTEX$1,
			fragmentShader: FRAGMENT$1,
			uniforms: {
				tFrame: { value: null },
				uPaletteTex: { value: paletteTex },
				uCount: { value: 0 },
				uTolerance: { value: 0 }
			},
			depthTest: false,
			depthWrite: false,
			toneMapped: false,
			fog: false
		});
		const geometry = new three.BufferGeometry();
		geometry.setAttribute("position", new three.Float32BufferAttribute([
			-1,
			-1,
			0,
			3,
			-1,
			0,
			-1,
			3,
			0
		], 3));
		const mesh = new three.Mesh(geometry, material);
		mesh.frustumCulled = false;
		const blitScene = new three.Scene();
		blitScene.add(mesh);
		const blitCamera = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		let frameTex = null;
		function setPalette(list, tol) {
			for (let i = 0; i < 256; i++) {
				const rgb = list[i];
				paletteData[i * 4] = rgb?.[0] ?? 0;
				paletteData[i * 4 + 1] = rgb?.[1] ?? 0;
				paletteData[i * 4 + 2] = rgb?.[2] ?? 0;
				paletteData[i * 4 + 3] = 255;
			}
			paletteTex.needsUpdate = true;
			material.uniforms.uCount.value = Math.min(list.length, 256);
			material.uniforms.uTolerance.value = tol;
		}
		setPalette(colors, tolerance);
		return {
			apply(renderer, width, height) {
				if (!frameTex || frameTex.image.width !== width || frameTex.image.height !== height) {
					frameTex?.dispose();
					frameTex = new three.FramebufferTexture(width, height);
					material.uniforms.tFrame.value = frameTex;
				}
				renderer.copyFramebufferToTexture(frameTex);
				const prevAutoClear = renderer.autoClear;
				renderer.autoClear = false;
				renderer.render(blitScene, blitCamera);
				renderer.autoClear = prevAutoClear;
			},
			setPalette,
			dispose() {
				frameTex?.dispose();
				frameTex = null;
				paletteTex.dispose();
				material.dispose();
				geometry.dispose();
			}
		};
	}
	//#endregion
	//#region src/lib/rendering/underwater.ts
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
	/** Distance from the eye to the imagined lens the water line is cut on, in world units. */
	var UNDERWATER_LENS = .5;
	/** Checks and clamps the settings; throws an `Error` for a value the pass can't draw with. */
	function normaliseUnderwater(o) {
		if (typeof o.surfaceY !== "number" || !Number.isFinite(o.surfaceY)) throw new Error(`setUnderwater: surfaceY must be a finite number (got ${String(o.surfaceY)}).`);
		if (typeof o.murkDistance !== "number" || !Number.isFinite(o.murkDistance) || o.murkDistance <= 0) throw new Error(`setUnderwater: murkDistance must be a number above 0 (got ${String(o.murkDistance)}).`);
		const strength = Number.isFinite(o.strength) ? Math.max(0, Math.min(1, o.strength)) : 0;
		const swayPixels = Number.isFinite(o.swayPixels) ? Math.max(0, Math.min(64, o.swayPixels)) : 0;
		return {
			surfaceY: o.surfaceY,
			color: o.color,
			murkDistance: o.murkDistance,
			strength,
			swayPixels
		};
	}
	var _corner = new three.Vector3();
	/**
	* Where a surface at world height `surfaceY` stands in `camera`'s view. Uses
	* `camera.matrixWorld` as it is: call it after the camera's matrices are updated.
	*/
	function underwaterState(camera, surfaceY) {
		const tan = Math.tan(three.MathUtils.degToRad(camera.fov) / 2) / camera.zoom;
		let under = 0;
		for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
			_corner.set(sx * tan * camera.aspect, sy * tan, -1).multiplyScalar(UNDERWATER_LENS).applyMatrix4(camera.matrixWorld);
			if (_corner.y < surfaceY) under++;
		}
		return under === 0 ? "above" : under === 4 ? "below" : "split";
	}
	var VERTEX = `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
	var FRAGMENT = `
uniform sampler2D tFrame;
uniform sampler2D tDepth;
uniform vec2 uSize;
uniform vec2 uTan;        // half the view at distance 1: x, y
uniform vec2 uNearFar;
uniform mat4 uCamera;     // camera.matrixWorld
uniform float uLens;
uniform float uSurfaceY;
uniform vec3 uColor;      // sRGB bytes / 255: blended with the frame's raw bytes
uniform float uMurk;
uniform float uStrength;
uniform float uSway;
uniform float uPhase;

vec3 rayAt(vec2 px) {
  return vec3((px / uSize * 2.0 - 1.0) * uTan, -1.0);
}
bool under(vec2 px) {
  return (uCamera * vec4(rayAt(px) * uLens, 1.0)).y < uSurfaceY;
}
void main() {
  vec2 px = gl_FragCoord.xy;
  vec4 plain = texelFetch(tFrame, ivec2(px), 0);
  if (!under(px)) {
    gl_FragColor = plain;
    return;
  }
  vec2 at = px;
  at.x += floor(sin(px.y * 0.06 + uPhase) * uSway * uStrength + 0.5);
  if (at.x < 0.0 || at.x >= uSize.x || !under(at)) at = px;

  vec3 frame = texelFetch(tFrame, ivec2(at), 0).rgb;
  float depth = texelFetch(tDepth, ivec2(at), 0).r;
  float n = uNearFar.x;
  float f = uNearFar.y;
  // Nothing drawn, or the sky: as far as it gets.
  float dist = depth >= 1.0 ? 1e9 : n * f / (f - (f - n) * depth) * length(rayAt(at));
  float murk = clamp(dist / uMurk, 0.0, 1.0);
  vec3 color = mix(frame, uColor, uStrength * (0.35 + 0.65 * murk));
  // The water line: the first row of pixels under it.
  if (!under(px + vec2(0.0, 1.0)) || !under(px + vec2(1.0, 0.0)) || !under(px - vec2(1.0, 0.0)) || !under(px - vec2(0.0, 1.0)))
    color = mix(color, mix(uColor, vec3(1.0), 0.5), uStrength);
  gl_FragColor = vec4(color, plain.a);
}
`;
	/** Build the pass. `options` must be valid (see {@link normaliseUnderwater}). */
	function createUnderwaterPass(options) {
		const material = new three.ShaderMaterial({
			vertexShader: VERTEX,
			fragmentShader: FRAGMENT,
			uniforms: {
				tFrame: { value: null },
				tDepth: { value: null },
				uSize: { value: new three.Vector2(1, 1) },
				uTan: { value: new three.Vector2(1, 1) },
				uNearFar: { value: new three.Vector2(.1, 100) },
				uCamera: { value: new three.Matrix4() },
				uLens: { value: UNDERWATER_LENS },
				uSurfaceY: { value: 0 },
				uColor: { value: new three.Vector3() },
				uMurk: { value: 1 },
				uStrength: { value: 0 },
				uSway: { value: 0 },
				uPhase: { value: 0 }
			},
			depthTest: false,
			depthWrite: false,
			toneMapped: false,
			fog: false
		});
		const u = material.uniforms;
		const geometry = new three.BufferGeometry();
		geometry.setAttribute("position", new three.Float32BufferAttribute([
			-1,
			-1,
			0,
			3,
			-1,
			0,
			-1,
			3,
			0
		], 3));
		const mesh = new three.Mesh(geometry, material);
		mesh.frustumCulled = false;
		const blitScene = new three.Scene();
		blitScene.add(mesh);
		const blitCamera = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		const color = new three.Color();
		let frameTex = null;
		let depthTarget = null;
		function set(o) {
			u.uSurfaceY.value = o.surfaceY;
			u.uMurk.value = o.murkDistance;
			u.uStrength.value = o.strength;
			u.uSway.value = o.swayPixels;
			color.set(o.color).getRGB(color, three.SRGBColorSpace);
			u.uColor.value.set(color.r, color.g, color.b);
		}
		set(options);
		function resize(width, height) {
			if (frameTex && frameTex.image.width === width && frameTex.image.height === height) return;
			frameTex?.dispose();
			depthTarget?.dispose();
			depthTarget?.depthTexture?.dispose();
			frameTex = new three.FramebufferTexture(width, height);
			const depth = new three.DepthTexture(width, height, three.UnsignedIntType);
			depth.minFilter = three.NearestFilter;
			depth.magFilter = three.NearestFilter;
			depthTarget = new three.WebGLRenderTarget(width, height, {
				minFilter: three.NearestFilter,
				magFilter: three.NearestFilter,
				generateMipmaps: false,
				depthTexture: depth
			});
			u.tFrame.value = frameTex;
			u.tDepth.value = depth;
			u.uSize.value.set(width, height);
		}
		/** The scene's depth. Billboards don't write theirs in the normal draw (`userData.underwaterDepth`), so they do here. */
		function drawDepth(renderer, scene, camera) {
			const switched = [];
			scene.traverseVisible((o) => {
				const m = o.material;
				if (!m) return;
				for (const mat of Array.isArray(m) ? m : [m]) if (mat.userData.underwaterDepth && !mat.depthWrite) {
					mat.depthWrite = true;
					switched.push(mat);
				}
			});
			const prevTarget = renderer.getRenderTarget();
			const prevAutoClear = renderer.autoClear;
			try {
				renderer.autoClear = true;
				renderer.setRenderTarget(depthTarget);
				renderer.render(scene, camera);
			} finally {
				renderer.setRenderTarget(prevTarget);
				renderer.autoClear = prevAutoClear;
				for (const mat of switched) mat.depthWrite = false;
			}
		}
		return {
			apply(renderer, scene, camera, width, height, timeMs) {
				if (underwaterState(camera, u.uSurfaceY.value) === "above") return;
				resize(width, height);
				drawDepth(renderer, scene, camera);
				renderer.copyFramebufferToTexture(frameTex);
				const tan = Math.tan(three.MathUtils.degToRad(camera.fov) / 2) / camera.zoom;
				u.uTan.value.set(tan * camera.aspect, tan);
				u.uNearFar.value.set(camera.near, camera.far);
				u.uCamera.value.copy(camera.matrixWorld);
				u.uPhase.value = timeMs * .0015 % (Math.PI * 2);
				const prevAutoClear = renderer.autoClear;
				renderer.autoClear = false;
				renderer.render(blitScene, blitCamera);
				renderer.autoClear = prevAutoClear;
			},
			set,
			dispose() {
				frameTex?.dispose();
				frameTex = null;
				depthTarget?.depthTexture?.dispose();
				depthTarget?.dispose();
				depthTarget = null;
				material.dispose();
				geometry.dispose();
			}
		};
	}
	//#endregion
	//#region src/lib/rendering/atlasGeometry.ts
	var HALF_PI = Math.PI / 2;
	function vertexAO(s1, s2, c) {
		if (s1 && s2) return 0;
		return 3 - ((s1 ? 1 : 0) + (s2 ? 1 : 0) + (c ? 1 : 0));
	}
	/**
	* Compute per-corner AO for one face, returned as [tl, tr, bl, br] in [0,1].
	* Corners map to face-local UV space: tl=UV(0,1), tr=UV(1,1), bl=UV(0,0), br=UV(1,0).
	* For wall faces the top and bottom of each column share the same value.
	* UV orientation per direction is derived from the face rotation used in buildDungeon.
	*/
	function computeFaceAO(isSol, cx, cz, dir) {
		const n = isSol;
		if (dir === "floor") return [
			vertexAO(n(cx - 1, cz), n(cx, cz - 1), n(cx - 1, cz - 1)) / 3,
			vertexAO(n(cx + 1, cz), n(cx, cz - 1), n(cx + 1, cz - 1)) / 3,
			vertexAO(n(cx - 1, cz), n(cx, cz + 1), n(cx - 1, cz + 1)) / 3,
			vertexAO(n(cx + 1, cz), n(cx, cz + 1), n(cx + 1, cz + 1)) / 3
		];
		if (dir === "ceil") return [
			vertexAO(n(cx - 1, cz), n(cx, cz + 1), n(cx - 1, cz + 1)) / 3,
			vertexAO(n(cx + 1, cz), n(cx, cz + 1), n(cx + 1, cz + 1)) / 3,
			vertexAO(n(cx - 1, cz), n(cx, cz - 1), n(cx - 1, cz - 1)) / 3,
			vertexAO(n(cx + 1, cz), n(cx, cz - 1), n(cx + 1, cz - 1)) / 3
		];
		if (dir === "north") {
			const s2 = n(cx, cz - 1);
			const aoL = vertexAO(n(cx - 1, cz), s2, n(cx - 1, cz - 1)) / 3;
			const aoR = vertexAO(n(cx + 1, cz), s2, n(cx + 1, cz - 1)) / 3;
			return [
				aoL,
				aoR,
				aoL,
				aoR
			];
		}
		if (dir === "south") {
			const s2 = n(cx, cz + 1);
			const aoR = vertexAO(n(cx + 1, cz), s2, n(cx + 1, cz + 1)) / 3;
			const aoL = vertexAO(n(cx - 1, cz), s2, n(cx - 1, cz + 1)) / 3;
			return [
				aoR,
				aoL,
				aoR,
				aoL
			];
		}
		if (dir === "west") {
			const s2 = n(cx - 1, cz);
			const aoS = vertexAO(n(cx, cz + 1), s2, n(cx - 1, cz + 1)) / 3;
			const aoN = vertexAO(n(cx, cz - 1), s2, n(cx - 1, cz - 1)) / 3;
			return [
				aoS,
				aoN,
				aoS,
				aoN
			];
		}
		if (dir === "east") {
			const s2 = n(cx + 1, cz);
			const aoN = vertexAO(n(cx, cz - 1), s2, n(cx + 1, cz - 1)) / 3;
			const aoS = vertexAO(n(cx, cz + 1), s2, n(cx + 1, cz + 1)) / 3;
			return [
				aoN,
				aoS,
				aoN,
				aoS
			];
		}
		return [
			1,
			1,
			1,
			1
		];
	}
	/**
	* Per-corner values for `ambientOcclusionMode: "corners"`, returned as
	* [tl, tr, bl, br] in the same face-local UV order as `computeFaceAO`. Each is
	* exactly 0 (a real inner corner, where two walls meet) or 1 (anything else),
	* so flat walls, corridor floors and outward corners stay fully lit.
	*
	* Floors and ceilings: 0 where both side neighbours at that corner are solid;
	* the diagonal cell is ignored. Walls: 0 down the whole side whose neighbour
	* cell along the wall is solid. `(cx, cz)` is the open cell the face is seen
	* from. Pure; no THREE dependency.
	*/
	function computeFaceCorners(isSol, cx, cz, dir) {
		const n = isSol;
		const both = (a, b) => a && b ? 0 : 1;
		const side = (l, r) => {
			const L = l ? 0 : 1;
			const R = r ? 0 : 1;
			return [
				L,
				R,
				L,
				R
			];
		};
		if (dir === "floor" || dir === "ceil") {
			const w = n(cx - 1, cz);
			const e = n(cx + 1, cz);
			const no = n(cx, cz - 1);
			const so = n(cx, cz + 1);
			return dir === "floor" ? [
				both(w, no),
				both(e, no),
				both(w, so),
				both(e, so)
			] : [
				both(w, so),
				both(e, so),
				both(w, no),
				both(e, no)
			];
		}
		if (dir === "north") return side(n(cx - 1, cz), n(cx + 1, cz));
		if (dir === "south") return side(n(cx + 1, cz), n(cx - 1, cz));
		if (dir === "west") return side(n(cx, cz + 1), n(cx, cz - 1));
		if (dir === "east") return side(n(cx, cz - 1), n(cx, cz + 1));
		return [
			1,
			1,
			1,
			1
		];
	}
	/**
	* `computeFaceCorners` for a floor-step panel on the `dir` side of `(cx, cz)`.
	* The panel is seen from the lower neighbour on that side, where it is the wall
	* facing back to `(cx, cz)`, so the corners are that cell's.
	*/
	function computeFloorSkirtCorners(isSol, cx, cz, dir) {
		if (dir === "north") return computeFaceCorners(isSol, cx, cz - 1, "south");
		if (dir === "south") return computeFaceCorners(isSol, cx, cz + 1, "north");
		if (dir === "west") return computeFaceCorners(isSol, cx - 1, cz, "east");
		return computeFaceCorners(isSol, cx + 1, cz, "west");
	}
	function makeFaceMatrix(x, y, z, rx, ry, rz, w, h) {
		return new three.Matrix4().compose(new three.Vector3(x, y, z), new three.Quaternion().setFromEuler(new three.Euler(rx, ry, rz)), new three.Vector3(w, h, 1));
	}
	/**
	* Build a PlaneGeometry with the per-instance atlas attributes (aUvRect,
	* aSurface, aAoCorners, aCellFace, aRowIndex, aTileId) and an InstancedMesh
	* using either a ShaderMaterial (atlas) or a plain material. `aTileId` is
	* taken from each rect's optional `id`, and `aTint` (vec4: rgb 0..1 + strength
	* 0..1, multiply tint) from the optional trailing `tints` array (4 floats per
	* instance; zeros = untinted when omitted). Atlas meshes only.
	*/
	function buildInstancedMesh(matrices, uvRects, material, useAtlas, heightOffsets, uvRotations, uvHeightScales, cellX, cellZ, aoCorners, faceNormals, rowIndexes, uvOffsets, tints) {
		const geo = new three.PlaneGeometry(1, 1);
		if (useAtlas) {
			const n = matrices.length;
			const uvRectArr = new Float32Array(n * 4);
			uvRects.forEach((r, i) => {
				uvRectArr[i * 4] = r.x;
				uvRectArr[i * 4 + 1] = r.y;
				uvRectArr[i * 4 + 2] = r.w;
				uvRectArr[i * 4 + 3] = r.h;
			});
			geo.setAttribute("aUvRect", new three.InstancedBufferAttribute(uvRectArr, 4));
			const surfaceArr = new Float32Array(n * 4);
			for (let i = 0; i < n; i++) {
				surfaceArr[i * 4] = 0;
				surfaceArr[i * 4 + 1] = uvRotations ? uvRotations[i] ?? 0 : 0;
				surfaceArr[i * 4 + 2] = uvHeightScales ? uvHeightScales[i] ?? 1 : 1;
				surfaceArr[i * 4 + 3] = uvOffsets ? uvOffsets[i] ?? 0 : 0;
			}
			geo.setAttribute("aSurface", new three.InstancedBufferAttribute(surfaceArr, 4));
			const aoArr = aoCorners ?? new Float32Array(n * 4).fill(1);
			geo.setAttribute("aAoCorners", new three.InstancedBufferAttribute(aoArr, 4));
			const cellFaceArr = new Float32Array(n * 4);
			for (let i = 0; i < n; i++) {
				cellFaceArr[i * 4] = cellX ? cellX[i] ?? 0 : 0;
				cellFaceArr[i * 4 + 1] = cellZ ? cellZ[i] ?? 0 : 0;
				cellFaceArr[i * 4 + 2] = faceNormals ? faceNormals[i * 2] ?? 0 : 0;
				cellFaceArr[i * 4 + 3] = faceNormals ? faceNormals[i * 2 + 1] ?? 0 : 0;
			}
			geo.setAttribute("aCellFace", new three.InstancedBufferAttribute(cellFaceArr, 4));
			const rowArr = new Float32Array(n);
			if (rowIndexes) for (let i = 0; i < n; i++) rowArr[i] = rowIndexes[i] ?? 0;
			geo.setAttribute("aRowIndex", new three.InstancedBufferAttribute(rowArr, 1));
			const tileIdArr = new Float32Array(n);
			uvRects.forEach((r, i) => {
				tileIdArr[i] = r.id ?? -1;
			});
			geo.setAttribute("aTileId", new three.InstancedBufferAttribute(tileIdArr, 1));
			const tintArr = tints && tints.length >= n * 4 ? tints : new Float32Array(n * 4);
			geo.setAttribute("aTint", new three.InstancedBufferAttribute(tintArr, 4));
		}
		const mesh = new three.InstancedMesh(geo, material, matrices.length);
		matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
		mesh.instanceMatrix.needsUpdate = true;
		return mesh;
	}
	/**
	* Parse a layer face tint into the packed `[r, g, b, strength]` (all 0..1) the
	* `aTint` attribute holds. `colour` is a `#rrggbb` / `#rgb` string or a
	* 0xRRGGBB number; anything malformed (or no colour) gives `[0, 0, 0, 0]`
	* (untinted). `strength` is clamped to 0..1; a missing or non-finite value is 1.
	* A strength of 0 also yields `[0, 0, 0, 0]`. Pure; no THREE dependency.
	*/
	function packFaceTint(colour, strength) {
		let n;
		if (typeof colour === "number") {
			if (!Number.isFinite(colour)) return [
				0,
				0,
				0,
				0
			];
			n = Math.floor(colour);
			if (n < 0 || n > 16777215) return [
				0,
				0,
				0,
				0
			];
		} else if (typeof colour === "string") {
			const m = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.exec(colour);
			if (!m) return [
				0,
				0,
				0,
				0
			];
			let h = m[1];
			if (h.length === 3) h = h.split("").map((c) => c + c).join("");
			n = parseInt(h, 16);
		} else return [
			0,
			0,
			0,
			0
		];
		const s = typeof strength === "number" && Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 1;
		if (s === 0) return [
			0,
			0,
			0,
			0
		];
		return [
			(n >> 16 & 255) / 255,
			(n >> 8 & 255) / 255,
			(n & 255) / 255,
			s
		];
	}
	//#endregion
	//#region src/lib/animations/easing.ts
	var linear = (t) => t;
	var easeInQuad = (t) => t * t;
	var easeOutQuad = (t) => 1 - (1 - t) * (1 - t);
	var easeInOutQuad = (t) => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
	var easeInCubic = (t) => t * t * t;
	var easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
	var easeInOutCubic = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
	var EASINGS = {
		linear,
		easeInQuad,
		easeOutQuad,
		easeInOutQuad,
		easeInCubic,
		easeOutCubic,
		easeInOutCubic
	};
	/** Resolve a named easing or pass a custom function through unchanged. */
	function resolveEasing(easing) {
		if (typeof easing === "function") return easing;
		return EASINGS[easing ?? "easeInOutQuad"];
	}
	//#endregion
	//#region src/lib/dungeon/doors.ts
	/**
	* Compute a door's pane slide progress at time `now`, in [0, 1]
	* (0 = fully closed, 1 = fully open). Pure function — no THREE.js dependency —
	* so it can be unit tested and shared between renderer implementations.
	*/
	function computeDoorProgress(anim, now, visual) {
		const duration = visual.duration ?? 400;
		const target = anim.toOpen ? 1 : 0;
		if (duration <= 0) return target;
		const t = Math.min(Math.max((now - anim.startTime) / duration, 0), 1);
		const easing = resolveEasing(visual.easing);
		return anim.fromProgress + (target - anim.fromProgress) * easing(t);
	}
	/**
	* Find door candidate locations — one per corridor-to-room opening, centered
	* on the opening's median threshold cell.
	*
	* Identification convention (caller must match this):
	* - Corridor cell: solid=0 AND regionId=0
	* - Room cell:     solid=0 AND regionId≠0
	*
	* Pass the pre-assignment regionId data where corridors still have value 0.
	* After `generateBspDungeon` the regionId texture has unique non-zero IDs for
	* corridors (baked by `assignCorridorRegions`), so it cannot be used directly here.
	*
	* Grouping: threshold cells (corridor cells adjacent to a room cell) are grouped
	* by their corridor axis and fixed coordinate, so each opening (a contiguous run
	* of threshold cells along one wall) becomes a single candidate. The door is placed
	* at the median cell of each group.
	*
	* `yaw` is 0 for doors facing Z (dx=0) and π/2 for doors facing X.
	*/
	function findDoorCandidates(regionIdData, solidData, W, H) {
		function isCorridor(x, z) {
			if (x < 0 || z < 0 || x >= W || z >= H) return false;
			const i = z * W + x;
			return solidData[i] === 0 && regionIdData[i] === 0;
		}
		function isRoom(x, z) {
			if (x < 0 || z < 0 || x >= W || z >= H) return false;
			const i = z * W + x;
			return solidData[i] === 0 && (regionIdData[i] ?? 0) !== 0;
		}
		const DIRS4 = [
			[0, -1],
			[0, 1],
			[-1, 0],
			[1, 0]
		];
		const groups = /* @__PURE__ */ new Map();
		for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
			if (!isCorridor(x, z)) continue;
			for (const [dx, dz] of DIRS4) if (isRoom(x + dx, z + dz)) {
				const key = `${dx}_${dz}_${dx === 0 ? z : x}`;
				if (!groups.has(key)) groups.set(key, []);
				const adjRoomId = regionIdData[(z + dz) * W + (x + dx)] ?? 0;
				groups.get(key).push({
					x,
					z,
					dx,
					dz,
					roomId: adjRoomId
				});
				break;
			}
		}
		const candidates = [];
		for (const cells of groups.values()) {
			if (cells.length === 0) continue;
			const { dx, dz } = cells[0];
			cells.sort((a, b) => dx === 0 ? a.x - b.x : a.z - b.z);
			const midIdx = Math.floor(cells.length / 2);
			const mid = cells[midIdx];
			candidates.push({
				x: mid.x,
				z: mid.z,
				dx,
				dz,
				yaw: dx === 0 ? 0 : Math.PI / 2,
				roomId: mid.roomId,
				groupCells: cells.map((c) => ({
					x: c.x,
					z: c.z
				})),
				midIdx
			});
		}
		return candidates;
	}
	/**
	* Narrow a door opening to exactly one cell (the median) by walling off the
	* surrounding cells.
	*
	* Two kinds of cells are walled (solid set to 1, colliderFlags set to IS_BLOCKED):
	* 1. All cells in `candidate.groupCells` except the median at `midIdx`.
	* 2. The two corridor cells flanking the door perpendicularly — i.e., the cells at
	*    (doorX ± dz, doorZ ∓ dx) — if they are floor corridor cells (solid=0, regionId=0).
	*    This prevents diagonal walk-through at the door frame.
	*
	* Modifies `solidData`, `colliderFlagsData`, and `regionIdData` in-place.
	* The caller must set `needsUpdate = true` on the corresponding textures.
	*/
	function wallOffDoorGroup(candidate, solidData, colliderFlagsData, regionIdData, W, H) {
		const { x: doorX, z: doorZ, dx, dz, groupCells, midIdx } = candidate;
		for (let i = 0; i < groupCells.length; i++) {
			if (i === midIdx) continue;
			const cell = groupCells[i];
			const idx = cell.z * W + cell.x;
			solidData[idx] = 1;
			colliderFlagsData[idx] = 2;
		}
		for (const [fx, fz] of [[doorX - dz, doorZ + dx], [doorX + dz, doorZ - dx]]) {
			if (fx < 0 || fz < 0 || fx >= W || fz >= H) continue;
			const fi = fz * W + fx;
			if (solidData[fi] === 0 && (regionIdData[fi] ?? 0) === 0) {
				solidData[fi] = 1;
				colliderFlagsData[fi] = 2;
			}
		}
	}
	//#endregion
	//#region src/lib/rendering/doorRenderer.ts
	/** True for a door you pass going north or south, false for one you pass going east or west. */
	function doorFacesZ(yaw) {
		const normalized = (yaw % Math.PI + Math.PI) % Math.PI;
		return normalized < Math.PI / 4 || normalized > Math.PI * 3 / 4;
	}
	/**
	* Which two wall-style directions a door's frames face, derived from `yaw`.
	* By convention side A is the lower-coordinate neighbour (north/west) and
	* side B is the higher-coordinate neighbour (south/east) — `DoorVisual`'s
	* `frameTile`/`frameTileBack` map to A/B in that order.
	*/
	function axisDirs(yaw) {
		return doorFacesZ(yaw) ? {
			a: "north",
			b: "south"
		} : {
			a: "west",
			b: "east"
		};
	}
	/** Position/rotation/outward-normal for the wall-style boundary in `dir`, matching the main wall-emission convention exactly. */
	function boundaryFor(dir, x, z, tileSize) {
		switch (dir) {
			case "north": return {
				px: (x + .5) * tileSize,
				pz: z * tileSize,
				ry: 0,
				nx: 0,
				nz: 1
			};
			case "south": return {
				px: (x + .5) * tileSize,
				pz: (z + 1) * tileSize,
				ry: Math.PI,
				nx: 0,
				nz: -1
			};
			case "west": return {
				px: x * tileSize,
				pz: (z + .5) * tileSize,
				ry: HALF_PI,
				nx: 1,
				nz: 0
			};
			case "east": return {
				px: (x + 1) * tileSize,
				pz: (z + .5) * tileSize,
				ry: -HALF_PI,
				nx: -1,
				nz: 0
			};
		}
	}
	function tileUvRect(tile, packedAtlas, resolver) {
		const id = resolveTile(tile, resolver);
		const sprite = packedAtlas?.getById(id);
		return sprite ? {
			...spriteToUvRect(sprite),
			id
		} : {
			x: 0,
			y: 0,
			w: 0,
			h: 0
		};
	}
	/**
	* How far each frame sits in front of the (centred) pane, along its own
	* outward normal — i.e. toward whichever side actually sees that frame.
	* Keeps the frame reliably drawing in front of the pane instead of flush
	* with (or behind) it, without pushing it all the way out to the cell edge.
	*/
	var FRAME_DEPTH_OFFSET = .1;
	/** Build the renderable meshes for one door and return its control handle. */
	function createDoorMesh(door, deps) {
		const { scene, tileSize, floor, doorHeight, packedAtlas, resolver, isSolid, faceAO = computeFaceAO } = deps;
		const wallMidY = floor + doorHeight / 2;
		const { a: dirA, b: dirB } = axisDirs(door.yaw);
		const boundaryA = boundaryFor(dirA, door.x, door.z, tileSize);
		const boundaryB = boundaryFor(dirB, door.x, door.z, tileSize);
		const centerX = (door.x + .5) * tileSize;
		const centerZ = (door.z + .5) * tileSize;
		const frameMatrices = [makeFaceMatrix(centerX + boundaryA.nx * FRAME_DEPTH_OFFSET, wallMidY, centerZ + boundaryA.nz * FRAME_DEPTH_OFFSET, 0, boundaryA.ry, 0, tileSize, doorHeight), makeFaceMatrix(centerX + boundaryB.nx * FRAME_DEPTH_OFFSET, wallMidY, centerZ + boundaryB.nz * FRAME_DEPTH_OFFSET, 0, boundaryB.ry, 0, tileSize, doorHeight)];
		const frameUvRects = [tileUvRect(door.visual.frameTile, packedAtlas, resolver), tileUvRect(door.visual.frameTileBack ?? door.visual.frameTile, packedAtlas, resolver)];
		const frameAo = new Float32Array(8);
		frameAo.set(faceAO(isSolid, door.x, door.z, dirA), 0);
		frameAo.set(faceAO(isSolid, door.x, door.z, dirB), 4);
		const frameCellX = new Float32Array([door.x, door.x]);
		const frameCellZ = new Float32Array([door.z, door.z]);
		const frameNormals = new Float32Array([
			boundaryA.nx,
			boundaryA.nz,
			boundaryB.nx,
			boundaryB.nz
		]);
		const frameMat = deps.createFrameMaterial();
		const frameMesh = buildInstancedMesh(frameMatrices, frameUvRects, frameMat, true, void 0, void 0, void 0, frameCellX, frameCellZ, frameAo, frameNormals);
		scene.add(frameMesh);
		const paneMat = deps.createPaneMaterial();
		const paneBasePos = new three.Vector3(centerX, wallMidY, centerZ);
		const paneQuat = new three.Quaternion().setFromEuler(new three.Euler(0, boundaryB.ry, 0));
		const paneScale = new three.Vector3(tileSize, doorHeight, 1);
		const paneMesh = buildInstancedMesh([new three.Matrix4().compose(paneBasePos, paneQuat, paneScale)], [tileUvRect(currentPaneTile(door), packedAtlas, resolver)], paneMat, true, void 0, void 0, void 0, new Float32Array([door.x]), new Float32Array([door.z]), void 0, new Float32Array([boundaryB.nx, boundaryB.nz]));
		scene.add(paneMesh);
		function currentPaneTile(d) {
			return d.locked ? d.visual.paneTileLocked ?? d.visual.paneTile : d.visual.paneTile;
		}
		const axis = door.visual.axis ?? "vertical";
		const slideDistance = door.visual.slideDistance ?? 1;
		const isZFacingAxis = dirA === "north" || dirA === "south";
		const tangentX = isZFacingAxis ? 1 : 0;
		const tangentZ = isZFacingAxis ? 0 : 1;
		let anim = {
			fromProgress: door.open ? 1 : 0,
			toOpen: door.open,
			startTime: performance.now()
		};
		let lastOpen = door.open;
		let lastLocked = door.locked;
		const pickMesh = new three.Mesh(new three.PlaneGeometry(1, 1), new three.MeshBasicMaterial());
		pickMesh.visible = false;
		pickMesh.userData.entity = {
			id: door.id,
			x: door.x,
			z: door.z
		};
		pickMesh.position.copy(paneBasePos);
		pickMesh.quaternion.copy(paneQuat);
		pickMesh.scale.copy(paneScale);
		scene.add(pickMesh);
		function syncPaneTexture() {
			const rect = tileUvRect(currentPaneTile(door), packedAtlas, resolver);
			const attr = paneMesh.geometry.getAttribute("aUvRect");
			attr.setXYZW(0, rect.x, rect.y, rect.w, rect.h);
			attr.needsUpdate = true;
			const idAttr = paneMesh.geometry.getAttribute("aTileId");
			idAttr.setX(0, rect.id ?? -1);
			idAttr.needsUpdate = true;
		}
		return {
			update(now) {
				if (door.open !== lastOpen) {
					anim = {
						fromProgress: computeDoorProgress(anim, now, door.visual),
						toOpen: door.open,
						startTime: now
					};
					lastOpen = door.open;
				}
				if (door.locked !== lastLocked) {
					lastLocked = door.locked;
					syncPaneTexture();
				}
				const offset = computeDoorProgress(anim, now, door.visual) * slideDistance;
				const pos = paneBasePos.clone();
				if (axis === "vertical") pos.y += offset * doorHeight;
				else {
					pos.x += offset * tileSize * tangentX;
					pos.z += offset * tileSize * tangentZ;
				}
				const matrix = new three.Matrix4().compose(pos, paneQuat, paneScale);
				paneMesh.setMatrixAt(0, matrix);
				paneMesh.instanceMatrix.needsUpdate = true;
			},
			getPickObject() {
				return pickMesh;
			},
			dispose() {
				scene.remove(frameMesh);
				scene.remove(paneMesh);
				scene.remove(pickMesh);
				frameMesh.geometry.dispose();
				frameMat.dispose();
				paneMesh.geometry.dispose();
				paneMat.dispose();
				pickMesh.geometry.dispose();
				pickMesh.material.dispose();
			}
		};
	}
	//#endregion
	//#region src/lib/rendering/mipLevels.ts
	/**
	* One smaller copy of an RGBA atlas (`src`, row by row, not premultiplied):
	* half size for `level` 1, quarter size for 2. Each output texel is the average
	* of the pixels of one sprite (`rects`) in one block of base pixels; pixels
	* outside the sprite never count.
	*
	* - `"colour"`: colours weighted by alpha, so clear pixels don't darken; alpha
	*   is the plain average. Texels outside every sprite are transparent.
	* - `"normal"`: the plain average, opaque, so opposite slopes cancel to flat.
	*   Texels outside every sprite are flat (128, 128, 255).
	*
	* Sprites must be at least 4 pixels apart, or a block could hold pixels of two
	* of them: that is why `level` stops at 2. `textureLoader`'s `PADDING` does it.
	*/
	function buildMipLevel(src, width, height, rects, level, kind) {
		const s = 1 << level;
		const outW = width >> level;
		const outH = height >> level;
		const data = new Uint8ClampedArray(outW * outH * 4);
		const normal = kind === "normal";
		if (normal) for (let i = 0; i < data.length; i += 4) {
			data[i] = 128;
			data[i + 1] = 128;
			data[i + 2] = 255;
			data[i + 3] = 255;
		}
		for (const r of rects) {
			const x0 = Math.max(0, r.x);
			const y0 = Math.max(0, r.y);
			const x1 = Math.min(width, r.x + r.w);
			const y1 = Math.min(height, r.y + r.h);
			if (x1 <= x0 || y1 <= y0) continue;
			const tx1 = Math.min(outW - 1, Math.floor((x1 - 1) / s));
			const ty1 = Math.min(outH - 1, Math.floor((y1 - 1) / s));
			for (let ty = Math.floor(y0 / s); ty <= ty1; ty++) {
				const by0 = Math.max(y0, ty * s);
				const by1 = Math.min(y1, (ty + 1) * s);
				for (let tx = Math.floor(x0 / s); tx <= tx1; tx++) {
					const bx0 = Math.max(x0, tx * s);
					const bx1 = Math.min(x1, (tx + 1) * s);
					let sr = 0, sg = 0, sb = 0, sw = 0;
					for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
						const p = (y * width + x) * 4;
						const w = normal ? 1 : src[p + 3];
						sr += src[p] * w;
						sg += src[p + 1] * w;
						sb += src[p + 2] * w;
						sw += w;
					}
					if (sw === 0) continue;
					const o = (ty * outW + tx) * 4;
					data[o] = Math.round(sr / sw);
					data[o + 1] = Math.round(sg / sw);
					data[o + 2] = Math.round(sb / sw);
					if (!normal) data[o + 3] = Math.round(sw / ((bx1 - bx0) * (by1 - by0)));
				}
			}
		}
		return {
			data,
			width: outW,
			height: outH
		};
	}
	//#endregion
	//#region src/lib/entities/moveAnim.ts
	function computeEntityMovePosition(anim, now, durationMs, easing) {
		if (durationMs <= 0) return {
			x: anim.toX,
			z: anim.toZ
		};
		const t = Math.min(Math.max((now - anim.startTime) / durationMs, 0), 1);
		const k = resolveEasing(easing)(t);
		return {
			x: anim.fromX + (anim.toX - anim.fromX) * k,
			z: anim.fromZ + (anim.toZ - anim.fromZ) * k
		};
	}
	//#endregion
	//#region src/lib/rendering/dungeonRenderer.ts
	/**
	* dungeonRenderer.ts
	*
	* Plain Three.js first-person dungeon renderer — no React or R3F required.
	* Designed for script-tag usage: create it after `game.generate()` is wired
	* up, and it will visualise the dungeon and player/entity positions.
	*
	* Usage (plain colours):
	*   const renderer = createDungeonRenderer(document.getElementById('viewport'), game);
	*
	* Usage (tile atlas):
	*   const packed = await loadTextureAtlas('sprites.png', atlasJson);
	*   const resolver = packedAtlasResolver(packed);
	*   const renderer = createDungeonRenderer(el, game, {
	*     packedAtlas: packed,
	*     tileNameResolver: resolver,
	*     floorTile: 'stone_floor',
	*     ceilTile:  'ceiling_stone',
	*     wallTile:  'brick_wall',
	*   });
	*
	*   // Pass live entity list on every turn:
	*   game.events.on('turn', () => renderer.setEntities(enemies));
	*/
	/** Eye height as a fraction of ceiling height (same as PerspectiveDungeonView). */
	var EYE_HEIGHT_FACTOR = .66;
	/**
	* Mount a Three.js first-person dungeon renderer into `element`.
	*
	* Call after `game.generate()` is wired up. The renderer reads dungeon geometry
	* from the game handle and re-renders whenever the player moves. Pass an
	* `options.packedAtlas` + `options.tileNameResolver` pair to enable textured
	* walls/floors/ceilings; omit them for flat-colour geometry.
	*
	* @param element  Container element — the renderer fills it entirely.
	* @param game     Live `GameHandle` returned by `createGame()`.
	* @param options  Optional renderer configuration (fog, atlas, skirt tiles, etc.).
	* @returns        A `DungeonRenderer` handle with `setEntities`, `addLayer`, etc.
	*
	* @example
	* const packed = await loadTextureAtlas('sprites.png', atlasJson);
	* const renderer = createDungeonRenderer(document.getElementById('viewport'), game, {
	*   packedAtlas: packed,
	*   tileNameResolver: packedAtlasResolver(packed),
	*   floorTile: 'stone_floor',
	*   wallTile:  'brick_wall',
	*   ceilTile:  'ceiling_stone',
	* });
	* game.events.on('turn', () => renderer.setEntities([...enemies]));
	*/
	function createDungeonRenderer(element, game, options = {}) {
		const tileSize = options.tileSize ?? 3;
		const ceilingH = options.ceilingHeight ?? 3;
		const eyeHeightFactor = options.eyeHeightFactor ?? EYE_HEIGHT_FACTOR;
		const fov = options.fov ?? 75;
		const fogNear = options.fogNear ?? 5;
		const fogFar = options.fogFar ?? 24;
		const effectClock = options.effectClock ?? (() => performance.now());
		const fogHex = options.fogColor ?? "#000000";
		const lerpFactor = options.lerpFactor ?? .18;
		const moveAnimMs = options.moveAnimMs ?? 130;
		const cameraMotion = options.cameraMotion ?? "exponential";
		const cameraMoveMs = Math.max(1, options.cameraMoveMs ?? 130);
		const cameraTurnMs = Math.max(1, options.cameraTurnMs ?? 130);
		const cameraEase = resolveEasing(options.cameraEasing ?? "linear");
		const moveAnimEasing = options.moveAnimEasing ?? "easeOutQuad";
		const offsetStep = tileSize * (options.offsetFactor ?? .5);
		options.snapCameraToFloor;
		const fogColor = new three.Color(fogHex);
		const packedAtlas = options.packedAtlas;
		const resolver = options.tileNameResolver;
		let aoIntensity = options.ambientOcclusion === true ? .75 : typeof options.ambientOcclusion === "number" ? Math.max(0, Math.min(1, options.ambientOcclusion)) : 0;
		const aoMode = options.ambientOcclusionMode ?? "soft";
		const aoEnabled = aoIntensity > 0 || aoMode === "corners" && options.ambientOcclusion !== void 0 && options.ambientOcclusion !== false;
		const faceAO = aoMode === "corners" ? computeFaceCorners : computeFaceAO;
		const sl = options.surfaceLighting ?? {};
		const floorLight = sl.floor ?? .85;
		const ceilLight = sl.ceiling ?? .95;
		const topLight = sl.top ?? 1;
		const wallLightMin = sl.wallMin ?? .9;
		const wallLightMax = sl.wallMax ?? 1.1;
		const outsideLight = options.outsideLight ?? {};
		const skyPanelBrightness = outsideLight.brightness ?? 1.3;
		const skyPanelLightColor = new three.Color(...outsideLight.color ?? [
			0,
			0,
			0
		]);
		const atlasMaterials = [];
		function getUvRect(id) {
			const sprite = packedAtlas?.getById(id);
			return sprite ? {
				...spriteToUvRect(sprite),
				id
			} : {
				x: 0,
				y: 0,
				w: 0,
				h: 0
			};
		}
		const floorId = resolveTile(options.floorTile ?? 0, resolver);
		const ceilId = resolveTile(options.ceilTile ?? 0, resolver);
		const wallId = resolveTile(options.wallTile ?? 0, resolver);
		const topId = options.topTile !== void 0 ? resolveTile(options.topTile, resolver) : null;
		const topVis = {
			solid: options.topVisibility?.solid ?? true,
			open: options.topVisibility?.open ?? true
		};
		const wallTiles = options.wallTiles;
		const floorSkirtTiles = options.floorSkirtTiles;
		const ceilSkirtTiles = options.ceilSkirtTiles;
		const ownCanvas = !options.canvas;
		const glRenderer = new three.WebGLRenderer({
			antialias: false,
			canvas: options.canvas
		});
		const renderSize = options.renderSize;
		glRenderer.setPixelRatio(options.pixelRatio ?? window.devicePixelRatio);
		glRenderer.setClearColor(fogColor);
		const canvas = glRenderer.domElement;
		if (ownCanvas) {
			canvas.style.cssText = renderSize ? "display:block;" : "width:100%;height:100%;display:block;";
			element.appendChild(canvas);
		}
		const scene = new three.Scene();
		scene.fog = new three.Fog(fogColor, fogNear, fogFar);
		const overlayScene = new three.Scene();
		overlayScene.fog = scene.fog;
		let paletteCheckPass = null;
		function setPaletteCheckImpl(palette, tolerance) {
			if (palette === null) {
				paletteCheckPass?.dispose();
				paletteCheckPass = null;
				return;
			}
			const colors = parsePaletteColors(palette);
			const tol = clampPaletteTolerance(tolerance);
			if (paletteCheckPass) paletteCheckPass.setPalette(colors, tol);
			else paletteCheckPass = createPaletteCheckPass(colors, tol);
		}
		if (options.paletteCheck) setPaletteCheckImpl(options.paletteCheck.palette, options.paletteCheck.tolerance);
		const paletteBufSize = new three.Vector2();
		let underwaterPass = null;
		function setUnderwaterImpl(o) {
			const next = o === null ? null : normaliseUnderwater(o);
			if (!next || next.strength === 0) {
				underwaterPass?.dispose();
				underwaterPass = null;
			} else if (underwaterPass) underwaterPass.set(next);
			else underwaterPass = createUnderwaterPass(next);
		}
		/**
		* Draw one frame: the level scene and the palette check pass (when on), then,
		* when `live`, the underwater pass (when on) and `overlayScene` (when it has anything).
		*/
		function renderFrame(live) {
			glRenderer.render(scene, camera);
			if (paletteCheckPass) {
				glRenderer.getDrawingBufferSize(paletteBufSize);
				paletteCheckPass.apply(glRenderer, paletteBufSize.x, paletteBufSize.y);
			}
			if (live && underwaterPass) {
				glRenderer.getDrawingBufferSize(paletteBufSize);
				underwaterPass.apply(glRenderer, scene, camera, paletteBufSize.x, paletteBufSize.y, effectClock());
			}
			if (live && overlayScene.children.length > 0) {
				const prevAutoClear = glRenderer.autoClear;
				glRenderer.autoClear = false;
				glRenderer.render(overlayScene, camera);
				glRenderer.autoClear = prevAutoClear;
			}
		}
		let skyboxTex = null;
		let skyboxOwned = false;
		function applySkybox(tex, owned) {
			if (skyboxTex && skyboxOwned) skyboxTex.dispose();
			skyboxTex = tex;
			skyboxOwned = owned;
			scene.background = tex;
		}
		function clearSkybox() {
			if (skyboxTex && skyboxOwned) skyboxTex.dispose();
			skyboxTex = null;
			skyboxOwned = false;
			scene.background = fogColor;
		}
		if (options.skybox) {
			const opts = options.skybox;
			if (opts.faces instanceof three.CubeTexture) {
				if (opts.rotationY) opts.faces.rotation = opts.rotationY;
				applySkybox(opts.faces, false);
			} else loadSkybox(opts).then((tex) => applySkybox(tex, true)).catch(console.error);
		}
		const camera = new three.PerspectiveCamera(fov, 1, .05, fogFar * 2);
		scene.add(camera);
		let orbitControls = null;
		function enterFreeMode() {
			if (orbitControls) return;
			orbitControls = new OrbitControls(camera, canvas);
			orbitControls.enableDamping = true;
			const t = effectiveTargetCell();
			orbitControls.target.set((t.x + .5) * tileSize, tileSize * eyeHeightFactor + getFloorOffset(t.x, t.z), (t.z + .5) * tileSize);
			orbitControls.update();
		}
		function exitFreeMode() {
			orbitControls?.dispose();
			orbitControls = null;
		}
		scene.add(new three.AmbientLight(16777215, 1));
		const dirLight = new three.DirectionalLight(16777215, .6);
		dirLight.position.set(.5, 1, .75);
		scene.add(dirLight);
		let mipmaps = options.mipmaps === true;
		let mipmapsWarned = false;
		/** Levels 1 and 2 of each canvas, built once. */
		const mipLevelCache = /* @__PURE__ */ new WeakMap();
		/** The two smaller levels of an atlas-layout canvas, or null (with one warning) when it can't have any. */
		function mipLevelsOf(src, kind) {
			const cached = mipLevelCache.get(src);
			if (cached) return cached;
			const w = src.width;
			const h = src.height;
			const ctx = w % 4 === 0 && h % 4 === 0 ? src.getContext("2d") : null;
			if (!ctx) {
				if (!mipmapsWarned) console.warn("atomic-core: mipmaps need an atlas canvas with a 2d context and a size divisible by 4; drawing without them");
				mipmapsWarned = true;
				return null;
			}
			const base = ctx.getImageData(0, 0, w, h).data;
			const rects = [...packedAtlas.sprites.values()].map((s) => ({
				x: Math.round(s.uvX * w),
				y: Math.round(s.uvY * h),
				w: Math.round(s.uvW * w),
				h: Math.round(s.uvH * h)
			}));
			const levels = [1, 2].map((level) => {
				const l = buildMipLevel(base, w, h, rects, level, kind);
				const img = new ImageData(l.width, l.height);
				img.data.set(l.data);
				return img;
			});
			mipLevelCache.set(src, levels);
			return levels;
		}
		function makeSurfaceTex(src, kind) {
			const tex = new three.Texture(src);
			tex.magFilter = three.NearestFilter;
			tex.minFilter = three.NearestFilter;
			if (kind === "normal") tex.colorSpace = three.NoColorSpace;
			const levels = mipmaps && packedAtlas && (kind === "colour" || atlasHasLevels()) ? mipLevelsOf(src, kind) : null;
			if (levels) {
				tex.mipmaps = [src, ...levels];
				tex.generateMipmaps = false;
				tex.minFilter = three.LinearMipmapLinearFilter;
				if (kind === "colour") tex.premultiplyAlpha = true;
			}
			tex.needsUpdate = true;
			return tex;
		}
		/** True when the shared atlas has smaller levels, so materials need MIPMAPS. */
		function atlasHasLevels() {
			return (sharedAtlasTex?.mipmaps?.length ?? 0) > 0;
		}
		/** Point a material at the shared atlas and compile MIPMAPS in or out. */
		function applyAtlasToMaterial(mat) {
			mat.uniforms["uAtlas"].value = sharedAtlasTex;
			const want = atlasHasLevels();
			if (want === (mat.defines?.["MIPMAPS"] !== void 0)) return;
			const defines = { ...mat.defines };
			if (want) defines["MIPMAPS"] = "";
			else delete defines["MIPMAPS"];
			mat.defines = defines;
			mat.needsUpdate = true;
		}
		let sharedAtlasTex = packedAtlas ? makeSurfaceTex(packedAtlas.texture, "colour") : null;
		let normalSource = options.normalAtlas ?? null;
		const sanitizeBump = (v) => Number.isFinite(v) ? Math.max(0, v) : 1;
		let normalTex = normalSource && packedAtlas ? makeSurfaceTex(normalSource, "normal") : null;
		const flatNormalTex = makeFlatNormalTex();
		let bumpAmount = sanitizeBump(options.bumpAmount ?? 1);
		const bumpLightRise = options.bumpLightRise ?? tileSize * .5;
		const noCellLightTex = new three.DataTexture(new Uint8Array(4), 1, 1, three.RGBAFormat);
		noCellLightTex.needsUpdate = true;
		const cellLightUniforms = {
			uCellLight: { value: noCellLightTex },
			uCellLightGrid: { value: new three.Vector2(1, 1) },
			uCellTileSize: { value: tileSize },
			uCellAmbient: { value: 1 }
		};
		let cellAmbient = 1;
		let cellLights = [];
		let cellLightsChanged = false;
		let cellLightMap = null;
		let cellLightTex = null;
		let cellLightKinds = [];
		/** Solid cells and closed doors, row by row. */
		function readCellLightKinds(width, height) {
			const isSolid = makeIsSolid();
			const kinds = [];
			for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) kinds.push(isSolid(x, z) ? "solid" : "open");
			for (const d of game.dungeon.doors.list) {
				if (d.open || d.x < 0 || d.z < 0 || d.x >= width || d.z >= height) continue;
				const i = d.z * width + d.x;
				if (kinds[i] === "open") kinds[i] = doorFacesZ(d.yaw) ? "doorNS" : "doorEW";
			}
			return kinds;
		}
		/**
		* Recompute and upload the light map. Does nothing when the lights, the
		* solid cells and the doors are as they were last time. Off in
		* 'paletteBands' mode.
		*/
		function refreshCellLighting() {
			const outputs = game.dungeon.outputs;
			const off = lightingMode === "paletteBands";
			cellLightUniforms.uCellAmbient.value = off ? 1 : cellAmbient;
			if (off || !outputs || cellLights.length === 0) {
				cellLightMap = null;
				cellLightUniforms.uCellLight.value = noCellLightTex;
				return;
			}
			const { width, height } = outputs;
			const kinds = readCellLightKinds(width, height);
			const grid = cellLightUniforms.uCellLightGrid.value;
			if (cellLightMap && !cellLightsChanged && grid.x === width && grid.y === height && kinds.every((k, i) => k === cellLightKinds[i])) return;
			cellLightKinds = kinds;
			cellLightsChanged = false;
			const size = width * height * 16;
			if (cellLightMap?.length !== size) cellLightMap = new Float32Array(size);
			computeCellLighting(cellLightMap, width, height, cellLights, (x, z) => kinds[z * width + x]);
			if (cellLightTex?.image.width !== width * 2 || cellLightTex.image.height !== height * 2) {
				cellLightTex?.dispose();
				cellLightTex = new three.DataTexture(new Uint16Array(size), width * 2, height * 2, three.RGBAFormat, three.HalfFloatType);
				cellLightTex.magFilter = three.LinearFilter;
				cellLightTex.minFilter = three.LinearFilter;
				cellLightTex.colorSpace = three.NoColorSpace;
			}
			const half = cellLightTex.image.data;
			for (let i = 0; i < size; i++) half[i] = three.DataUtils.toHalfFloat(cellLightMap[i]);
			cellLightTex.needsUpdate = true;
			cellLightUniforms.uCellLight.value = cellLightTex;
			grid.set(width, height);
		}
		/** The light at a point in cells, per channel 0..1: ambient plus placed lights, capped. */
		function cellLightAt(x, z) {
			const ambient = cellLightUniforms.uCellAmbient.value;
			const grid = cellLightUniforms.uCellLightGrid.value;
			return (cellLightMap ? sampleCellLighting(cellLightMap, grid.x, grid.y, x, z) : [
				0,
				0,
				0
			]).map((v) => Math.min(1, ambient + v));
		}
		/** Toggle the NORMAL_MAP define and push bump uniforms into one atlas material. */
		function applyNormalsToMaterial(mat) {
			const want = normalTex !== null;
			if (want !== (mat.defines?.["NORMAL_MAP"] !== void 0)) {
				const defines = { ...mat.defines };
				if (want) defines["NORMAL_MAP"] = "";
				else delete defines["NORMAL_MAP"];
				mat.defines = defines;
				mat.needsUpdate = true;
			}
			const u = mat.uniforms;
			if (u["uNormalAtlas"]) u["uNormalAtlas"].value = normalTex ?? flatNormalTex;
			if (u["uBumpAmount"]) u["uBumpAmount"].value = bumpAmount;
			if (u["uBumpLightRise"]) u["uBumpLightRise"].value = bumpLightRise;
		}
		let tileUvLookupTex = null;
		let tileUvCount = 1;
		if (packedAtlas) {
			let maxId = 0;
			for (const sp of packedAtlas.sprites.values()) if (sp.id > maxId) maxId = sp.id;
			tileUvCount = maxId + 1;
			const uvData = new Float32Array(tileUvCount * 4);
			for (const sp of packedAtlas.sprites.values()) {
				const uv = spriteToUvRect(sp);
				const i = sp.id * 4;
				uvData[i] = uv.x;
				uvData[i + 1] = uv.y;
				uvData[i + 2] = uv.w;
				uvData[i + 3] = uv.h;
			}
			tileUvLookupTex = new three.DataTexture(uvData, tileUvCount, 1, three.RGBAFormat, three.FloatType);
			tileUvLookupTex.magFilter = three.NearestFilter;
			tileUvLookupTex.minFilter = three.NearestFilter;
			tileUvLookupTex.needsUpdate = true;
		}
		let lightingMode = options.lightingMode ?? "shaded";
		let paletteOpts = { ...options.paletteBands };
		let paletteCfg = resolvePaletteBands(paletteOpts, fogNear, fogFar, tileSize);
		let variantTable = new Float32Array(0);
		let variantTex = null;
		let lightGrid = makeLightLevelTexture(1, 1);
		let lightW = 1;
		let lightH = 1;
		let extraLightSources = [];
		function rebuildVariantTable() {
			if (!packedAtlas) return;
			variantTex?.dispose();
			const levels = paletteCfg.bands.length;
			variantTable = buildVariantTable(packedAtlas, tileUvCount, levels, paletteCfg, resolver);
			variantTex = makeVariantTexture(variantTable, tileUvCount, levels);
		}
		rebuildVariantTable();
		/** Toggle the PALETTE_BANDS define and push palette uniforms into one atlas material. */
		function applyPaletteToMaterial(mat) {
			const want = lightingMode === "paletteBands";
			if (want !== (mat.defines?.["PALETTE_BANDS"] !== void 0)) {
				const defines = { ...mat.defines };
				if (want) defines["PALETTE_BANDS"] = "";
				else delete defines["PALETTE_BANDS"];
				mat.defines = defines;
				mat.needsUpdate = true;
			}
			const u = mat.uniforms;
			if (u["uLightLevel"]) u["uLightLevel"].value = lightGrid.tex;
			if (u["uLightGridSize"]) u["uLightGridSize"].value.set(lightW, lightH);
			if (u["uVariantLookup"] && variantTex) u["uVariantLookup"].value = variantTex;
			if (u["uLevelCount"]) u["uLevelCount"].value = paletteCfg.bands.length;
		}
		function syncPaletteMaterials() {
			for (const mat of atlasMaterials) applyPaletteToMaterial(mat);
		}
		/** Every light source for the current frame: player, sprite lights, extras. */
		function collectLightSources() {
			const sources = [];
			if (paletteCfg.playerLight) sources.push({
				x: game.player.x,
				z: game.player.z
			});
			for (const e of currentEntities) if (e.alive && e.spriteMap?.lightBands) sources.push({
				x: e.x,
				z: e.z,
				bands: e.spriteMap.lightBands
			});
			for (const o of currentObjects) if (o.spriteMap?.lightBands) sources.push({
				x: o.x,
				z: o.z,
				bands: o.spriteMap.lightBands
			});
			sources.push(...extraLightSources);
			return sources;
		}
		/** Recompute the per-cell light grid (palette mode only) and upload it. */
		function recomputeLightLevels() {
			const outputs = game.dungeon.outputs;
			if (!outputs) return;
			const { width, height } = outputs;
			if (width !== lightW || height !== lightH) {
				lightGrid.tex.dispose();
				lightGrid = makeLightLevelTexture(width, height);
				lightW = width;
				lightH = height;
				syncPaletteMaterials();
			}
			if (lightingMode !== "paletteBands") return;
			computeLightLevels(lightGrid.levels, width, height, collectLightSources(), paletteCfg.bands, paletteCfg.metric, paletteCfg.occlusion ? makeIsSolid() : void 0, lightGrid.wallLevels, paletteCfg.wallDistanceOffset);
			uploadLightLevels(lightGrid.levels, lightGrid.rgba, lightGrid.tex, lightGrid.wallLevels);
		}
		/** Light level at a cell in palette mode (`levelCount` = dark), else null. */
		function paletteLevelAt(x, z) {
			if (lightingMode !== "paletteBands") return null;
			if (x < 0 || z < 0 || x >= lightW || z >= lightH) return paletteCfg.bands.length;
			return lightGrid.levels[z * lightW + x] ?? paletteCfg.bands.length;
		}
		const billboardPalette = {
			lightAt: cellLightAt,
			levelAt: paletteLevelAt,
			levelCount: () => paletteCfg.bands.length,
			variant: (id, level) => variantFor(variantTable, tileUvCount, id, level)
		};
		const _defaultOverlayTex = new three.DataTexture(new Float32Array(4), 1, 1, three.RGBAFormat, three.FloatType);
		_defaultOverlayTex.magFilter = three.NearestFilter;
		_defaultOverlayTex.minFilter = three.NearestFilter;
		_defaultOverlayTex.needsUpdate = true;
		const defSurf = {
			tex: _defaultOverlayTex,
			data: new Float32Array(4)
		};
		let overlayFloor = defSurf;
		let overlayWall = defSurf;
		let overlayCeil = defSurf;
		let overlayTop = defSurf;
		let overrideCeilSkirt = defSurf;
		let overrideFloorSkirt = defSurf;
		let overrideSkyPanels = defSurf;
		let overrideCeilPanels = defSurf;
		function makeOverlayTex(data, width, height) {
			const t = new three.DataTexture(data, width, height, three.RGBAFormat, three.FloatType);
			t.magFilter = three.NearestFilter;
			t.minFilter = three.NearestFilter;
			t.flipY = false;
			t.needsUpdate = true;
			return t;
		}
		/** Rebuild all per-surface overlay and base-override textures from the current paintMap. */
		function rebuildOverlayTexture(width, height) {
			if (!resolver) return;
			const n = width * height * 4;
			const fd = new Float32Array(n);
			const wd = new Float32Array(n);
			const cd = new Float32Array(n);
			const td = new Float32Array(n);
			const csd = new Float32Array(n);
			const fsd = new Float32Array(n);
			const spd = new Float32Array(n);
			const cpd = new Float32Array(n);
			for (const [key, paint] of game.dungeon.paintMap) {
				const comma = key.indexOf(",");
				const x = parseInt(key.slice(0, comma), 10);
				const z = parseInt(key.slice(comma + 1), 10);
				if (x < 0 || z < 0 || x >= width || z >= height) continue;
				const idx = (z * width + x) * 4;
				const write = (arr, layers) => {
					if (!layers) return;
					for (let i = 0; i < Math.min(layers.length, 4); i++) arr[idx + i] = resolver(layers[i]);
				};
				const writeNullable = (arr, layers) => {
					if (!layers) return;
					for (let i = 0; i < Math.min(layers.length, 4); i++) {
						const name = layers[i];
						arr[idx + i] = name != null ? resolver(name) : 0;
					}
				};
				write(fd, paint.floor);
				write(wd, paint.wall);
				write(cd, paint.ceil);
				write(td, paint.top);
				writeNullable(csd, paint.ceilSkirtBase);
				writeNullable(fsd, paint.floorSkirtBase);
				writeNullable(spd, paint.skyPanels);
				writeNullable(cpd, paint.ceilingPanels);
			}
			if (overlayFloor !== defSurf) overlayFloor.tex.dispose();
			if (overlayWall !== defSurf) overlayWall.tex.dispose();
			if (overlayCeil !== defSurf) overlayCeil.tex.dispose();
			if (overlayTop !== defSurf) overlayTop.tex.dispose();
			if (overrideCeilSkirt !== defSurf) overrideCeilSkirt.tex.dispose();
			if (overrideFloorSkirt !== defSurf) overrideFloorSkirt.tex.dispose();
			if (overrideSkyPanels !== defSurf) overrideSkyPanels.tex.dispose();
			if (overrideCeilPanels !== defSurf) overrideCeilPanels.tex.dispose();
			overlayFloor = {
				tex: makeOverlayTex(fd, width, height),
				data: fd
			};
			overlayWall = {
				tex: makeOverlayTex(wd, width, height),
				data: wd
			};
			overlayCeil = {
				tex: makeOverlayTex(cd, width, height),
				data: cd
			};
			overlayTop = {
				tex: makeOverlayTex(td, width, height),
				data: td
			};
			overrideCeilSkirt = {
				tex: makeOverlayTex(csd, width, height),
				data: csd
			};
			overrideFloorSkirt = {
				tex: makeOverlayTex(fsd, width, height),
				data: fsd
			};
			overrideSkyPanels = {
				tex: makeOverlayTex(spd, width, height),
				data: spd
			};
			overrideCeilPanels = {
				tex: makeOverlayTex(cpd, width, height),
				data: cpd
			};
		}
		/** Update one cell in-place across all overlay and base-override textures. */
		function updateOverlayCell(x, z, paint) {
			if (!resolver) return;
			const outputs = game.dungeon.outputs;
			if (!outputs || overlayFloor === defSurf) return;
			const { width, height } = outputs;
			if (x < 0 || z < 0 || x >= width || z >= height) return;
			const idx = (z * width + x) * 4;
			const write = (surf, layers) => {
				if (layers === void 0) return;
				surf.data[idx] = surf.data[idx + 1] = surf.data[idx + 2] = surf.data[idx + 3] = 0;
				for (let i = 0; i < Math.min(layers.length, 4); i++) surf.data[idx + i] = resolver(layers[i]);
				surf.tex.needsUpdate = true;
			};
			const writeNullable = (surf, layers) => {
				if (layers === void 0) return;
				surf.data[idx] = surf.data[idx + 1] = surf.data[idx + 2] = surf.data[idx + 3] = 0;
				for (let i = 0; i < Math.min(layers.length, 4); i++) {
					const name = layers[i];
					surf.data[idx + i] = name != null ? resolver(name) : 0;
				}
				surf.tex.needsUpdate = true;
			};
			write(overlayFloor, paint.floor);
			write(overlayWall, paint.wall);
			write(overlayCeil, paint.ceil);
			write(overlayTop, paint.top);
			writeNullable(overrideCeilSkirt, paint.ceilSkirtBase);
			writeNullable(overrideFloorSkirt, paint.floorSkirtBase);
			writeNullable(overrideSkyPanels, paint.skyPanels);
			writeNullable(overrideCeilPanels, paint.ceilingPanels);
		}
		function setSkirtLookupUniform(mat, tex) {
			if (!(mat instanceof three.ShaderMaterial)) return;
			const u = mat.uniforms;
			if (u["uSkirtLookup"]) u["uSkirtLookup"].value = tex;
		}
		function syncSkirtLookupUniforms() {
			const outputs = game.dungeon.outputs;
			if (!outputs) return;
			setSkirtLookupUniform(floorEdgeMat, outputs.textures.floorSkirtType);
			setSkirtLookupUniform(ceilEdgeMat, outputs.textures.ceilSkirtType);
			setSkirtLookupUniform(floorWallSkirtMat, outputs.textures.floorSkirtType);
			setSkirtLookupUniform(ceilWallSkirtMat, outputs.textures.ceilSkirtType);
		}
		function syncBaseOverrideUniforms() {
			function set(mat, tex) {
				if (!(mat instanceof three.ShaderMaterial)) return;
				const u = mat.uniforms;
				if (u["uBaseOverride"]) u["uBaseOverride"].value = tex;
			}
			set(ceilEdgeMat, overrideCeilSkirt.tex);
			set(ceilWallSkirtMat, overrideCeilSkirt.tex);
			set(floorEdgeMat, overrideFloorSkirt.tex);
			set(floorWallSkirtMat, overrideFloorSkirt.tex);
			set(skyPanelMat, overrideSkyPanels.tex);
			set(ceilingPanelMat, overrideCeilPanels.tex);
		}
		/** Push per-surface overlay textures into their respective atlas materials. */
		function syncOverlayUniforms(width, height) {
			const size = new three.Vector2(width, height);
			const set = (mat, overlayTex) => {
				if (!(mat instanceof three.ShaderMaterial)) return;
				const u = mat.uniforms;
				if (u["uOverlayLookup"]) u["uOverlayLookup"].value = overlayTex;
				if (u["uTileUvLookup"]) u["uTileUvLookup"].value = tileUvLookupTex;
				if (u["uTileUvCount"]) u["uTileUvCount"].value = tileUvCount;
				if (u["uDungeonSize"]) u["uDungeonSize"].value = size;
			};
			set(floorMat, overlayFloor.tex);
			set(floorEdgeMat, overlayFloor.tex);
			set(wallMat, overlayWall.tex);
			set(ceilMat, overlayCeil.tex);
			set(topMat, overlayTop.tex);
			set(ceilEdgeMat, overrideCeilSkirt.tex);
			set(floorWallSkirtMat, overlayWall.tex);
			set(ceilWallSkirtMat, overlayWall.tex);
			set(skyPanelMat, overlayWall.tex);
			set(ceilingPanelMat, overlayWall.tex);
		}
		function makeAtlasMaterial(surfaceLight = 1, skyLightColor, skyFromLookup = false) {
			const canvas = packedAtlas.texture;
			const mat = new three.ShaderMaterial({
				vertexShader: BASIC_ATLAS_VERT,
				fragmentShader: BASIC_ATLAS_FRAG,
				lights: true,
				uniforms: three.UniformsUtils.merge([three.UniformsLib.lights, makeBasicAtlasUniforms({
					atlas: null,
					texelSize: new three.Vector2(1 / canvas.width, 1 / canvas.height),
					fogColor,
					fogNear,
					fogFar,
					...tileUvLookupTex ? {
						tileUvLookup: tileUvLookupTex,
						tileUvCount
					} : {},
					overlayLookup: overlayFloor.tex,
					dungeonSize: new three.Vector2(1, 1),
					aoIntensity,
					aoCornerMode: aoMode === "corners",
					surfaceLight,
					wallLightMin,
					wallLightMax,
					...skyLightColor ? { skyLightColor } : {},
					skyFromLookup,
					bumpLightRise
				})]),
				side: three.FrontSide
			});
			applyAtlasToMaterial(mat);
			Object.assign(mat.uniforms, cellLightUniforms);
			atlasMaterials.push(mat);
			applyPaletteToMaterial(mat);
			applyNormalsToMaterial(mat);
			return mat;
		}
		/**
		* A two-sided atlas material. `lightFromViewSide` (door panes) takes the
		* palette-band light cell on the side of each face the camera is on.
		*/
		function makeAtlasMaterialDoubleSide(surfaceLight = 1, lightFromViewSide = false) {
			const mat = makeAtlasMaterial(surfaceLight);
			mat.side = three.DoubleSide;
			if (lightFromViewSide) mat.uniforms["uLightFromViewSide"].value = 1;
			return mat;
		}
		const floorMat = packedAtlas ? makeAtlasMaterial(floorLight, skyPanelLightColor, true) : new three.MeshStandardMaterial({ color: 5592422 });
		const ceilMat = packedAtlas ? makeAtlasMaterial(ceilLight) : new three.MeshStandardMaterial({ color: 2236979 });
		const topMat = packedAtlas ? makeAtlasMaterial(topLight) : new three.MeshStandardMaterial({ color: 3355460 });
		const wallMat = packedAtlas ? makeAtlasMaterial(-1) : new three.MeshStandardMaterial({ color: 7037040 });
		const floorEdgeMat = packedAtlas ? makeAtlasMaterial(-1, skyPanelLightColor, true) : new three.MeshStandardMaterial({ color: 5592422 });
		const ceilEdgeMat = packedAtlas ? makeAtlasMaterialDoubleSide(-1) : new three.MeshStandardMaterial({
			color: 2236979,
			side: three.DoubleSide
		});
		const floorWallSkirtMat = packedAtlas ? makeAtlasMaterial(-1, skyPanelLightColor, true) : new three.MeshStandardMaterial({ color: 7037040 });
		const ceilWallSkirtMat = packedAtlas ? makeAtlasMaterial(-1) : new three.MeshStandardMaterial({ color: 7037040 });
		const skyPanelMat = packedAtlas ? makeAtlasMaterial(skyPanelBrightness, skyPanelLightColor) : new three.MeshStandardMaterial({ color: 7037040 });
		const ceilingPanelMat = packedAtlas ? makeAtlasMaterial(-1) : new three.MeshStandardMaterial({ color: 7037040 });
		let floorMesh = null;
		let ceilMesh = null;
		let wallMesh = null;
		let floorEdgeMesh = null;
		let ceilEdgeMesh = null;
		let floorWallSkirtMesh = null;
		let ceilWallSkirtMesh = null;
		let skyPanelMesh = null;
		let ceilingPanelMesh = null;
		let capSolidMesh = null;
		let capOpenMesh = null;
		let capSolidSideMesh = null;
		let capOpenSideMesh = null;
		let dungeonBuilt = false;
		let builtRotations = /* @__PURE__ */ new Map();
		const HAS_TOP_BIT = 256;
		let builtTopBase = /* @__PURE__ */ new Map();
		let builtTopHeight = /* @__PURE__ */ new Map();
		let rotationRebuildQueued = false;
		let rendererDestroyed = false;
		let floorCellMap = [];
		let ceilCellMap = [];
		let wallCellMap = [];
		let floorEdgeCellMap = [];
		let ceilEdgeCellMap = [];
		let floorWallSkirtCellMap = [];
		let ceilWallSkirtCellMap = [];
		let skyPanelCellMap = [];
		let ceilingPanelCellMap = [];
		let capSolidCellMap = [];
		let capOpenCellMap = [];
		let capSolidSideCellMap = [];
		let capOpenSideCellMap = [];
		const meshToCellMap = /* @__PURE__ */ new Map();
		const managedLights = /* @__PURE__ */ new Set();
		const layerEntries = [];
		/** Build an instanced mesh for a single LayerSpec by scanning the dungeon map. */
		function buildLayerMesh(spec) {
			const outputs = game.dungeon.outputs;
			if (!outputs) return null;
			const { width, height } = outputs;
			const solid = outputs.textures.solid.image.data;
			const floorOffData = outputs.textures.floorHeightOffset?.image.data;
			const ceilOffData = outputs.textures.ceilingHeightOffset?.image.data;
			const wallMidY = ceilingH / 2;
			const matrices = [];
			const uvRects = [];
			const rotations = [];
			const tints = [];
			const offsets = [];
			const heightScales = [];
			const cellXs = [];
			const cellZs = [];
			const aoCornerArr = [];
			const faceNormals = [];
			const filter = spec.filter ?? (() => ({ tile: 0 }));
			function isSolid(cx, cz) {
				if (cx < 0 || cz < 0 || cx >= width || cz >= height) return true;
				return (solid[cz * width + cx] ?? 0) > 0;
			}
			function openFloorVal(ncx, ncz) {
				if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
				if (isSolid(ncx, ncz)) return null;
				return floorOffData ? floorOffData[ncz * width + ncx] ?? 128 : 128;
			}
			function openCeilVal(ncx, ncz) {
				if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
				if (isSolid(ncx, ncz)) return null;
				return ceilOffData ? ceilOffData[ncz * width + ncx] ?? 128 : 128;
			}
			function tryAdd(result, matrix, offset = 0, hs = 1, faceCx = 0, faceCz = 0, aoDir, normalX = 0, normalZ = 0) {
				if (!result) return;
				matrices.push(matrix);
				const id = result.tile !== void 0 ? resolveTile(result.tile, resolver) : 0;
				uvRects.push(getUvRect(id));
				rotations.push(result.rotation ?? 0);
				tints.push(...packFaceTint(result.tint, result.tintStrength));
				heightScales.push(hs);
				const behind = spec.target === "wall";
				cellXs.push(behind ? faceCx - normalX : faceCx);
				cellZs.push(behind ? faceCz - normalZ : faceCz);
				if (aoEnabled && aoDir) {
					const v = faceAO(isSolid, faceCx, faceCz, aoDir);
					aoCornerArr.push(v[0], v[1], v[2], v[3]);
				} else aoCornerArr.push(1, 1, 1, 1);
				faceNormals.push(normalX, normalZ);
			}
			for (let cz = 0; cz < height; cz++) for (let cx = 0; cx < width; cx++) {
				if (isSolid(cx, cz)) continue;
				const idx = cz * width + cx;
				const wx = (cx + .5) * tileSize;
				const wz = (cz + .5) * tileSize;
				const floorVal = floorOffData ? floorOffData[idx] ?? 128 : 128;
				const ceilVal = ceilOffData ? ceilOffData[idx] ?? 128 : 128;
				if (spec.target === "floor" && floorVal !== 0) tryAdd(filter(cx, cz, void 0), makeFaceMatrix(wx, (floorVal - 128) * offsetStep, wz, -HALF_PI, 0, 0, tileSize, tileSize), void 0, 1, cx, cz, "floor");
				if (spec.target === "ceil" && ceilVal !== 0) tryAdd(filter(cx, cz, void 0), makeFaceMatrix(wx, -(ceilVal - 128) * offsetStep + ceilingH, wz, HALF_PI, 0, 0, tileSize, tileSize), void 0, 1, cx, cz, "ceil");
				if (spec.target === "wall") {
					if (isSolid(cx, cz - 1)) tryAdd(filter(cx, cz, "north"), makeFaceMatrix(wx, wallMidY, cz * tileSize, 0, 0, 0, tileSize, ceilingH), 0, 1, cx, cz, "north", 0, 1);
					if (isSolid(cx, cz + 1)) tryAdd(filter(cx, cz, "south"), makeFaceMatrix(wx, wallMidY, (cz + 1) * tileSize, 0, Math.PI, 0, tileSize, ceilingH), 0, 1, cx, cz, "south", 0, -1);
					if (isSolid(cx - 1, cz)) tryAdd(filter(cx, cz, "west"), makeFaceMatrix(cx * tileSize, wallMidY, wz, 0, HALF_PI, 0, tileSize, ceilingH), 0, 1, cx, cz, "west", 1, 0);
					if (isSolid(cx + 1, cz)) tryAdd(filter(cx, cz, "east"), makeFaceMatrix((cx + 1) * tileSize, wallMidY, wz, 0, -HALF_PI, 0, tileSize, ceilingH), 0, 1, cx, cz, "east", -1, 0);
				}
				if (spec.target === "floorSkirt" && floorVal !== 0) {
					const currentFloorY = (floorVal - 128) * offsetStep;
					function tryAddFloorSkirtTiled(nfVal, mx, mz, ry, dir) {
						const result = filter(cx, cz, dir);
						if (!result) return;
						const neighborFloorY = (nfVal - 128) * offsetStep;
						const stepH = currentFloorY - neighborFloorY;
						const fullPanels = Math.floor(stepH / tileSize);
						const rem = stepH - fullPanels * tileSize;
						for (let i = 0; i < fullPanels; i++) tryAdd(result, makeFaceMatrix(mx, neighborFloorY + i * tileSize + tileSize / 2, mz, 0, ry, 0, tileSize, tileSize), 0, 1, cx, cz);
						if (rem > .001) tryAdd(result, makeFaceMatrix(mx, neighborFloorY + fullPanels * tileSize + rem / 2, mz, 0, ry, 0, tileSize, rem), 1 - rem / tileSize, rem / tileSize, cx, cz);
					}
					const nfN = openFloorVal(cx, cz - 1);
					if (nfN !== null && nfN < floorVal) tryAddFloorSkirtTiled(nfN, wx, cz * tileSize, Math.PI, "north");
					const nfS = openFloorVal(cx, cz + 1);
					if (nfS !== null && nfS < floorVal) tryAddFloorSkirtTiled(nfS, wx, (cz + 1) * tileSize, 0, "south");
					const nfW = openFloorVal(cx - 1, cz);
					if (nfW !== null && nfW < floorVal) tryAddFloorSkirtTiled(nfW, cx * tileSize, wz, -HALF_PI, "west");
					const nfE = openFloorVal(cx + 1, cz);
					if (nfE !== null && nfE < floorVal) tryAddFloorSkirtTiled(nfE, (cx + 1) * tileSize, wz, HALF_PI, "east");
				}
				if (spec.target === "ceilSkirt") {
					const yCurrent = ceilingH - (ceilVal - 128) * offsetStep;
					const addCS = (ncVal, mx, mz, ry, dir) => {
						if (ncVal === null || ncVal === 0 || ncVal <= ceilVal) return;
						const h = (ncVal - ceilVal) * offsetStep;
						const result = filter(cx, cz, dir);
						if (!result) return;
						const fullPanels = Math.floor(h / tileSize);
						const rem = h - fullPanels * tileSize;
						for (let i = 0; i < fullPanels; i++) tryAdd(result, makeFaceMatrix(mx, yCurrent - i * tileSize - tileSize / 2, mz, 0, ry, 0, tileSize, tileSize), 0, 1, cx, cz);
						if (rem > .001) tryAdd(result, makeFaceMatrix(mx, yCurrent - fullPanels * tileSize - rem / 2, mz, 0, ry, 0, tileSize, rem), 0, rem / tileSize, cx, cz);
					};
					addCS(openCeilVal(cx, cz - 1), wx, cz * tileSize, Math.PI, "north");
					addCS(openCeilVal(cx, cz + 1), wx, (cz + 1) * tileSize, 0, "south");
					addCS(openCeilVal(cx - 1, cz), cx * tileSize, wz, -HALF_PI, "west");
					addCS(openCeilVal(cx + 1, cz), (cx + 1) * tileSize, wz, HALF_PI, "east");
				}
			}
			if (matrices.length === 0) return null;
			const useAtlas = spec.useAtlas ?? !!packedAtlas;
			const mesh = buildInstancedMesh(matrices, uvRects, spec.material, useAtlas, new Float32Array(offsets), rotations, spec.target === "ceilSkirt" || spec.target === "floorSkirt" ? heightScales : void 0, new Float32Array(cellXs), new Float32Array(cellZs), aoCornerArr.length ? new Float32Array(aoCornerArr) : void 0, faceNormals.length ? new Float32Array(faceNormals) : void 0, void 0, void 0, new Float32Array(tints));
			if (spec.polygonOffset !== false) {
				spec.material.polygonOffset = true;
				spec.material.polygonOffsetFactor = -1;
				spec.material.polygonOffsetUnits = -1;
			}
			const sm = spec.material;
			if (sm.uniforms?.["uSurfaceLight"]) {
				if (spec.target === "wall" || spec.target === "floorSkirt" || spec.target === "ceilSkirt") sm.uniforms["uSurfaceLight"].value = -1;
				else if (spec.target === "floor") sm.uniforms["uSurfaceLight"].value = floorLight;
				else if (spec.target === "ceil") sm.uniforms["uSurfaceLight"].value = ceilLight;
			}
			mesh.renderOrder = 1;
			return mesh;
		}
		function buildDungeon() {
			if (dungeonBuilt) return;
			const outputs = game.dungeon.outputs;
			if (!outputs) return;
			dungeonBuilt = true;
			rotationRebuildQueued = false;
			refreshCellLighting();
			const ceilHeightTex = outputs.textures.ceilingHeightOffset;
			if (ceilHeightTex) {
				for (const mat of [
					floorMat,
					floorEdgeMat,
					floorWallSkirtMat
				]) if (mat instanceof three.ShaderMaterial) mat.uniforms["uCeilHeightLookup"].value = ceilHeightTex;
			}
			const { width, height } = outputs;
			const solid = outputs.textures.solid.image.data;
			const wallMidY = ceilingH / 2;
			const floorOffData = outputs.textures.floorHeightOffset?.image.data;
			const ceilOffData = outputs.textures.ceilingHeightOffset?.image.data;
			const skyPanelCountData = outputs.textures.skyPanelCount?.image.data;
			const ceilingPanelCountData = outputs.textures.ceilingPanelCount?.image.data;
			function spec(map, dir, fallbackId) {
				return map?.[dir] ?? {
					tile: fallbackId,
					rotation: 0
				};
			}
			const paintMap = game.dungeon.paintMap;
			builtRotations = /* @__PURE__ */ new Map();
			builtTopBase = /* @__PURE__ */ new Map();
			builtTopHeight = /* @__PURE__ */ new Map();
			for (const [key, p] of paintMap) {
				const packed = paintRotation(p, "floor") | paintRotation(p, "wall") << 2 | paintRotation(p, "ceil") << 4 | paintRotation(p, "top") << 6 | (p.top?.length ? HAS_TOP_BIT : 0);
				if (packed !== 0) builtRotations.set(key, packed);
				if (p.top?.length) builtTopBase.set(key, p.top[0]);
				if (p.topHeight != null) builtTopHeight.set(key, p.topHeight);
			}
			function cellPaint(cx, cz) {
				return paintMap.get(`${cx},${cz}`);
			}
			floorCellMap = [];
			ceilCellMap = [];
			wallCellMap = [];
			floorEdgeCellMap = [];
			ceilEdgeCellMap = [];
			floorWallSkirtCellMap = [];
			ceilWallSkirtCellMap = [];
			skyPanelCellMap = [];
			ceilingPanelCellMap = [];
			capSolidCellMap = [];
			capOpenCellMap = [];
			capSolidSideCellMap = [];
			capOpenSideCellMap = [];
			const floors = [];
			const ceils = [];
			const walls = [];
			const floorEdges = [];
			const ceilEdges = [];
			const floorRects = [];
			const ceilRects = [];
			const wallRects = [];
			const floorEdgeRects = [];
			const ceilEdgeRects = [];
			const floorsAo = [];
			const ceilsAo = [];
			const wallsAo = [];
			const floorEdgesAo = [];
			const ceilEdgesAo = [];
			const wallNormals = [];
			const floorRots = [];
			const ceilRots = [];
			const wallRots = [];
			const floorEdgeRots = [];
			const ceilEdgeRots = [];
			const floorEdgeHeightScales = [];
			const ceilEdgeHeightScales = [];
			const floorWallSkirtEdges = [];
			const floorWallSkirtRects = [];
			const floorWallSkirtRots = [];
			const floorWallSkirtHeightScales = [];
			const floorWallSkirtUvOffsets = [];
			const floorWallSkirtRowIndexes = [];
			const floorWallSkirtAo = [];
			const ceilWallSkirtEdges = [];
			const ceilWallSkirtRects = [];
			const ceilWallSkirtRots = [];
			const ceilWallSkirtHeightScales = [];
			const ceilWallSkirtAo = [];
			const ceilWallSkirtRowIndexes = [];
			const skyPanelEdges = [];
			const skyPanelRects = [];
			const skyPanelRots = [];
			const skyPanelHeightScales = [];
			const skyPanelRowIndexes = [];
			const ceilPanelEdges = [];
			const ceilPanelRects = [];
			const ceilPanelRots = [];
			const ceilPanelHeightScales = [];
			const ceilPanelRowIndexes = [];
			function isSolid(cx, cz) {
				if (cx < 0 || cz < 0 || cx >= width || cz >= height) return true;
				return (solid[cz * width + cx] ?? 0) > 0;
			}
			function openFloorVal(ncx, ncz) {
				if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
				if (isSolid(ncx, ncz)) return null;
				const nidx = ncz * width + ncx;
				return floorOffData ? floorOffData[nidx] ?? 128 : 128;
			}
			function openCeilVal(ncx, ncz) {
				if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return null;
				if (isSolid(ncx, ncz)) return null;
				const nidx = ncz * width + ncx;
				return ceilOffData ? ceilOffData[nidx] ?? 128 : 128;
			}
			function isOpenSkyCeil(ncx, ncz) {
				if (ncx < 0 || ncz < 0 || ncx >= width || ncz >= height) return false;
				if (isSolid(ncx, ncz)) return false;
				return ceilOffData ? ceilOffData[ncz * width + ncx] === 0 : false;
			}
			const openSkyLighting = Math.max(0, Math.min(1, options.openSkyLighting ?? 0));
			for (let cz = 0; cz < height; cz++) for (let cx = 0; cx < width; cx++) {
				if (isSolid(cx, cz)) continue;
				const idx = cz * width + cx;
				const wx = (cx + .5) * tileSize;
				const wz = (cz + .5) * tileSize;
				const floorVal = floorOffData ? floorOffData[idx] ?? 128 : 128;
				const ceilVal = ceilOffData ? ceilOffData[idx] ?? 128 : 128;
				const fvo = (floorVal - 128) * offsetStep;
				const cvo = -(ceilVal - 128) * offsetStep;
				const isOpenSky = ceilVal === 0;
				if (floorVal !== 0) {
					floors.push(makeFaceMatrix(wx, fvo, wz, -HALF_PI, 0, 0, tileSize, tileSize));
					floorRects.push(getUvRect(floorId));
					floorRots.push(paintRotation(cellPaint(cx, cz), "floor"));
					floorCellMap.push({
						cx,
						cz
					});
					if (aoEnabled) {
						const v = faceAO(isSolid, cx, cz, "floor");
						if (openSkyLighting > 0 && aoMode === "soft") {
							const adj = !isOpenSky && (isOpenSkyCeil(cx, cz - 1) || isOpenSkyCeil(cx, cz + 1) || isOpenSkyCeil(cx - 1, cz) || isOpenSkyCeil(cx + 1, cz));
							const boost = isOpenSky ? openSkyLighting : adj ? openSkyLighting * .5 : 0;
							if (boost > 0) {
								v[0] += (1 - v[0]) * boost;
								v[1] += (1 - v[1]) * boost;
								v[2] += (1 - v[2]) * boost;
								v[3] += (1 - v[3]) * boost;
							}
						}
						floorsAo.push(v[0], v[1], v[2], v[3]);
					}
				}
				if (!isOpenSky) {
					ceils.push(makeFaceMatrix(wx, cvo + ceilingH, wz, HALF_PI, 0, 0, tileSize, tileSize));
					ceilRects.push(getUvRect(ceilId));
					ceilRots.push(paintRotation(cellPaint(cx, cz), "ceil"));
					ceilCellMap.push({
						cx,
						cz
					});
					if (aoEnabled) {
						const v = faceAO(isSolid, cx, cz, "ceil");
						ceilsAo.push(v[0], v[1], v[2], v[3]);
					}
				}
				if (isSolid(cx, cz - 1)) {
					const nfloorVal = floorOffData ? floorOffData[idx - width] ?? 128 : 128;
					const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
					const s = spec(wallTiles, "north", wallId);
					walls.push(makeFaceMatrix(wx, nfvo + wallMidY, cz * tileSize, 0, 0, 0, tileSize, ceilingH));
					wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
					wallRots.push(addRotation(s.rotation ?? 0, paintRotation(cellPaint(cx, cz - 1), "wall")));
					wallNormals.push(0, 1);
					wallCellMap.push({
						cx,
						cz: cz - 1
					});
					if (aoEnabled) {
						const v = faceAO(isSolid, cx, cz, "north");
						wallsAo.push(v[0], v[1], v[2], v[3]);
					}
				}
				if (isSolid(cx, cz + 1)) {
					const nfloorVal = floorOffData ? floorOffData[idx + width] ?? 128 : 128;
					const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
					const s = spec(wallTiles, "south", wallId);
					walls.push(makeFaceMatrix(wx, nfvo + wallMidY, (cz + 1) * tileSize, 0, Math.PI, 0, tileSize, ceilingH));
					wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
					wallRots.push(addRotation(s.rotation ?? 0, paintRotation(cellPaint(cx, cz + 1), "wall")));
					wallNormals.push(0, -1);
					wallCellMap.push({
						cx,
						cz: cz + 1
					});
					if (aoEnabled) {
						const v = faceAO(isSolid, cx, cz, "south");
						wallsAo.push(v[0], v[1], v[2], v[3]);
					}
				}
				if (isSolid(cx - 1, cz)) {
					const nfloorVal = floorOffData ? floorOffData[idx - 1] ?? 128 : 128;
					const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
					const s = spec(wallTiles, "west", wallId);
					walls.push(makeFaceMatrix(cx * tileSize, nfvo + wallMidY, wz, 0, HALF_PI, 0, tileSize, ceilingH));
					wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
					wallRots.push(addRotation(s.rotation ?? 0, paintRotation(cellPaint(cx - 1, cz), "wall")));
					wallNormals.push(1, 0);
					wallCellMap.push({
						cx: cx - 1,
						cz
					});
					if (aoEnabled) {
						const v = faceAO(isSolid, cx, cz, "west");
						wallsAo.push(v[0], v[1], v[2], v[3]);
					}
				}
				if (isSolid(cx + 1, cz)) {
					const nfloorVal = floorOffData ? floorOffData[idx + 1] ?? 128 : 128;
					const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
					const s = spec(wallTiles, "east", wallId);
					walls.push(makeFaceMatrix((cx + 1) * tileSize, nfvo + wallMidY, wz, 0, -HALF_PI, 0, tileSize, ceilingH));
					wallRects.push(getUvRect(resolveTile(s.tile, resolver)));
					wallRots.push(addRotation(s.rotation ?? 0, paintRotation(cellPaint(cx + 1, cz), "wall")));
					wallNormals.push(-1, 0);
					wallCellMap.push({
						cx: cx + 1,
						cz
					});
					if (aoEnabled) {
						const v = faceAO(isSolid, cx, cz, "east");
						wallsAo.push(v[0], v[1], v[2], v[3]);
					}
				}
				if (floorVal !== 0) {
					const currentFloorY = fvo;
					function addFloorSkirt(nfVal, mx, mz, ry, dir) {
						const s = spec(floorSkirtTiles, dir, floorId);
						const neighborFloorY = (nfVal - 128) * offsetStep;
						const stepH = currentFloorY - neighborFloorY;
						const fullPanels = Math.floor(stepH / tileSize);
						const rem = stepH - fullPanels * tileSize;
						const ao = !aoEnabled ? null : aoMode === "corners" ? computeFloorSkirtCorners(isSolid, cx, cz, dir) : computeFaceAO(isSolid, cx, cz, dir);
						for (let i = 0; i < fullPanels; i++) {
							const midY = neighborFloorY + i * tileSize + tileSize / 2;
							floorEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, tileSize));
							floorEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
							floorEdgeRots.push(s.rotation ?? 0);
							floorEdgeHeightScales.push(1);
							floorEdgeCellMap.push({
								cx,
								cz
							});
							if (ao) floorEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
						}
						if (rem > .001) {
							const midY = neighborFloorY + fullPanels * tileSize + rem / 2;
							floorEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, tileSize, rem));
							floorEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
							floorEdgeRots.push(s.rotation ?? 0);
							floorEdgeHeightScales.push(rem / tileSize);
							floorEdgeCellMap.push({
								cx,
								cz
							});
							if (ao) floorEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
						}
					}
					const nfN = openFloorVal(cx, cz - 1);
					if (nfN !== null && nfN < floorVal) addFloorSkirt(nfN, wx, cz * tileSize, Math.PI, "north");
					const nfS = openFloorVal(cx, cz + 1);
					if (nfS !== null && nfS < floorVal) addFloorSkirt(nfS, wx, (cz + 1) * tileSize, 0, "south");
					const nfW = openFloorVal(cx - 1, cz);
					if (nfW !== null && nfW < floorVal) addFloorSkirt(nfW, cx * tileSize, wz, -HALF_PI, "west");
					const nfE = openFloorVal(cx + 1, cz);
					if (nfE !== null && nfE < floorVal) addFloorSkirt(nfE, (cx + 1) * tileSize, wz, HALF_PI, "east");
				}
				if (floorVal !== 0) {
					function addWallFloorSkirt(mx, mz, ry, dir, gapH, floor) {
						if (gapH <= .001) return;
						const s = spec(wallTiles, dir, wallId);
						const fullPanels = Math.floor(gapH / tileSize);
						const rem = gapH - fullPanels * tileSize;
						const ao = aoEnabled ? faceAO(isSolid, cx, cz, dir) : null;
						for (let i = 0; i < fullPanels; i++) {
							const midY = i * tileSize + tileSize / 2;
							floorWallSkirtEdges.push(makeFaceMatrix(mx, floor + tileSize + midY, mz, 0, ry, 0, tileSize, tileSize));
							floorWallSkirtRects.push(getUvRect(resolveTile(s.tile, resolver)));
							floorWallSkirtRots.push(s.rotation ?? 0);
							floorWallSkirtHeightScales.push(1);
							floorWallSkirtUvOffsets.push(0);
							floorWallSkirtRowIndexes.push(i);
							floorWallSkirtCellMap.push({
								cx,
								cz
							});
							if (ao) floorWallSkirtAo.push(ao[0], ao[1], ao[2], ao[3]);
						}
						if (rem > .001) {
							const midY = fullPanels * tileSize + rem / 2;
							floorWallSkirtEdges.push(makeFaceMatrix(mx, floor + tileSize + midY, mz, 0, ry, 0, tileSize, rem));
							floorWallSkirtRects.push(getUvRect(resolveTile(s.tile, resolver)));
							floorWallSkirtRots.push(s.rotation ?? 0);
							const scale = rem / tileSize;
							floorWallSkirtHeightScales.push(scale);
							floorWallSkirtUvOffsets.push(0);
							floorWallSkirtRowIndexes.push(fullPanels);
							floorWallSkirtCellMap.push({
								cx,
								cz
							});
							if (ao) floorWallSkirtAo.push(ao[0], ao[1], ao[2], ao[3]);
						}
					}
					if (isSolid(cx, cz - 1)) {
						const nfloorVal = floorOffData ? floorOffData[idx - width] ?? 128 : 128;
						const nceilVal = ceilOffData ? ceilOffData[idx - width] ?? 128 : 128;
						const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
						const ncvo = isOpenSky ? nceilVal ? -(nceilVal - 128) * offsetStep : nfvo - tileSize : cvo;
						addWallFloorSkirt(wx, cz * tileSize, 0, "north", ncvo - nfvo, nfvo);
					}
					if (isSolid(cx, cz + 1)) {
						const nfloorVal = floorOffData ? floorOffData[idx + width] ?? 128 : 128;
						const nceilVal = ceilOffData ? ceilOffData[idx + width] ?? 128 : 128;
						const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
						const ncvo = isOpenSky ? nceilVal ? -(nceilVal - 128) * offsetStep : nfvo - tileSize : cvo;
						addWallFloorSkirt(wx, (cz + 1) * tileSize, Math.PI, "south", ncvo - nfvo, nfvo);
					}
					if (isSolid(cx - 1, cz)) {
						const nfloorVal = floorOffData ? floorOffData[idx - 1] ?? 128 : 128;
						const nceilVal = ceilOffData ? ceilOffData[idx - 1] ?? 128 : 128;
						const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
						const ncvo = isOpenSky ? nceilVal ? -(nceilVal - 128) * offsetStep : nfvo - tileSize : cvo;
						addWallFloorSkirt(cx * tileSize, wz, HALF_PI, "west", ncvo - nfvo, nfvo);
					}
					if (isSolid(cx + 1, cz)) {
						const nfloorVal = floorOffData ? floorOffData[idx + 1] ?? 128 : 128;
						const nceilVal = ceilOffData ? ceilOffData[idx + 1] ?? 128 : 128;
						const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
						const ncvo = isOpenSky ? nceilVal ? -(nceilVal - 128) * offsetStep : nfvo - tileSize : cvo;
						addWallFloorSkirt((cx + 1) * tileSize, wz, -HALF_PI, "east", ncvo - nfvo, nfvo);
					}
				}
				if (!isOpenSky) {
					const yCurrent = ceilingH - (ceilVal - 128) * offsetStep;
					function addCeilSkirt(ncVal, mx, mz, ry, dir) {
						const s = spec(ceilSkirtTiles, dir, ceilId);
						const h = (ncVal - ceilVal) * offsetStep;
						const fullPanels = Math.floor(h / tileSize);
						const rem = h - fullPanels * tileSize;
						const ao = aoEnabled ? faceAO(isSolid, cx, cz, dir) : null;
						for (let i = 0; i < fullPanels; i++) {
							const midY = yCurrent - i * tileSize - tileSize / 2;
							ceilEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, -tileSize, tileSize));
							ceilEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
							ceilEdgeRots.push(s.rotation ?? 0);
							ceilEdgeHeightScales.push(1);
							ceilEdgeCellMap.push({
								cx,
								cz
							});
							if (ao) ceilEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
						}
						if (rem > .001) {
							const midY = yCurrent - fullPanels * tileSize - rem / 2;
							ceilEdges.push(makeFaceMatrix(mx, midY, mz, 0, ry, 0, -tileSize, rem));
							ceilEdgeRects.push(getUvRect(resolveTile(s.tile, resolver)));
							ceilEdgeRots.push(s.rotation ?? 0);
							ceilEdgeHeightScales.push(rem / tileSize);
							ceilEdgeCellMap.push({
								cx,
								cz
							});
							if (ao) ceilEdgesAo.push(ao[0], ao[1], ao[2], ao[3]);
						}
					}
					const ncN = openCeilVal(cx, cz - 1);
					if (ncN !== null && ncN !== 0 && ncN > ceilVal) addCeilSkirt(ncN, wx, cz * tileSize, Math.PI, "north");
					const ncS = openCeilVal(cx, cz + 1);
					if (ncS !== null && ncS !== 0 && ncS > ceilVal) addCeilSkirt(ncS, wx, (cz + 1) * tileSize, 0, "south");
					const ncW = openCeilVal(cx - 1, cz);
					if (ncW !== null && ncW !== 0 && ncW > ceilVal) addCeilSkirt(ncW, cx * tileSize, wz, -HALF_PI, "west");
					const ncE = openCeilVal(cx + 1, cz);
					if (ncE !== null && ncE !== 0 && ncE > ceilVal) addCeilSkirt(ncE, (cx + 1) * tileSize, wz, HALF_PI, "east");
				}
				const skyCount = skyPanelCountData ? skyPanelCountData[idx] ?? 0 : 0;
				if (skyCount > 0) {
					function emitSkyPanels(mx, mz, ry, offs) {
						for (let i = 0; i < skyCount; i++) {
							skyPanelEdges.push(makeFaceMatrix(mx, offs + tileSize + i * tileSize + tileSize / 2, mz, 0, ry + Math.PI, 0, tileSize, tileSize));
							skyPanelRects.push(getUvRect(wallId));
							skyPanelRots.push(0);
							skyPanelHeightScales.push(1);
							skyPanelRowIndexes.push(i);
							skyPanelCellMap.push({
								cx,
								cz
							});
						}
					}
					if (isOpenSky) {
						if (!isOpenSkyCeil(cx, cz - 1)) {
							const nfloorVal = floorOffData ? floorOffData[idx - width] ?? 128 : 128;
							const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
							emitSkyPanels(wx, cz * tileSize, Math.PI, nfvo);
						}
						if (!isOpenSkyCeil(cx, cz + 1)) {
							const nfloorVal = floorOffData ? floorOffData[idx + width] ?? 128 : 128;
							const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
							emitSkyPanels(wx, (cz + 1) * tileSize, 0, nfvo);
						}
						if (!isOpenSkyCeil(cx - 1, cz)) {
							const nfloorVal = floorOffData ? floorOffData[idx - 1] ?? 128 : 128;
							const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
							emitSkyPanels(cx * tileSize, wz, -HALF_PI, nfvo);
						}
						if (!isOpenSkyCeil(cx + 1, cz)) {
							const nfloorVal = floorOffData ? floorOffData[idx + 1] ?? 128 : 128;
							const nfvo = Math.min((nfloorVal - 128) * offsetStep, fvo);
							emitSkyPanels((cx + 1) * tileSize, wz, HALF_PI, nfvo);
						}
					} else {
						if (isOpenSkyCeil(cx, cz - 1)) emitSkyPanels(wx, cz * tileSize, 0, cvo);
						if (isOpenSkyCeil(cx, cz + 1)) emitSkyPanels(wx, (cz + 1) * tileSize, Math.PI, cvo);
						if (isOpenSkyCeil(cx - 1, cz)) emitSkyPanels(cx * tileSize, wz, +HALF_PI, cvo);
						if (isOpenSkyCeil(cx + 1, cz)) emitSkyPanels((cx + 1) * tileSize, wz, -HALF_PI, cvo);
					}
				}
				const ceilPanelCount = ceilingPanelCountData ? ceilingPanelCountData[idx] ?? 0 : 0;
				if (ceilPanelCount > 0) {
					function emitCeilPanels(mx, mz, ry) {
						for (let i = 0; i < ceilPanelCount; i++) {
							ceilPanelEdges.push(makeFaceMatrix(mx, ceilingH - i * tileSize - tileSize / 2, mz, 0, ry, 0, tileSize, tileSize));
							ceilPanelRects.push(getUvRect(wallId));
							ceilPanelRots.push(0);
							ceilPanelHeightScales.push(1);
							ceilPanelRowIndexes.push(i);
							ceilingPanelCellMap.push({
								cx,
								cz
							});
						}
					}
					if (isSolid(cx, cz - 1)) emitCeilPanels(wx, cz * tileSize, 0);
					if (isSolid(cx, cz + 1)) emitCeilPanels(wx, (cz + 1) * tileSize, Math.PI);
					if (isSolid(cx - 1, cz)) emitCeilPanels(cx * tileSize, wz, HALF_PI);
					if (isSolid(cx + 1, cz)) emitCeilPanels((cx + 1) * tileSize, wz, -HALF_PI);
				}
			}
			meshToCellMap.clear();
			function cellArrays(map) {
				const xs = new Float32Array(map.length);
				const zs = new Float32Array(map.length);
				map.forEach((c, i) => {
					xs[i] = c.cx;
					zs[i] = c.cz;
				});
				return [xs, zs];
			}
			const [floorCX, floorCZ] = cellArrays(floorCellMap);
			const [ceilCX, ceilCZ] = cellArrays(ceilCellMap);
			const [wallCX, wallCZ] = cellArrays(wallCellMap);
			const [fEdgeCX, fEdgeCZ] = cellArrays(floorEdgeCellMap);
			const [cEdgeCX, cEdgeCZ] = cellArrays(ceilEdgeCellMap);
			floorMesh = buildInstancedMesh(floors, floorRects, floorMat, !!packedAtlas, void 0, floorRots, void 0, floorCX, floorCZ, aoEnabled && floorsAo.length ? new Float32Array(floorsAo) : void 0);
			scene.add(floorMesh);
			meshToCellMap.set(floorMesh, floorCellMap);
			ceilMesh = buildInstancedMesh(ceils, ceilRects, ceilMat, !!packedAtlas, void 0, ceilRots, void 0, ceilCX, ceilCZ, aoEnabled && ceilsAo.length ? new Float32Array(ceilsAo) : void 0);
			scene.add(ceilMesh);
			meshToCellMap.set(ceilMesh, ceilCellMap);
			wallMesh = buildInstancedMesh(walls, wallRects, wallMat, !!packedAtlas, void 0, wallRots, void 0, wallCX, wallCZ, aoEnabled && wallsAo.length ? new Float32Array(wallsAo) : void 0, new Float32Array(wallNormals));
			scene.add(wallMesh);
			meshToCellMap.set(wallMesh, wallCellMap);
			floorEdgeMesh = buildInstancedMesh(floorEdges, floorEdgeRects, floorEdgeMat, !!packedAtlas, void 0, floorEdgeRots, floorEdgeHeightScales, fEdgeCX, fEdgeCZ, aoEnabled && floorEdgesAo.length ? new Float32Array(floorEdgesAo) : void 0);
			scene.add(floorEdgeMesh);
			meshToCellMap.set(floorEdgeMesh, floorEdgeCellMap);
			ceilEdgeMesh = buildInstancedMesh(ceilEdges, ceilEdgeRects, ceilEdgeMat, !!packedAtlas, void 0, ceilEdgeRots, ceilEdgeHeightScales, cEdgeCX, cEdgeCZ, aoEnabled && ceilEdgesAo.length ? new Float32Array(ceilEdgesAo) : void 0);
			scene.add(ceilEdgeMesh);
			meshToCellMap.set(ceilEdgeMesh, ceilEdgeCellMap);
			if (floorWallSkirtEdges.length > 0) {
				const [fwsCX, fwsCZ] = cellArrays(floorWallSkirtCellMap);
				floorWallSkirtMesh = buildInstancedMesh(floorWallSkirtEdges, floorWallSkirtRects, floorWallSkirtMat, !!packedAtlas, void 0, floorWallSkirtRots, floorWallSkirtHeightScales, fwsCX, fwsCZ, aoEnabled && floorWallSkirtAo.length ? new Float32Array(floorWallSkirtAo) : void 0, void 0, floorWallSkirtRowIndexes, floorWallSkirtUvOffsets);
				scene.add(floorWallSkirtMesh);
				meshToCellMap.set(floorWallSkirtMesh, floorWallSkirtCellMap);
			}
			if (ceilWallSkirtEdges.length > 0) {
				const [cwsCX, cwsCZ] = cellArrays(ceilWallSkirtCellMap);
				ceilWallSkirtMesh = buildInstancedMesh(ceilWallSkirtEdges, ceilWallSkirtRects, ceilWallSkirtMat, !!packedAtlas, void 0, ceilWallSkirtRots, ceilWallSkirtHeightScales, cwsCX, cwsCZ, aoEnabled && ceilWallSkirtAo.length ? new Float32Array(ceilWallSkirtAo) : void 0, void 0, ceilWallSkirtRowIndexes);
				scene.add(ceilWallSkirtMesh);
				meshToCellMap.set(ceilWallSkirtMesh, ceilWallSkirtCellMap);
			}
			if (skyPanelEdges.length > 0) {
				const [spCX, spCZ] = cellArrays(skyPanelCellMap);
				skyPanelMesh = buildInstancedMesh(skyPanelEdges, skyPanelRects, skyPanelMat, !!packedAtlas, void 0, skyPanelRots, skyPanelHeightScales, spCX, spCZ, void 0, void 0, skyPanelRowIndexes);
				scene.add(skyPanelMesh);
				meshToCellMap.set(skyPanelMesh, skyPanelCellMap);
			}
			if (ceilPanelEdges.length > 0) {
				const [cpCX, cpCZ] = cellArrays(ceilingPanelCellMap);
				ceilingPanelMesh = buildInstancedMesh(ceilPanelEdges, ceilPanelRects, ceilingPanelMat, !!packedAtlas, void 0, ceilPanelRots, ceilPanelHeightScales, cpCX, cpCZ, void 0, void 0, ceilPanelRowIndexes);
				scene.add(ceilingPanelMesh);
				meshToCellMap.set(ceilingPanelMesh, ceilingPanelCellMap);
			}
			const hasTop = (x, z) => topId !== null || !!cellPaint(x, z)?.top?.length;
			const ownTopHeight = (x, z) => cellPaint(x, z)?.topHeight;
			const caps = capCells(width, height, solid, ceilOffData, hasTop, ceilingH, offsetStep, ownTopHeight);
			function buildCapMesh(list, cellMap, visible) {
				if (list.length === 0) return null;
				const mats = [];
				const rects = [];
				const rots = [];
				const cxs = new Float32Array(list.length);
				const czs = new Float32Array(list.length);
				const normals = new Float32Array(list.length * 2);
				list.forEach((c, i) => {
					const p = cellPaint(c.cx, c.cz);
					const base = p?.top?.[0];
					const id = base !== void 0 && resolver ? resolver(base) : topId ?? 0;
					mats.push(makeFaceMatrix((c.cx + .5) * tileSize, c.y, (c.cz + .5) * tileSize, -HALF_PI, 0, 0, tileSize, tileSize));
					rects.push(getUvRect(id));
					rots.push(paintRotation(p, "top"));
					cxs[i] = c.cx;
					czs[i] = c.cz;
					normals[i * 2] = c.lightDx;
					normals[i * 2 + 1] = c.lightDz;
					cellMap.push({
						cx: c.cx,
						cz: c.cz
					});
				});
				const mesh = buildInstancedMesh(mats, rects, topMat, !!packedAtlas, void 0, rots, void 0, cxs, czs, void 0, normals);
				mesh.visible = visible;
				scene.add(mesh);
				meshToCellMap.set(mesh, cellMap);
				return mesh;
			}
			capSolidMesh = buildCapMesh(caps.solid, capSolidCellMap, topVis.solid);
			capOpenMesh = buildCapMesh(caps.open, capOpenCellMap, topVis.open);
			const allCaps = capCells(width, height, solid, ceilOffData, () => true, ceilingH, offsetStep, ownTopHeight);
			const capYs = /* @__PURE__ */ new Map();
			for (const c of [...allCaps.solid, ...allCaps.open]) capYs.set(c.cz * width + c.cx, c.y);
			const wallTopY = (x, z) => {
				const i = z * width + x;
				const low = Math.min(0, ((floorOffData?.[i] ?? 128) - 128) * offsetStep);
				const ceil = ceilOffData?.[i] ?? 128;
				if (ceil !== 0) return Math.max(low + ceilingH, ceilingTopY(ceil, ceilingH, offsetStep));
				const sky = skyPanelCountData?.[i] ?? 0;
				return Math.max(ceilingH, sky > 0 ? low + tileSize * (1 + sky) : 0);
			};
			const sides = capSides(width, height, solid, (x, z) => capYs.get(z * width + x) ?? null, wallTopY, (x, z) => hasTop(x, z) || isSolid(x, z) && (options.allTopSides === true || ownTopHeight(x, z) != null), ceilingH);
			function buildCapSideMesh(list, cellMap, visible) {
				if (list.length === 0) return null;
				const mats = [];
				const rects = [];
				const rots = [];
				const scales = [];
				const normals = [];
				for (const s of list) {
					const face = spec(wallTiles, s.dz < 0 ? "south" : s.dz > 0 ? "north" : s.dx < 0 ? "east" : "west", wallId);
					const rect = getUvRect(resolveTile(face.tile, resolver));
					const mx = (s.cx + .5 + s.dx / 2) * tileSize;
					const mz = (s.cz + .5 + s.dz / 2) * tileSize;
					const ry = Math.atan2(s.dx, s.dz);
					for (let y = s.y0; s.y1 - y > .001; y += tileSize) {
						const h = Math.min(tileSize, s.y1 - y);
						mats.push(makeFaceMatrix(mx, y + h / 2, mz, 0, ry, 0, tileSize, h));
						rects.push(rect);
						rots.push(face.rotation ?? 0);
						scales.push(h / tileSize);
						normals.push(s.dx, s.dz);
						cellMap.push({
							cx: s.cx,
							cz: s.cz
						});
					}
				}
				const [cxs, czs] = cellArrays(cellMap);
				const mesh = buildInstancedMesh(mats, rects, wallMat, !!packedAtlas, void 0, rots, scales, cxs, czs, void 0, new Float32Array(normals));
				mesh.visible = visible;
				scene.add(mesh);
				meshToCellMap.set(mesh, cellMap);
				return mesh;
			}
			capSolidSideMesh = buildCapSideMesh(sides.solid, capSolidSideCellMap, topVis.solid);
			capOpenSideMesh = buildCapSideMesh(sides.open, capOpenSideCellMap, topVis.open);
			rebuildOverlayTexture(width, height);
			syncOverlayUniforms(width, height);
			syncSkirtLookupUniforms();
			syncBaseOverrideUniforms();
			for (const entry of layerEntries) if (!entry.holder.mesh) {
				entry.holder.mesh = buildLayerMesh(entry.spec);
				if (entry.holder.mesh) scene.add(entry.holder.mesh);
			}
		}
		const appearances = options.entityAppearances ?? {};
		const entityGeoCache = /* @__PURE__ */ new Map();
		const entityMatCache = /* @__PURE__ */ new Map();
		function resolveAppearanceKey(e) {
			const type = e.type;
			if (type && appearances[type]) return type;
			if (appearances[e.kind]) return e.kind;
			return "__default__";
		}
		function getEntityGeo(key) {
			if (!entityGeoCache.has(key)) {
				const spec = appearances[key] ?? {};
				const wf = spec.widthFactor ?? .35;
				const hf = spec.heightFactor ?? .55;
				const df = spec.depthFactor ?? wf;
				entityGeoCache.set(key, new three.BoxGeometry(tileSize * wf, ceilingH * hf, tileSize * df));
			}
			return entityGeoCache.get(key);
		}
		function getEntityMat(key) {
			if (!entityMatCache.has(key)) {
				const spec = appearances[key] ?? {};
				entityMatCache.set(key, new three.MeshStandardMaterial({ color: spec.color ?? 13378082 }));
			}
			return entityMatCache.get(key);
		}
		const entityMeshMap = /* @__PURE__ */ new Map();
		const billboardMap = /* @__PURE__ */ new Map();
		const objectBillboardMap = /* @__PURE__ */ new Map();
		const doorMap = /* @__PURE__ */ new Map();
		const entityMoveAnimMap = /* @__PURE__ */ new Map();
		const objectMoveAnimMap = /* @__PURE__ */ new Map();
		let currentObjects = [];
		function objectKey(obj) {
			return obj.id ?? `${obj.type}_${obj.x}_${obj.z}`;
		}
		function makeIsSolid() {
			const outputs = game.dungeon.outputs;
			const solidData = outputs?.textures.solid.image.data;
			const width = outputs?.width ?? 0;
			const height = outputs?.height ?? 0;
			return (x, z) => {
				if (x < 0 || z < 0 || x >= width || z >= height) return true;
				return solidData ? (solidData[z * width + x] ?? 0) > 0 : false;
			};
		}
		function syncDoors(doors) {
			const activeIds = new Set(doors.map((d) => d.id));
			for (const [id, handle] of doorMap) if (!activeIds.has(id)) {
				handle.dispose();
				doorMap.delete(id);
			}
			if (!packedAtlas) return;
			const isSolidForDoors = makeIsSolid();
			for (const door of doors) {
				if (doorMap.has(door.id)) continue;
				doorMap.set(door.id, createDoorMesh(door, {
					scene,
					tileSize,
					doorHeight: ceilingH,
					floor: getFloorOffset(door.x, door.z),
					packedAtlas,
					resolver,
					isSolid: isSolidForDoors,
					faceAO,
					createFrameMaterial: () => makeAtlasMaterial(-1),
					createPaneMaterial: () => makeAtlasMaterialDoubleSide(-1, true)
				}));
			}
		}
		function syncObjects(objects) {
			const activeKeys = new Set(objects.filter((o) => o.spriteMap).map(objectKey));
			for (const [id, handle] of objectBillboardMap) if (!activeKeys.has(id)) {
				handle.dispose();
				objectBillboardMap.delete(id);
				objectMoveAnimMap.delete(id);
			}
			for (const obj of objects) {
				if (!obj.spriteMap) continue;
				const key = objectKey(obj);
				if (!objectBillboardMap.has(key) && packedAtlas) {
					const fakeEntity = {
						id: key,
						kind: "decoration",
						spriteName: obj.type,
						faction: "none",
						x: obj.x,
						z: obj.z,
						speed: 0,
						alive: true,
						blocksMove: false,
						tick: 0,
						spriteMap: obj.spriteMap,
						type: obj.type
					};
					objectBillboardMap.set(key, createBillboard(tileSize, fakeEntity, packedAtlas, scene, resolver, 64, {
						color: fogColor,
						near: fogNear,
						far: fogFar
					}, billboardPalette));
				}
			}
		}
		function syncEntities(entities) {
			const aliveIds = new Set(entities.filter((e) => e.alive).map((e) => e.id));
			for (const [id, mesh] of entityMeshMap) if (!aliveIds.has(id)) {
				scene.remove(mesh);
				entityMeshMap.delete(id);
			}
			for (const [id, handle] of billboardMap) if (!aliveIds.has(id)) {
				handle.dispose();
				billboardMap.delete(id);
			}
			for (const e of entities) {
				if (!e.alive) continue;
				if (e.spriteMap) {
					if (!billboardMap.has(e.id) && packedAtlas) {
						const handle = createBillboard(tileSize, e, packedAtlas, scene, resolver, 64, {
							color: fogColor,
							near: fogNear,
							far: fogFar
						}, billboardPalette);
						billboardMap.set(e.id, handle);
					}
				} else {
					const key = resolveAppearanceKey(e);
					let mesh = entityMeshMap.get(e.id);
					if (!mesh) {
						mesh = new three.Mesh(getEntityGeo(key), getEntityMat(key));
						entityMeshMap.set(e.id, mesh);
						scene.add(mesh);
					}
					const hf = (appearances[key] ?? {}).heightFactor ?? .55;
					mesh.position.set((e.x + .5) * tileSize, ceilingH * hf / 2, (e.z + .5) * tileSize);
				}
			}
		}
		let currentEntities = [];
		let tgtX = 0, tgtZ = 0, tgtYaw = 0;
		let tgtY = tileSize * eyeHeightFactor;
		let curX = 0, curZ = 0, curYaw = 0;
		let curY = tileSize * eyeHeightFactor;
		let initialized = false;
		let posPending = false, posActive = false, posStart = 0, posDur = 1;
		let startX = 0, startY = 0, startZ = 0;
		let yawPending = false, yawActive = false, yawStart = 0, yawDur = 1;
		let startYaw = 0, yawDelta = 0;
		const resetCameraTween = () => {
			posPending = posActive = yawPending = yawActive = false;
		};
		let cameraMode = options.cameraMode ?? "firstPerson";
		let cameraOffset = options.cameraOffset ?? {
			x: 0,
			y: tileSize,
			z: tileSize * 1.5
		};
		let topDownHeight = options.topDownHeight ?? tileSize * 6;
		let cameraPitch = options.cameraPitch ?? -.1;
		const finiteOr0 = (n) => typeof n === "number" && Number.isFinite(n) ? n : 0;
		let firstPersonOffset = {
			x: finiteOr0(options.firstPersonOffset?.x),
			y: finiteOr0(options.firstPersonOffset?.y),
			z: finiteOr0(options.firstPersonOffset?.z)
		};
		let cameraTargetOverride = options.cameraTarget ?? null;
		function effectiveTargetCell() {
			return cameraTargetOverride ?? {
				x: game.player.x,
				z: game.player.z
			};
		}
		let cameraMoving = false;
		let wasAnimating = false;
		const idleCallbacks = /* @__PURE__ */ new Set();
		const onTurn = () => {
			buildDungeon();
			recomputeLightLevels();
			const prevTgtX = tgtX, prevTgtZ = tgtZ, prevTgtY = tgtY, prevTgtYaw = tgtYaw;
			tgtX = (game.player.x + .5) * tileSize;
			tgtZ = (game.player.z + .5) * tileSize;
			tgtYaw = game.player.facing;
			tgtY = tileSize * eyeHeightFactor + getFloorOffset(game.player.x, game.player.z);
			if (initialized && cameraMotion === "linear" && cameraMode === "firstPerson") {
				if (tgtX !== prevTgtX || tgtZ !== prevTgtZ || tgtY !== prevTgtY) posPending = true;
				if (tgtYaw !== prevTgtYaw) yawPending = true;
			}
			if (!initialized) {
				curX = tgtX;
				curZ = tgtZ;
				curYaw = tgtYaw;
				curY = tgtY;
				initialized = true;
			}
		};
		game.events.on("turn", onTurn);
		const onEntityMove = (event) => {
			if (moveAnimMs <= 0) return;
			const now = performance.now();
			const existing = entityMoveAnimMap.get(event.entity.id);
			const from = existing ? computeEntityMovePosition(existing, now, moveAnimMs, moveAnimEasing) : event.from;
			entityMoveAnimMap.set(event.entity.id, {
				fromX: from.x,
				fromZ: from.z,
				toX: event.to.x,
				toZ: event.to.z,
				startTime: now
			});
		};
		game.animations.on("move", onEntityMove);
		const onObjectMove = (event) => {
			if (moveAnimMs <= 0) return;
			const key = objectKey(event.object);
			const now = performance.now();
			const existing = objectMoveAnimMap.get(key);
			const from = existing ? computeEntityMovePosition(existing, now, moveAnimMs, moveAnimEasing) : event.from;
			objectMoveAnimMap.set(key, {
				fromX: from.x,
				fromZ: from.z,
				toX: event.to.x,
				toZ: event.to.z,
				startTime: now
			});
		};
		game.events.on("object-move", onObjectMove);
		let rafId = 0;
		let lastT = 0;
		const scratchCamDir = new three.Vector3();
		const scratchBufSize = new three.Vector2();
		const particleLayer = createParticleLayer({
			scene,
			tileSize,
			ceilingHeight: ceilingH,
			floorAt: (x, z) => getFloorOffset(x, z),
			fogColor,
			fogNear,
			fogFar
		});
		function paletteLit(x, z) {
			const lvl = paletteLevelAt(x, z);
			return lvl !== null && lvl < paletteCfg.bands.length;
		}
		function tick(t) {
			rafId = requestAnimationFrame(tick);
			const dt = Math.min((t - lastT) / 1e3, .1);
			lastT = t;
			if (initialized) {
				if (cameraMode === "thirdPerson" || cameraMode === "topDown") {
					const t = effectiveTargetCell();
					tgtX = (t.x + .5) * tileSize;
					tgtZ = (t.z + .5) * tileSize;
					tgtY = tileSize * eyeHeightFactor + getFloorOffset(t.x, t.z);
				}
				if (cameraMotion === "linear" && cameraMode === "firstPerson") {
					if (posPending) {
						posPending = false;
						startX = curX;
						startY = curY;
						startZ = curZ;
						posStart = t;
						const distTiles = Math.hypot(tgtX - curX, tgtZ - curZ) / tileSize;
						posDur = distTiles > 0 ? cameraMoveMs * Math.min(3, Math.max(.1, distTiles)) : cameraMoveMs;
						posActive = true;
					}
					if (yawPending) {
						yawPending = false;
						startYaw = curYaw;
						let d = tgtYaw - curYaw;
						while (d > Math.PI) d -= 2 * Math.PI;
						while (d < -Math.PI) d += 2 * Math.PI;
						yawDelta = d;
						yawStart = t;
						yawDur = cameraTurnMs * Math.min(2, Math.max(.1, Math.abs(d) / (Math.PI / 2)));
						yawActive = true;
					}
					if (posActive) {
						const u = Math.min(1, Math.max(0, (t - posStart) / posDur));
						if (u >= 1) {
							curX = tgtX;
							curY = tgtY;
							curZ = tgtZ;
							posActive = false;
						} else {
							const e = cameraEase(u);
							curX = startX + (tgtX - startX) * e;
							curY = startY + (tgtY - startY) * e;
							curZ = startZ + (tgtZ - startZ) * e;
						}
					}
					if (yawActive) {
						const u = Math.min(1, Math.max(0, (t - yawStart) / yawDur));
						if (u >= 1) {
							curYaw = tgtYaw;
							yawActive = false;
						} else curYaw = startYaw + yawDelta * cameraEase(u);
					}
					cameraMoving = posActive || yawActive || posPending || yawPending;
				} else {
					const k = 1 - Math.pow(1 - lerpFactor, dt * 60);
					curX += (tgtX - curX) * k;
					curY += (tgtY - curY) * k;
					curZ += (tgtZ - curZ) * k;
					let dy = tgtYaw - curYaw;
					while (dy > Math.PI) dy -= 2 * Math.PI;
					while (dy < -Math.PI) dy += 2 * Math.PI;
					curYaw += dy * k;
					const POS_EPS = .02 * tileSize;
					cameraMoving = Math.abs(tgtX - curX) > POS_EPS || Math.abs(tgtZ - curZ) > POS_EPS || Math.abs(tgtY - curY) > POS_EPS || Math.abs(dy) > .01;
				}
				for (const [id, anim] of entityMoveAnimMap) if (t - anim.startTime >= moveAnimMs) entityMoveAnimMap.delete(id);
				for (const [key, anim] of objectMoveAnimMap) if (t - anim.startTime >= moveAnimMs) objectMoveAnimMap.delete(key);
				if (cameraMode === "firstPerson") {
					const PULLBACK = .5 * tileSize;
					const backX = Math.sin(curYaw) * PULLBACK;
					const backZ = Math.cos(curYaw) * PULLBACK;
					const fpo = firstPersonOffset;
					const fpCos = Math.cos(curYaw);
					const fpSin = Math.sin(curYaw);
					const fpOffX = fpo.x * fpCos + fpo.z * fpSin;
					const fpOffZ = -fpo.x * fpSin + fpo.z * fpCos;
					camera.position.set(curX + backX + fpOffX, curY + fpo.y, curZ + backZ + fpOffZ);
					camera.rotation.set(cameraPitch, curYaw, 0, "YXZ");
				} else if (cameraMode === "thirdPerson" || cameraMode === "topDown") {
					const offY = cameraMode === "topDown" ? topDownHeight : cameraOffset.y;
					if (cameraMode === "topDown") {
						camera.position.set(curX, curY + offY, curZ);
						camera.rotation.set(-Math.PI / 2, curYaw, 0, "YXZ");
					} else {
						const cosYaw = Math.cos(curYaw);
						const sinYaw = Math.sin(curYaw);
						const offX = cameraOffset.x * cosYaw + cameraOffset.z * sinYaw;
						const offZ = -cameraOffset.x * sinYaw + cameraOffset.z * cosYaw;
						camera.position.set(curX + offX, curY + offY, curZ + offZ);
						camera.lookAt(curX, curY, curZ);
					}
				} else cameraMoving = false;
				camera.getWorldDirection(scratchCamDir);
				const cfx = -scratchCamDir.x;
				const cfz = -scratchCamDir.z;
				for (const mat of atlasMaterials) {
					const u = mat.uniforms["uCamDir"];
					if (u) u.value.set(cfx, cfz);
				}
				const fogFar2 = fogFar * fogFar;
				const fxTimeMs = effectClock();
				for (const e of currentEntities) {
					if (!e.alive) continue;
					const dx = (e.x + .5) * tileSize - curX;
					const dz = (e.z + .5) * tileSize - curZ;
					const floorY = getFloorOffset(e.x, e.z);
					const inRange = dx * dx + dz * dz <= fogFar2 || paletteLit(e.x, e.z);
					const anim = entityMoveAnimMap.get(e.id);
					let rx = e.x, rz = e.z;
					if (anim) if (t - anim.startTime >= moveAnimMs) entityMoveAnimMap.delete(e.id);
					else {
						const pos = computeEntityMovePosition(anim, t, moveAnimMs, moveAnimEasing);
						rx = pos.x;
						rz = pos.z;
					}
					if (e.spriteMap) {
						const handle = billboardMap.get(e.id);
						if (handle) {
							handle.setVisible(inRange);
							if (inRange) {
								const renderEntity = rx === e.x && rz === e.z ? e : {
									...e,
									x: rx,
									z: rz
								};
								handle.update(renderEntity, curYaw, tileSize, ceilingH, floorY, void 0, fxTimeMs);
							}
						}
					} else {
						const mesh = entityMeshMap.get(e.id);
						if (mesh) {
							mesh.visible = inRange;
							mesh.position.setX((rx + .5) * tileSize);
							mesh.position.setZ((rz + .5) * tileSize);
						}
					}
				}
				for (const obj of currentObjects) {
					if (!obj.spriteMap) continue;
					const dx = (obj.x + .5) * tileSize - curX;
					const dz = (obj.z + .5) * tileSize - curZ;
					const floorY = getFloorOffset(obj.x, obj.z);
					const inRange = dx * dx + dz * dz <= fogFar2 || paletteLit(obj.x, obj.z);
					const key = objectKey(obj);
					const anim = objectMoveAnimMap.get(key);
					let rx = obj.x, rz = obj.z;
					if (anim) if (t - anim.startTime >= moveAnimMs) objectMoveAnimMap.delete(key);
					else {
						const pos = computeEntityMovePosition(anim, t, moveAnimMs, moveAnimEasing);
						rx = pos.x;
						rz = pos.z;
					}
					const handle = objectBillboardMap.get(key);
					if (handle) {
						handle.setVisible(inRange);
						if (inRange) {
							const renderObj = rx === obj.x && rz === obj.z ? obj : {
								...obj,
								x: rx,
								z: rz
							};
							handle.update(renderObj, curYaw, tileSize, ceilingH, floorY, obj, fxTimeMs);
						}
					}
				}
				for (const handle of doorMap.values()) handle.update(t);
				const nowAnimating = cameraMoving || entityMoveAnimMap.size > 0 || objectMoveAnimMap.size > 0;
				if (wasAnimating && !nowAnimating) for (const cb of idleCallbacks) cb();
				wasAnimating = nowAnimating;
			}
			if (orbitControls) orbitControls.update();
			glRenderer.getDrawingBufferSize(scratchBufSize);
			particleLayer.update(dt, scratchBufSize.y / (2 * Math.tan(three.MathUtils.degToRad(camera.fov) / 2)), {
				palette: lightingMode === "paletteBands",
				levelAt: paletteLevelAt,
				levelCount: paletteCfg.bands.length
			});
			renderFrame(true);
		}
		function getFloorOffset(tx, tz) {
			const outputs = game.dungeon.outputs;
			const floorOffData = outputs?.textures.floorHeightOffset?.image.data;
			if (!floorOffData || !outputs) return 0;
			const floorVal = floorOffData[tz * outputs.width + tx] ?? 128;
			return floorVal !== 0 ? (floorVal - 128) * offsetStep : 0;
		}
		function resize() {
			const w = Math.max(1, Math.round(renderSize?.width ?? element.clientWidth)) || 1;
			const h = Math.max(1, Math.round(renderSize?.height ?? element.clientHeight)) || 1;
			glRenderer.setSize(w, h, false);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
		}
		const ro = new ResizeObserver(resize);
		ro.observe(element);
		resize();
		rafId = requestAnimationFrame(tick);
		const raycaster = new three.Raycaster();
		const _mouseNdc = new three.Vector2();
		function getCellAtPointer(clientX, clientY) {
			const outputs = game.dungeon.outputs;
			if (!outputs) return null;
			const rect = canvas.getBoundingClientRect();
			_mouseNdc.x = (clientX - rect.left) / rect.width * 2 - 1;
			_mouseNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
			raycaster.setFromCamera(_mouseNdc, camera);
			const pickable = [
				floorMesh,
				ceilMesh,
				wallMesh,
				floorEdgeMesh,
				ceilEdgeMesh,
				floorWallSkirtMesh,
				ceilWallSkirtMesh,
				skyPanelMesh,
				ceilingPanelMesh,
				capSolidMesh,
				capOpenMesh,
				capSolidSideMesh,
				capOpenSideMesh
			].filter((m) => m !== null && m.visible);
			if (pickable.length === 0) return null;
			const hit = raycaster.intersectObjects([
				...pickable,
				...Array.from(billboardMap.values(), (b) => b.getPickObject()),
				...Array.from(objectBillboardMap.values(), (b) => b.getPickObject()),
				...Array.from(doorMap.values(), (d) => d.getPickObject())
			], false)[0];
			if (!hit) return null;
			let cx = 0, cz = 0;
			if (hit.object.userData.entity) return {
				cx: hit.object.userData.entity.x,
				cz: hit.object.userData.entity.z,
				entityId: hit.object.userData.entity.id,
				regionId: 0
			};
			else {
				const cellArray = meshToCellMap.get(hit.object);
				if (!cellArray || hit.instanceId == null) return null;
				const cell = cellArray[hit.instanceId];
				if (!cell) return null;
				cx = cell.cx;
				cz = cell.cz;
				const { width } = outputs;
				const regionData = outputs.textures.regionId?.image.data;
				const regionId = regionData ? regionData[cz * width + cx] ?? 0 : 0;
				return {
					cx,
					cz,
					regionId
				};
			}
		}
		function onCanvasClick(e) {
			if (!options.onCellClick) return;
			const info = getCellAtPointer(e.clientX, e.clientY);
			if (info) options.onCellClick(e, info);
		}
		function onCanvasPointerMove(e) {
			if (!options.onCellHover) return;
			const info = getCellAtPointer(e.clientX, e.clientY);
			options.onCellHover(info);
		}
		function onCanvasPointerLeave() {
			if (!options.onCellHover) return;
			options.onCellHover(null);
		}
		if (options.onCellClick) {
			canvas.addEventListener("click", onCanvasClick);
			canvas.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				onCanvasClick(e);
			});
		}
		if (options.onCellHover) {
			canvas.addEventListener("pointermove", onCanvasPointerMove);
			canvas.addEventListener("pointerleave", onCanvasPointerLeave);
		}
		function onCellPaint(e) {
			updateOverlayCell(e.x, e.z, e);
			if (!dungeonBuilt) return;
			const built = builtRotations.get(`${e.x},${e.z}`) ?? 0;
			if (!(e.floorRotation !== void 0 && (e.floorRotation & 3) !== (built & 3) || e.wallRotation !== void 0 && (e.wallRotation & 3) !== (built >> 2 & 3) || e.ceilRotation !== void 0 && (e.ceilRotation & 3) !== (built >> 4 & 3) || e.topRotation !== void 0 && (e.topRotation & 3) !== (built >> 6 & 3) || e.top !== void 0 && (!!e.top.length !== ((built & HAS_TOP_BIT) !== 0) || e.top.length > 0 && e.top[0] !== builtTopBase.get(`${e.x},${e.z}`)) || e.topHeight !== void 0 && (e.topHeight ?? void 0) !== builtTopHeight.get(`${e.x},${e.z}`)) || rotationRebuildQueued) return;
			rotationRebuildQueued = true;
			queueMicrotask(() => {
				if (!rotationRebuildQueued || rendererDestroyed) return;
				rotationRebuildQueued = false;
				doRebuild();
			});
		}
		function onCellSolidChanged(_e) {
			doRebuild();
		}
		game.events.on("cell-paint", onCellPaint);
		game.events.on("cell-solid-changed", onCellSolidChanged);
		game.events.on("door-state", refreshCellLighting);
		function internalAddLayer(spec) {
			const holder = { mesh: null };
			if (dungeonBuilt) {
				holder.mesh = buildLayerMesh(spec);
				if (holder.mesh) scene.add(holder.mesh);
			}
			const entry = {
				spec,
				holder
			};
			layerEntries.push(entry);
			return { remove() {
				if (holder.mesh) {
					scene.remove(holder.mesh);
					holder.mesh.geometry.dispose();
					holder.mesh = null;
				}
				const i = layerEntries.indexOf(entry);
				if (i !== -1) layerEntries.splice(i, 1);
			} };
		}
		function doRebuild() {
			for (const mesh of [
				floorMesh,
				ceilMesh,
				wallMesh,
				floorEdgeMesh,
				ceilEdgeMesh,
				floorWallSkirtMesh,
				ceilWallSkirtMesh,
				skyPanelMesh,
				ceilingPanelMesh,
				capSolidMesh,
				capOpenMesh,
				capSolidSideMesh,
				capOpenSideMesh
			]) if (mesh) {
				scene.remove(mesh);
				mesh.geometry.dispose();
			}
			floorMesh = ceilMesh = wallMesh = floorEdgeMesh = ceilEdgeMesh = floorWallSkirtMesh = ceilWallSkirtMesh = skyPanelMesh = ceilingPanelMesh = capSolidMesh = capOpenMesh = capSolidSideMesh = capOpenSideMesh = null;
			meshToCellMap.clear();
			for (const entry of layerEntries) if (entry.holder.mesh) {
				scene.remove(entry.holder.mesh);
				entry.holder.mesh.geometry.dispose();
				entry.holder.mesh = null;
			}
			if (overlayFloor !== defSurf) {
				overlayFloor.tex.dispose();
				overlayFloor = defSurf;
			}
			if (overlayWall !== defSurf) {
				overlayWall.tex.dispose();
				overlayWall = defSurf;
			}
			if (overlayCeil !== defSurf) {
				overlayCeil.tex.dispose();
				overlayCeil = defSurf;
			}
			if (overlayTop !== defSurf) {
				overlayTop.tex.dispose();
				overlayTop = defSurf;
			}
			if (overrideCeilSkirt !== defSurf) {
				overrideCeilSkirt.tex.dispose();
				overrideCeilSkirt = defSurf;
			}
			if (overrideFloorSkirt !== defSurf) {
				overrideFloorSkirt.tex.dispose();
				overrideFloorSkirt = defSurf;
			}
			if (overrideSkyPanels !== defSurf) {
				overrideSkyPanels.tex.dispose();
				overrideSkyPanels = defSurf;
			}
			if (overrideCeilPanels !== defSurf) {
				overrideCeilPanels.tex.dispose();
				overrideCeilPanels = defSurf;
			}
			dungeonBuilt = false;
			buildDungeon();
			recomputeLightLevels();
		}
		return {
			scene,
			overlayScene,
			camera,
			canvas,
			addLight(light) {
				scene.add(light);
				managedLights.add(light);
				return light;
			},
			removeLight(light) {
				light.removeFromParent();
				managedLights.delete(light);
			},
			setEntities(entities) {
				currentEntities = entities;
				syncEntities(entities);
				recomputeLightLevels();
			},
			editEntity(entity, layerIndex, tile) {
				if (billboardMap.has(entity.id)) billboardMap.get(entity.id)?.setLayerTile(tileSize, layerIndex, tile);
				else if (objectBillboardMap.has(entity.id)) objectBillboardMap.get(entity.id)?.setLayerTile(tileSize, layerIndex, tile);
			},
			setObjects(objects) {
				currentObjects = objects;
				syncObjects(objects);
				recomputeLightLevels();
			},
			setDoors(doors) {
				syncDoors(doors);
				refreshCellLighting();
			},
			worldToScreen(gridX, gridZ, worldY) {
				const wx = (gridX + .5) * tileSize;
				const wy = worldY ?? ceilingH * .4;
				const wz = (gridZ + .5) * tileSize;
				const v = new three.Vector3(wx, wy, wz).project(camera);
				if (v.z > 1) return null;
				const w = element.clientWidth || 1;
				const h = element.clientHeight || 1;
				const sx = (v.x * .5 + .5) * w;
				const sy = (-v.y * .5 + .5) * h;
				if (sx < 0 || sx > w || sy < 0 || sy > h) return null;
				return {
					x: sx,
					y: sy
				};
			},
			createAtlasMaterial() {
				return packedAtlas ? makeAtlasMaterial() : null;
			},
			addLayer(spec) {
				return internalAddLayer(spec);
			},
			highlightCells(filter) {
				const outputs = game.dungeon.outputs;
				const regionData = outputs?.textures.regionId?.image.data;
				const solid = outputs?.textures.solid?.image.data;
				const width = outputs?.width ?? 0;
				const height = outputs?.height ?? 0;
				const colorGroups = /* @__PURE__ */ new Map();
				for (let cz = 0; cz < height; cz++) for (let cx = 0; cx < width; cx++) {
					const idx = cz * width + cx;
					if (solid && (solid[idx] ?? 1) > 0) continue;
					const regionId = regionData ? regionData[idx] ?? 0 : 0;
					const color = filter(cx, cz, regionId);
					if (!color) continue;
					let group = colorGroups.get(color);
					if (!group) {
						group = /* @__PURE__ */ new Set();
						colorGroups.set(color, group);
					}
					group.add(idx);
				}
				const subHandles = [];
				const subMaterials = [];
				for (const [color, cellIdxSet] of colorGroups) {
					const mat = new three.MeshBasicMaterial({
						color: new three.Color(color),
						transparent: true,
						opacity: .4,
						depthWrite: false,
						side: three.DoubleSide
					});
					subMaterials.push(mat);
					const cellFilter = (cx, cz) => cellIdxSet.has(cz * width + cx) ? {} : false;
					for (const target of [
						"floor",
						"ceil",
						"wall"
					]) subHandles.push(internalAddLayer({
						target,
						material: mat,
						useAtlas: false,
						polygonOffset: true,
						filter: cellFilter
					}));
				}
				return { remove() {
					for (const h of subHandles) h.remove();
					for (const m of subMaterials) m.dispose();
				} };
			},
			setAmbientOcclusion(intensity) {
				aoIntensity = Math.max(0, Math.min(1, intensity));
				for (const mat of atlasMaterials) mat.uniforms["uAoIntensity"].value = aoIntensity;
			},
			setSurfaceLighting(opts) {
				if (opts.floor !== void 0 && floorMat instanceof three.ShaderMaterial) floorMat.uniforms["uSurfaceLight"].value = opts.floor;
				if (opts.ceiling !== void 0 && ceilMat instanceof three.ShaderMaterial) ceilMat.uniforms["uSurfaceLight"].value = opts.ceiling;
				if (opts.top !== void 0 && topMat instanceof three.ShaderMaterial) topMat.uniforms["uSurfaceLight"].value = opts.top;
				if (opts.wallMin !== void 0 || opts.wallMax !== void 0) for (const mat of atlasMaterials) {
					if (opts.wallMin !== void 0) mat.uniforms["uWallLightMin"].value = opts.wallMin;
					if (opts.wallMax !== void 0) mat.uniforms["uWallLightMax"].value = opts.wallMax;
				}
			},
			setTopVisibility(v) {
				if (typeof v?.solid === "boolean") topVis.solid = v.solid;
				if (typeof v?.open === "boolean") topVis.open = v.open;
				if (capSolidMesh) capSolidMesh.visible = topVis.solid;
				if (capOpenMesh) capOpenMesh.visible = topVis.open;
				if (capSolidSideMesh) capSolidSideMesh.visible = topVis.solid;
				if (capOpenSideMesh) capOpenSideMesh.visible = topVis.open;
			},
			setOutsideLight(opts) {
				if (opts.brightness !== void 0 && skyPanelMat instanceof three.ShaderMaterial) skyPanelMat.uniforms["uSurfaceLight"].value = opts.brightness;
				if (opts.color !== void 0) {
					const [r, g, b] = opts.color;
					for (const mat of [
						skyPanelMat,
						floorMat,
						floorEdgeMat,
						floorWallSkirtMat
					]) if (mat instanceof three.ShaderMaterial) mat.uniforms["uSkyLightColor"].value.setRGB(r, g, b);
				}
			},
			setSnapCameraToFloor(enabled) {
				tgtY = tileSize * eyeHeightFactor;
				if (enabled && initialized) {
					const outputs = game.dungeon.outputs;
					const floorOffData = outputs?.textures.floorHeightOffset?.image.data;
					if (floorOffData && outputs) {
						const floorVal = floorOffData[game.player.z * outputs.width + game.player.x] ?? 128;
						const floorOffset = floorVal !== 0 ? (floorVal - 128) * offsetStep : 0;
						tgtY = tileSize * eyeHeightFactor + floorOffset;
					}
				}
			},
			setCameraMode(mode, params) {
				if (params?.offset) cameraOffset = {
					...cameraOffset,
					...params.offset
				};
				if (params?.topDownHeight !== void 0) topDownHeight = params.topDownHeight;
				if (params?.target !== void 0) cameraTargetOverride = params.target;
				if (mode === cameraMode) return;
				if (cameraMode === "free") exitFreeMode();
				cameraMode = mode;
				if (mode === "free") enterFreeMode();
				else {
					const t = mode === "firstPerson" ? {
						x: game.player.x,
						z: game.player.z
					} : effectiveTargetCell();
					tgtX = curX = (t.x + .5) * tileSize;
					tgtZ = curZ = (t.z + .5) * tileSize;
					tgtYaw = curYaw = game.player.facing;
					tgtY = curY = tileSize * eyeHeightFactor + getFloorOffset(t.x, t.z);
					resetCameraTween();
				}
			},
			setCameraOffset(offset) {
				cameraOffset = {
					...cameraOffset,
					...offset
				};
			},
			setTopDownHeight(height) {
				topDownHeight = height;
			},
			setCameraPitch(radians) {
				cameraPitch = radians;
			},
			getCameraPosition() {
				return {
					x: curX,
					z: curZ,
					yaw: curYaw
				};
			},
			setFirstPersonOffset(offset) {
				firstPersonOffset = {
					x: offset.x === void 0 ? firstPersonOffset.x : finiteOr0(offset.x),
					y: offset.y === void 0 ? firstPersonOffset.y : finiteOr0(offset.y),
					z: offset.z === void 0 ? firstPersonOffset.z : finiteOr0(offset.z)
				};
			},
			setCameraTarget(x, z) {
				cameraTargetOverride = {
					x,
					z
				};
			},
			followPlayer() {
				cameraTargetOverride = null;
			},
			rebuild() {
				doRebuild();
			},
			setSkybox(opts) {
				if (opts === null) {
					clearSkybox();
					return Promise.resolve();
				}
				if (opts.faces instanceof three.CubeTexture) {
					if (opts.rotationY) opts.faces.rotation = opts.rotationY;
					applySkybox(opts.faces, false);
					return Promise.resolve();
				}
				return loadSkybox(opts).then((tex) => applySkybox(tex, true));
			},
			isAnimating() {
				return cameraMoving || entityMoveAnimMap.size > 0 || objectMoveAnimMap.size > 0;
			},
			onIdle(callback) {
				idleCallbacks.add(callback);
				return () => idleCallbacks.delete(callback);
			},
			setLightingMode(mode) {
				if (mode === lightingMode) return;
				lightingMode = mode;
				syncPaletteMaterials();
				recomputeLightLevels();
				refreshCellLighting();
			},
			setPaletteBands(opts) {
				paletteOpts = {
					...paletteOpts,
					...opts
				};
				paletteCfg = resolvePaletteBands(paletteOpts, fogNear, fogFar, tileSize);
				if (opts.variantPattern !== void 0 || opts.brushes !== void 0 || opts.bands !== void 0 || opts.levels !== void 0) rebuildVariantTable();
				syncPaletteMaterials();
				recomputeLightLevels();
			},
			setLightSources(sources) {
				extraLightSources = [...sources];
				recomputeLightLevels();
			},
			addEmitter(spec) {
				return particleLayer.sim.addEmitter(spec);
			},
			clearEmitters() {
				particleLayer.sim.clear();
			},
			getLightLevel(x, z) {
				return paletteLevelAt(x, z);
			},
			setPaletteCheck(palette, tolerance) {
				setPaletteCheckImpl(palette, tolerance);
			},
			setUnderwater(o) {
				setUnderwaterImpl(o);
			},
			setNormalAtlas(atlas) {
				if (!packedAtlas) return;
				normalSource = atlas;
				if (atlas) mipLevelCache.delete(atlas);
				normalTex?.dispose();
				normalTex = atlas ? makeSurfaceTex(atlas, "normal") : null;
				for (const mat of atlasMaterials) applyNormalsToMaterial(mat);
			},
			setBumpAmount(amount) {
				bumpAmount = sanitizeBump(amount);
				for (const mat of atlasMaterials) if (mat.uniforms["uBumpAmount"]) mat.uniforms["uBumpAmount"].value = bumpAmount;
			},
			getBumpAmount() {
				return bumpAmount;
			},
			setMipmaps(on) {
				const next = on === true;
				if (next === mipmaps) return;
				mipmaps = next;
				if (packedAtlas) {
					const old = sharedAtlasTex;
					sharedAtlasTex = makeSurfaceTex(packedAtlas.texture, "colour");
					for (const mat of atlasMaterials) applyAtlasToMaterial(mat);
					old?.dispose();
				}
				if (normalTex && normalSource) {
					const old = normalTex;
					normalTex = makeSurfaceTex(normalSource, "normal");
					for (const mat of atlasMaterials) applyNormalsToMaterial(mat);
					old.dispose();
				}
			},
			getMipmaps() {
				return mipmaps;
			},
			setCellLighting(opts) {
				const ambient = opts?.ambient;
				cellAmbient = typeof ambient === "number" && Number.isFinite(ambient) ? Math.max(0, Math.min(1, ambient)) : 1;
				const next = (opts?.lights ?? []).map((l) => ({
					...l,
					color: [...l.color]
				}));
				const same = (a, b) => !!b && a.x === b.x && a.z === b.z && a.brightness === b.brightness && a.radius === b.radius && a.color.every((c, k) => c === b.color[k]);
				if (next.length !== cellLights.length || !next.every((l, i) => same(l, cellLights[i]))) {
					cellLights = next;
					cellLightsChanged = true;
				}
				refreshCellLighting();
			},
			cellLightAt,
			cellLightUniforms,
			validatePalette(palette) {
				renderFrame(false);
				const gl = glRenderer.getContext();
				const w = gl.drawingBufferWidth;
				const h = gl.drawingBufferHeight;
				const buf = new Uint8Array(w * h * 4);
				gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
				return findOffPaletteColors(buf, palette);
			},
			destroy() {
				rendererDestroyed = true;
				cancelAnimationFrame(rafId);
				particleLayer.dispose();
				paletteCheckPass?.dispose();
				paletteCheckPass = null;
				underwaterPass?.dispose();
				underwaterPass = null;
				orbitControls?.dispose();
				orbitControls = null;
				ro.disconnect();
				game.events.off("turn", onTurn);
				game.events.off("cell-paint", onCellPaint);
				game.events.off("cell-solid-changed", onCellSolidChanged);
				game.events.off("door-state", refreshCellLighting);
				game.animations.off("move", onEntityMove);
				entityMoveAnimMap.clear();
				idleCallbacks.clear();
				game.events.off("object-move", onObjectMove);
				objectMoveAnimMap.clear();
				canvas.removeEventListener("click", onCanvasClick);
				canvas.removeEventListener("pointermove", onCanvasPointerMove);
				canvas.removeEventListener("pointerleave", onCanvasPointerLeave);
				for (const geo of entityGeoCache.values()) geo.dispose();
				for (const mat of entityMatCache.values()) mat.dispose();
				for (const handle of billboardMap.values()) handle.dispose();
				for (const handle of objectBillboardMap.values()) handle.dispose();
				for (const handle of doorMap.values()) handle.dispose();
				sharedAtlasTex?.dispose();
				normalTex?.dispose();
				normalTex = null;
				flatNormalTex.dispose();
				tileUvLookupTex?.dispose();
				variantTex?.dispose();
				lightGrid.tex.dispose();
				cellLightTex?.dispose();
				noCellLightTex.dispose();
				if (overlayFloor !== defSurf) overlayFloor.tex.dispose();
				if (overlayWall !== defSurf) overlayWall.tex.dispose();
				if (overlayCeil !== defSurf) overlayCeil.tex.dispose();
				if (overlayTop !== defSurf) overlayTop.tex.dispose();
				if (overrideCeilSkirt !== defSurf) overrideCeilSkirt.tex.dispose();
				if (overrideFloorSkirt !== defSurf) overrideFloorSkirt.tex.dispose();
				if (overrideSkyPanels !== defSurf) overrideSkyPanels.tex.dispose();
				if (overrideCeilPanels !== defSurf) overrideCeilPanels.tex.dispose();
				_defaultOverlayTex.dispose();
				for (const light of managedLights) light.removeFromParent();
				managedLights.clear();
				if (skyboxTex && skyboxOwned) skyboxTex.dispose();
				glRenderer.dispose();
				if (ownCanvas) canvas.remove();
			}
		};
	}
	//#endregion
	//#region src/lib/dungeon/themes.ts
	var registry = /* @__PURE__ */ new Map();
	/** Built-in themes — available without calling registerTheme(). */
	var THEMES = {
		dungeon: {
			floorType: "Cobblestone",
			wallType: "Cobblestone",
			ceilingType: "Cobblestone"
		},
		crypt: {
			floorType: "Flagstone",
			wallType: "Concrete",
			ceilingType: "Flagstone"
		},
		catacomb: {
			floorType: "Cobblestone",
			wallType: "Plaster",
			ceilingType: "Concrete"
		},
		industrial: {
			floorType: "Steel",
			wallType: "Concrete",
			ceilingType: "Steel"
		},
		ruins: {
			floorType: "Dirt",
			wallType: "Cobblestone",
			ceilingType: "Cobblestone"
		}
	};
	for (const [name, def] of Object.entries(THEMES)) registry.set(name, def);
	var THEME_KEYS = Object.keys(THEMES);
	/**
	* Register a custom theme (or override a built-in).
	* The `name` becomes a valid key for `ThemeSelector` string values.
	*/
	function registerTheme(name, def) {
		registry.set(name, def);
	}
	/**
	* Retrieve a theme definition by name.
	* Returns `undefined` if the name is not registered.
	*/
	function getTheme(name) {
		return registry.get(name);
	}
	/**
	* Resolve a ThemeSelector to a theme name for a given room.
	* Falls back to "dungeon" if the resolved key is not in the registry.
	*/
	function resolveTheme(selector, ctx) {
		let key;
		if (typeof selector === "function") key = selector(ctx);
		else if (typeof selector === "string") key = selector;
		else if (selector.length === 0) key = "dungeon";
		else if (typeof selector[0] === "string") {
			const arr = selector;
			key = arr[Math.floor(ctx.rng() * arr.length)] ?? "dungeon";
		} else {
			const weighted = selector;
			const total = weighted.reduce((s, [, w]) => s + w, 0);
			let r = ctx.rng() * total;
			key = weighted[weighted.length - 1][0];
			for (const [k, w] of weighted) {
				r -= w;
				if (r <= 0) {
					key = k;
					break;
				}
			}
		}
		return registry.get(key) ?? registry.get("dungeon") ?? {
			floorType: "Cobblestone",
			wallType: "Cobblestone",
			ceilingType: "Cobblestone"
		};
	}
	//#endregion
	//#region src/lib/transport/websocket.ts
	/**
	* Create a browser-side WebSocket transport for multiplayer.
	* Pass the returned `ActionTransport` to `createGame()` via `GameOptions.transport`.
	*
	* @param url  WebSocket server URL (e.g. `"ws://localhost:3001"`).
	*/
	function createWebSocketTransport(url) {
		let ws = null;
		let _playerId = null;
		const updateHandlers = [];
		const chatHandlers = [];
		const missionCompleteHandlers = [];
		const dungeonSetHandlers = [];
		const bufferedUpdates = [];
		function dispatch(raw) {
			let msg;
			try {
				msg = JSON.parse(raw);
			} catch {
				return;
			}
			if (msg.type === "state") {
				const update = msg;
				if (updateHandlers.length > 0) for (const h of updateHandlers) h(update);
				else bufferedUpdates.push(update);
			}
			if (msg.type === "chat") {
				const payload = {
					playerId: msg.playerId,
					text: msg.text
				};
				for (const h of chatHandlers) h(payload);
			}
			if (msg.type === "mission_complete") {
				const payload = {
					playerId: msg.playerId,
					missionId: msg.missionId,
					name: msg.name
				};
				for (const h of missionCompleteHandlers) h(payload);
			}
			if (msg.type === "dungeon_set") {
				const base = {
					x: msg.x,
					y: msg.y,
					spriteName: msg.spriteName
				};
				const payload = msg.options !== void 0 ? {
					...base,
					options: msg.options
				} : base;
				for (const h of dungeonSetHandlers) h(payload);
			}
		}
		return {
			get playerId() {
				return _playerId;
			},
			connect(meta) {
				return new Promise((resolve, reject) => {
					ws = new WebSocket(url);
					ws.onopen = () => {
						ws.send(JSON.stringify({
							type: "join",
							roomId: "default",
							meta: meta ?? {}
						}));
					};
					ws.onmessage = (evt) => {
						let msg;
						try {
							msg = JSON.parse(evt.data);
						} catch {
							return;
						}
						if (msg.type === "welcome") {
							_playerId = msg.playerId;
							const resolved = {
								playerId: msg.playerId,
								isHost: msg.isHost
							};
							const cfg = msg.dungeonConfig;
							if (cfg !== void 0) resolved.dungeonConfig = cfg;
							resolve(resolved);
							return;
						}
						dispatch(evt.data);
					};
					ws.onerror = (e) => reject(e);
					ws.onclose = () => {};
				});
			},
			send(action, entityState) {
				if (!ws || !_playerId) return;
				ws.send(JSON.stringify({
					type: "action",
					action,
					entityState
				}));
			},
			onStateUpdate(handler) {
				updateHandlers.push(handler);
				for (const u of bufferedUpdates) handler(u);
				bufferedUpdates.length = 0;
			},
			initDungeon(payload) {
				if (!ws || !_playerId) return;
				ws.send(JSON.stringify({
					type: "dungeon_init",
					...payload
				}));
			},
			disconnect() {
				ws?.close();
				ws = null;
			},
			sendChat(text) {
				if (!ws || !_playerId) return;
				ws.send(JSON.stringify({
					type: "chat",
					text
				}));
			},
			sendMonsterState(monsters) {
				if (!ws || !_playerId) return;
				ws.send(JSON.stringify({
					type: "monster_state",
					monsters
				}));
			},
			onChat(handler) {
				chatHandlers.push(handler);
			},
			sendMissionComplete(missionId, name) {
				if (!ws || !_playerId) return;
				ws.send(JSON.stringify({
					type: "mission_complete",
					missionId,
					name
				}));
			},
			onMissionComplete(handler) {
				missionCompleteHandlers.push(handler);
			},
			sendDungeonSet(payload) {
				if (!ws || !_playerId) return;
				ws.send(JSON.stringify({
					type: "dungeon_set",
					...payload
				}));
			},
			onDungeonSet(handler) {
				dungeonSetHandlers.push(handler);
			}
		};
	}
	//#endregion
	//#region src/lib/ui/inventoryDialog.ts
	var DEFAULT_EQUIP_SLOTS = [
		{
			key: "head",
			label: "Head",
			top: "12%",
			left: "50%"
		},
		{
			key: "neck",
			label: "Neck",
			top: "22%",
			left: "22%"
		},
		{
			key: "ring",
			label: "Ring",
			top: "22%",
			left: "78%"
		},
		{
			key: "chest",
			label: "Chest",
			top: "40%",
			left: "50%"
		},
		{
			key: "hand",
			label: "Hand",
			top: "55%",
			left: "18%"
		},
		{
			key: "offhand",
			label: "Offhand",
			top: "55%",
			left: "82%"
		},
		{
			key: "weapon",
			label: "Weapon",
			top: "72%",
			left: "22%"
		},
		{
			key: "shield",
			label: "Shield",
			top: "72%",
			left: "78%"
		},
		{
			key: "legs",
			label: "Legs",
			top: "72%",
			left: "50%"
		},
		{
			key: "boots",
			label: "Boots",
			top: "88%",
			left: "50%"
		}
	];
	/**
	* Build and open an RPG-style inventory dialog.
	*
	* Default behaviour (`customLayout: false`) renders a two-column layout:
	* left column has a character profile + item grid; right column has an equipment
	* paper-doll, optional indicator strip, and action buttons. Full drag-and-drop
	* is supported between inventory slots and equip slots.
	*
	* Pass `customLayout: true` to receive a bare `<dialog>` element and populate it
	* yourself via `handle.getElement()`.
	*
	* @param opts  Configuration options — all fields are optional.
	* @returns     An `InventoryHandle` for programmatic updates and close control.
	*
	* @example
	* const handle = showInventory({
	*   inventory: player.inventory,
	*   equippedItems: player.equipped,
	*   stats: [{ label: 'HP', value: player.hp, max: player.maxHp }],
	*   onClose: () => resumeGame(),
	*   onUseItem: (slot) => useItem(slot.item),
	* });
	*/
	function showInventory(opts = {}) {
		const o = {
			customLayout: false,
			inventory: [],
			equippedItems: {},
			characterName: "PLAYER",
			portrait: null,
			stats: [],
			gridCols: 2,
			gridRows: 7,
			equipSlots: null,
			indicators: [],
			actions: [],
			resolveIcon: null,
			dragIcon: null,
			keybindings: {},
			className: "",
			background: void 0,
			onClose: null,
			onSelectSlot: null,
			onUseItem: null,
			onDropItem: null,
			onEquip: null,
			onUnequip: null,
			onDragStart: null,
			onDragEnter: null,
			onDrop: null,
			...opts
		};
		const equipSlots = o.equipSlots ?? DEFAULT_EQUIP_SLOTS;
		const dialog = document.createElement("dialog");
		dialog.className = "inv-dialog" + (o.className ? " " + o.className : "");
		let currentInventory = o.inventory.slice();
		let currentEquipped = { ...o.equippedItems };
		let rafId = null;
		function stopBgLoop() {
			if (rafId !== null) {
				cancelAnimationFrame(rafId);
				rafId = null;
			}
		}
		const mergedBindings = {
			close: ["Escape"],
			navUp: ["ArrowUp"],
			navDown: ["ArrowDown"],
			navLeft: ["ArrowLeft"],
			navRight: ["ArrowRight"],
			useSelected: ["Enter"],
			dropSelected: ["Delete", "Backspace"]
		};
		for (const [action, keys] of Object.entries(o.keybindings)) mergedBindings[action] = keys;
		const keyToAction = /* @__PURE__ */ new Map();
		for (const [action, keys] of Object.entries(mergedBindings)) for (const key of keys) keyToAction.set(key, action);
		let selectedSlotIndex = -1;
		let renderGrid = null;
		function handleDialogKey(e) {
			const action = keyToAction.get(e.code);
			if (!action) return;
			e.preventDefault();
			switch (action) {
				case "close":
					closeDialog();
					break;
				case "navRight":
					selectedSlotIndex = Math.min(selectedSlotIndex + 1, o.gridCols * o.gridRows - 1);
					renderGrid?.(currentInventory);
					break;
				case "navLeft":
					selectedSlotIndex = Math.max(selectedSlotIndex - 1, 0);
					renderGrid?.(currentInventory);
					break;
				case "navDown":
					selectedSlotIndex = Math.min(selectedSlotIndex + o.gridCols, o.gridCols * o.gridRows - 1);
					renderGrid?.(currentInventory);
					break;
				case "navUp":
					selectedSlotIndex = Math.max(selectedSlotIndex - o.gridCols, 0);
					renderGrid?.(currentInventory);
					break;
				case "useSelected": {
					const slot = currentInventory[selectedSlotIndex];
					if (slot?.item) o.onUseItem?.(slot);
					break;
				}
				case "dropSelected": {
					const slot = currentInventory[selectedSlotIndex];
					if (slot?.item) o.onDropItem?.(slot);
					break;
				}
			}
		}
		function closeDialog() {
			stopBgLoop();
			document.removeEventListener("keydown", handleDialogKey);
			dialog.close();
			o.onClose?.();
			dialog.addEventListener("animationend", () => dialog.remove(), { once: true });
			setTimeout(() => {
				if (dialog.parentNode) dialog.remove();
			}, 300);
		}
		const handle = {
			close: closeDialog,
			isOpen: () => dialog.open,
			getElement: () => dialog,
			on(event, cb) {
				dialog.addEventListener("inv:" + event, cb);
			},
			off(event, cb) {
				dialog.removeEventListener("inv:" + event, cb);
			}
		};
		if (!o.customLayout) {
			const inner = document.createElement("div");
			inner.className = "inv-inner";
			const bgCanvas = document.createElement("canvas");
			bgCanvas.className = "inv-bg-canvas";
			const layout = document.createElement("div");
			layout.className = "inv-layout";
			const colLeft = document.createElement("div");
			colLeft.className = "inv-col-left";
			const colRight = document.createElement("div");
			colRight.className = "inv-col-right";
			const profile = document.createElement("div");
			profile.className = "inv-profile";
			const portraitEl = document.createElement("div");
			portraitEl.className = "inv-portrait";
			if (o.portrait) {
				const img = document.createElement("img");
				img.src = o.portrait;
				portraitEl.appendChild(img);
			} else portraitEl.textContent = "?";
			const charInfo = document.createElement("div");
			charInfo.className = "inv-char-info";
			const nameEl = document.createElement("div");
			nameEl.className = "inv-char-name";
			nameEl.textContent = o.characterName;
			charInfo.appendChild(nameEl);
			const statBarEls = {};
			const allStats = o.stats.length ? o.stats : [{
				label: "HP",
				value: 10,
				max: 10
			}];
			for (const stat of allStats) {
				const row = document.createElement("div");
				row.className = "inv-stat-bar";
				const lbl = document.createElement("div");
				lbl.className = "inv-stat-label";
				lbl.textContent = stat.label;
				const track = document.createElement("div");
				track.className = "inv-stat-track";
				const fill = document.createElement("div");
				fill.className = "inv-stat-fill";
				fill.style.width = stat.max > 0 ? stat.value / stat.max * 100 + "%" : "0%";
				if (stat.color) fill.style.background = stat.color;
				track.appendChild(fill);
				row.appendChild(lbl);
				row.appendChild(track);
				charInfo.appendChild(row);
				statBarEls[stat.label] = {
					fill,
					stat: { ...stat }
				};
			}
			profile.appendChild(portraitEl);
			profile.appendChild(charInfo);
			function applyRot(ctx, size, rot, drawFn) {
				if (!rot) {
					drawFn();
					return;
				}
				ctx.save();
				ctx.translate(size / 2, size / 2);
				ctx.rotate(rot * Math.PI / 2);
				ctx.translate(-size / 2, -size / 2);
				drawFn();
				ctx.restore();
			}
			function renderItemIcon(item) {
				if (!item) return null;
				const descriptor = o.resolveIcon ? o.resolveIcon(item) : null;
				if (!descriptor) {
					const badge = document.createElement("div");
					badge.style.cssText = "width:80%;height:80%;display:flex;align-items:center;justify-content:center;font-size:14px;color:var(--inv-text-dim)";
					badge.textContent = (item.name || item.type || "?").charAt(0).toUpperCase();
					return badge;
				}
				const cvs = document.createElement("canvas");
				cvs.className = "inv-slot-icon";
				cvs.width = 32;
				cvs.height = 32;
				const ctx = cvs.getContext("2d");
				if (typeof descriptor === "string") {
					const img = new Image();
					img.onload = () => applyRot(ctx, 32, 0, () => ctx.drawImage(img, 0, 0, 32, 32));
					img.src = descriptor;
				} else if ("url" in descriptor) {
					const img = new Image();
					img.onload = () => applyRot(ctx, 32, descriptor.rot ?? 0, () => ctx.drawImage(img, 0, 0, 32, 32));
					img.src = descriptor.url;
				} else if ("atlasCanvas" in descriptor) applyRot(ctx, 32, descriptor.rot ?? 0, () => {
					ctx.drawImage(descriptor.atlasCanvas, descriptor.sx, descriptor.sy, descriptor.sw, descriptor.sh, 0, 0, 32, 32);
				});
				return cvs;
			}
			const grid = document.createElement("div");
			grid.className = "inv-grid";
			grid.style.gridTemplateColumns = `repeat(${o.gridCols}, var(--inv-slot-size))`;
			const slotEls = [];
			renderGrid = function(inventory) {
				grid.innerHTML = "";
				slotEls.length = 0;
				const totalSlots = o.gridCols * o.gridRows;
				for (let i = 0; i < totalSlots; i++) {
					const slot = inventory[i] ?? {
						index: i,
						item: null,
						quantity: 0
					};
					const cell = document.createElement("div");
					cell.className = "inv-slot" + (i === selectedSlotIndex ? " selected" : "");
					cell.dataset.index = String(i);
					if (slot.item) {
						cell.draggable = true;
						const icon = renderItemIcon(slot.item);
						if (icon) cell.appendChild(icon);
						if (slot.quantity > 1) {
							const qty = document.createElement("div");
							qty.className = "inv-slot-qty";
							qty.textContent = String(slot.quantity);
							cell.appendChild(qty);
						}
						cell.addEventListener("dragstart", (e) => {
							e.dataTransfer.setData("text/plain", JSON.stringify({
								fromSlot: i,
								kind: "inventory"
							}));
							if (o.dragIcon && slot.item) {
								const ghost = o.dragIcon(slot.item, cell);
								if (ghost) {
									const el = typeof ghost === "string" ? Object.assign(new Image(), { src: ghost }) : ghost;
									e.dataTransfer.setDragImage(el, 24, 24);
								}
							}
							if (slot.item) o.onDragStart?.(slot.item, slot, e);
						});
					}
					cell.addEventListener("click", () => {
						selectedSlotIndex = i;
						renderGrid(currentInventory);
						if (slot.item) o.onSelectSlot?.(slot);
					});
					cell.addEventListener("dblclick", () => {
						if (slot.item) o.onUseItem?.(slot);
					});
					cell.addEventListener("dragover", (e) => {
						e.preventDefault();
						cell.classList.add("drag-over");
						o.onDragEnter?.(null, slot, e);
					});
					cell.addEventListener("dragleave", () => cell.classList.remove("drag-over"));
					cell.addEventListener("drop", (e) => {
						e.preventDefault();
						cell.classList.remove("drag-over");
						const data = JSON.parse(e.dataTransfer.getData("text/plain") || "{}");
						const fromSlot = currentInventory[data.fromSlot] ?? null;
						if ((o.onDrop && fromSlot?.item ? o.onDrop(fromSlot.item, fromSlot, slot, e) : true) === false) return;
						const fromIdx = data.fromSlot;
						if (fromIdx !== void 0 && fromIdx !== i) {
							currentInventory[fromIdx] ??= {
								index: fromIdx,
								item: null,
								quantity: 0
							};
							currentInventory[i] ??= {
								index: i,
								item: null,
								quantity: 0
							};
							const fromEntry = currentInventory[fromIdx];
							const toEntry = currentInventory[i];
							const tmpItem = fromEntry.item;
							const tmpQty = fromEntry.quantity;
							fromEntry.item = toEntry.item;
							fromEntry.quantity = toEntry.quantity ?? 0;
							toEntry.item = tmpItem;
							toEntry.quantity = tmpQty;
							renderGrid(currentInventory);
						}
					});
					slotEls.push(cell);
					grid.appendChild(cell);
				}
			};
			const equipPanel = document.createElement("div");
			equipPanel.className = "inv-equipment";
			equipPanel.innerHTML = `
      <svg class="inv-silhouette" viewBox="0 0 100 200" fill="none"
           stroke="currentColor" stroke-width="2" xmlns="http://www.w3.org/2000/svg">
        <ellipse cx="50" cy="18" rx="14" ry="16"/>
        <rect x="44" y="32" width="12" height="8" rx="2"/>
        <path d="M28 40 Q24 60 26 90 L36 90 L36 130 L64 130 L64 90 L74 90 Q76 60 72 40 Z"/>
        <path d="M28 42 Q14 55 16 80 L26 78 Q24 58 36 48"/>
        <path d="M72 42 Q86 55 84 80 L74 78 Q76 58 64 48"/>
        <path d="M36 130 L32 170 L42 170 L46 130"/>
        <path d="M64 130 L68 170 L58 170 L54 130"/>
      </svg>
    `;
			const equipSlotEls = {};
			for (const def of equipSlots) {
				const cell = document.createElement("div");
				cell.className = "inv-equip-slot";
				cell.title = def.label;
				cell.style.top = def.top;
				cell.style.left = def.left;
				const initial = o.equippedItems[def.key];
				if (initial) {
					const icon = renderItemIcon(initial);
					if (icon) cell.appendChild(icon);
				}
				cell.addEventListener("click", () => {
					const equipped = currentEquipped[def.key];
					if (!equipped) return;
					const totalSlots = o.gridCols * o.gridRows;
					let emptyIdx = -1;
					for (let i = 0; i < totalSlots; i++) if (!currentInventory[i]?.item) {
						emptyIdx = i;
						break;
					}
					if (emptyIdx === -1) return;
					o.onUnequip?.(def.key, equipped);
					currentInventory[emptyIdx] ??= {
						index: emptyIdx,
						item: null,
						quantity: 0
					};
					const emptySlot = currentInventory[emptyIdx];
					emptySlot.item = equipped;
					emptySlot.quantity = 1;
					currentEquipped[def.key] = null;
					cell.innerHTML = "";
					renderGrid(currentInventory);
				});
				cell.addEventListener("dragover", (e) => {
					e.preventDefault();
					cell.classList.add("drag-over");
				});
				cell.addEventListener("dragleave", () => cell.classList.remove("drag-over"));
				cell.addEventListener("drop", (e) => {
					e.preventDefault();
					cell.classList.remove("drag-over");
					const data = JSON.parse(e.dataTransfer.getData("text/plain") || "{}");
					if (data.kind === "inventory" && data.fromSlot !== void 0) {
						const slot = currentInventory[data.fromSlot];
						if (!slot?.item) return;
						if ((o.onDrop ? o.onDrop(slot.item, slot, { equipKey: def.key }, e) : true) === false) return;
						o.onEquip?.(def.key, slot);
						const equippedItem = slot.item;
						currentEquipped[def.key] = equippedItem;
						slot.item = null;
						slot.quantity = 0;
						cell.innerHTML = "";
						const icon = renderItemIcon(equippedItem);
						if (icon) cell.appendChild(icon);
						renderGrid(currentInventory);
					}
				});
				equipSlotEls[def.key] = cell;
				equipPanel.appendChild(cell);
			}
			const indicatorsEl = document.createElement("div");
			indicatorsEl.className = "inv-indicators";
			const indicatorEls = {};
			for (const ind of o.indicators) {
				const wrap = document.createElement("div");
				wrap.className = "inv-indicator";
				if (ind.icon) {
					const iconEl = document.createElement("span");
					iconEl.className = "inv-indicator-icon";
					iconEl.textContent = ind.icon;
					wrap.appendChild(iconEl);
				}
				const lbl = document.createElement("span");
				lbl.textContent = ind.label + ":";
				const val = document.createElement("span");
				val.className = "inv-indicator-val";
				val.textContent = String(ind.value ?? "—");
				wrap.appendChild(lbl);
				wrap.appendChild(val);
				ind.render?.(wrap, ind.value);
				indicatorEls[ind.key] = val;
				indicatorsEl.appendChild(wrap);
			}
			const actionsEl = document.createElement("div");
			actionsEl.className = "inv-actions";
			const trashBtn = document.createElement("button");
			trashBtn.className = "inv-action-btn";
			trashBtn.title = "Drag item here to drop it";
			trashBtn.textContent = "🗑";
			trashBtn.addEventListener("dragover", (e) => {
				e.preventDefault();
				trashBtn.classList.add("drag-over");
			});
			trashBtn.addEventListener("dragleave", () => trashBtn.classList.remove("drag-over"));
			trashBtn.addEventListener("drop", (e) => {
				e.preventDefault();
				trashBtn.classList.remove("drag-over");
				const data = JSON.parse(e.dataTransfer.getData("text/plain") || "{}");
				if (data.kind === "inventory" && data.fromSlot !== void 0) {
					const slot = currentInventory[data.fromSlot];
					if (!slot?.item) return;
					o.onDropItem?.(slot);
					slot.item = null;
					slot.quantity = 0;
					renderGrid(currentInventory);
				}
			});
			const closeBtn = document.createElement("button");
			closeBtn.className = "inv-action-btn";
			closeBtn.title = "Close (Escape)";
			closeBtn.textContent = "✕";
			closeBtn.addEventListener("click", () => closeDialog());
			actionsEl.appendChild(trashBtn);
			actionsEl.appendChild(closeBtn);
			for (const action of o.actions) {
				const btn = document.createElement("button");
				btn.className = "inv-action-btn";
				btn.title = action.label;
				btn.textContent = action.icon ?? action.label.charAt(0);
				btn.addEventListener("click", () => action.onClick(handle));
				actionsEl.appendChild(btn);
			}
			const pageCurl = document.createElement("div");
			pageCurl.className = "inv-pagecurl";
			pageCurl.innerHTML = `
      <svg viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M4 4 H24 V20 L20 28 H4 Z" fill="rgba(30,30,58,0.9)" stroke="#5a5a8a" stroke-width="1.5"/>
        <path d="M20 20 L28 20 L20 28 Z" fill="#3a3a6a" stroke="#5a5a8a" stroke-width="1.5"/>
        <path d="M20 20 Q22 22 20 28 Q18 24 20 20 Z" fill="#2a2a4a"/>
        <text x="8" y="14" font-family="monospace" font-size="8" fill="#9a9acc">▶</text>
      </svg>
    `;
			actionsEl.appendChild(pageCurl);
			function startBgLoop() {
				if (!o.background?.canvas) return;
				let prev = performance.now();
				function frame(now) {
					const dt = now - prev;
					prev = now;
					bgCanvas.width = inner.offsetWidth;
					bgCanvas.height = inner.offsetHeight;
					o.background.canvas(bgCanvas.getContext("2d"), bgCanvas.width, bgCanvas.height, dt);
					rafId = requestAnimationFrame(frame);
				}
				rafId = requestAnimationFrame(frame);
			}
			function applyBackground(bg) {
				if (!bg) return;
				if (bg.image) dialog.style.background = bg.image;
				if (bg.nineSlice) dialog.style.borderImage = `url(${bg.nineSlice.url}) ${bg.nineSlice.top} stretch`;
			}
			colLeft.appendChild(profile);
			colLeft.appendChild(grid);
			colRight.appendChild(equipPanel);
			if (o.indicators.length) colRight.appendChild(indicatorsEl);
			colRight.appendChild(actionsEl);
			layout.appendChild(colLeft);
			layout.appendChild(colRight);
			inner.appendChild(bgCanvas);
			inner.appendChild(layout);
			dialog.appendChild(inner);
			applyBackground(o.background);
			renderGrid(currentInventory);
			startBgLoop();
			handle.setInventory = (slots) => {
				currentInventory = slots.slice();
				renderGrid(currentInventory);
			};
			handle.setEquipped = (equipped) => {
				currentEquipped = { ...equipped };
				for (const def of equipSlots) {
					const cell = equipSlotEls[def.key];
					if (!cell) continue;
					cell.innerHTML = "";
					const item = currentEquipped[def.key];
					if (item) {
						const icon = renderItemIcon(item);
						if (icon) cell.appendChild(icon);
					}
				}
			};
			handle.setStat = (label, value, max) => {
				const entry = statBarEls[label];
				if (!entry) return;
				if (max !== void 0) entry.stat.max = max;
				entry.stat.value = value;
				entry.fill.style.width = (entry.stat.max > 0 ? value / entry.stat.max * 100 : 0) + "%";
			};
			handle.setIndicator = (key, value) => {
				const el = indicatorEls[key];
				if (el) el.textContent = String(value ?? "—");
			};
			handle.setBackground = (bg) => {
				stopBgLoop();
				applyBackground(bg);
				if (bg?.canvas) startBgLoop();
			};
			handle.getCanvas = () => bgCanvas;
			handle.getRegion = (name) => {
				return {
					left: colLeft,
					right: colRight,
					profile,
					grid,
					equipment: equipPanel,
					indicators: indicatorsEl,
					actions: actionsEl
				}[name] ?? null;
			};
		}
		document.body.appendChild(dialog);
		dialog.showModal();
		document.addEventListener("keydown", handleDialogKey);
		return handle;
	}
	//#endregion
	//#region src/lib/dungeon/serialize.ts
	/** Encode a Uint8Array to a base64 string suitable for JSON storage. */
	function uint8ToBase64(data) {
		let binary = "";
		for (let i = 0; i < data.length; i++) binary += String.fromCharCode(data[i]);
		return btoa(binary);
	}
	/** Decode a base64 string produced by `uint8ToBase64` back to a Uint8Array. */
	function base64ToUint8(str) {
		const binary = atob(str);
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
		return out;
	}
	/** Extract the raw pixel buffer from a DataTexture as a Uint8Array. */
	function textureData(tex) {
		return tex.image.data;
	}
	/**
	* Reconstruct an R8 DataTexture from a raw byte array.
	* NearestFilter, ClampToEdge, no mipmaps, no color-space conversion, flipY=false.
	*/
	function makeDataTexture$1(data, W, H, name) {
		const tex = new three.DataTexture(data, W, H, three.RedFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Reconstruct an RGBA DataTexture from a raw byte array.
	* NearestFilter, ClampToEdge, no mipmaps, no color-space conversion, flipY=false.
	*/
	function makeDataTextureRGBA(data, W, H, name) {
		const tex = new three.DataTexture(data, W, H, three.RGBAFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	/**
	* Snapshot all mutable texture data into a JSON-safe object.
	* Call after generateContent() to capture placed content (doors, hazards, etc.).
	*
	* Pass paintMap (from game.dungeon.paintMap) to include surface-painter overlays.
	* Height offset textures are read directly from the dungeon when present.
	*/
	function serializeDungeon(dungeon, paintMap) {
		const out = {
			version: 1,
			width: dungeon.width,
			height: dungeon.height,
			seed: dungeon.seed,
			startRoomId: dungeon.startRoomId,
			endRoomId: dungeon.endRoomId,
			firstCorridorRegionId: dungeon.firstCorridorRegionId,
			solid: uint8ToBase64(textureData(dungeon.textures.solid)),
			regionId: uint8ToBase64(textureData(dungeon.textures.regionId)),
			distanceToWall: uint8ToBase64(textureData(dungeon.textures.distanceToWall)),
			hazards: uint8ToBase64(textureData(dungeon.textures.hazards)),
			colliderFlags: uint8ToBase64(textureData(dungeon.textures.colliderFlags)),
			floorSkirtType: uint8ToBase64(textureData(dungeon.textures.floorSkirtType)),
			ceilSkirtType: uint8ToBase64(textureData(dungeon.textures.ceilSkirtType))
		};
		if (dungeon.textures.floorHeightOffset?.image.data) out.floorHeightOffset = uint8ToBase64(dungeon.textures.floorHeightOffset.image.data);
		if (dungeon.textures.ceilingHeightOffset?.image.data) out.ceilingHeightOffset = uint8ToBase64(dungeon.textures.ceilingHeightOffset.image.data);
		if (dungeon.textures.skyPanelCount?.image.data) out.skyPanelCount = uint8ToBase64(dungeon.textures.skyPanelCount.image.data);
		if (dungeon.textures.ceilingPanelCount?.image.data) out.ceilingPanelCount = uint8ToBase64(dungeon.textures.ceilingPanelCount.image.data);
		if (paintMap && paintMap.size > 0) out.paintMap = Object.fromEntries(paintMap);
		if (dungeon.rooms && dungeon.rooms.size > 0) {
			const roomsObj = {};
			for (const [id, info] of dungeon.rooms) roomsObj[id] = {
				type: info.type,
				rect: info.rect,
				connections: info.connections
			};
			out.rooms = roomsObj;
		}
		return out;
	}
	/**
	* Reconstruct a BspDungeonOutputs from a snapshot.
	* The returned object is fully usable with generateContent, aStar8, computeFov, etc.
	* The `rooms` map is empty - call rehydrateDungeon() if room graph data is needed.
	*/
	function deserializeDungeon(data) {
		const { width: W, height: H } = data;
		const solidData = base64ToUint8(data.solid);
		const regionIdData = base64ToUint8(data.regionId);
		const rooms = /* @__PURE__ */ new Map();
		if (data.rooms) for (const [idStr, info] of Object.entries(data.rooms)) {
			const id = Number(idStr);
			rooms.set(id, {
				id,
				type: info.type,
				rect: info.rect,
				connections: info.connections
			});
		}
		const { firstCorridorRegionId } = data;
		const fullRegionIds = regionIdData;
		const temperature = new Uint8Array(W * H);
		for (let i = 0; i < W * H; i++) if (solidData[i] === 0) temperature[i] = 127;
		return {
			width: W,
			height: H,
			seed: data.seed,
			startRoomId: data.startRoomId,
			endRoomId: data.endRoomId,
			rooms,
			fullRegionIds,
			firstCorridorRegionId,
			textures: {
				solid: makeDataTexture$1(solidData, W, H, "bsp_dungeon_solid"),
				regionId: makeDataTexture$1(regionIdData, W, H, "bsp_dungeon_region_id"),
				distanceToWall: makeDataTexture$1(base64ToUint8(data.distanceToWall), W, H, "bsp_dungeon_distance_to_wall"),
				hazards: makeDataTexture$1(base64ToUint8(data.hazards), W, H, "bsp_dungeon_hazards"),
				temperature: makeDataTexture$1(temperature, W, H, "bsp_dungeon_temperature"),
				floorType: makeDataTexture$1(new Uint8Array(W * H), W, H, "bsp_dungeon_floor_type"),
				overlays: makeDataTextureRGBA(new Uint8Array(4 * W * H), W, H, "bsp_dungeon_overlays"),
				wallType: makeDataTexture$1(new Uint8Array(W * H), W, H, "bsp_dungeon_wall_type"),
				wallOverlays: makeDataTextureRGBA(new Uint8Array(4 * W * H), W, H, "bsp_dungeon_wall_overlays"),
				ceilingType: makeDataTexture$1(new Uint8Array(W * H), W, H, "bsp_dungeon_ceiling_type"),
				ceilingOverlays: makeDataTextureRGBA(new Uint8Array(4 * W * H), W, H, "bsp_dungeon_ceiling_overlays"),
				colliderFlags: makeDataTexture$1(base64ToUint8(data.colliderFlags), W, H, "bsp_dungeon_collider_flags"),
				floorSkirtType: makeDataTextureRGBA(data.floorSkirtType ? base64ToUint8(data.floorSkirtType) : new Uint8Array(4 * W * H), W, H, "bsp_dungeon_floor_skirt_type"),
				ceilSkirtType: makeDataTextureRGBA(data.ceilSkirtType ? base64ToUint8(data.ceilSkirtType) : new Uint8Array(4 * W * H), W, H, "bsp_dungeon_ceil_skirt_type"),
				...data.floorHeightOffset !== void 0 ? { floorHeightOffset: makeDataTexture$1(base64ToUint8(data.floorHeightOffset), W, H, "bsp_dungeon_floor_height_offset") } : {},
				...data.ceilingHeightOffset !== void 0 ? { ceilingHeightOffset: makeDataTexture$1(base64ToUint8(data.ceilingHeightOffset), W, H, "bsp_dungeon_ceiling_height_offset") } : {},
				...data.skyPanelCount !== void 0 ? { skyPanelCount: makeDataTexture$1(base64ToUint8(data.skyPanelCount), W, H, "bsp_dungeon_sky_panel_count") } : {},
				...data.ceilingPanelCount !== void 0 ? { ceilingPanelCount: makeDataTexture$1(base64ToUint8(data.ceilingPanelCount), W, H, "bsp_dungeon_ceiling_panel_count") } : {}
			}
		};
	}
	//#endregion
	//#region src/lib/dungeon/mapFile.ts
	/**
	* Strip non-JSON-serializable fields from DungeonRendererOptions before embedding in a map file.
	* Removed: `packedAtlas` (binary atlas data), `tileNameResolver` (function),
	* `onCellClick` and `onCellHover` (event callbacks). All remaining options are plain JSON.
	*/
	function stripNonSerializable(opts) {
		const { packedAtlas: _pa, tileNameResolver: _tnr, onCellClick: _occ, onCellHover: _och, ...rest } = opts;
		return rest;
	}
	/**
	* Snapshot a dungeon and all settings needed to reproduce it into a
	* plain, JSON-safe DungeonMapFile object.
	*
	* Pass `generatorOptions` with the same values used in generateBspDungeon,
	* including the resolved numeric seed so the room graph can be reconstructed.
	*/
	function exportDungeonMap(dungeon, options) {
		return {
			version: "1.0.35",
			exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
			...options.meta !== void 0 ? { meta: options.meta } : {},
			generatorOptions: options.generatorOptions,
			rendererOptions: options.rendererOptions ? stripNonSerializable(options.rendererOptions) : {},
			dungeon: serializeDungeon(dungeon, options.paintMap),
			...options.objectPlacements && options.objectPlacements.length > 0 ? { objectPlacements: options.objectPlacements } : {},
			...options.doors && options.doors.length > 0 ? { doors: options.doors } : {}
		};
	}
	/**
	* Serialize a dungeon and its settings to a JSON string.
	*/
	function dungeonMapToJson(dungeon, options) {
		return JSON.stringify(exportDungeonMap(dungeon, options));
	}
	/**
	* Reconstruct a dungeon from a DungeonMapFile.
	*
	* The returned `dungeon` is ready to pass to buildDungeon / syncEntities.
	* If the file contained surface-painter overlays they are returned in `result.paintMap`
	* as plain strings — re-apply them via `game.dungeon.paint(x, z, target)` after
	* `game.generate()`. Re-supply `packedAtlas` and `tileNameResolver` when creating
	* the renderer.
	*/
	function importDungeonMap(data) {
		return {
			dungeon: deserializeDungeon(data.dungeon),
			generatorOptions: data.generatorOptions,
			rendererOptions: data.rendererOptions,
			meta: data.meta,
			version: data.version,
			...data.dungeon.paintMap !== void 0 ? { paintMap: data.dungeon.paintMap } : {},
			...data.objectPlacements !== void 0 ? { objectPlacements: data.objectPlacements } : {},
			...data.doors !== void 0 ? { doors: data.doors } : {}
		};
	}
	/**
	* Parse a JSON string produced by dungeonMapToJson and reconstruct the dungeon.
	*/
	function dungeonMapFromJson(json) {
		return importDungeonMap(JSON.parse(json));
	}
	//#endregion
	//#region src/lib/fluid/fluid.ts
	/** Most depth bands a fluid type can use on the surface (extra bands are dropped with a warning). */
	var MAX_FLUID_BANDS = 4;
	/** One full cell's worth of fluid. Everything else scales off this. */
	var MAX_MASS = 1;
	/** Below this, a cell counts as dry and its type resets to 0. */
	var MIN_MASS = 1e-4;
	/** Transfers smaller than this are dropped rather than applied, so near-equal cells stop nudging forever. */
	var MIN_FLOW = .01;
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
	var MAX_SPEED = .25;
	/** Fast pass's own transfer cap — a full cell can move in one fast tick. */
	var FAST_TRANSFER = 1;
	/**
	* How much mass-equivalent elevation counts as a "step" for
	* `floorElevation`, i.e. how much fluid a one-step-deep cell holds before
	* its surface reaches the same height as a neighboring cell one step up.
	* `fluidFieldFromDungeon` scales `floorHeightOffset` steps by this.
	*/
	var DEFAULT_STEP_HEIGHT = 1;
	/**
	* Minimum surfaceHeight imbalance between two neighbors before the fast
	* pass (rather than the damped pass) handles the flow between them.
	*/
	var STEEP_DROP_THRESHOLD = 1;
	var FAST_TICK_DT = 1 / 15;
	var LEVEL_TICK_DT = 1 / 300;
	/** How much mass a cell needs before a renderer should draw it as fluid at all. */
	var FLUID_VISIBLE_THRESHOLD = .01;
	/** Default number of drawn water levels per floor step (Dwarf Fortress's 1-7). */
	var DEFAULT_FLUID_LEVELS_PER_STEP = 7;
	/**
	* A cell's drawn water level: whole levels, `levelsPerStep` per floor step
	* (one unit of mass). 0 when the cell is dry (at or below
	* `FLUID_VISIBLE_THRESHOLD`), otherwise `max(1, round(mass * levelsPerStep))`,
	* so any visible fluid is at least level 1. A cell holding one full step
	* (`MAX_MASS`) is level `levelsPerStep`; deeper water (pits) counts on past it.
	* The voxel surface (`createVoxelFluidSurface`) draws with this same rounding,
	* so gameplay that goes by it matches what is on screen.
	*/
	function fluidLevel(mass, levelsPerStep = 7) {
		if (!(mass > .01)) return 0;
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
	var EVAPORATE_THRESHOLD = .15;
	/** How fast sub-threshold mass drains away, in mass/sec. */
	var EVAPORATE_RATE = .03;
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
	function fastPassTarget(totalMass, drop) {
		if (totalMass <= drop) return totalMass;
		return (totalMass + drop) / 2;
	}
	function createFluidField(width, height, opts = {}) {
		const size = width * height;
		const isSolid = opts.isSolid ?? new Uint8Array(size);
		const staticType = new Uint8Array(16);
		for (const id of opts.staticTypes ?? []) if (Number.isInteger(id) && id >= 1 && id <= 15) staticType[id] = 1;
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
			staticType
		};
	}
	/** Row-major indices of every non-solid cell — see `FluidField.openCells`. */
	function computeOpenCells(isSolid) {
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
	function fluidFieldFromDungeon(outputs, opts = {}) {
		const { width, height } = outputs;
		const size = width * height;
		const solidData = outputs.textures.solid.image.data;
		const flagsData = outputs.textures.colliderFlags.image.data;
		const offsetData = outputs.textures.floorHeightOffset?.image.data;
		const isSolid = new Uint8Array(size);
		const floorElevation = new Float32Array(size);
		for (let i = 0; i < size; i++) {
			let blocked = solidData[i] !== 0 || isBlockedCell(flagsData[i]);
			let elevation = 0;
			if (offsetData) {
				const raw = offsetData[i];
				if (raw === 0) blocked = true;
				else elevation = (raw - 128) * 1;
			}
			isSolid[i] = blocked ? 1 : 0;
			floorElevation[i] = elevation;
		}
		return createFluidField(width, height, {
			...opts,
			isSolid,
			floorElevation
		});
	}
	/** Grid-relative (dx, dz) offsets for the 4-neighborhood, in a fixed priority order. */
	var NEIGHBOR_DX$1 = [
		0,
		0,
		-1,
		1
	];
	var NEIGHBOR_DZ$1 = [
		-1,
		1,
		0,
		0
	];
	function stepFast(f) {
		const { width, height, cellType, mass, floorElevation, isSolid, openCells, scratch, staticType } = f;
		scratch.set(mass);
		let changed = false;
		for (let k = 0; k < openCells.length; k++) {
			const i = openCells[k];
			const startMass = mass[i];
			if (startMass <= MIN_MASS) continue;
			const x = i % width;
			const z = (i - x) / width;
			const myType = cellType[i];
			if (staticType[myType]) continue;
			let remaining = startMass;
			for (let n = 0; n < 4; n++) {
				if (remaining <= MIN_MASS) break;
				const nx = x + NEIGHBOR_DX$1[n];
				const nz = z + NEIGHBOR_DZ$1[n];
				if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
				const j = nz * width + nx;
				if (isSolid[j]) continue;
				const jMass = mass[j];
				if (!(cellType[j] === myType || jMass <= MIN_MASS)) continue;
				const drop = floorElevation[i] - floorElevation[j];
				if (drop < STEEP_DROP_THRESHOLD) continue;
				const target = fastPassTarget(remaining + jMass, drop);
				const flow = Math.min(Math.max(0, target - jMass), remaining, FAST_TRANSFER);
				if (flow > MIN_FLOW) {
					scratch[i] -= flow;
					scratch[j] += flow;
					if (jMass <= MIN_MASS) cellType[j] = myType;
					remaining -= flow;
					changed = true;
				}
			}
		}
		finalize(f, scratch);
		return changed;
	}
	function stepLevel(f) {
		const { width, height, cellType, mass, floorElevation, isSolid, openCells, scratch, staticType } = f;
		scratch.set(mass);
		let changed = false;
		for (let k = 0; k < openCells.length; k++) {
			const i = openCells[k];
			const startMass = mass[i];
			if (startMass <= MIN_MASS) continue;
			const x = i % width;
			const z = (i - x) / width;
			const myType = cellType[i];
			if (staticType[myType]) continue;
			let remaining = startMass;
			for (let n = 0; n < 4; n++) {
				if (remaining <= MIN_MASS) break;
				const nx = x + NEIGHBOR_DX$1[n];
				const nz = z + NEIGHBOR_DZ$1[n];
				if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
				const j = nz * width + nx;
				if (isSolid[j]) continue;
				const jMass = mass[j];
				if (!(cellType[j] === myType || jMass <= MIN_MASS)) continue;
				if (floorElevation[i] - floorElevation[j] >= STEEP_DROP_THRESHOLD) continue;
				const delta = floorElevation[i] + remaining - (floorElevation[j] + jMass);
				const flow = Math.min(Math.max(0, delta / 4), remaining, MAX_SPEED);
				if (flow > MIN_FLOW) {
					scratch[i] -= flow;
					scratch[j] += flow;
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
	function finalize(f, newMass) {
		const { openCells, cellType, mass } = f;
		for (let k = 0; k < openCells.length; k++) {
			const i = openCells[k];
			const v = newMass[i];
			if (v < MIN_MASS) {
				mass[i] = 0;
				cellType[i] = 0;
			} else mass[i] = v;
		}
	}
	/**
	* Drains mass from thin, unpooled cells at a slow real-time rate — run once
	* per `stepFluid` call using the real `dt`, like the source's `reactFluid`,
	* not inside the fixed-tick fast/damped loops (evaporation doesn't need
	* their precision, and doing it there would scale the rate with tick
	* frequency instead of wall-clock time).
	*/
	function evaporate(f, dt) {
		const { mass, cellType, openCells } = f;
		let changed = false;
		for (let k = 0; k < openCells.length; k++) {
			const i = openCells[k];
			const m = mass[i];
			if (m <= 0 || m >= EVAPORATE_THRESHOLD) continue;
			const next = m - EVAPORATE_RATE * dt;
			if (next < MIN_MASS) {
				mass[i] = 0;
				cellType[i] = 0;
			} else mass[i] = next;
			changed = true;
		}
		return changed;
	}
	function stepFluid(field, dt) {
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
	function fluidCellAt(f, x, z) {
		const xi = Math.floor(x);
		const zi = Math.floor(z);
		if (xi < 0 || xi >= f.width || zi < 0 || zi >= f.height) return 0;
		const i = zi * f.width + xi;
		return f.mass[i] > MIN_MASS ? f.cellType[i] : 0;
	}
	function fluidDepthAt(f, x, z) {
		const xi = Math.floor(x);
		const zi = Math.floor(z);
		if (xi < 0 || xi >= f.width || zi < 0 || zi >= f.height) return 0;
		return f.mass[zi * f.width + xi];
	}
	/**
	* Fills non-solid cells within radius r to `amount` mass of `cellType`,
	* overwriting whatever fluid (if any) was already there.
	*/
	function placeFluidCircle(f, cx, cz, r, cellType, amount = 1) {
		const x0 = Math.max(0, Math.floor(cx - r));
		const x1 = Math.min(f.width - 1, Math.ceil(cx + r));
		const z0 = Math.max(0, Math.floor(cz - r));
		const z1 = Math.min(f.height - 1, Math.ceil(cz + r));
		const r2 = r * r;
		let changed = false;
		for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
			const dx = x + .5 - cx;
			const dz = z + .5 - cz;
			if (dx * dx + dz * dz > r2) continue;
			const i = z * f.width + x;
			if (f.isSolid[i]) continue;
			f.cellType[i] = cellType;
			f.mass[i] = amount;
			changed = true;
		}
		if (changed) f.version++;
	}
	//#endregion
	//#region src/lib/rendering/fluidMask.ts
	function makeDataTexture(data, W, H, name) {
		const tex = new three.DataTexture(data, W, H, three.RedFormat, three.UnsignedByteType);
		tex.name = name;
		tex.needsUpdate = true;
		tex.magFilter = three.NearestFilter;
		tex.minFilter = three.NearestFilter;
		tex.generateMipmaps = false;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.colorSpace = three.NoColorSpace;
		tex.flipY = false;
		return tex;
	}
	function createFluidMask(field) {
		const { width, height } = field;
		const size = width * height;
		const mask = {
			field,
			depthData: new Uint8Array(size),
			depthTexture: makeDataTexture(new Uint8Array(size), width, height, "fluid_depth"),
			typeData: new Uint8Array(size),
			typeTexture: makeDataTexture(new Uint8Array(size), width, height, "fluid_type"),
			syncedVersion: -1
		};
		syncFluidMask(mask);
		return mask;
	}
	/** Re-syncs the mask's textures from `mask.field`. No-op if the field hasn't changed. */
	function updateFluidMask(mask) {
		if (mask.field.version === mask.syncedVersion) return;
		syncFluidMask(mask);
	}
	function syncFluidMask(mask) {
		const { field, depthData, typeData } = mask;
		const size = field.width * field.height;
		for (let i = 0; i < size; i++) {
			const mass = field.mass[i];
			depthData[i] = Math.max(0, Math.min(255, Math.round(mass / 1 * 255)));
			typeData[i] = mass > .01 ? field.cellType[i] : 0;
		}
		mask.depthTexture.needsUpdate = true;
		mask.typeTexture.needsUpdate = true;
		mask.syncedVersion = field.version;
	}
	var MAX_PALETTE_SIZE = 16;
	var SURFACE_VERT = `
attribute float aDepth;
attribute float aType;
// 0 = top quad, 1 = north/south wall (runs along X), 2 = west/east wall (runs along Z).
attribute float aWall;

varying float vDepth;
varying float vType;
varying float vWall;
varying float vFogDist;
varying vec3 vWorldPos;
varying vec3 vViewPos;

void main() {
  vDepth = aDepth;
  vType = aType;
  vWall = aWall;
  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vec4 eyePos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = eyePos.xyz;
  vFogDist = length(eyePos.xyz);
  gl_Position = projectionMatrix * eyePos;
}
`;
	var SURFACE_FRAG = `
#include <common>
#include <lights_pars_begin>

uniform vec3 uPalette[${MAX_PALETTE_SIZE}];
uniform vec3 uGlowColor[${MAX_PALETTE_SIZE}];
// Per type: x = opacity, y = refraction (ripple strength), z = glow
// intensity, w = band count (0 = plain colour + ripple).
uniform vec4 uTypeParams[${MAX_PALETTE_SIZE}];
// Per type, bands 0..3 at [type * 4 + band]: atlas UV rect (x, y, w, h) in GL
// convention. w = 0 means "no frame": that band draws the plain colour.
uniform vec4 uBandRect[${MAX_PALETTE_SIZE * 4}];
// Per type: world-unit minimum depth of bands 0..3 (band 0 is always 0).
uniform vec4 uBandMin[${MAX_PALETTE_SIZE}];
uniform sampler2D uAtlas;
uniform vec2 uAtlasTexel;
uniform float uTileSize;
uniform float uSurfaceLight;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
// vDepth is real world-space water depth (see fluidMask.ts's sync()), not a
// 0-1 fraction — these two convert it into a visibility cutoff and an alpha
// saturation distance in those same world units.
uniform float uMinVisibleDepth;
uniform float uOpacityDepth;

varying float vDepth;
varying float vType;
varying float vWall;
varying float vFogDist;
varying vec3 vWorldPos;
varying vec3 vViewPos;

void main() {
  if (vDepth < uMinVisibleDepth) discard;
  int type = int(vType + 0.5);
  vec4 params = uTypeParams[type];
  vec3 color = uPalette[type];
  float alpha = clamp(vDepth / uOpacityDepth, 0.0, 1.0) * params.x;

  int n = int(params.w + 0.5);
  if (n > 0) {
    // vDepth is the same on every vertex of a cell's quads, so this picks one
    // band per cell: a hard switch on cell edges, never inside a cell.
    vec4 mins = uBandMin[type];
    int b = 0;
    if (n > 1 && vDepth >= mins.y) b = 1;
    if (n > 2 && vDepth >= mins.z) b = 2;
    if (n > 3 && vDepth >= mins.w) b = 3;
    vec4 rect = uBandRect[type * 4 + b];
    if (rect.z > 0.0) {
      // World-space tiling, one frame per cell, aligned to the cell grid.
      vec2 wuv = vWall < 0.5 ? vWorldPos.xz : (vWall < 1.5 ? vWorldPos.xy : vWorldPos.zy);
      vec2 f = fract(wuv / uTileSize);
      // Half-texel inset so neighbouring atlas frames never bleed in.
      vec2 auv = clamp(
        rect.xy + f * rect.zw,
        rect.xy + uAtlasTexel * 0.5,
        rect.xy + rect.zw - uAtlasTexel * 0.5
      );
      vec4 texel = texture2D(uAtlas, auv);
      color *= texel.rgb;
      alpha *= texel.a;
    }
  } else {
    // Cheap stand-in for "looking through wavy water": no scene capture/
    // render-to-texture pass exists in this renderer, so this fakes the look
    // with a fixed spatial brightness ripple (position-driven, not animated)
    // rather than truly distorting whatever's behind the surface. Only for
    // types without bands.
    float ripple = sin(vWorldPos.x * 2.1 + vWorldPos.z * 1.7)
                 + sin(vWorldPos.x * 0.9 - vWorldPos.z * 2.3);
    color *= 1.0 + ripple * 0.075 * params.y;
  }
  color += uGlowColor[type] * params.z;

  // Shaded lighting, same as a shaded floor: fixed surface light, then
  // ambient + point lights (requires lights: true; copied from
  // basicLighting.ts step 6).
  color *= uSurfaceLight;
  {
    vec3 lightAccum = ambientLightColor;
    #if NUM_POINT_LIGHTS > 0
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        vec3  lVec  = pointLights[i].position - vViewPos;
        float atten = getDistanceAttenuation(
          length(lVec), pointLights[i].distance, pointLights[i].decay);
        lightAccum += pointLights[i].color * atten;
      }
    #endif
    color *= lightAccum;
  }

  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(color, uFogColor, fogFactor), alpha);
}
`;
	/**
	* Sorts, cleans and converts a fluid type's bands for upload: sorted by
	* `minDepth`, first forced to 0, repeated `minDepth`s dropped, cut to
	* `MAX_FLUID_BANDS` (warning via `onTooMany`), `minDepth` converted from
	* floor steps to world units.
	*
	* @internal Exposed for tests only; not part of the public API.
	*/
	function normaliseFluidBands(bands, worldUnitsPerStep, onTooMany) {
		const sorted = bands.filter((b) => b && typeof b.tile === "string").map((b) => ({
			tile: b.tile,
			minDepth: Number.isFinite(b.minDepth) ? b.minDepth : 0
		})).sort((a, b) => a.minDepth - b.minDepth);
		if (sorted.length > 0) sorted[0].minDepth = 0;
		const out = [];
		for (const b of sorted) {
			if (out.length > 0 && b.minDepth === out[out.length - 1].minDepth) continue;
			out.push(b);
		}
		if (out.length > 4) {
			onTooMany?.(out.length);
			out.length = 4;
		}
		return out.map((b) => ({
			tile: b.tile,
			minDepth: b.minDepth * worldUnitsPerStep
		}));
	}
	/** Grid-relative (dx, dz) offsets for the 4-neighborhood, matching fluid.ts's own order. */
	var NEIGHBOR_DX = [
		0,
		0,
		-1,
		1
	];
	var NEIGHBOR_DZ = [
		-1,
		1,
		0,
		0
	];
	/**
	* Adds a fluid-surface mesh to `renderer.scene`: one flat top quad per
	* non-solid cell, world-positioned to exactly cover that cell's footprint
	* (`[x*tileSize, (x+1)*tileSize] x [z*tileSize, (z+1)*tileSize]`, matching
	* the dungeon's own `(cx+0.5)*tileSize` cell-center convention), plus a
	* vertical wall quad on every edge, rendered only where the surface actually
	* drops off across it (see the file header).
	*/
	function createFluidSurface(renderer, field, options) {
		const { width, height } = field;
		const { tileSize, fluidDefs } = options;
		const worldUnitsPerStep = options.worldUnitsPerStep ?? tileSize * .5;
		const MIN_WALL_HEIGHT = worldUnitsPerStep * .08;
		const cellIndices = [];
		for (let i = 0; i < width * height; i++) if (!field.isSolid[i]) cellIndices.push(i);
		const quadCount = cellIndices.length;
		const cellNeighbors = new Array(quadCount);
		const neighborAt = (x, z) => {
			if (x < 0 || x >= width || z < 0 || z >= height) return -1;
			const j = z * width + x;
			return field.isSolid[j] === 1 ? -1 : j;
		};
		for (let q = 0; q < quadCount; q++) {
			const i = cellIndices[q];
			const x = i % width;
			const z = (i - x) / width;
			const n4 = [];
			for (let n = 0; n < 4; n++) n4.push(neighborAt(x + NEIGHBOR_DX[n], z + NEIGHBOR_DZ[n]));
			cellNeighbors[q] = {
				cellIndex: i,
				n: n4[0],
				s: n4[1],
				w: n4[2],
				e: n4[3],
				nw: neighborAt(x - 1, z - 1),
				ne: neighborAt(x + 1, z - 1),
				sw: neighborAt(x - 1, z + 1),
				se: neighborAt(x + 1, z + 1)
			};
		}
		const totalQuads = quadCount + quadCount * 4;
		const positions = new Float32Array(totalQuads * 4 * 3);
		const depths = new Float32Array(totalQuads * 4);
		const types = new Float32Array(totalQuads * 4);
		const walls = new Float32Array(totalQuads * 4);
		const indices = new Uint32Array(totalQuads * 6);
		function writeQuadIndices(q) {
			const vBase = q * 4;
			const iBase = q * 6;
			indices[iBase + 0] = vBase;
			indices[iBase + 1] = vBase + 1;
			indices[iBase + 2] = vBase + 2;
			indices[iBase + 3] = vBase;
			indices[iBase + 4] = vBase + 2;
			indices[iBase + 5] = vBase + 3;
		}
		for (let q = 0; q < quadCount; q++) {
			const i = cellIndices[q];
			const x = i % width;
			const z = (i - x) / width;
			const x0 = x * tileSize;
			const x1 = x0 + tileSize;
			const z0 = z * tileSize;
			const z1 = z0 + tileSize;
			const pBase = q * 4 * 3;
			positions[pBase + 0] = x0;
			positions[pBase + 1] = 0;
			positions[pBase + 2] = z0;
			positions[pBase + 3] = x1;
			positions[pBase + 4] = 0;
			positions[pBase + 5] = z0;
			positions[pBase + 6] = x1;
			positions[pBase + 7] = 0;
			positions[pBase + 8] = z1;
			positions[pBase + 9] = x0;
			positions[pBase + 10] = 0;
			positions[pBase + 11] = z1;
			writeQuadIndices(q);
		}
		for (let q = 0; q < quadCount; q++) {
			const i = cellNeighbors[q].cellIndex;
			const x = i % width;
			const z = (i - x) / width;
			const x0 = x * tileSize;
			const x1 = x0 + tileSize;
			const z0 = z * tileSize;
			const z1 = z0 + tileSize;
			const edges = [
				[
					x0,
					z0,
					x1,
					z0
				],
				[
					x0,
					z1,
					x1,
					z1
				],
				[
					x0,
					z0,
					x0,
					z1
				],
				[
					x1,
					z0,
					x1,
					z1
				]
			];
			for (let n = 0; n < 4; n++) {
				const [ex0, ez0, ex1, ez1] = edges[n];
				const sq = quadCount + q * 4 + n;
				const pBase = sq * 4 * 3;
				positions[pBase + 0] = ex0;
				positions[pBase + 1] = 0;
				positions[pBase + 2] = ez0;
				positions[pBase + 3] = ex1;
				positions[pBase + 4] = 0;
				positions[pBase + 5] = ez1;
				positions[pBase + 6] = ex1;
				positions[pBase + 7] = 0;
				positions[pBase + 8] = ez1;
				positions[pBase + 9] = ex0;
				positions[pBase + 10] = 0;
				positions[pBase + 11] = ez0;
				walls.fill(n < 2 ? 1 : 2, sq * 4, sq * 4 + 4);
				writeQuadIndices(sq);
			}
		}
		const geometry = new three.BufferGeometry();
		geometry.setAttribute("position", new three.BufferAttribute(positions, 3));
		geometry.setAttribute("aDepth", new three.BufferAttribute(depths, 1));
		geometry.setAttribute("aType", new three.BufferAttribute(types, 1));
		geometry.setAttribute("aWall", new three.BufferAttribute(walls, 1));
		geometry.setIndex(new three.BufferAttribute(indices, 1));
		const defaultOpacity = options.opacity ?? .85;
		const palette = new Float32Array(MAX_PALETTE_SIZE * 3);
		const glowColorPalette = new Float32Array(MAX_PALETTE_SIZE * 3);
		const typeParams = new Float32Array(MAX_PALETTE_SIZE * 4);
		for (let id = 0; id < MAX_PALETTE_SIZE; id++) typeParams[id * 4] = defaultOpacity;
		const bandRects = new Float32Array(MAX_PALETTE_SIZE * 4 * 4);
		const bandMins = new Float32Array(MAX_PALETTE_SIZE * 4);
		const packed = options.packedAtlas;
		let atlasTex = null;
		const atlasTexel = new three.Vector2(1, 1);
		const warned = /* @__PURE__ */ new Set();
		const warnOnce = (key, msg) => {
			if (warned.has(key)) return;
			warned.add(key);
			console.warn(msg);
		};
		function ensureAtlasTexture() {
			if (atlasTex || !packed) return atlasTex;
			const canvas = packed.texture;
			atlasTex = new three.CanvasTexture(canvas);
			atlasTex.magFilter = three.NearestFilter;
			atlasTex.minFilter = three.NearestFilter;
			atlasTex.generateMipmaps = false;
			atlasTex.needsUpdate = true;
			atlasTexel.set(1 / canvas.width, 1 / canvas.height);
			return atlasTex;
		}
		function writeBands(id, bands) {
			bandRects.fill(0, id * 4 * 4, (id + 1) * 4 * 4);
			bandMins.fill(0, id * 4, id * 4 + 4);
			const list = bands ? normaliseFluidBands(bands, worldUnitsPerStep, (count) => console.warn(`createFluidSurface: fluid type ${id} has ${count} bands; only the first 4 are used.`)) : [];
			typeParams[id * 4 + 3] = list.length;
			if (list.length === 0) return;
			if (!packed) warnOnce("noatlas", "createFluidSurface: fluid bands need FluidSurfaceOptions.packedAtlas; drawing plain colour.");
			else ensureAtlasTexture();
			list.forEach((band, b) => {
				bandMins[id * 4 + b] = band.minDepth;
				if (!packed) return;
				const sprite = packed.getByName(band.tile);
				if (!sprite) {
					warnOnce(`tile:${band.tile}`, `createFluidSurface: atlas has no frame "${band.tile}"; that band draws plain colour.`);
					return;
				}
				const uv = spriteToUvRect(sprite);
				const r = (id * 4 + b) * 4;
				bandRects[r] = uv.x;
				bandRects[r + 1] = uv.y;
				bandRects[r + 2] = uv.w;
				bandRects[r + 3] = uv.h;
			});
		}
		for (const [idStr, def] of Object.entries(fluidDefs)) {
			const id = Number(idStr);
			if (id <= 0 || id >= MAX_PALETTE_SIZE) continue;
			palette[id * 3] = def.color[0];
			palette[id * 3 + 1] = def.color[1];
			palette[id * 3 + 2] = def.color[2];
			typeParams[id * 4] = def.opacity ?? defaultOpacity;
			typeParams[id * 4 + 1] = def.refractionIndex ?? 0;
			typeParams[id * 4 + 2] = def.glowIntensity ?? 0;
			const glow = def.glowColor ?? [
				0,
				0,
				0
			];
			glowColorPalette[id * 3] = glow[0];
			glowColorPalette[id * 3 + 1] = glow[1];
			glowColorPalette[id * 3 + 2] = glow[2];
			writeBands(id, def.bands);
		}
		const fogColor = new three.Color(options.fogColor ?? 0);
		const ownUniforms = {
			uPalette: { value: palette },
			uGlowColor: { value: glowColorPalette },
			uTypeParams: { value: typeParams },
			uBandRect: { value: bandRects },
			uBandMin: { value: bandMins },
			uAtlas: { value: atlasTex },
			uAtlasTexel: { value: atlasTexel },
			uTileSize: { value: tileSize },
			uSurfaceLight: { value: options.surfaceLight ?? .85 },
			uFogColor: { value: fogColor },
			uFogNear: { value: options.fogNear ?? tileSize * 6 },
			uFogFar: { value: options.fogFar ?? tileSize * 16 },
			uMinVisibleDepth: { value: FLUID_VISIBLE_THRESHOLD * worldUnitsPerStep },
			uOpacityDepth: { value: worldUnitsPerStep * .3 }
		};
		const material = new three.ShaderMaterial({
			vertexShader: SURFACE_VERT,
			fragmentShader: SURFACE_FRAG,
			lights: true,
			uniforms: {
				...three.UniformsUtils.clone(three.UniformsLib.lights),
				...ownUniforms
			},
			transparent: true,
			depthWrite: false,
			side: three.DoubleSide
		});
		const mesh = new three.Mesh(geometry, material);
		renderer.scene.add(mesh);
		const posAttr = geometry.getAttribute("position");
		const depthAttr = geometry.getAttribute("aDepth");
		const typeAttr = geometry.getAttribute("aType");
		function surfaceY(i) {
			return (field.floorElevation[i] + field.mass[i]) * worldUnitsPerStep;
		}
		function cornerHeight(selfIdx, edgeA, edgeB, diag) {
			const myType = field.cellType[selfIdx];
			let sum = surfaceY(selfIdx);
			let count = 1;
			for (const idx of [
				edgeA,
				edgeB,
				diag
			]) if (idx >= 0 && field.cellType[idx] === myType) {
				sum += surfaceY(idx);
				count++;
			}
			return sum / count;
		}
		function sync() {
			for (let q = 0; q < quadCount; q++) {
				const cn = cellNeighbors[q];
				const i = cn.cellIndex;
				const mass = field.mass[i];
				const depth = Math.max(0, mass) * worldUnitsPerStep;
				const type = mass > .01 ? field.cellType[i] : 0;
				const nw = cornerHeight(i, cn.n, cn.w, cn.nw);
				const ne = cornerHeight(i, cn.n, cn.e, cn.ne);
				const sw = cornerHeight(i, cn.s, cn.w, cn.sw);
				const se = cornerHeight(i, cn.s, cn.e, cn.se);
				const vBase = q * 4;
				posAttr.setY(vBase + 0, nw);
				posAttr.setY(vBase + 1, ne);
				posAttr.setY(vBase + 2, se);
				posAttr.setY(vBase + 3, sw);
				for (let c = 0; c < 4; c++) {
					depthAttr.setX(vBase + c, depth);
					typeAttr.setX(vBase + c, type);
				}
				const floorY = field.floorElevation[i] * worldUnitsPerStep;
				const myType = field.cellType[i];
				const edgeBottom = (nb) => {
					if (nb < 0) return floorY;
					if (field.cellType[nb] === myType) return null;
					return surfaceY(nb);
				};
				const rN = edgeBottom(cn.n);
				const rS = edgeBottom(cn.s);
				const rW = edgeBottom(cn.w);
				const rE = edgeBottom(cn.e);
				const cornerBottom = (top, a, b) => {
					if (a === null && b === null) return top;
					const v = a === null ? b : b === null ? a : Math.min(a, b);
					return top - v < MIN_WALL_HEIGHT ? top : v;
				};
				const bNW = cornerBottom(nw, rN, rW);
				const bNE = cornerBottom(ne, rN, rE);
				const bSW = cornerBottom(sw, rS, rW);
				const bSE = cornerBottom(se, rS, rE);
				const wallCorners = [
					[
						nw,
						ne,
						bNE,
						bNW
					],
					[
						sw,
						se,
						bSE,
						bSW
					],
					[
						nw,
						sw,
						bSW,
						bNW
					],
					[
						ne,
						se,
						bSE,
						bNE
					]
				];
				for (let n = 0; n < 4; n++) {
					const [topLeft, topRight, bottomRight, bottomLeft] = wallCorners[n];
					const wBase = (quadCount + q * 4 + n) * 4;
					posAttr.setY(wBase + 0, topLeft);
					posAttr.setY(wBase + 1, topRight);
					posAttr.setY(wBase + 2, bottomRight);
					posAttr.setY(wBase + 3, bottomLeft);
					for (let c = 0; c < 4; c++) {
						depthAttr.setX(wBase + c, depth);
						typeAttr.setX(wBase + c, type);
					}
				}
			}
			posAttr.needsUpdate = true;
			depthAttr.needsUpdate = true;
			typeAttr.needsUpdate = true;
		}
		sync();
		return {
			mesh,
			material,
			sync,
			setFluidProperty(typeId, patch) {
				if (typeId <= 0 || typeId >= MAX_PALETTE_SIZE) return;
				if (patch.opacity !== void 0) typeParams[typeId * 4] = patch.opacity;
				if (patch.refractionIndex !== void 0) typeParams[typeId * 4 + 1] = patch.refractionIndex;
				if (patch.glowIntensity !== void 0) typeParams[typeId * 4 + 2] = patch.glowIntensity;
				if (patch.glowColor !== void 0) {
					glowColorPalette[typeId * 3] = patch.glowColor[0];
					glowColorPalette[typeId * 3 + 1] = patch.glowColor[1];
					glowColorPalette[typeId * 3 + 2] = patch.glowColor[2];
				}
			},
			setFluidBands(typeId, bands) {
				if (typeId <= 0 || typeId >= MAX_PALETTE_SIZE) return;
				writeBands(typeId, bands);
				ownUniforms.uAtlas.value = atlasTex;
			},
			setFluidColor(typeId, rgb) {
				if (typeId <= 0 || typeId >= MAX_PALETTE_SIZE) return;
				palette[typeId * 3] = rgb[0];
				palette[typeId * 3 + 1] = rgb[1];
				palette[typeId * 3 + 2] = rgb[2];
			},
			setFog(color, near, far) {
				fogColor.set(color);
				ownUniforms.uFogNear.value = near;
				ownUniforms.uFogFar.value = far;
			},
			setSurfaceLight(value) {
				ownUniforms.uSurfaceLight.value = value;
			},
			remove() {
				renderer.scene.remove(mesh);
				geometry.dispose();
				material.dispose();
				atlasTex?.dispose();
				atlasTex = null;
				ownUniforms.uAtlas.value = null;
			}
		};
	}
	//#endregion
	//#region src/lib/rendering/fluidVoxels.ts
	/** Most bands a voxel fluid look may have; more are cut off with a warning. */
	var MAX_VOXEL_BANDS = 8;
	/** Most flow frames a band may have; more are cut off with a warning. */
	var MAX_VOXEL_FRAMES = 8;
	/** Default `VoxelFluidSurfaceOptions.foamFadeMs`: how long foam takes to fade once fluid stops falling. */
	var DEFAULT_VOXEL_FOAM_FADE_MS = 600;
	/** A falling sheet scrolls one tile height every `SHEET_SCROLL_FRAMES x` the foam's `frameMs`. */
	var SHEET_SCROLL_FRAMES = 4;
	/** `setFoam` mask bit: fluid falls into this cell from its north neighbour (z - 1). */
	var FALL_FROM_N = 1;
	/** `setFoam` mask bit: fluid falls into this cell from its south neighbour (z + 1). */
	var FALL_FROM_S = 2;
	/** `setFoam` mask bit: fluid falls into this cell from its west neighbour (x - 1). */
	var FALL_FROM_W = 4;
	/** `setFoam` mask bit: fluid falls into this cell from its east neighbour (x + 1). */
	var FALL_FROM_E = 8;
	/** Width of a source pour's stream, as a fraction of `tileSize`. */
	var VOXEL_POUR_WIDTH = .3;
	/**
	* Sorts bands by `fromLevel` (whole numbers, at least 1), forces the first to
	* 1, keeps a valid foreground `color`, drops bands with no frames and repeated `fromLevel`s, and caps bands at
	* `MAX_VOXEL_BANDS` and frames at `MAX_VOXEL_FRAMES` (`onTooMany` is called
	* once when anything is cut).
	*/
	function normaliseVoxelBands(bands, onTooMany) {
		if (!bands) return [];
		let cut = false;
		const sorted = bands.filter((b) => b && Array.isArray(b.frames) && b.frames.some((f) => typeof f === "string" && f)).map((b) => {
			const frames = b.frames.filter((f) => typeof f === "string" && f);
			if (frames.length > 8) cut = true;
			const from = Number.isFinite(b.fromLevel) ? Math.max(1, Math.round(b.fromLevel)) : 1;
			const color = Array.isArray(b.color) && b.color.length === 3 && b.color.every((v) => Number.isFinite(v)) ? b.color : void 0;
			return {
				fromLevel: from,
				frames: frames.slice(0, 8),
				...color ? { color: [
					color[0],
					color[1],
					color[2]
				] } : {}
			};
		}).sort((a, b) => a.fromLevel - b.fromLevel);
		if (sorted.length > 0) sorted[0].fromLevel = 1;
		const out = [];
		for (const b of sorted) {
			if (out.length > 0 && b.fromLevel === out[out.length - 1].fromLevel) continue;
			if (out.length === 8) {
				cut = true;
				break;
			}
			out.push(b);
		}
		if (cut) onTooMany?.();
		return out;
	}
	/**
	* Cleans a foam look: null/undefined (or a non-object) -> null; frames kept
	* when they are non-blank strings and capped at `MAX_VOXEL_FRAMES`
	* (`onTooMany` is called when any are cut); `color` kept when it is three
	* finite numbers; `opacity` clamped 0..1 (default 0.7); `frameMs` at least 0
	* (default 400). Returns a new object with every field filled.
	*/
	function normaliseVoxelFoam(foam, onTooMany) {
		if (!foam || typeof foam !== "object") return null;
		const frames = Array.isArray(foam.frames) ? foam.frames.filter((f) => typeof f === "string" && f.trim() !== "") : [];
		if (frames.length > 8) onTooMany?.();
		const c = foam.color;
		const color = Array.isArray(c) && c.length === 3 && c.every((v) => typeof v === "number" && Number.isFinite(v)) ? [
			c[0],
			c[1],
			c[2]
		] : [
			1,
			1,
			1
		];
		const opacity = typeof foam.opacity === "number" && Number.isFinite(foam.opacity) ? Math.max(0, Math.min(1, foam.opacity)) : .7;
		const frameMs = typeof foam.frameMs === "number" && Number.isFinite(foam.frameMs) ? Math.max(0, foam.frameMs) : 400;
		return {
			frames: frames.slice(0, 8),
			color,
			opacity,
			frameMs
		};
	}
	var VOXEL_VERT = `
attribute vec3 aColor;
// Top: the shade's alpha (-1 = no shade); sides: 1.
attribute float aShade;
// Top: the band's foreground colour.
attribute vec3 aFg;
// -1 hidden, 0 textured top, 1 flat colour (sides, and tops without a texture), 2 falling sheet.
attribute float aKind;
// The quad's own 0..1 uv (on sheets v runs 0..height/tileSize, bottom to top).
attribute vec2 aLocal;
// The current foam frame's uv rect (x, y, w, h), or 0s for a flat wash.
attribute vec4 aFoamRect;
// Foam opacity x fade strength; 0 = no foam.
attribute float aFoam;
attribute vec3 aFoamColor;
// Sheets: ms per tile of downward scroll; 0 = still.
attribute float aScroll;
// The grid cell the quad belongs to.
attribute vec2 aCell;

uniform float uTime;
// The renderer's placed-light map (see cellLighting.ts).
uniform vec2  uCellLightGrid;
uniform float uCellTileSize;

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vFg;
varying float vShade;
varying float vKind;
varying float vFogDist;
varying vec3 vViewPos;
varying vec2 vLocal;
varying vec4 vFoamRect;
varying float vFoam;
varying vec3 vFoamColor;
varying float vScrollOffset;
varying vec2 vCellLightUv;

void main() {
  vUv = uv;
  vFg = aFg;
  vColor = aColor;
  vShade = aShade;
  vKind = aKind;
  vLocal = aLocal;
  vFoamRect = aFoamRect;
  vFoam = aFoam;
  vFoamColor = aFoamColor;
  // Constant over a quad, so it is worked out here at full precision.
  vScrollOffset = aScroll > 0.0 ? fract(uTime / aScroll) : 0.0;
  // Inside the owning cell's own four texels, so a side on a cell edge is lit
  // from its own cell and no light bleeds in from the next one.
  vec2 inCell = clamp((modelMatrix * vec4(position, 1.0)).xz / uCellTileSize - aCell, 0.0, 1.0);
  vCellLightUv = (aCell * 2.0 + 0.5 + inCell) / (2.0 * uCellLightGrid);
  vec4 eyePos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = eyePos.xyz;
  vFogDist = length(eyePos.xyz);
  gl_Position = aKind < -0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * eyePos;
}
`;
	var VOXEL_FRAG = `
#include <common>
#include <lights_pars_begin>

uniform sampler2D uAtlas;
uniform float uHasAtlas;
uniform float uSurfaceLight;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
// Marker for headless shader checks: the voxel fluid surface.
uniform float uVoxelShade;
// Placed lights: the light map and the scale on the scene's ambient light.
uniform sampler2D uCellLight;
uniform vec2 uCellLightGrid;
uniform float uCellAmbient;
// Fragments nearer than this (straight ahead) are left out (setLensCut).
uniform float uLensCut;

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vFg;
varying float vShade;
varying float vKind;
varying float vFogDist;
varying vec3 vViewPos;
varying vec2 vLocal;
varying vec4 vFoamRect;
varying float vFoam;
varying vec3 vFoamColor;
varying float vScrollOffset;
varying vec2 vCellLightUv;
${CELL_LIGHT_GLSL}
void main() {
  if (vKind < -0.5) discard;
  // 1 / gl_FragCoord.w is the distance straight ahead.
  if (gl_FragCoord.w * uLensCut > 1.0) discard;
  // Seen from inside the fluid, a side against a wall would hide the wall.
  if (uLensCut > 0.0 && vKind > 1.1 && vKind < 1.5) discard;
  vec3 color;
  float alpha;
  bool hasRect = vFoamRect.z > 0.0 && uHasAtlas > 0.5;
  if (vKind > 1.5) {
    // Falling sheet: the foam frames scrolling downward, or a flat wash.
    color = vFoamColor;
    alpha = vFoam;
    if (hasRect) {
      vec2 local = vec2(clamp(vLocal.x, 0.0, 1.0), fract(vLocal.y + vScrollOffset));
      vec4 texel = texture2D(uAtlas, vFoamRect.xy + local * vFoamRect.zw);
      if (texel.a < 0.5) discard;
      color = texel.rgb * vFoamColor;
    }
  } else {
    // Shade/background (or flat, or side) colour and its alpha.
    color = vColor;
    alpha = vShade;
    if (vKind < 0.5 && uHasAtlas > 0.5) {
      vec4 texel = texture2D(uAtlas, vUv);
      if (texel.a >= 0.5) {
        // Glyph pixel: the texel tinted by the band's foreground colour, opaque.
        color = texel.rgb * vFg;
        alpha = 1.0;
      }
    }
    if (vFoam > 0.0) {
      // Foam over the top: composited at alpha vFoam over the base.
      vec3 foam = vFoamColor;
      float f = vFoam;
      if (hasRect) {
        vec4 ft = texture2D(uAtlas, vFoamRect.xy + clamp(vLocal, 0.0, 1.0) * vFoamRect.zw);
        foam = ft.rgb * vFoamColor;
        if (ft.a < 0.5) f = 0.0;
      }
      float baseA = max(alpha, 0.0);
      float a = f + baseA * (1.0 - f);
      if (a > 0.0) color = (foam * f + color * baseA * (1.0 - f)) / a;
      alpha = a;
    }
  }
  if (alpha <= 0.0) discard;
  color *= uSurfaceLight * uVoxelShade;
  {
    vec3 lightAccum = ambientLightColor * uCellAmbient;
    lightAccum = min(lightAccum + cellLightRgb(vCellLightUv), max(ambientLightColor, vec3(1.0)));
    #if NUM_POINT_LIGHTS > 0
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        vec3  lVec  = pointLights[i].position - vViewPos;
        float atten = getDistanceAttenuation(
          length(lVec), pointLights[i].distance, pointLights[i].decay);
        lightAccum += pointLights[i].color * atten;
      }
    #endif
    color *= lightAccum;
  }
  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  gl_FragColor = vec4(mix(color, uFogColor, fogFactor), alpha);
}
`;
	/** Grid offsets N, S, W, E (matching fluid.ts's neighbour order). */
	var DX = [
		0,
		0,
		-1,
		1
	];
	var DZ = [
		-1,
		1,
		0,
		0
	];
	/** aKind of a side against a solid cell: drawn like a plain side (1), left out while a lens cut is set. */
	var KIND_WALL_SIDE = 1.25;
	/**
	* Adds a voxel fluid surface to `renderer.scene` for `field` (see the file
	* header). Cell (x, z) covers `[x*tileSize, (x+1)*tileSize] x
	* [z*tileSize, (z+1)*tileSize]`, matching the dungeon, and its top sits at
	* `(floorElevation + level / levelsPerStep) * worldUnitsPerStep`.
	*/
	function createVoxelFluidSurface(renderer, field, options) {
		const { width, height } = field;
		const tileSize = options.tileSize;
		const levelsPerStep = Math.max(1, Math.round(options.levelsPerStep ?? 7));
		const worldUnitsPerStep = options.worldUnitsPerStep ?? tileSize * .5;
		const clock = options.clock ?? (() => performance.now());
		const sideShade = options.sideShade ?? .7;
		const stagger = options.stagger ?? true;
		const packed = options.packedAtlas;
		const SOLID_INSET = tileSize * .002;
		const SHEET_INSET = tileSize * .004;
		const warned = /* @__PURE__ */ new Set();
		const warnOnce = (key, msg) => {
			if (warned.has(key)) return;
			warned.add(key);
			console.warn(msg);
		};
		let atlasTex = null;
		let texelU = 0;
		let texelV = 0;
		function ensureAtlasTexture() {
			if (atlasTex || !packed) return;
			const canvas = packed.texture;
			atlasTex = new three.CanvasTexture(canvas);
			atlasTex.magFilter = three.NearestFilter;
			atlasTex.minFilter = three.NearestFilter;
			atlasTex.generateMipmaps = false;
			atlasTex.needsUpdate = true;
			texelU = 1 / canvas.width;
			texelV = 1 / canvas.height;
		}
		const averageCache = /* @__PURE__ */ new Map();
		function frameAverage(name, sprite) {
			if (averageCache.has(name)) return averageCache.get(name);
			let result = null;
			try {
				const canvas = packed.texture;
				const ctx = canvas.getContext("2d");
				if (ctx) {
					const x = Math.round(sprite.uvX * canvas.width);
					const y = Math.round(sprite.uvY * canvas.height);
					const w = Math.max(1, Math.round(sprite.uvW * canvas.width));
					const h = Math.max(1, Math.round(sprite.uvH * canvas.height));
					const data = ctx.getImageData(x, y, w, h).data;
					let r = 0;
					let g = 0;
					let b = 0;
					let n = 0;
					for (let p = 0; p < data.length; p += 4) {
						if (data[p + 3] < 128) continue;
						r += data[p];
						g += data[p + 1];
						b += data[p + 2];
						n++;
					}
					if (n > 0) result = [
						r / n / 255,
						g / n / 255,
						b / n / 255
					];
				}
			} catch {
				result = null;
			}
			averageCache.set(name, result);
			return result;
		}
		const looks = /* @__PURE__ */ new Map();
		const GREY = [
			.5,
			.5,
			.5
		];
		const FLAT_GREY = {
			foam: null,
			shade: null,
			base: GREY,
			shadeOpacity: 1,
			frameMs: 0,
			bands: []
		};
		function frameRect(name) {
			const sprite = packed?.getByName(name);
			if (!sprite) {
				if (packed) warnOnce(`tile:${name}`, `createVoxelFluidSurface: atlas has no frame "${name}"; it draws flat colour.`);
				return null;
			}
			return spriteToUvRect(sprite);
		}
		function resolveFoam(id, look) {
			const foam = normaliseVoxelFoam(look.foam, () => console.warn(`createVoxelFluidSurface: fluid type ${id} has more than 8 foam frames; the rest are ignored.`));
			if (!foam) return null;
			if (foam.frames.length > 0 && !packed) warnOnce("noatlas-foam", "createVoxelFluidSurface: foam frames need options.packedAtlas; drawing a flat wash.");
			if (foam.frames.length > 0 && packed) ensureAtlasTexture();
			return {
				rects: packed ? foam.frames.map(frameRect) : [],
				color: foam.color,
				opacity: foam.opacity,
				frameMs: foam.frameMs
			};
		}
		function resolveLook(id, look) {
			const shade = look.shadeColor ? [
				look.shadeColor[0],
				look.shadeColor[1],
				look.shadeColor[2]
			] : null;
			const shadeOpacity = Math.max(0, Math.min(1, look.shadeOpacity ?? 1));
			const frameMs = Math.max(0, look.frameMs ?? 400);
			const bands = normaliseVoxelBands(look.bands, () => console.warn(`createVoxelFluidSurface: fluid type ${id} has more than 8 bands or 8 frames in a band; the rest are ignored.`));
			if (bands.length > 0 && !packed) warnOnce("noatlas", "createVoxelFluidSurface: band frames need options.packedAtlas; drawing flat colour.");
			if (bands.length > 0 && packed) ensureAtlasTexture();
			const resolved = bands.map((band) => {
				const rects = band.frames.map(frameRect);
				const fg = band.color ? [
					band.color[0],
					band.color[1],
					band.color[2]
				] : [
					1,
					1,
					1
				];
				let side = shade ?? fg;
				if (!shade && packed) {
					const sprite = packed.getByName(band.frames[0]);
					const avg = sprite ? frameAverage(band.frames[0], sprite) : null;
					if (avg) side = [
						avg[0] * fg[0],
						avg[1] * fg[1],
						avg[2] * fg[2]
					];
				}
				return {
					fromLevel: band.fromLevel,
					rects,
					fg,
					side
				};
			});
			return {
				foam: resolveFoam(id, look),
				shade,
				base: shade ?? GREY,
				shadeOpacity,
				frameMs,
				bands: resolved
			};
		}
		for (const [idStr, look] of Object.entries(options.looks)) {
			const id = Number(idStr);
			if (id > 0 && look) looks.set(id, resolveLook(id, look));
		}
		const cells = [];
		for (let i = 0; i < width * height; i++) if (!field.isSolid[i]) cells.push(i);
		const cellCount = cells.length;
		const slot = new Int32Array(width * height).fill(-1);
		for (let c = 0; c < cellCount; c++) slot[cells[c]] = c;
		const SHEET0 = cellCount * 5;
		const POUR0 = cellCount * 9;
		const quadCount = cellCount * 11;
		const positions = new Float32Array(quadCount * 4 * 3);
		const uvs = new Float32Array(quadCount * 4 * 2);
		const colors = new Float32Array(quadCount * 4 * 3);
		const shades = new Float32Array(quadCount * 4);
		const fgs = new Float32Array(quadCount * 4 * 3).fill(1);
		const kinds = new Float32Array(quadCount * 4).fill(-1);
		const locals = new Float32Array(quadCount * 4 * 2);
		const foamRects = new Float32Array(quadCount * 4 * 4);
		const foams = new Float32Array(quadCount * 4);
		const foamColors = new Float32Array(quadCount * 4 * 3).fill(1);
		const scrolls = new Float32Array(quadCount * 4);
		const cellXZ = new Float32Array(quadCount * 4 * 2);
		const indices = new Uint32Array(quadCount * 6);
		for (let q = 0; q < quadCount; q++) {
			const v = q * 4;
			indices.set([
				v,
				v + 1,
				v + 2,
				v,
				v + 2,
				v + 3
			], q * 6);
		}
		const neighbours = new Int32Array(cellCount * 4);
		const phase = new Float32Array(cellCount);
		for (let c = 0; c < cellCount; c++) {
			const i = cells[c];
			const x = i % width;
			const z = (i - x) / width;
			for (let n = 0; n < 4; n++) {
				const nx = x + DX[n];
				const nz = z + DZ[n];
				const j = nz * width + nx;
				neighbours[c * 4 + n] = nx < 0 || nx >= width || nz < 0 || nz >= height || field.isSolid[j] ? -1 : j;
			}
			if (stagger) {
				let h = (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 0;
				h = Math.imul(h ^ h >>> 15, 739982445) >>> 0;
				h = (h ^ h >>> 12) >>> 0;
				phase[c] = h / 4294967296;
			}
			const x0 = x * tileSize;
			const x1 = x0 + tileSize;
			const z0 = z * tileSize;
			const z1 = z0 + tileSize;
			positions.set([
				x0,
				0,
				z0,
				x1,
				0,
				z0,
				x1,
				0,
				z1,
				x0,
				0,
				z1
			], c * 5 * 12);
			for (const [q, n] of [
				[c * 5, 5],
				[SHEET0 + c * 4, 4],
				[POUR0 + c * 2, 2]
			]) for (let v = q * 4; v < (q + n) * 4; v++) cellXZ.set([x, z], v * 2);
			locals.set([
				0,
				1,
				1,
				1,
				1,
				0,
				0,
				0
			], c * 5 * 8);
		}
		const geometry = new three.BufferGeometry();
		const posAttr = new three.BufferAttribute(positions, 3);
		const uvAttr = new three.BufferAttribute(uvs, 2);
		const colorAttr = new three.BufferAttribute(colors, 3);
		const shadeAttr = new three.BufferAttribute(shades, 1);
		const fgAttr = new three.BufferAttribute(fgs, 3);
		const kindAttr = new three.BufferAttribute(kinds, 1);
		geometry.setAttribute("position", posAttr);
		geometry.setAttribute("uv", uvAttr);
		geometry.setAttribute("aColor", colorAttr);
		geometry.setAttribute("aShade", shadeAttr);
		geometry.setAttribute("aFg", fgAttr);
		geometry.setAttribute("aKind", kindAttr);
		const localAttr = new three.BufferAttribute(locals, 2);
		const foamRectAttr = new three.BufferAttribute(foamRects, 4);
		const foamAttr = new three.BufferAttribute(foams, 1);
		const foamColorAttr = new three.BufferAttribute(foamColors, 3);
		const scrollAttr = new three.BufferAttribute(scrolls, 1);
		geometry.setAttribute("aLocal", localAttr);
		geometry.setAttribute("aFoamRect", foamRectAttr);
		geometry.setAttribute("aFoam", foamAttr);
		geometry.setAttribute("aFoamColor", foamColorAttr);
		geometry.setAttribute("aScroll", scrollAttr);
		geometry.setAttribute("aCell", new three.BufferAttribute(cellXZ, 2));
		geometry.setIndex(new three.BufferAttribute(indices, 1));
		geometry.boundingSphere = new three.Sphere(new three.Vector3(width * tileSize / 2, 0, height * tileSize / 2), Math.hypot(width * tileSize, height * tileSize, worldUnitsPerStep * 64));
		const fogColor = new three.Color(options.fogColor ?? 0);
		const ownUniforms = {
			uAtlas: { value: atlasTex },
			uHasAtlas: { value: atlasTex ? 1 : 0 },
			uSurfaceLight: { value: options.surfaceLight ?? .85 },
			uFogColor: { value: fogColor },
			uFogNear: { value: options.fogNear ?? tileSize * 6 },
			uFogFar: { value: options.fogFar ?? tileSize * 16 },
			uVoxelShade: { value: 1 },
			uTime: { value: 0 },
			uLensCut: { value: 0 }
		};
		const material = new three.ShaderMaterial({
			vertexShader: VOXEL_VERT,
			fragmentShader: VOXEL_FRAG,
			lights: true,
			uniforms: {
				...three.UniformsUtils.clone(three.UniformsLib.lights),
				...renderer.cellLightUniforms,
				...ownUniforms
			},
			transparent: true,
			depthWrite: true,
			side: three.DoubleSide
		});
		const mesh = new three.Mesh(geometry, material);
		renderer.scene.add(mesh);
		const cellLook = new Array(cellCount).fill(null);
		const cellBand = new Array(cellCount).fill(null);
		const cellFrame = new Int16Array(cellCount).fill(-1);
		let animated = [];
		/** Writes a cell's top uvs for `frame`, and whether the top is textured (an unknown frame draws flat). */
		function writeTopUv(c, frame) {
			const band = cellBand[c];
			const rect = band && atlasTex ? band.rects[frame] : null;
			const base = c * 5 * 8;
			const v0 = c * 5 * 4;
			const look = cellLook[c];
			kinds.fill(rect ? 0 : 1, v0, v0 + 4);
			shades.fill(rect ? look.shade ? look.shadeOpacity : -1 : look.shade ? look.shadeOpacity : 1, v0, v0 + 4);
			if (!rect) {
				uvs.fill(0, base, base + 8);
				return;
			}
			const ex = texelU * .01;
			const ey = texelV * .01;
			const u0 = rect.x + ex;
			const u1 = rect.x + rect.w - ex;
			const vTop = rect.y + rect.h - ey;
			const vBot = rect.y + ey;
			uvs.set([
				u0,
				vTop,
				u1,
				vTop,
				u1,
				vBot,
				u0,
				vBot
			], base);
		}
		function frameAt(c, now) {
			const look = cellLook[c];
			const n = cellBand[c].rects.length;
			if (n <= 1 || look.frameMs <= 0) return 0;
			return (Math.floor(now / look.frameMs + phase[c] * n) % n + n) % n;
		}
		function topY(i, level) {
			return (field.floorElevation[i] + level / levelsPerStep) * worldUnitsPerStep;
		}
		const levels = new Int32Array(width * height);
		const foamFadeMs = Math.max(0, options.foamFadeMs ?? 600);
		const foamMask = new Uint8Array(cellCount);
		const foamType = new Uint8Array(cellCount);
		const foamTarget = new Uint8Array(cellCount);
		const fadeFrom = new Float32Array(cellCount);
		const fadeStart = new Float64Array(cellCount);
		const foamFrame = new Int16Array(cellCount).fill(-1);
		const pourTarget = new Uint8Array(cellCount);
		const pourType = new Uint8Array(cellCount);
		const pourHeight = new Float32Array(cellCount);
		const pourEdge = new Uint8Array(cellCount);
		const pourFadeFrom = new Float32Array(cellCount);
		const pourFadeStart = new Float64Array(cellCount);
		const pourFrame = new Int16Array(cellCount).fill(-1);
		let fading = [];
		let foamAnimated = [];
		function foamLookOf(t) {
			return t > 0 ? looks.get(t)?.foam ?? null : null;
		}
		/** The type whose foam a cell marked with `mask` uses: the landing cell's when wet, else a wet upper cell's; 0 = none foams. */
		function pickFoamType(c, mask) {
			const i = cells[c];
			const wet = (k) => fluidLevel(field.mass[k], levelsPerStep) > 0;
			if (wet(i)) return foamLookOf(field.cellType[i]) ? field.cellType[i] : 0;
			for (const needWet of [true, false]) for (let n = 0; n < 4; n++) {
				if (!(mask & 1 << n)) continue;
				const u = neighbours[c * 4 + n];
				if (u < 0 || needWet && !wet(u)) continue;
				if (foamLookOf(field.cellType[u])) return field.cellType[u];
			}
			return 0;
		}
		function foamStrength(c, now) {
			if (foamTarget[c]) return 1;
			if (fadeFrom[c] <= 0 || foamFadeMs <= 0) return 0;
			return Math.max(0, fadeFrom[c] * (1 - (now - fadeStart[c]) / foamFadeMs));
		}
		function pourStrength(c, now) {
			if (pourTarget[c]) return 1;
			if (pourFadeFrom[c] <= 0 || foamFadeMs <= 0) return 0;
			return Math.max(0, pourFadeFrom[c] * (1 - (now - pourFadeStart[c]) / foamFadeMs));
		}
		/** Is either of the cell's fades (cliff foam, pour) still running? */
		function isFading(c, now) {
			return !foamTarget[c] && foamStrength(c, now) > 0 || !pourTarget[c] && pourStrength(c, now) > 0;
		}
		function foamFrameAt(c, foam, now) {
			const n = foam.rects.length;
			if (n <= 1 || foam.frameMs <= 0) return 0;
			return (Math.floor(now / foam.frameMs + phase[c] * n) % n + n) % n;
		}
		/** Writes one quad's foam frame rect, alpha and colour (`foam` null = none: alpha 0, white). */
		function paintQuad(q, foam, frame, alpha) {
			const rect = foam && atlasTex ? foam.rects[frame] ?? null : null;
			const ex = texelU * .01;
			const ey = texelV * .01;
			const r0 = rect ? rect.x + ex : 0;
			const r1 = rect ? rect.y + ey : 0;
			const r2 = rect ? rect.w - 2 * ex : 0;
			const r3 = rect ? rect.h - 2 * ey : 0;
			const col = foam ? foam.color : [
				1,
				1,
				1
			];
			for (let v = 0; v < 4; v++) {
				foamRects.set([
					r0,
					r1,
					r2,
					r3
				], (q * 4 + v) * 4);
				foamColors.set(col, (q * 4 + v) * 3);
			}
			foams.fill(foam ? alpha : 0, q * 4, q * 4 + 4);
		}
		/**
		* Writes a cell's foam attributes (current frame, opacity x strength,
		* colour): its 4 sheets from the cliff foam, its 2 pour quads from the pour,
		* and its top (when shown) from whichever of the two is more opaque.
		*/
		function paintFoam(c, now) {
			const e = foamStrength(c, now);
			const p = pourStrength(c, now);
			const edge = e > 0 ? foamLookOf(foamType[c]) : null;
			const pour = p > 0 ? foamLookOf(pourType[c]) : null;
			const ef = edge ? foamFrameAt(c, edge, now) : 0;
			const pf = pour ? foamFrameAt(c, pour, now) : 0;
			foamFrame[c] = edge ? ef : -1;
			pourFrame[c] = pour ? pf : -1;
			const ea = edge ? edge.opacity * e : 0;
			const pa = pour ? pour.opacity * p : 0;
			const sheetQ = SHEET0 + c * 4;
			for (let n = 0; n < 4; n++) paintQuad(sheetQ + n, edge, ef, ea);
			const pourQ = POUR0 + c * 2;
			paintQuad(pourQ, pour, pf, pa);
			paintQuad(pourQ + 1, pour, pf, pa);
			const usePour = pa > ea;
			const topAlpha = levels[cells[c]] > 0 ? Math.max(ea, pa) : 0;
			paintQuad(c * 5, usePour ? pour : edge, usePour ? pf : ef, topAlpha);
		}
		/**
		* Places (or hides) a cell's 4 falling sheets and 2 pour quads from the
		* current levels and writes all its foam attributes. Returns whether its
		* foam frames animate.
		*/
		function syncFoamCell(c, now) {
			const i = cells[c];
			const strength = foamStrength(c, now);
			if (strength <= 0 && foamMask[c]) {
				foamMask[c] = 0;
				foamType[c] = 0;
				fadeFrom[c] = 0;
			}
			if (foamTarget[c]) {
				const t = pickFoamType(c, foamMask[c]);
				if (t) foamType[c] = t;
			}
			const foam = strength > 0 ? foamLookOf(foamType[c]) : null;
			const mask = foam ? foamMask[c] : 0;
			const sheetQ = SHEET0 + c * 4;
			const level = levels[i];
			const floor = field.floorElevation[i] * worldUnitsPerStep;
			const bottom = level > 0 ? topY(i, level) : floor;
			const x = i % width;
			const z = (i - x) / width;
			const x0 = x * tileSize;
			const x1 = x0 + tileSize;
			const z0 = z * tileSize;
			const z1 = z0 + tileSize;
			const scroll = foam && foam.frameMs > 0 ? 4 * foam.frameMs : 0;
			for (let n = 0; n < 4; n++) {
				const q = sheetQ + n;
				const u = neighbours[c * 4 + n];
				let top = -Infinity;
				if (mask & 1 << n && u >= 0) top = levels[u] > 0 ? topY(u, levels[u]) : field.floorElevation[u] * worldUnitsPerStep;
				if (top - bottom <= 1e-6) {
					kinds.fill(-1, q * 4, q * 4 + 4);
					continue;
				}
				let ax, az, bx, bz;
				if (n === 0) [ax, az, bx, bz] = [
					x0,
					z0 + SHEET_INSET,
					x1,
					z0 + SHEET_INSET
				];
				else if (n === 1) [ax, az, bx, bz] = [
					x0,
					z1 - SHEET_INSET,
					x1,
					z1 - SHEET_INSET
				];
				else if (n === 2) [ax, az, bx, bz] = [
					x0 + SHEET_INSET,
					z0,
					x0 + SHEET_INSET,
					z1
				];
				else [ax, az, bx, bz] = [
					x1 - SHEET_INSET,
					z0,
					x1 - SHEET_INSET,
					z1
				];
				positions.set([
					ax,
					top,
					az,
					bx,
					top,
					bz,
					bx,
					bottom,
					bz,
					ax,
					bottom,
					az
				], q * 12);
				const h = (top - bottom) / tileSize;
				locals.set([
					0,
					h,
					1,
					h,
					1,
					0,
					0,
					0
				], q * 8);
				kinds.fill(2, q * 4, q * 4 + 4);
				scrolls.fill(scroll, q * 4, q * 4 + 4);
			}
			const ps = pourStrength(c, now);
			if (!pourTarget[c] && ps <= 0 && pourFadeFrom[c] > 0) {
				pourType[c] = 0;
				pourHeight[c] = 0;
				pourEdge[c] = 0;
				pourFadeFrom[c] = 0;
			}
			const pour = ps > 0 ? foamLookOf(pourType[c]) : null;
			const pourQ = POUR0 + c * 2;
			const pourTop = floor + pourHeight[c] / levelsPerStep * worldUnitsPerStep;
			if (!pour || pourTop - bottom <= 1e-6) kinds.fill(-1, pourQ * 4, pourQ * 4 + 8);
			else {
				const w = VOXEL_POUR_WIDTH * tileSize;
				const cx = x0 + tileSize / 2;
				const cz = z0 + tileSize / 2;
				const edgeBit = pourEdge[c];
				const spans = edgeBit === 1 ? [[
					cx - w / 2,
					z0 + SHEET_INSET,
					cx + w / 2,
					z0 + SHEET_INSET
				]] : edgeBit === 2 ? [[
					cx - w / 2,
					z1 - SHEET_INSET,
					cx + w / 2,
					z1 - SHEET_INSET
				]] : edgeBit === 4 ? [[
					x0 + SHEET_INSET,
					cz - w / 2,
					x0 + SHEET_INSET,
					cz + w / 2
				]] : edgeBit === 8 ? [[
					x1 - SHEET_INSET,
					cz - w / 2,
					x1 - SHEET_INSET,
					cz + w / 2
				]] : [[
					cx - w / 2,
					cz,
					cx + w / 2,
					cz
				], [
					cx,
					cz - w / 2,
					cx,
					cz + w / 2
				]];
				const u0 = .5 - VOXEL_POUR_WIDTH / 2;
				const u1 = .5 + VOXEL_POUR_WIDTH / 2;
				const h = (pourTop - bottom) / tileSize;
				const pourScroll = pour.frameMs > 0 ? 4 * pour.frameMs : 0;
				for (let k = 0; k < 2; k++) {
					const q = pourQ + k;
					const span = spans[k];
					if (!span) {
						kinds.fill(-1, q * 4, q * 4 + 4);
						continue;
					}
					const [ax, az, bx, bz] = span;
					positions.set([
						ax,
						pourTop,
						az,
						bx,
						pourTop,
						bz,
						bx,
						bottom,
						bz,
						ax,
						bottom,
						az
					], q * 12);
					locals.set([
						u0,
						h,
						u1,
						h,
						u1,
						0,
						u0,
						0
					], q * 8);
					kinds.fill(2, q * 4, q * 4 + 4);
					scrolls.fill(pourScroll, q * 4, q * 4 + 4);
				}
			}
			paintFoam(c, now);
			const animates = (f) => !!f && f.rects.length > 1 && f.frameMs > 0;
			return animates(foam) || animates(pour);
		}
		function sync() {
			for (let c = 0; c < cellCount; c++) levels[cells[c]] = fluidLevel(field.mass[cells[c]], levelsPerStep);
			const now = clock();
			animated = [];
			foamAnimated = [];
			for (let c = 0; c < cellCount; c++) {
				if (syncFoamCell(c, now)) foamAnimated.push(c);
				const i = cells[c];
				const level = levels[i];
				const quad0 = c * 5;
				if (level === 0) {
					kinds.fill(-1, quad0 * 4, quad0 * 4 + 20);
					cellLook[c] = null;
					cellBand[c] = null;
					cellFrame[c] = -1;
					continue;
				}
				const look = looks.get(field.cellType[i]) ?? FLAT_GREY;
				let band = null;
				for (const b of look.bands) if (b.fromLevel <= level) band = b;
				cellLook[c] = look;
				cellBand[c] = band;
				const top = topY(i, level);
				const floor = field.floorElevation[i] * worldUnitsPerStep;
				for (let v = 0; v < 4; v++) positions[(quad0 * 4 + v) * 3 + 1] = top;
				for (let v = 0; v < 4; v++) {
					colors.set(look.base, (quad0 * 4 + v) * 3);
					fgs.set(band ? band.fg : [
						1,
						1,
						1
					], (quad0 * 4 + v) * 3);
				}
				const frame = band ? frameAt(c, now) : 0;
				cellFrame[c] = band ? frame : -1;
				writeTopUv(c, frame);
				if (band && band.rects.length > 1 && look.frameMs > 0) animated.push(c);
				const sideBase = band ? band.side : look.base;
				const sr = sideBase[0] * sideShade;
				const sg = sideBase[1] * sideShade;
				const sb = sideBase[2] * sideShade;
				const x = i % width;
				const z = (i - x) / width;
				const x0 = x * tileSize;
				const x1 = x0 + tileSize;
				const z0 = z * tileSize;
				const z1 = z0 + tileSize;
				for (let n = 0; n < 4; n++) {
					const q = quad0 + 1 + n;
					const nb = neighbours[c * 4 + n];
					const across = nb < 0 ? floor : levels[nb] > 0 ? topY(nb, levels[nb]) : field.floorElevation[nb] * worldUnitsPerStep;
					const bottom = Math.max(across, floor);
					if (top - bottom <= 1e-6) {
						kinds.fill(-1, q * 4, q * 4 + 4);
						continue;
					}
					const inset = nb < 0 ? SOLID_INSET : 0;
					let ax, az, bx, bz;
					if (n === 0) [ax, az, bx, bz] = [
						x0,
						z0 + inset,
						x1,
						z0 + inset
					];
					else if (n === 1) [ax, az, bx, bz] = [
						x0,
						z1 - inset,
						x1,
						z1 - inset
					];
					else if (n === 2) [ax, az, bx, bz] = [
						x0 + inset,
						z0,
						x0 + inset,
						z1
					];
					else [ax, az, bx, bz] = [
						x1 - inset,
						z0,
						x1 - inset,
						z1
					];
					positions.set([
						ax,
						top,
						az,
						bx,
						top,
						bz,
						bx,
						bottom,
						bz,
						ax,
						bottom,
						az
					], q * 12);
					for (let v = 0; v < 4; v++) {
						const k = q * 4 + v;
						kinds[k] = nb < 0 ? KIND_WALL_SIDE : 1;
						shades[k] = 1;
						colors[k * 3] = sr;
						colors[k * 3 + 1] = sg;
						colors[k * 3 + 2] = sb;
					}
				}
			}
			ownUniforms.uAtlas.value = atlasTex;
			ownUniforms.uHasAtlas.value = atlasTex ? 1 : 0;
			fading = [...new Set(fading)].filter((c) => isFading(c, now));
			posAttr.needsUpdate = true;
			uvAttr.needsUpdate = true;
			colorAttr.needsUpdate = true;
			shadeAttr.needsUpdate = true;
			fgAttr.needsUpdate = true;
			kindAttr.needsUpdate = true;
			localAttr.needsUpdate = true;
			foamRectAttr.needsUpdate = true;
			foamAttr.needsUpdate = true;
			foamColorAttr.needsUpdate = true;
			scrollAttr.needsUpdate = true;
		}
		function setFoam(falls) {
			const now = clock();
			for (let c = 0; c < cellCount; c++) {
				const i = cells[c];
				const mask = falls ? (Number(falls[i]) || 0) & 15 : 0;
				const t = mask ? pickFoamType(c, mask) : 0;
				if (t) {
					foamTarget[c] = 1;
					foamMask[c] = mask;
					foamType[c] = t;
					fadeFrom[c] = 1;
					continue;
				}
				if (foamTarget[c]) {
					foamTarget[c] = 0;
					fadeFrom[c] = 1;
					fadeStart[c] = now;
					if (foamFadeMs > 0) fading.push(c);
				}
			}
			sync();
		}
		function setPours(pours) {
			const now = clock();
			const wantHeight = new Float32Array(cellCount);
			const wantType = new Uint8Array(cellCount);
			const wantEdge = new Uint8Array(cellCount);
			for (const p of pours ?? []) {
				if (!p || typeof p !== "object") continue;
				const { cell, type, height: h } = p;
				if (!Number.isInteger(cell) || cell < 0 || cell >= width * height) continue;
				const c = slot[cell];
				if (c < 0) continue;
				if (typeof h !== "number" || !Number.isFinite(h) || h <= 0) continue;
				if (!Number.isInteger(type) || type <= 0 || type > 255 || !foamLookOf(type)) continue;
				if (h <= wantHeight[c]) continue;
				const e = Number(p.edge) || 0;
				wantHeight[c] = h;
				wantType[c] = type;
				wantEdge[c] = e === 1 || e === 2 || e === 4 || e === 8 ? e : 0;
			}
			for (let c = 0; c < cellCount; c++) {
				if (wantHeight[c] > 0) {
					pourTarget[c] = 1;
					pourType[c] = wantType[c];
					pourHeight[c] = wantHeight[c];
					pourEdge[c] = wantEdge[c];
					pourFadeFrom[c] = 1;
					continue;
				}
				if (pourTarget[c]) {
					pourTarget[c] = 0;
					pourFadeFrom[c] = 1;
					pourFadeStart[c] = now;
					if (foamFadeMs > 0) fading.push(c);
				}
			}
			sync();
		}
		mesh.onBeforeRender = () => {
			const now = clock();
			ownUniforms.uTime.value = now;
			let dirty = false;
			for (const c of animated) {
				const f = frameAt(c, now);
				if (f === cellFrame[c]) continue;
				cellFrame[c] = f;
				writeTopUv(c, f);
				dirty = true;
			}
			if (dirty) {
				uvAttr.needsUpdate = true;
				kindAttr.needsUpdate = true;
				shadeAttr.needsUpdate = true;
			}
			let foamDirty = false;
			for (const c of foamAnimated) {
				const edge = foamStrength(c, now) > 0 ? foamLookOf(foamType[c]) : null;
				const pour = pourStrength(c, now) > 0 ? foamLookOf(pourType[c]) : null;
				const ef = edge ? foamFrameAt(c, edge, now) : -1;
				const pf = pour ? foamFrameAt(c, pour, now) : -1;
				if (ef === foamFrame[c] && pf === pourFrame[c]) continue;
				paintFoam(c, now);
				foamDirty = true;
			}
			if (fading.length > 0) {
				let ended = false;
				const kept = [];
				for (const c of fading) {
					const edgeDone = !foamTarget[c] && fadeFrom[c] > 0 && foamStrength(c, now) <= 0;
					const pourDone = !pourTarget[c] && pourFadeFrom[c] > 0 && pourStrength(c, now) <= 0;
					if (edgeDone || pourDone) {
						ended = true;
						if (!syncFoamCell(c, now)) foamAnimated = foamAnimated.filter((a) => a !== c);
					} else paintFoam(c, now);
					if (isFading(c, now)) kept.push(c);
				}
				fading = kept;
				foamDirty = true;
				if (ended) {
					kindAttr.needsUpdate = true;
					posAttr.needsUpdate = true;
					scrollAttr.needsUpdate = true;
					localAttr.needsUpdate = true;
				}
			}
			if (foamDirty) {
				foamRectAttr.needsUpdate = true;
				foamAttr.needsUpdate = true;
				foamColorAttr.needsUpdate = true;
			}
		};
		sync();
		return {
			mesh,
			material,
			sync,
			setFoam,
			setPours,
			setLook(typeId, look) {
				if (typeId <= 0) return;
				if (look) looks.set(typeId, resolveLook(typeId, look));
				else looks.delete(typeId);
				sync();
			},
			setFog(color, near, far) {
				fogColor.set(color);
				ownUniforms.uFogNear.value = near;
				ownUniforms.uFogFar.value = far;
			},
			setLensCut(distance) {
				ownUniforms.uLensCut.value = Number.isFinite(distance) ? Math.max(0, distance) : 0;
			},
			setSurfaceLight(value) {
				ownUniforms.uSurfaceLight.value = value;
			},
			remove() {
				renderer.scene.remove(mesh);
				geometry.dispose();
				material.dispose();
				atlasTex?.dispose();
				atlasTex = null;
				ownUniforms.uAtlas.value = null;
			}
		};
	}
	//#endregion
	exports.BILLBOARD_EFFECT_MAX_MARGIN = BILLBOARD_EFFECT_MAX_MARGIN;
	exports.DEFAULT_FLUID_LEVELS_PER_STEP = DEFAULT_FLUID_LEVELS_PER_STEP;
	exports.DEFAULT_PALETTE_LEVELS = DEFAULT_PALETTE_LEVELS;
	exports.DEFAULT_STEP_HEIGHT = DEFAULT_STEP_HEIGHT;
	exports.DEFAULT_VARIANT_PATTERN = DEFAULT_VARIANT_PATTERN;
	exports.DEFAULT_VOXEL_FOAM_FADE_MS = DEFAULT_VOXEL_FOAM_FADE_MS;
	exports.EASINGS = EASINGS;
	exports.FALL_FROM_E = FALL_FROM_E;
	exports.FALL_FROM_N = FALL_FROM_N;
	exports.FALL_FROM_S = FALL_FROM_S;
	exports.FALL_FROM_W = FALL_FROM_W;
	exports.FLUID_VISIBLE_THRESHOLD = FLUID_VISIBLE_THRESHOLD;
	exports.IS_BLOCKED = IS_BLOCKED;
	exports.IS_LIGHT_PASSABLE = IS_LIGHT_PASSABLE;
	exports.IS_WALKABLE = IS_WALKABLE;
	exports.MAX_FLUID_BANDS = MAX_FLUID_BANDS;
	exports.MAX_MASS = MAX_MASS;
	exports.MAX_VOXEL_BANDS = MAX_VOXEL_BANDS;
	exports.MAX_VOXEL_FRAMES = MAX_VOXEL_FRAMES;
	exports.PALETTE_CHECK_MAX_COLORS = PALETTE_CHECK_MAX_COLORS;
	exports.SHEET_SCROLL_FRAMES = SHEET_SCROLL_FRAMES;
	exports.THEMES = THEMES;
	exports.THEME_KEYS = THEME_KEYS;
	exports.UNDERWATER_LENS = UNDERWATER_LENS;
	exports.VOXEL_POUR_WIDTH = VOXEL_POUR_WIDTH;
	exports.attachDecorator = attachDecorator;
	exports.attachKeybindings = attachKeybindings;
	exports.attachMinimap = attachMinimap;
	exports.attachSpawner = attachSpawner;
	exports.attachSurfacePainter = attachSurfacePainter;
	exports.bandsFromFog = bandsFromFog;
	exports.buildColliderFlags = buildColliderFlags;
	exports.buildMipLevel = buildMipLevel;
	exports.buildVariantTable = buildVariantTable;
	exports.capCells = capCells;
	exports.capSides = capSides;
	exports.ceilingTopY = ceilingTopY;
	exports.clampPaletteTolerance = clampPaletteTolerance;
	exports.colliderFlagsFromSolid = colliderFlagsFromSolid;
	exports.computeCellLighting = computeCellLighting;
	exports.computeDoorProgress = computeDoorProgress;
	exports.computeFaceCorners = computeFaceCorners;
	exports.computeLightLevels = computeLightLevels;
	exports.createDoorMesh = createDoorMesh;
	exports.createDungeonRenderer = createDungeonRenderer;
	exports.createEntity = createEntity;
	exports.createFactionRegistry = createFactionRegistry;
	exports.createFactionRegistryFromTable = createFactionRegistryFromTable;
	exports.createFluidField = createFluidField;
	exports.createFluidMask = createFluidMask;
	exports.createFluidSurface = createFluidSurface;
	exports.createGame = createGame;
	exports.createItem = createItem;
	exports.createParticleLayer = createParticleLayer;
	exports.createParticleSim = createParticleSim;
	exports.createVoxelFluidSurface = createVoxelFluidSurface;
	exports.createWebSocketTransport = createWebSocketTransport;
	exports.dungeonMapFromJson = dungeonMapFromJson;
	exports.dungeonMapToJson = dungeonMapToJson;
	exports.easeInCubic = easeInCubic;
	exports.easeInOutCubic = easeInOutCubic;
	exports.easeInOutQuad = easeInOutQuad;
	exports.easeInQuad = easeInQuad;
	exports.easeOutCubic = easeOutCubic;
	exports.easeOutQuad = easeOutQuad;
	exports.exportDungeonMap = exportDungeonMap;
	exports.findDoorCandidates = findDoorCandidates;
	exports.findOffPaletteColors = findOffPaletteColors;
	exports.fluidCellAt = fluidCellAt;
	exports.fluidDepthAt = fluidDepthAt;
	exports.fluidFieldFromDungeon = fluidFieldFromDungeon;
	exports.fluidLevel = fluidLevel;
	exports.generateCellularDungeon = generateCellularDungeon;
	exports.getTheme = getTheme;
	exports.hasBillboardEffect = hasBillboardEffect;
	exports.importDungeonMap = importDungeonMap;
	exports.isBlockedCell = isBlockedCell;
	exports.isLightPassableCell = isLightPassableCell;
	exports.isWalkableCell = isWalkableCell;
	exports.linear = linear;
	exports.loadMultiAtlas = loadMultiAtlas;
	exports.loadSkybox = loadSkybox;
	exports.loadTextureAtlas = loadTextureAtlas;
	exports.loadTiledMap = loadTiledMap;
	exports.makeRng = makeRng;
	exports.normaliseVoxelBands = normaliseVoxelBands;
	exports.normaliseVoxelFoam = normaliseVoxelFoam;
	exports.packFaceTint = packFaceTint;
	exports.packedAtlasResolver = packedAtlasResolver;
	exports.parseHexColor = parseHexColor;
	exports.parsePaletteColors = parsePaletteColors;
	exports.placeFluidCircle = placeFluidCircle;
	exports.rampColor = rampColor;
	exports.registerBillboardEffect = registerBillboardEffect;
	exports.registerTheme = registerTheme;
	exports.resolveEasing = resolveEasing;
	exports.resolvePaletteBands = resolvePaletteBands;
	exports.resolveSprite = resolveSprite;
	exports.resolveTheme = resolveTheme;
	exports.sampleCellLighting = sampleCellLighting;
	exports.setCeilSkirtTiles = setCeilSkirtTiles;
	exports.setCeilingHeightOffset = setCeilingHeightOffset;
	exports.setCeilingPanelCount = setCeilingPanelCount;
	exports.setFloorHeightOffset = setFloorHeightOffset;
	exports.setFloorSkirtTiles = setFloorSkirtTiles;
	exports.setSkyPanelCount = setSkyPanelCount;
	exports.showInventory = showInventory;
	exports.spriteToUvRect = spriteToUvRect;
	exports.stepFluid = stepFluid;
	exports.toFaceRotation = toFaceRotation;
	exports.underwaterState = underwaterState;
	exports.updateFluidMask = updateFluidMask;
	exports.variantFor = variantFor;
	exports.wallOffDoorGroup = wallOffDoorGroup;
});

//# sourceMappingURL=atomic-core.umd.cjs.map