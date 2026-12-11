import { CONFIG_IA } from "@/config";
import { getLayout } from "@game/map";
import { TileType } from "@app-types/map.type";
import { Vector2 } from "@utils/vector2";

const MAX_ATTEMPTS = 100;

export interface RandomSpawns {
    seekers: Vector2[];
    hiders: Vector2[];
    /** Smallest seeker-hider distance (in tiles) that had to be accepted. */
    minDistanceUsed: number;
}

/**
 * Picks distinct random EMPTY tiles for every agent. Hiders are kept at least
 * `minDistance` tiles (Euclidean) away from every seeker; when no tile is found
 * after MAX_ATTEMPTS tries the distance is relaxed by one tile and retried.
 * Pure: depends only on its arguments (pass `rng` for deterministic tests).
 */
export function pickRandomSpawns(
    layout: TileType[][],
    seekerCount: number,
    hiderCount: number,
    minDistance: number,
    rng: () => number = Math.random,
): RandomSpawns {
    const free: Vector2[] = [];
    layout.forEach((row, y) =>
        row.forEach((tile, x) => {
            if (tile === TileType.EMPTY) free.push(new Vector2(x, y));
        }),
    );

    if (free.length < seekerCount + hiderCount) {
        throw new Error(
            `Not enough empty tiles (${free.length}) for ${seekerCount + hiderCount} agents`,
        );
    }

    const used = new Set<string>();
    const key = (t: Vector2) => `${t.x},${t.y}`;
    const randomFreeTile = () => free[Math.floor(rng() * free.length)];

    const seekers: Vector2[] = [];
    while (seekers.length < seekerCount) {
        const tile = randomFreeTile();
        if (used.has(key(tile))) continue;
        used.add(key(tile));
        seekers.push(tile);
    }

    const farFromSeekers = (tile: Vector2, dist: number) =>
        seekers.every((s) => Math.hypot(s.x - tile.x, s.y - tile.y) >= dist);

    const hiders: Vector2[] = [];
    let minDistanceUsed = minDistance;
    while (hiders.length < hiderCount) {
        // Each hider starts at the full distance; only the ones that don't fit get relaxed.
        let dist = minDistance;
        let tile: Vector2 | null = null;
        while (!tile) {
            for (let attempt = 0; attempt < MAX_ATTEMPTS && !tile; attempt++) {
                const candidate = randomFreeTile();
                if (!used.has(key(candidate)) && farFromSeekers(candidate, dist)) tile = candidate;
            }
            // At dist 0 every unused tile qualifies, and enough exist (checked above),
            // so this loop terminates.
            if (!tile) dist = Math.max(0, dist - 1);
        }
        used.add(key(tile));
        hiders.push(tile);
        minDistanceUsed = Math.min(minDistanceUsed, dist);
    }

    return { seekers, hiders, minDistanceUsed };
}

/** Random spawns on the active map, using CONFIG_IA.MIN_SPAWN_DISTANCE_TILES. */
export function randomTrainingSpawns(seekerCount: number, hiderCount: number): RandomSpawns {
    return pickRandomSpawns(
        getLayout(),
        seekerCount,
        hiderCount,
        CONFIG_IA.MIN_SPAWN_DISTANCE_TILES,
    );
}
