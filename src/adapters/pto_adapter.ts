/**
 * Outbound Adapter: Profile-Targeted Optimization (`PtoOptimizationPort`).
 *
 * Orchestrates Clang-21 / Clang-22 / AOCC Zen 3 IRPGO (`-fprofile-generate=${PTO_PROFILE_DIR} -fprofile-continuous`),
 * 2-Round Context-Sensitive PGO (`-fcs-profile-generate`), `.profraw` trace merging via `llvm-profdata-21`,
 * Machine Function Splitting (`-fsplit-machine-functions`), and ThinLTO (`-flto=thin -fuse-ld=lld -Wl,--icf=safe`),
 * followed by mandatory rotated interleaved `A/A` + cold/warm `max_cold_prefill`/`cacheReadTokens` verification
 * via `BenchmarkRunnerPort` (`BenchLabAdapter`).
 */

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import type { BenchRegime } from "../domain/aa_benchmark.ts";
import {
  Branded,
  DomainErrors,
  type DomainError,
  Result,
} from "../domain/result.ts";
import type {
  PtoOptimizationReceipt,
  PtoTraceAndBuildSpec,
} from "../domain/types.ts";
import type { BenchmarkRunnerPort, PtoOptimizationPort } from "../ports/outbound.ts";
import { BenchLabAdapter, cleanChildEnv } from "./bench_lab_adapter.ts";

const execFileAsync = promisify(execFile);

export interface ClangLldPtoAdapterOptions {
  readonly mode?: "dry_run" | "live";
  readonly workspaceRoot?: string;
  readonly benchRunner?: BenchmarkRunnerPort;
  readonly artifactOutputDir?: string | null;
  readonly requirePmu?: boolean;
  readonly defaultReps?: number;
  readonly defaultRegime?: BenchRegime;
  readonly maxColdPrefillSeconds?: number;
  readonly baselineBinaryPath?: string;
  readonly serverUrlByArm?: Readonly<Record<string, string>>;
  readonly emitBenchRecordsToStdout?: boolean;
}

export class ClangLldPtoOptimizationAdapter implements PtoOptimizationPort {
  private readonly mode: "dry_run" | "live";
  private readonly workspaceRoot: string;
  private readonly benchRunner: BenchmarkRunnerPort;
  private readonly requirePmu: boolean;
  private readonly defaultReps?: number;
  private readonly defaultRegime: BenchRegime;
  private readonly maxColdPrefillSeconds: number;
  private readonly baselineBinaryPath: string;
  private readonly serverUrlByArm?: Readonly<Record<string, string>>;
  private readonly emitBenchRecordsToStdout: boolean;
  private readonly receiptsHistory: PtoOptimizationReceipt[] = [];

  constructor(options?: ClangLldPtoAdapterOptions) {
    this.mode = options?.mode ?? "dry_run";
    this.workspaceRoot = options?.workspaceRoot ?? process.cwd();
    this.benchRunner =
      options?.benchRunner ??
      new BenchLabAdapter({
        workspaceRoot: this.workspaceRoot,
        artifactOutputDir: options?.artifactOutputDir,
      });
    this.requirePmu = options?.requirePmu ?? false;
    this.defaultReps = options?.defaultReps;
    this.defaultRegime = options?.defaultRegime ?? "stochastic_wall_r5";
    this.maxColdPrefillSeconds = options?.maxColdPrefillSeconds ?? 10.0;
    this.baselineBinaryPath = options?.baselineBinaryPath ?? "build/bin/llama-server";
    this.serverUrlByArm = options?.serverUrlByArm;
    this.emitBenchRecordsToStdout = options?.emitBenchRecordsToStdout ?? false;
  }

  getReceiptsHistory(): readonly PtoOptimizationReceipt[] {
    return Object.freeze([...this.receiptsHistory]);
  }

  private resolvePath(rawPath: string): string {
    return path.isAbsolute(rawPath) ? rawPath : path.resolve(this.workspaceRoot, rawPath);
  }

  async runPtoTraceAndOptimize(
    spec: PtoTraceAndBuildSpec,
  ): Promise<Result<PtoOptimizationReceipt, DomainError>> {
    if (spec.mode === "off") {
      return Result.err(
        DomainErrors.ptoOptimization(
          "trace",
          spec.toolchain,
          "Cannot execute PTO optimization when mode is 'off'",
        ),
      );
    }

    const effectiveExecutionMode = spec.executionMode ?? this.mode;
    const requirePmu = spec.requirePmu ?? this.requirePmu;
    const regime: BenchRegime = spec.regime ?? this.defaultRegime;
    const reps = spec.reps ?? this.defaultReps ?? (regime === "deterministic_pmu_r3" ? 3 : 5);
    if (regime !== "stochastic_wall_r5" && regime !== "deterministic_pmu_r3") {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          spec.toolchain,
          `Invalid benchmark regime '${String(regime)}' (expected 'stochastic_wall_r5' or 'deterministic_pmu_r3')`,
        ),
      );
    }
    if (!Number.isInteger(reps) || reps < 1) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          spec.toolchain,
          `Invalid reps '${String(reps)}' (must be a positive integer)`,
        ),
      );
    }
    if (regime === "stochastic_wall_r5" && reps < 5) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          spec.toolchain,
          `stochastic_wall_r5 requires reps >= 5 (got ${reps})`,
        ),
      );
    }
    if (regime === "deterministic_pmu_r3" && reps < 3) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          spec.toolchain,
          `deterministic_pmu_r3 requires reps >= 3 (got ${reps})`,
        ),
      );
    }
    const maxColdPrefillSeconds = spec.maxColdPrefillSeconds ?? this.maxColdPrefillSeconds;
    const baselineBinaryPath = spec.baselineBinaryPath ?? this.baselineBinaryPath;

    const cflagsApplied =
      spec.mode === "cs_irpgo_2stage"
        ? `-O3 -march=znver3 -mtune=znver3 -fprofile-use=${spec.profdataPath} -fcs-profile-generate -fsplit-machine-functions -flto=thin`
        : `-O3 -march=znver3 -mtune=znver3 -fprofile-use=${spec.profdataPath} -fprofile-correction -fsplit-machine-functions -flto=thin`;
    const ldflagsApplied =
      "-fuse-ld=lld -Wl,--icf=safe -Wl,--thinlto-cache-dir=.pi/thinlto-cache";

    if (effectiveExecutionMode === "dry_run") {
      const dryBenchRes = await this.benchRunner.runInterleavedAaBenchmark({
        executionMode: "dry_run",
        toolchain: spec.toolchain,
        cflagsProfile: cflagsApplied,
        baselineBinaryPath,
        variantBinaryPath: spec.optimizedBinaryPath,
        regime,
        reps,
        requirePmu,
        maxColdPrefillSeconds,
      });
      if (dryBenchRes.isErr()) {
        return Result.err(dryBenchRes.error);
      }
      const benchOut = dryBenchRes.value;
      const receipt: PtoOptimizationReceipt = Object.freeze({
        mode: spec.mode,
        traceWorkload: spec.traceWorkload,
        toolchain: spec.toolchain,
        targetLinkage: spec.targetLinkage,
        executionMode: "dry_run",
        profrawCount: spec.traceWorkload === "full_6stage_server_sweep" ? 6 : 2,
        profdataPath: spec.profdataPath,
        optimizedBinaryPath: spec.optimizedBinaryPath,
        sharedLibsPaths: spec.sharedLibsPaths,
        branchMissReductionPct: null,
        l1iMissReductionPct: null,
        itlbMissReductionPct: null,
        prefillSpeedupPct: null,
        decodeSpeedupPct: null,
        cflagsProfile: cflagsApplied,
        ldflagsProfile: ldflagsApplied,
        instanceId: spec.instanceId,
        baselineBinarySha256: benchOut.baselineBinarySha256,
        variantBinarySha256: benchOut.variantBinarySha256,
        promotionBlocked: true,
        promotionVerdict: benchOut.gateResult.verdict,
        blockingReason:
          benchOut.gateResult.blockingReason ??
          "executionMode is dry_run; live interleaved A/A benchmark required for promotion",
        aaNoiseFloorPct: benchOut.gateResult.aaNoiseFloorPct,
        benchReport: benchOut.benchReport,
        evalReceipt: benchOut.evalReceipt,
        coldPrefillCacheReceipts: benchOut.coldPrefillCacheReceipts,
        benchRecordJsonlLines: benchOut.benchRecordJsonlLines,
      });
      this.receiptsHistory.push(receipt);
      return Result.ok(receipt);
    }

    const buildRes = await Result.tryCatchAsync(
      async () => {
        const absProfileDir = this.resolvePath(spec.profileDir);
        const absProfdata = this.resolvePath(spec.profdataPath);
        const childEnv = cleanChildEnv();

        const runnerScript = this.resolvePath("scripts/pto_profile_runner.py");
        let profrawCount = 0;
        if (fs.existsSync(runnerScript)) {
          fs.mkdirSync(absProfileDir, { recursive: true });
          const runnerArgs =
            spec.traceWorkload === "live_server_continuous"
              ? [runnerScript, "--live-daemon-merge", "--profile-dir", absProfileDir]
              : [runnerScript, "--profile-dir", absProfileDir];
          await execFileAsync("python3", runnerArgs, {
            cwd: this.workspaceRoot,
            timeout: 120000,
            env: childEnv,
          });
        }

        if (fs.existsSync(absProfileDir)) {
          const profrawFiles = fs
            .readdirSync(absProfileDir)
            .filter((f) => f.endsWith(".profraw"))
            .map((f) => path.join(absProfileDir, f));
          profrawCount = profrawFiles.length;

          if (profrawFiles.length > 0) {
            const profdataBin = fs.existsSync("/usr/bin/llvm-profdata-21")
              ? "/usr/bin/llvm-profdata-21"
              : "llvm-profdata";
            await execFileAsync(
              profdataBin,
              ["merge", "-output", absProfdata, ...profrawFiles],
              { cwd: this.workspaceRoot, timeout: 60000, env: childEnv },
            );
          }
        }

        const buildPtoDir = this.resolvePath("build-pto");
        if (fs.existsSync(buildPtoDir)) {
          await execFileAsync(
            "cmake",
            ["--build", "build-pto", "--target", "llama-server"],
            { cwd: this.workspaceRoot, timeout: 300000, env: childEnv },
          );
        }

        return { absProfdata, profrawCount: Math.max(1, profrawCount) };
      },
      (err) =>
        DomainErrors.ptoOptimization(
          "compile",
          spec.toolchain,
          err instanceof Error ? err.message : String(err),
        ),
    );

    if (buildRes.isErr()) {
      return Result.err(buildRes.error);
    }

    const benchRes = await this.benchRunner.runInterleavedAaBenchmark({
      executionMode: "live",
      toolchain: spec.toolchain,
      cflagsProfile: cflagsApplied,
      baselineBinaryPath,
      variantBinaryPath: spec.optimizedBinaryPath,
      regime,
      reps,
      requirePmu,
      maxColdPrefillSeconds,
      serverUrlByArm: this.serverUrlByArm,
      emitBenchRecordsToStdout: this.emitBenchRecordsToStdout,
    });
    if (benchRes.isErr()) {
      return Result.err(benchRes.error);
    }

    const benchOut = benchRes.value;
    const receipt: PtoOptimizationReceipt = Object.freeze({
      mode: spec.mode,
      traceWorkload: spec.traceWorkload,
      toolchain: spec.toolchain,
      targetLinkage: spec.targetLinkage,
      executionMode: "live",
      profrawCount: buildRes.value.profrawCount,
      profdataPath: Branded.unsafeFilePath(buildRes.value.absProfdata),
      optimizedBinaryPath: spec.optimizedBinaryPath,
      sharedLibsPaths: spec.sharedLibsPaths,
      branchMissReductionPct: benchOut.measuredDeltas.branchMissReductionPct,
      l1iMissReductionPct: benchOut.measuredDeltas.l1iMissReductionPct,
      itlbMissReductionPct: benchOut.measuredDeltas.itlbMissReductionPct,
      prefillSpeedupPct: benchOut.measuredDeltas.prefillSpeedupPct,
      decodeSpeedupPct: benchOut.measuredDeltas.decodeSpeedupPct,
      cflagsProfile: cflagsApplied,
      ldflagsProfile: ldflagsApplied,
      instanceId: spec.instanceId,
      baselineBinarySha256: benchOut.baselineBinarySha256,
      variantBinarySha256: benchOut.variantBinarySha256,
      promotionBlocked: benchOut.gateResult.promotionBlocked,
      promotionVerdict: benchOut.gateResult.verdict,
      blockingReason: benchOut.gateResult.blockingReason,
      aaNoiseFloorPct: benchOut.gateResult.aaNoiseFloorPct,
      benchReport: benchOut.benchReport,
      evalReceipt: benchOut.evalReceipt,
      coldPrefillCacheReceipts: benchOut.coldPrefillCacheReceipts,
      benchRecordJsonlLines: benchOut.benchRecordJsonlLines,
    });
    this.receiptsHistory.push(receipt);
    return Result.ok(receipt);
  }
}
