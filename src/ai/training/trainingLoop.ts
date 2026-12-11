import { TrainMode, type TrainConfig } from "@app-types/game.type";
import { Agent } from "../agent/agent";
import { loadBrain, loadGeneration, saveBrain, saveGeneration } from "../model";
import { Team } from "@app-types/team.type";
import { CONFIG_IA } from "@/config";
import { Brain } from "../network/brain";
import { createGameLoop, createGameState } from "@game/gameLoop";
import { bestBrain, evolve } from "./evolution";
import { spawnToPixel } from "@/modes";
import { NetworkRenderer } from "@ai/visualization/networkRenderer";
import { Player } from "@entities/Player";
import { ControlMode } from "@app-types/control.type";
import { MAPS } from "@game/maps";
import { randomTrainingSpawns } from "./spawn";
import type { Vector2 } from "@utils/vector2";

export class TrainingLoop {
    private generation: number;
    private seekerAgents: Agent[] = [];
    private hiderAgents: Agent[] = [];
    private ctx: CanvasRenderingContext2D;
    private config: TrainConfig;
    private seekerRenderer: NetworkRenderer;
    private hiderRenderer: NetworkRenderer;
    private currentPlayers: Player[] = [];
    private highlightSet = new Set<string>();

    constructor(ctx: CanvasRenderingContext2D, config: TrainConfig) {
        this.ctx = ctx;
        this.config = config;

        const isNew = config.trainMode === TrainMode.NEW;
        this.generation = isNew ? 0 : loadGeneration();

        const savedSeeker = isNew ? null : loadBrain(Team.SEEKER);
        const savedHider = isNew ? null : loadBrain(Team.HIDER);

        this.seekerAgents = this.createPopulation(
            Team.SEEKER,
            config.agentsPerTeam,
            savedSeeker,
        );
        this.hiderAgents = this.createPopulation(
            Team.HIDER,
            config.agentsPerTeam,
            savedHider,
        );

        this.seekerRenderer = new NetworkRenderer("seeker");
        this.hiderRenderer = new NetworkRenderer("hider");
    }

    private createPopulation(
        team: Team,
        count: number,
        savedBrain: ReturnType<typeof loadBrain>,
    ): Agent[] {
        return Array.from({ length: count }, (_, i) => {
            if (savedBrain && i === 0) {
                const brain = new Brain({
                    inputsSize: savedBrain.layers[0],
                    hiddenLayers: savedBrain.layers.slice(1, -1),
                    outputSize: savedBrain.layers[savedBrain.layers.length - 1],
                });
                brain.weights = savedBrain.weights;
                brain.biases = savedBrain.biases;
                return new Agent(team, brain);
            }

            const mutationRate =
                team === Team.SEEKER
                    ? CONFIG_IA.SEEKER_MUTATION_RATE
                    : CONFIG_IA.HIDER_MUTATION_RATE;

            const agent = new Agent(team);

            if (savedBrain && i > 0) {
                agent.brain!.mutate(mutationRate);
            }

            return agent;
        });
    }

    start(): void {
        this.runGeneration();
    }

    private runGeneration(): void {
        this.seekerAgents.forEach((a) => a.resetFitness());
        this.hiderAgents.forEach((a) => a.resetFitness());

        const spawns = this.pickSpawns();
        const players = [
            ...this.seekerAgents.map((agent, i) =>
                this.createTrainingPlayer(Team.SEEKER, i, agent, spawns.seekers[i]),
            ),
            ...this.hiderAgents.map((agent, i) =>
                this.createTrainingPlayer(Team.HIDER, i, agent, spawns.hiders[i]),
            ),
        ];

        this.currentPlayers = players;
        this.highlightSet.clear();

        const state = createGameState(
            players,
            this.config.matchSecs,
            CONFIG_IA.TRAIN_FREEZE_SECS,
        );

        createGameLoop(
            state,
            this.ctx,
            new Set(),
            "train-",
            () => {
                this.onMatchEnd();
            },
            true,
            (players) => {
                this.updateHighlights();
                this.updateVisualization(players);
            },
            this.highlightSet,
        );
    }

    /** Spawn tiles for this generation: random if CONFIG_IA.RANDOM_SPAWN, else the map's fixed spawns. */
    private pickSpawns(): { seekers: Vector2[]; hiders: Vector2[] } {
        const seekerCount = this.seekerAgents.length;
        const hiderCount = this.hiderAgents.length;

        if (CONFIG_IA.RANDOM_SPAWN) {
            const spawns = randomTrainingSpawns(seekerCount, hiderCount);
            if (spawns.minDistanceUsed < CONFIG_IA.MIN_SPAWN_DISTANCE_TILES) {
                console.warn(
                    `[spawn] gen ${this.generation}: min seeker-hider distance relaxed to ${spawns.minDistanceUsed} tiles`,
                );
            }
            return spawns;
        }

        const map = MAPS[this.config.mapId];
        const fixed = (list: readonly Vector2[], count: number) =>
            Array.from({ length: count }, (_, i) => list[i % list.length]);
        return {
            seekers: fixed(map.spawns.seekers, seekerCount),
            hiders: fixed(map.spawns.hiders, hiderCount),
        };
    }

    private createTrainingPlayer(team: Team, index: number, agent: Agent, spawn: Vector2): Player {
        const pos = spawnToPixel(spawn);
        const id = `${team === Team.SEEKER ? "S" : "H"}${index + 1}`;

        return new Player(id, team, pos.x, pos.y, ControlMode.AI, undefined, agent);
    }

    private updateHighlights(): void {
        this.highlightSet.clear();

        if (this.seekerAgents.length > 0) {
            const best = this.seekerAgents.reduce((a, b) =>
                a.fitness > b.fitness ? a : b,
            );
            const player = this.currentPlayers.find((p) => p.agent === best);
            if (player) this.highlightSet.add(player.id);
        }

        if (this.hiderAgents.length > 0) {
            const best = this.hiderAgents.reduce((a, b) =>
                a.fitness > b.fitness ? a : b,
            );
            const player = this.currentPlayers.find((p) => p.agent === best);
            if (player) this.highlightSet.add(player.id);
        }
    }

    private updateVisualization(players: Player[]): void {
        const bestSeeker = this.seekerAgents.reduce((a, b) =>
            a.fitness > b.fitness ? a : b,
        );
        const bestHider = this.hiderAgents.reduce((a, b) =>
            a.fitness > b.fitness ? a : b,
        );

        const seekerPlayer = players.find(
            (p) => p.team === Team.SEEKER && p.agent === bestSeeker,
        );
        const hiderPlayer = players.find(
            (p) => p.team === Team.HIDER && p.agent === bestHider,
        );

        if (seekerPlayer && bestSeeker.brain && bestSeeker.lastInputs) {
            this.seekerRenderer.update(
                bestSeeker.brain,
                bestSeeker.lastInputs,
                bestSeeker.outputs,
            );
        }

        if (hiderPlayer && bestHider.brain && bestHider.lastInputs) {
            this.hiderRenderer.update(
                bestHider.brain,
                bestHider.lastInputs,
                bestHider.outputs,
            );
        }
    }

    private onMatchEnd(): void {
        const teamSeekerFitness =
            [...this.seekerAgents]
                .sort((a, b) => b.fitness - a.fitness)
                .slice(0, 3)
                .reduce((sum, a) => sum + a.fitness, 0) / 3;

        const teamHiderFitness =
            [...this.hiderAgents]
                .sort((a, b) => b.fitness - a.fitness)
                .slice(0, 3)
                .reduce((sum, a) => sum + a.fitness, 0) / 3;

        this.seekerAgents.forEach((a) => a.addFitness(teamSeekerFitness * 0.3));
        this.hiderAgents.forEach((a) => a.addFitness(teamHiderFitness * 0.3));

        const bestSeekerFitness = Math.max(
            ...this.seekerAgents.map((a) => a.fitness),
        );
        const bestHiderFitness = Math.max(
            ...this.hiderAgents.map((a) => a.fitness),
        );

        this.seekerAgents = evolve(this.seekerAgents, Team.SEEKER);
        this.hiderAgents = evolve(this.hiderAgents, Team.HIDER);

        const bestSeekerBrain = bestBrain(this.seekerAgents);
        const bestHiderBrain = bestBrain(this.hiderAgents);

        saveBrain(Team.SEEKER, {
            weights: bestSeekerBrain.weights,
            biases: bestSeekerBrain.biases,
            layers: bestSeekerBrain.layers,
        });
        saveBrain(Team.HIDER, {
            weights: bestHiderBrain.weights,
            biases: bestHiderBrain.biases,
            layers: bestHiderBrain.layers,
        });

        saveGeneration(++this.generation);

        document.getElementById("stat-generation")!.textContent = String(
            this.generation,
        );
        document.getElementById("train-generation-label")!.textContent =
            `gen ${this.generation}`;
        document.getElementById("stat-best-seeker")!.textContent =
            bestSeekerFitness.toFixed(1);
        document.getElementById("stat-best-hider")!.textContent =
            bestHiderFitness.toFixed(1);

        this.runGeneration();
    }
}
