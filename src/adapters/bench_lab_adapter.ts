/**
 * Outbound Adapter: `BenchLabAdapter` (`BenchmarkRunnerPort`).
 *
 * Implements `T4`, `G-01`, `G-06`, and `BENCHMARK_TOOLKIT_DESIGN.md` (§3-§5):
 *   - Provenance locking (`git_sha`, `git_dirty`, `binary_sha256` on `baseline`, `baseline_aa` === `baseline`, `variant_1`)
 *   - Secret stripping (`cleanChildEnv` removes `SAIR_API_KEY` & credential tokens)
 *   - `G-06` PMU enforcement (`requirePmu: true` fails closed; default dev mode auto-degrades with `pmu.perf_available = false` + `process.resourceUsage()`)
 *   - Rotated Latin-square interleaved execution across `["baseline", "baseline_aa", "variant_1"]`
 *   - Paired cold-vs-warm `max_cold_prefill` & `cacheReadTokens` subtraction receipts
 *   - `BENCH_RECORD=` JSONL emission and immutable `.ctx-capsule/bench/<run_id>/` artifact bundles
 */

import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import {
  type AaBenchmarkRunOutput,
  type AaBenchmarkRunRequest,
  type AaBenchmarkSlotDef,
  type AaBenchmarkSlotProbeResult,
  type BenchmarkRunnerPort,
} from "../ports/outbound.ts";
import {
  type BenchArmReport,
  type BenchExecutionPolicy,
  type BenchPreflight,
  type BenchProvenance,
  type BenchPmuSummary,
  type BenchRecordV1,
  type BenchRegime,
  type BenchSlotReport,
  type ColdPrefillCacheReceipt,
  type ColdPrefillProbeSample,
  type EvalReceiptArtifact,
  type EvalReceiptArtifactRole,
  type RawLlamaUsagePayload,
  type RawSampleTsvRow,
  buildBenchReportV1,
  buildEvalReceiptV1,
  buildRotatedArmSchedule,
  computeColdPrefillCacheReceipt,
  computeSlotStats,
  evaluateAaPromotionGate,
  formatBenchRecordJsonlLine,
  formatBenchReportMarkdown,
  formatRawSamplesTsv,
  normalizeGitSha,
  normalizeLlamaUsageFields,
  normalizeSha256Hex,
  sha256HexUtf8,
} from "../domain/aa_benchmark.ts";
import { DomainErrors, type DomainError, Result } from "../domain/result.ts";

const execFileAsync = promisify(execFile);
let runSeqCounter = 0;

export interface PmuAvailabilityInfo {
  readonly perfAvailable: boolean;
  readonly perfEventParanoid: number | null;
  readonly reason: string | null;
}

export type SlotProbeRunnerFn = (ctx: {
  readonly arm: "baseline" | "baseline_aa" | "variant_1";
  readonly slot: AaBenchmarkSlotDef;
  readonly rep: number;
  readonly serverUrl?: string;
  readonly binaryPath: string;
}) => Promise<AaBenchmarkSlotProbeResult>;

export interface BenchLabAdapterOptions {
  readonly workspaceRoot?: string;
  readonly artifactOutputDir?: string | null;
  readonly probeSlotFn?: SlotProbeRunnerFn;
  readonly checkPmuFn?: () => Promise<PmuAvailabilityInfo>;
  readonly binarySha256Overrides?: Readonly<Record<string, string>>;
  readonly stdoutSink?: (line: string) => void;
  readonly forceOverwrite?: boolean;
}

const DEFAULT_SLOTS: readonly AaBenchmarkSlotDef[] = Object.freeze([
  {
    slot_id: "pp512_cold_warm",
    params: { n_prompt: 512, n_gen: 0, probe: "cold_warm_prefill" },
    primary_metric: "tok_per_s",
    higher_is_better: true,
  },
  {
    slot_id: "tg128",
    params: { n_prompt: 0, n_gen: 128 },
    primary_metric: "tok_per_s",
    higher_is_better: true,
  },
] as readonly AaBenchmarkSlotDef[]);

export function cleanChildEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Readonly<Record<string, string>> {
  const cleaned: Record<string, string> = {};
  const blockedPatterns = [
    /^SAIR_API_KEY$/i,
    /API_KEY$/i,
    /SECRET$/i,
    /TOKEN$/i,
    /PASSWORD$/i,
  ];
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined) continue;
    if (blockedPatterns.some((re) => re.test(k))) {
      continue;
    }
    cleaned[k] = v;
  }
  return Object.freeze(cleaned);
}

async function defaultCheckPmuAvailability(): Promise<PmuAvailabilityInfo> {
  let paranoid: number | null = null;
  try {
    const raw = fs.readFileSync("/proc/sys/kernel/perf_event_paranoid", "utf8").trim();
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      paranoid = parsed;
    }
  } catch {
    paranoid = null;
  }

  if (paranoid !== null && paranoid > 2) {
    return Object.freeze({
      perfAvailable: false,
      perfEventParanoid: paranoid,
      reason: `perf_event_paranoid=${paranoid} > 2`,
    });
  }

  try {
    await execFileAsync("perf", ["--version"], {
      timeout: 2000,
      env: cleanChildEnv(),
    });
    return Object.freeze({
      perfAvailable: true,
      perfEventParanoid: paranoid,
      reason: null,
    });
  } catch {
    return Object.freeze({
      perfAvailable: false,
      perfEventParanoid: paranoid,
      reason: "perf binary not executable or PMU restricted",
    });
  }
}

function sha256FileIfExists(filePath: string): { readonly sha256: string; readonly bytes: number } | null {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return null;
    }
    const buf = fs.readFileSync(filePath);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    return { sha256, bytes: buf.byteLength };
  } catch {
    return null;
  }
}

async function readGitProvenance(workspaceRoot: string): Promise<{
  readonly gitSha: string;
  readonly gitDirty: boolean;
}> {
  try {
    const [shaRes, statusRes] = await Promise.all([
      execFileAsync("git", ["-C", workspaceRoot, "rev-parse", "HEAD"], {
        timeout: 3000,
        env: cleanChildEnv(),
      }),
      execFileAsync("git", ["-C", workspaceRoot, "status", "--short", "-u"], {
        timeout: 3000,
        env: cleanChildEnv(),
      }),
    ]);
    return {
      gitSha: normalizeGitSha(shaRes.stdout),
      gitDirty: statusRes.stdout.trim().length > 0,
    };
  } catch {
    return {
      gitSha: "0000000",
      gitDirty: false,
    };
  }
}

function readCpuGovernor(): string {
  try {
    return fs
      .readFileSync("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor", "utf8")
      .trim();
  } catch {
    return "unknown";
  }
}

function readThpMode(): string {
  try {
    const raw = fs.readFileSync("/sys/kernel/mm/transparent_hugepage/enabled", "utf8").trim();
    const active = /\[([^\]]+)\]/.exec(raw);
    return active ? active[1] : raw;
  } catch {
    return "unknown";
  }
}

function postJson(
  url: string,
  body: Record<string, unknown>,
  timeoutMs = 15000,
): Promise<{ readonly statusCode: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const parsedUrl = new URL(url);
    const req = http.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port,
        path: parsedUrl.pathname + parsedUrl.search,
        method: "POST",
        timeout: timeoutMs,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error(`HTTP timeout calling ${url}`));
    });
    req.on("error", (err) => reject(err));
    req.write(payload);
    req.end();
  });
}

async function probeHttpLlamaServerSlot(ctx: {
  readonly arm: "baseline" | "baseline_aa" | "variant_1";
  readonly slot: AaBenchmarkSlotDef;
  readonly rep: number;
  readonly serverUrl: string;
}): Promise<AaBenchmarkSlotProbeResult> {
  const nPrompt = Number(ctx.slot.params.n_prompt ?? 256);
  const nGen = Number(ctx.slot.params.n_gen ?? 64);
  const sharedPrefix = "ctx-capsule zone0-zone1 benchmark prefix ".repeat(Math.max(4, Math.floor(nPrompt / 8)));
  const coldPrompt = `[salt-${ctx.arm}-${ctx.slot.slot_id}-${ctx.rep}-${Date.now()}] ${sharedPrefix}`;
  const warmPrompt = `[warm-${ctx.slot.slot_id}] ${sharedPrefix}`;

  const t0 = process.hrtime.bigint();
  const coldResp = await postJson(`${ctx.serverUrl.replace(/\/$/, "")}/completion`, {
    prompt: coldPrompt,
    n_predict: Math.max(1, nGen),
    cache_prompt: true,
    temperature: 0,
  });
  if (coldResp.statusCode < 200 || coldResp.statusCode >= 300) {
    throw new Error(`llama-server HTTP ${coldResp.statusCode} on cold probe`);
  }
  const coldPayload = JSON.parse(coldResp.body) as RawLlamaUsagePayload;
  const coldUsage = normalizeLlamaUsageFields(coldPayload);

  const warmResp = await postJson(`${ctx.serverUrl.replace(/\/$/, "")}/completion`, {
    prompt: warmPrompt,
    n_predict: Math.max(1, nGen),
    cache_prompt: true,
    temperature: 0,
  });
  if (warmResp.statusCode < 200 || warmResp.statusCode >= 300) {
    throw new Error(`llama-server HTTP ${warmResp.statusCode} on warm probe`);
  }
  const t1 = process.hrtime.bigint();
  const warmPayload = JSON.parse(warmResp.body) as RawLlamaUsagePayload;
  const warmUsage = normalizeLlamaUsageFields(warmPayload);

  const wallMs = Number(t1 - t0) / 1e6;
  const isDecode = ctx.slot.slot_id.includes("tg") || nGen > 0 && nPrompt === 0;
  const primaryTokPerSec = isDecode
    ? (warmUsage.decode_tok_per_s > 0 ? warmUsage.decode_tok_per_s : coldUsage.decode_tok_per_s)
    : (coldUsage.prefill_tok_per_s > 0
        ? coldUsage.prefill_tok_per_s
        : wallMs > 0
          ? (coldUsage.prompt_eval_tokens / wallMs) * 1000
          : 0);

  return {
    raw_value: Number(primaryTokPerSec.toFixed(2)),
    wall_ns: Math.max(0, Math.round(wallMs * 1e6)),
    cold_sample: {
      arm: ctx.arm,
      slot_id: ctx.slot.slot_id,
      rep: ctx.rep,
      total_prompt_tokens: coldUsage.total_prompt_tokens,
      prompt_eval_tokens: coldUsage.prompt_eval_tokens,
      cache_read_tokens: coldUsage.cache_read_tokens,
      prefill_ms: coldUsage.prefill_ms > 0 ? coldUsage.prefill_ms : wallMs,
      prefill_tok_per_s: coldUsage.prefill_tok_per_s,
    },
    warm_sample: {
      arm: ctx.arm,
      slot_id: ctx.slot.slot_id,
      rep: ctx.rep,
      total_prompt_tokens: warmUsage.total_prompt_tokens,
      prompt_eval_tokens: warmUsage.prompt_eval_tokens,
      cache_read_tokens: warmUsage.cache_read_tokens,
      prefill_ms: warmUsage.prefill_ms,
      prefill_tok_per_s: warmUsage.prefill_tok_per_s,
    },
  };
}

function isProtectedPath(targetDir: string): boolean {
  const normalized = targetDir.replace(/\\/g, "/");
  return (
    normalized.includes("/SUBMISSIONS.md") ||
    normalized.includes("/LEDGER.md") ||
    /\/kernel\/[^/]+\/submit(\/|$)/.test(normalized)
  );
}

export class BenchLabAdapter implements BenchmarkRunnerPort {
  private readonly workspaceRoot: string;
  private readonly artifactOutputDir: string | null;
  private readonly probeSlotFn?: SlotProbeRunnerFn;
  private readonly checkPmuFn: () => Promise<PmuAvailabilityInfo>;
  private readonly binarySha256Overrides: Readonly<Record<string, string>>;
  private readonly stdoutSink?: (line: string) => void;
  private readonly forceOverwrite: boolean;

  constructor(options?: BenchLabAdapterOptions) {
    this.workspaceRoot = options?.workspaceRoot ?? process.cwd();
    this.artifactOutputDir =
      options?.artifactOutputDir === undefined
        ? path.join(this.workspaceRoot, ".ctx-capsule", "bench")
        : options.artifactOutputDir;
    this.probeSlotFn = options?.probeSlotFn;
    this.checkPmuFn = options?.checkPmuFn ?? defaultCheckPmuAvailability;
    this.binarySha256Overrides = options?.binarySha256Overrides ?? {};
    this.stdoutSink = options?.stdoutSink;
    this.forceOverwrite = options?.forceOverwrite ?? false;
  }

  private resolvePath(p: string): string {
    return path.isAbsolute(p) ? p : path.resolve(this.workspaceRoot, p);
  }

  async runInterleavedAaBenchmark(
    request: AaBenchmarkRunRequest,
  ): Promise<Result<AaBenchmarkRunOutput, DomainError>> {
    const slots = request.slots && request.slots.length > 0 ? request.slots : DEFAULT_SLOTS;
    const regime: BenchRegime = request.regime ?? "stochastic_wall_r5";
    const reps = request.reps ?? (regime === "deterministic_pmu_r3" ? 3 : 5);
    if (regime !== "stochastic_wall_r5" && regime !== "deterministic_pmu_r3") {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          `Invalid benchmark regime '${String(regime)}' (expected 'stochastic_wall_r5' or 'deterministic_pmu_r3')`,
        ),
      );
    }
    if (!Number.isInteger(reps) || reps < 1) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          `Invalid reps '${String(reps)}' (must be a positive integer)`,
        ),
      );
    }
    if (regime === "stochastic_wall_r5" && reps < 5) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          `stochastic_wall_r5 requires reps >= 5 (got ${reps})`,
        ),
      );
    }
    if (regime === "deterministic_pmu_r3" && reps < 3) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          `deterministic_pmu_r3 requires reps >= 3 (got ${reps})`,
        ),
      );
    }
    const maxColdPrefillSeconds = request.maxColdPrefillSeconds ?? 10.0;
    if (!Number.isFinite(maxColdPrefillSeconds) || maxColdPrefillSeconds <= 0) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          `Invalid maxColdPrefillSeconds '${String(maxColdPrefillSeconds)}' (must be a positive finite number)`,
        ),
      );
    }
    const perSlotRegressionLimitPct = request.perSlotRegressionLimitPct ?? -1.0;
    if (!Number.isFinite(perSlotRegressionLimitPct)) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          `Invalid perSlotRegressionLimitPct '${String(perSlotRegressionLimitPct)}' (must be finite)`,
        ),
      );
    }
    const pairedDifferential = request.pairedDifferential ?? false;
    const requirePmu = request.requirePmu ?? false;

    const nowIso = new Date().toISOString();
    const runIdStamp = nowIso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    runSeqCounter += 1;
    const runId = `${runIdStamp}-${String(runSeqCounter).padStart(4, "0")}-ctx_capsule-aa`;

    const [gitProv, pmuInfo] = await Promise.all([
      readGitProvenance(this.workspaceRoot),
      this.checkPmuFn(),
    ]);

    // G-06: --require-pmu hard-fails when PMU is unavailable; default dev mode auto-degrades cleanly
    if (request.executionMode === "live" && requirePmu && !pmuInfo.perfAvailable) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          `PMU counters required (--require-pmu) but unavailable: ${pmuInfo.reason ?? "perf restricted"}`,
        ),
      );
    }

    const cpus = os.cpus();
    const hardwareFingerprint = `${os.arch()}|${cpus[0]?.model ?? "unknown"}|${cpus.length}c|ram=${Math.round(os.totalmem() / (1024 * 1024 * 1024))}G`;
    const preflightWarnings: string[] = [];
    const governor = readCpuGovernor();
    if (governor !== "performance" && governor !== "unknown") {
      preflightWarnings.push(`CPU scaling_governor is '${governor}' (expected 'performance')`);
    }
    if (!pmuInfo.perfAvailable) {
      preflightWarnings.push(
        `PMU degraded to rusage+wall (pmu.perf_available=false${pmuInfo.reason ? `: ${pmuInfo.reason}` : ""})`,
      );
    }

    const preflight: BenchPreflight = Object.freeze({
      cpu_pinned_to: Object.freeze([]),
      governor,
      freq_pinned_khz: null,
      turbo_disabled: null,
      thp_mode: readThpMode(),
      smt_sibling_busy_pct: 0,
      cpu_temp_start_c: null,
      gpu_temp_start_c: null,
      perf_event_paranoid: pmuInfo.perfEventParanoid,
      warnings: Object.freeze(preflightWarnings),
    });

    const executionPolicy: BenchExecutionPolicy = Object.freeze({
      reps,
      regime,
      schedule: "interleaved-latin-rotated",
      paired_differential: pairedDifferential,
      aa_control_arm: "baseline_aa",
      cache_state: "warm",
      open_loop_interval_ns: null,
      per_slot_regression_limit_pct: perSlotRegressionLimitPct,
    });

    const absBaselineBin = this.resolvePath(request.baselineBinaryPath);
    const absVariantBin = this.resolvePath(request.variantBinaryPath);
    const baseFileHash = sha256FileIfExists(absBaselineBin);
    const varFileHash = sha256FileIfExists(absVariantBin);

    const baselineSha =
      this.binarySha256Overrides.baseline ??
      baseFileHash?.sha256 ??
      (this.probeSlotFn || request.executionMode === "dry_run"
        ? sha256HexUtf8(`baseline:${absBaselineBin}`)
        : null);
    const variantSha =
      this.binarySha256Overrides.variant_1 ??
      varFileHash?.sha256 ??
      (this.probeSlotFn || request.executionMode === "dry_run"
        ? sha256HexUtf8(`variant_1:${absVariantBin}`)
        : null);

    // Dry-run path: NEVER emit "dry_run" or "simulated" in provenance.mode -> map to "advisory"
    if (request.executionMode === "dry_run") {
      const resolvedBaselineSha = baselineSha ?? sha256HexUtf8(`baseline:${absBaselineBin}`);
      const resolvedVariantSha = variantSha ?? sha256HexUtf8(`variant_1:${absVariantBin}`);
      const advisoryPreflight: BenchPreflight = Object.freeze({
        ...preflight,
        warnings: Object.freeze([
          ...preflight.warnings,
          "dry_run: no live probes executed; zero-filled placeholder samples emitted in advisory mode",
        ]),
      });
      const advisoryProvenance: BenchProvenance = Object.freeze({
        timestamp_utc: nowIso,
        mode: "advisory",
        git_sha: gitProv.gitSha,
        git_dirty: gitProv.gitDirty,
        adapter: "ctx-capsule-bench-lab",
        toolchain: request.toolchain,
        hardware_fingerprint: hardwareFingerprint,
        kernel_release: os.release(),
      });

      const advisorySlots = (): readonly BenchSlotReport[] =>
        Object.freeze(
          slots.map((s) => {
            const rawVals = Object.freeze(Array.from({ length: reps }, () => 0));
            const twinVals = pairedDifferential
              ? Object.freeze(Array.from({ length: reps }, () => 0))
              : Object.freeze([]);
            const netVals = Object.freeze(Array.from({ length: reps }, () => 0));
            return Object.freeze({
              slot_id: s.slot_id,
              params: s.params,
              samples: Object.freeze({
                primary_metric: s.primary_metric,
                higher_is_better: s.higher_is_better,
                raw_values: rawVals,
                twin_values: twinVals,
                net_values: netVals,
              }),
              stats: computeSlotStats(rawVals, twinVals),
              pmu: Object.freeze({
                perf_available: pmuInfo.perfAvailable,
                multiplexed: false,
                instructions_min: null,
                cycles_min: null,
                ipc: null,
                branch_misses_min: null,
                llc_misses_min: null,
                dtlb_misses_min: null,
                page_faults_min: null,
              }),
              disturbance: Object.freeze({
                minor_faults_max: 0,
                major_faults_max: 0,
                involuntary_ctx_max: 0,
                migrated_any: false,
                vm_hwm_kb: null,
                numa_local_hit_pct: null,
              }),
            });
          }),
        );

      const baselineArm: BenchArmReport = Object.freeze({
        build: Object.freeze({
          source_sha256: sha256HexUtf8(gitProv.gitSha),
          binary_sha256: resolvedBaselineSha,
          flags: request.cflagsProfile,
        }),
        parity: Object.freeze({ passed: true, oracle: "dry_run_unverified", alloc_bytes: 0 }),
        slots: advisorySlots(),
      });
      const baselineAaArm: BenchArmReport = Object.freeze({
        build: Object.freeze({
          ...baselineArm.build,
          control_kind: "identical-artifact",
        }),
        parity: baselineArm.parity,
        slots: advisorySlots(),
      });
      const variantArm: BenchArmReport = Object.freeze({
        build: Object.freeze({
          source_sha256: sha256HexUtf8(gitProv.gitSha),
          binary_sha256: resolvedVariantSha,
          flags: request.cflagsProfile,
        }),
        parity: baselineArm.parity,
        slots: advisorySlots(),
      });

      const gateResult = evaluateAaPromotionGate({
        provenance: advisoryProvenance,
        executionPolicy,
        baseline: baselineArm,
        baselineAa: baselineAaArm,
        variant: variantArm,
        coldPrefillCacheReceipts: [],
        modeReason: "dry_run",
      });

      const benchReport = buildBenchReportV1({
        run_id: runId,
        provenance: advisoryProvenance,
        preflight: advisoryPreflight,
        execution_policy: executionPolicy,
        baseline: baselineArm,
        baseline_aa: baselineAaArm,
        variant_1: variantArm,
        gateResult,
      });

      const evalReceipt = buildEvalReceiptV1({
        receipt_id: `eval-${runId}`,
        created_at: nowIso,
        benchReport,
        gateResult,
        coldPrefillCacheReceipts: [],
        evaluationMode: "advisory:dry_run",
      });

      return Result.ok(
        Object.freeze({
          benchReport,
          evalReceipt,
          gateResult,
          coldPrefillCacheReceipts: Object.freeze([]),
          benchRecordJsonlLines: Object.freeze([]),
          baselineBinarySha256: resolvedBaselineSha,
          variantBinarySha256: resolvedVariantSha,
          artifactDir: null,
          measuredDeltas: Object.freeze({
            branchMissReductionPct: null,
            l1iMissReductionPct: null,
            itlbMissReductionPct: null,
            prefillSpeedupPct: null,
            decodeSpeedupPct: null,
          }),
        }),
      );
    }

    // Live execution checks: fail closed if binaries are missing and no mock probe is injected
    if (!this.probeSlotFn) {
      if (!fs.existsSync(absBaselineBin)) {
        return Result.err(
          DomainErrors.ptoOptimization(
            "benchmark",
            request.toolchain,
            `Baseline binary missing for live A/A benchmark: ${absBaselineBin}`,
          ),
        );
      }
      if (!fs.existsSync(absVariantBin)) {
        return Result.err(
          DomainErrors.ptoOptimization(
            "benchmark",
            request.toolchain,
            `Variant binary missing for live A/A benchmark: ${absVariantBin}`,
          ),
        );
      }
    }

    if (!baselineSha || !variantSha) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          "Unable to resolve SHA-256 digests for baseline and variant binaries in live mode",
        ),
      );
    }

    const armsOrder = ["baseline", "baseline_aa", "variant_1"] as const;
    const schedule = buildRotatedArmSchedule(
      armsOrder,
      reps,
      slots.map((s) => s.slot_id),
    );

    const perArmSlotSamples = new Map<string, AaBenchmarkSlotProbeResult[]>();
    const coldPrefillReceipts: ColdPrefillCacheReceipt[] = [];
    const benchRecordJsonlLines: string[] = [];

    for (const arm of armsOrder) {
      for (const slot of slots) {
        perArmSlotSamples.set(`${arm}::${slot.slot_id}`, []);
      }
    }

    const slotById = new Map(slots.map((s) => [s.slot_id, s]));

    try {
      for (const entry of schedule) {
        const slot = slotById.get(entry.slotId)!;
        for (const armRaw of entry.orderedArms) {
          const arm = armRaw as "baseline" | "baseline_aa" | "variant_1";
          const binaryPath = arm === "variant_1" ? absVariantBin : absBaselineBin;
          const serverUrl = request.serverUrlByArm?.[arm];

          const ruBefore = process.resourceUsage();
          let probeRes: AaBenchmarkSlotProbeResult;

          if (this.probeSlotFn) {
            probeRes = await this.probeSlotFn({
              arm,
              slot,
              rep: entry.rep,
              serverUrl,
              binaryPath,
            });
          } else if (serverUrl) {
            probeRes = await probeHttpLlamaServerSlot({
              arm,
              slot,
              rep: entry.rep,
              serverUrl,
            });
          } else {
            return Result.err(
              DomainErrors.ptoOptimization(
                "benchmark",
                request.toolchain,
                `No probeSlotFn or live serverUrl provided for arm '${arm}'`,
              ),
            );
          }

          if (typeof probeRes.raw_value !== "number" || !Number.isFinite(probeRes.raw_value)) {
            return Result.err(
              DomainErrors.ptoOptimization(
                "benchmark",
                request.toolchain,
                `Non-finite raw_value (${String(probeRes.raw_value)}) for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
              ),
            );
          }
          if (
            probeRes.wall_ns !== undefined &&
            probeRes.wall_ns !== null &&
            (typeof probeRes.wall_ns !== "number" || !Number.isFinite(probeRes.wall_ns))
          ) {
            return Result.err(
              DomainErrors.ptoOptimization(
                "benchmark",
                request.toolchain,
                `Non-finite wall_ns (${String(probeRes.wall_ns)}) for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
              ),
            );
          }

          const hasExplicitTwin =
            typeof probeRes.twin_value === "number" && Number.isFinite(probeRes.twin_value);
          if (pairedDifferential && !hasExplicitTwin) {
            return Result.err(
              DomainErrors.ptoOptimization(
                "benchmark",
                request.toolchain,
                `pairedDifferential=true requires explicit finite twin_value for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
              ),
            );
          }
          if (probeRes.twin_value !== undefined && !hasExplicitTwin) {
            return Result.err(
              DomainErrors.ptoOptimization(
                "benchmark",
                request.toolchain,
                `Non-finite twin_value (${String(probeRes.twin_value)}) for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
              ),
            );
          }
          if (hasExplicitTwin && !Number.isFinite(probeRes.raw_value - probeRes.twin_value!)) {
            return Result.err(
              DomainErrors.ptoOptimization(
                "benchmark",
                request.toolchain,
                `Non-finite paired net value for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
              ),
            );
          }

          for (const [sampleLabel, sample] of [
            ["cold_sample", probeRes.cold_sample],
            ["warm_sample", probeRes.warm_sample],
          ] as const) {
            if (!sample) continue;
            for (const [fieldName, fieldVal] of [
              ["total_prompt_tokens", sample.total_prompt_tokens],
              ["prompt_eval_tokens", sample.prompt_eval_tokens],
              ["cache_read_tokens", sample.cache_read_tokens],
              ["prefill_ms", sample.prefill_ms],
              ["prefill_tok_per_s", sample.prefill_tok_per_s],
            ] as const) {
              if (typeof fieldVal !== "number" || !Number.isFinite(fieldVal)) {
                return Result.err(
                  DomainErrors.ptoOptimization(
                    "benchmark",
                    request.toolchain,
                    `Non-finite ${sampleLabel}.${fieldName} (${String(fieldVal)}) for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
                  ),
                );
              }
            }
          }

          if (probeRes.pmu) {
            for (const [fieldName, fieldVal] of [
              ["instructions", probeRes.pmu.instructions],
              ["cycles", probeRes.pmu.cycles],
              ["time_enabled_ns", probeRes.pmu.time_enabled_ns],
              ["time_running_ns", probeRes.pmu.time_running_ns],
              ["page_faults", probeRes.pmu.page_faults],
              ["branch_misses", probeRes.pmu.branch_misses],
              ["llc_load_misses", probeRes.pmu.llc_load_misses],
              ["dtlb_load_misses", probeRes.pmu.dtlb_load_misses],
              ["branches", probeRes.pmu.branches],
              ["errno", probeRes.pmu.errno],
            ] as const) {
              if (
                fieldVal !== undefined &&
                fieldVal !== null &&
                (typeof fieldVal !== "number" || !Number.isFinite(fieldVal))
              ) {
                return Result.err(
                  DomainErrors.ptoOptimization(
                    "benchmark",
                    request.toolchain,
                    `Non-finite pmu.${fieldName} (${String(fieldVal)}) for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
                  ),
                );
              }
            }
          }

          if (probeRes.disturbance) {
            for (const [fieldName, fieldVal] of [
              ["minor_faults", probeRes.disturbance.minor_faults],
              ["major_faults", probeRes.disturbance.major_faults],
              ["voluntary_ctx", probeRes.disturbance.voluntary_ctx],
              ["involuntary_ctx", probeRes.disturbance.involuntary_ctx],
            ] as const) {
              if (typeof fieldVal !== "number" || !Number.isFinite(fieldVal)) {
                return Result.err(
                  DomainErrors.ptoOptimization(
                    "benchmark",
                    request.toolchain,
                    `Non-finite disturbance.${fieldName} (${String(fieldVal)}) for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
                  ),
                );
              }
            }
            for (const [fieldName, fieldVal] of [
              ["cpu_id", probeRes.disturbance.cpu_id],
              ["vm_hwm_kb", probeRes.disturbance.vm_hwm_kb],
              ["numa_local_hit_pct", probeRes.disturbance.numa_local_hit_pct],
              ["cpu_temp_c", probeRes.disturbance.cpu_temp_c],
              ["gpu_temp_c", probeRes.disturbance.gpu_temp_c],
            ] as const) {
              if (
                fieldVal !== undefined &&
                fieldVal !== null &&
                (typeof fieldVal !== "number" || !Number.isFinite(fieldVal))
              ) {
                return Result.err(
                  DomainErrors.ptoOptimization(
                    "benchmark",
                    request.toolchain,
                    `Non-finite disturbance.${fieldName} (${String(fieldVal)}) for arm '${arm}', slot '${slot.slot_id}', rep=${entry.rep}`,
                  ),
                );
              }
            }
          }

          const ruAfter = process.resourceUsage();

          const disturbance = probeRes.disturbance ?? {
            minor_faults: Math.max(0, ruAfter.minorPageFault - ruBefore.minorPageFault),
            major_faults: Math.max(0, ruAfter.majorPageFault - ruBefore.majorPageFault),
            voluntary_ctx: Math.max(
              0,
              ruAfter.voluntaryContextSwitches - ruBefore.voluntaryContextSwitches,
            ),
            involuntary_ctx: Math.max(
              0,
              ruAfter.involuntaryContextSwitches - ruBefore.involuntaryContextSwitches,
            ),
            migrated: false,
            cpu_id: null,
            vm_hwm_kb: ruAfter.maxRSS,
            numa_local_hit_pct: null,
            cpu_temp_c: null,
            gpu_temp_c: null,
          };

          const rawPmu = probeRes.pmu ?? {
            perf_available: pmuInfo.perfAvailable,
            multiplexed: false,
            instructions: null,
            cycles: null,
            time_enabled_ns: null,
            time_running_ns: null,
            page_faults: null,
            branch_misses: null,
            llc_load_misses: null,
            dtlb_load_misses: null,
            errno: 0,
          };

          const pmuMultiplexed =
            rawPmu.multiplexed === true ||
            (rawPmu.perf_available === true &&
              typeof rawPmu.time_enabled_ns === "number" &&
              (rawPmu.time_enabled_ns === 0 ||
                (typeof rawPmu.time_running_ns === "number" &&
                  rawPmu.time_running_ns < rawPmu.time_enabled_ns)));

          const pmuRecord = {
            ...rawPmu,
            multiplexed: pmuMultiplexed,
          };

          const armBinarySha = arm === "variant_1" ? variantSha : baselineSha;

          const realRecord: BenchRecordV1 = {
            schema: "bench-record-v1",
            arm,
            slot_id: slot.slot_id,
            rep: entry.rep,
            mode: "real",
            primary_metric: slot.primary_metric,
            higher_is_better: slot.higher_is_better,
            raw_value: probeRes.raw_value,
            ...(typeof probeRes.wall_ns === "number" ? { wall_ns: probeRes.wall_ns } : {}),
            binary_sha256: armBinarySha,
            pmu: pmuRecord,
            disturbance: {
              minor_faults: disturbance.minor_faults,
              major_faults: disturbance.major_faults,
              voluntary_ctx: disturbance.voluntary_ctx,
              involuntary_ctx: disturbance.involuntary_ctx,
              migrated: disturbance.migrated,
              ...(typeof disturbance.cpu_id === "number" ? { cpu_id: disturbance.cpu_id } : {}),
              ...(typeof disturbance.vm_hwm_kb === "number" ? { vm_hwm_kb: disturbance.vm_hwm_kb } : {}),
              ...(typeof disturbance.cpu_temp_c === "number" ? { cpu_temp_c: disturbance.cpu_temp_c } : {}),
              ...(typeof disturbance.gpu_temp_c === "number" ? { gpu_temp_c: disturbance.gpu_temp_c } : {}),
            },
          };
          const realLine = formatBenchRecordJsonlLine(realRecord);
          benchRecordJsonlLines.push(realLine);
          if (request.emitBenchRecordsToStdout) {
            (this.stdoutSink ?? ((l: string) => process.stdout.write(`${l}\n`)))(realLine);
          }

          if (hasExplicitTwin || (!pairedDifferential && probeRes.warm_sample)) {
            const twinVal = hasExplicitTwin
              ? probeRes.twin_value!
              : probeRes.warm_sample!.prefill_ms;
            const twinMetric = hasExplicitTwin ? slot.primary_metric : "prefill_ms";
            const twinHigher = hasExplicitTwin ? slot.higher_is_better : false;
            const twinRecord: BenchRecordV1 = {
              schema: "bench-record-v1",
              arm,
              slot_id: slot.slot_id,
              rep: entry.rep,
              mode: "twin_null",
              primary_metric: twinMetric,
              higher_is_better: twinHigher,
              raw_value: twinVal,
              ...(typeof probeRes.wall_ns === "number" ? { wall_ns: probeRes.wall_ns } : {}),
              binary_sha256: armBinarySha,
              pmu: pmuRecord,
              disturbance: {
                minor_faults: disturbance.minor_faults,
                major_faults: disturbance.major_faults,
                voluntary_ctx: disturbance.voluntary_ctx,
                involuntary_ctx: disturbance.involuntary_ctx,
                migrated: disturbance.migrated,
                ...(typeof disturbance.cpu_id === "number" ? { cpu_id: disturbance.cpu_id } : {}),
                ...(typeof disturbance.vm_hwm_kb === "number" ? { vm_hwm_kb: disturbance.vm_hwm_kb } : {}),
                ...(typeof disturbance.cpu_temp_c === "number" ? { cpu_temp_c: disturbance.cpu_temp_c } : {}),
                ...(typeof disturbance.gpu_temp_c === "number" ? { gpu_temp_c: disturbance.gpu_temp_c } : {}),
              },
            };
            const twinLine = formatBenchRecordJsonlLine(twinRecord);
            benchRecordJsonlLines.push(twinLine);
            if (request.emitBenchRecordsToStdout) {
              (this.stdoutSink ?? ((l: string) => process.stdout.write(`${l}\n`)))(twinLine);
            }
          }

          if (probeRes.cold_sample && probeRes.warm_sample) {
            coldPrefillReceipts.push(
              computeColdPrefillCacheReceipt(
                probeRes.cold_sample,
                probeRes.warm_sample,
                maxColdPrefillSeconds,
              ),
            );
          }

          perArmSlotSamples.get(`${arm}::${slot.slot_id}`)!.push({
            ...probeRes,
            pmu: pmuRecord,
            disturbance,
          });
        }
      }
    } catch (err) {
      return Result.err(
        DomainErrors.ptoOptimization(
          "benchmark",
          request.toolchain,
          err instanceof Error ? err.message : String(err),
        ),
      );
    }

    const rawSampleRows: RawSampleTsvRow[] = [];

    const buildArmReport = (
      armName: "baseline" | "baseline_aa" | "variant_1",
      binarySha: string,
    ): BenchArmReport => {
      const slotReports: BenchSlotReport[] = slots.map((slot) => {
        const samples = perArmSlotSamples.get(`${armName}::${slot.slot_id}`) ?? [];
        const rawVals = samples.map((s) => s.raw_value);
        const twinVals = pairedDifferential
          ? samples.map((s) => Number(s.twin_value))
          : [];
        const stats = computeSlotStats(rawVals, twinVals);
        const netVals =
          pairedDifferential && twinVals.length === rawVals.length
            ? rawVals.map((r, i) => r - twinVals[i])
            : rawVals;

        for (let rep = 0; rep < samples.length; rep++) {
          const sample = samples[rep];
          rawSampleRows.push(
            Object.freeze({
              arm: armName,
              slot_id: slot.slot_id,
              rep,
              mode: "live",
              primary_metric: slot.primary_metric,
              higher_is_better: slot.higher_is_better,
              raw_val: rawVals[rep],
              twin_val: rep < twinVals.length ? twinVals[rep] : null,
              net_val: netVals[rep],
              min_real: stats.min_real,
              min_twin: stats.min_twin,
              paired_min_net: stats.paired_min_net,
              wall_ns: sample.wall_ns ?? null,
              instructions: sample.pmu?.instructions ?? null,
              cycles: sample.pmu?.cycles ?? null,
              branch_misses: sample.pmu?.branch_misses ?? null,
              page_faults: sample.pmu?.page_faults ?? null,
              minor_faults: sample.disturbance?.minor_faults ?? null,
              major_faults: sample.disturbance?.major_faults ?? null,
              ctx_involuntary: sample.disturbance?.involuntary_ctx ?? null,
              cpu_id: sample.disturbance?.cpu_id ?? null,
              cpu_temp_c: sample.disturbance?.cpu_temp_c ?? preflight.cpu_temp_start_c,
              gpu_temp_c: sample.disturbance?.gpu_temp_c ?? preflight.gpu_temp_start_c,
              binary_sha256: binarySha,
            }),
          );
        }

        const instrList = samples
          .map((s) => s.pmu?.instructions)
          .filter((v): v is number => typeof v === "number");
        const cyclesList = samples
          .map((s) => s.pmu?.cycles)
          .filter((v): v is number => typeof v === "number");
        const branchList = samples
          .map((s) => s.pmu?.branch_misses)
          .filter((v): v is number => typeof v === "number");
        const llcList = samples
          .map((s) => s.pmu?.llc_load_misses)
          .filter((v): v is number => typeof v === "number");
        const dtlbList = samples
          .map((s) => s.pmu?.dtlb_load_misses)
          .filter((v): v is number => typeof v === "number");
        const pfList = samples
          .map((s) => s.pmu?.page_faults)
          .filter((v): v is number => typeof v === "number");
        const teList = samples
          .map((s) => s.pmu?.time_enabled_ns)
          .filter((v): v is number => typeof v === "number");
        const trList = samples
          .map((s) => s.pmu?.time_running_ns)
          .filter((v): v is number => typeof v === "number");

        const instrMin = instrList.length > 0 ? Math.min(...instrList) : null;
        const cyclesMin = cyclesList.length > 0 ? Math.min(...cyclesList) : null;
        const timeEnabledMin = teList.length > 0 ? Math.min(...teList) : null;
        const timeRunningMin = trList.length > 0 ? Math.min(...trList) : null;
        const perfAvail = samples.some((s) => s.pmu?.perf_available === true);
        const slotMux =
          samples.some((s) => s.pmu?.multiplexed === true) ||
          (perfAvail &&
            timeEnabledMin !== null &&
            (timeEnabledMin === 0 || (timeRunningMin !== null && timeRunningMin < timeEnabledMin)));

        const pmuSummary: BenchPmuSummary = Object.freeze({
          perf_available: perfAvail,
          multiplexed: slotMux,
          instructions_min: instrMin,
          cycles_min: cyclesMin,
          ipc:
            instrMin !== null && cyclesMin !== null && cyclesMin > 0
              ? Number((instrMin / cyclesMin).toFixed(4))
              : null,
          branch_misses_min: branchList.length > 0 ? Math.min(...branchList) : null,
          llc_misses_min: llcList.length > 0 ? Math.min(...llcList) : null,
          dtlb_misses_min: dtlbList.length > 0 ? Math.min(...dtlbList) : null,
          page_faults_min: pfList.length > 0 ? Math.min(...pfList) : null,
          ...(timeEnabledMin !== null ? { time_enabled_ns: timeEnabledMin } : {}),
          ...(timeRunningMin !== null ? { time_running_ns: timeRunningMin } : {}),
        });

        const vmHwmVals = samples
          .map((s) => s.disturbance?.vm_hwm_kb)
          .filter((v): v is number => typeof v === "number");
        const numaVals = samples
          .map((s) => s.disturbance?.numa_local_hit_pct)
          .filter((v): v is number => typeof v === "number");
        const cpuTempVals = samples
          .map((s) => s.disturbance?.cpu_temp_c)
          .filter((v): v is number => typeof v === "number");
        const gpuTempVals = samples
          .map((s) => s.disturbance?.gpu_temp_c)
          .filter((v): v is number => typeof v === "number");

        return Object.freeze({
          slot_id: slot.slot_id,
          params: slot.params,
          samples: Object.freeze({
            primary_metric: slot.primary_metric,
            higher_is_better: slot.higher_is_better,
            raw_values: Object.freeze(rawVals),
            twin_values: Object.freeze(twinVals),
            net_values: Object.freeze(netVals),
          }),
          stats,
          pmu: pmuSummary,
          disturbance: Object.freeze({
            minor_faults_max: Math.max(0, ...samples.map((s) => s.disturbance?.minor_faults ?? 0)),
            major_faults_max: Math.max(0, ...samples.map((s) => s.disturbance?.major_faults ?? 0)),
            involuntary_ctx_max: Math.max(
              0,
              ...samples.map((s) => s.disturbance?.involuntary_ctx ?? 0),
            ),
            migrated_any: samples.some((s) => s.disturbance?.migrated === true),
            vm_hwm_kb: vmHwmVals.length > 0 ? Math.max(...vmHwmVals) : null,
            numa_local_hit_pct: numaVals.length > 0 ? numaVals[0] : null,
            ...(cpuTempVals.length > 0 ? { cpu_temp_c: cpuTempVals[0] } : {}),
            ...(gpuTempVals.length > 0 ? { gpu_temp_c: gpuTempVals[0] } : {}),
          }),
        });
      });

      const allArmSamples = slots.flatMap(
        (slot) => perArmSlotSamples.get(`${armName}::${slot.slot_id}`) ?? [],
      );
      const parityOverride = request.parityByArm?.[armName];
      const probeParityPassed = allArmSamples.every((s) => s.parity_passed !== false);
      const parityPassed = (parityOverride?.passed ?? true) && probeParityPassed;

      return Object.freeze({
        build: Object.freeze({
          source_sha256: sha256HexUtf8(gitProv.gitSha),
          binary_sha256: binarySha,
          flags: request.cflagsProfile,
          ...(armName === "baseline_aa" ? { control_kind: "identical-artifact" as const } : {}),
        }),
        parity: Object.freeze({
          passed: parityPassed,
          oracle: parityOverride?.oracle ?? "live_probe_verified",
          alloc_bytes: parityOverride?.alloc_bytes ?? 0,
        }),
        slots: Object.freeze(slotReports),
      });
    };

    const baselineArm = buildArmReport("baseline", baselineSha);
    const baselineAaArm = buildArmReport("baseline_aa", baselineSha);
    const variantArm = buildArmReport("variant_1", variantSha);

    const liveProvenance: BenchProvenance = Object.freeze({
      timestamp_utc: nowIso,
      mode: "live",
      git_sha: gitProv.gitSha,
      git_dirty: gitProv.gitDirty,
      adapter: "ctx-capsule-bench-lab",
      toolchain: request.toolchain,
      hardware_fingerprint: hardwareFingerprint,
      kernel_release: os.release(),
    });

    const gateResult = evaluateAaPromotionGate({
      provenance: liveProvenance,
      executionPolicy,
      baseline: baselineArm,
      baselineAa: baselineAaArm,
      variant: variantArm,
      coldPrefillCacheReceipts: coldPrefillReceipts,
    });

    const benchReport = buildBenchReportV1({
      run_id: runId,
      provenance: liveProvenance,
      preflight,
      execution_policy: executionPolicy,
      baseline: baselineArm,
      baseline_aa: baselineAaArm,
      variant_1: variantArm,
      gateResult,
    });

    // Compute measured deltas only from real slot & PMU measurements
    const prefillComp = gateResult.variantComparison.per_slot.find(
      (s) => s.slot_id.includes("pp") || s.slot_id.includes("prefill"),
    );
    const decodeComp = gateResult.variantComparison.per_slot.find(
      (s) => s.slot_id.includes("tg") || s.slot_id.includes("decode"),
    );

    const baseBranchMin = baselineArm.slots[0]?.pmu.branch_misses_min ?? null;
    const varBranchMin = variantArm.slots[0]?.pmu.branch_misses_min ?? null;
    const branchMissReductionPct =
      baseBranchMin !== null && varBranchMin !== null && baseBranchMin > 0
        ? Number((((baseBranchMin - varBranchMin) / baseBranchMin) * 100).toFixed(2))
        : null;

    const baseLlcMin = baselineArm.slots[0]?.pmu.llc_misses_min ?? null;
    const varLlcMin = variantArm.slots[0]?.pmu.llc_misses_min ?? null;
    const l1iMissReductionPct =
      baseLlcMin !== null && varLlcMin !== null && baseLlcMin > 0
        ? Number((((baseLlcMin - varLlcMin) / baseLlcMin) * 100).toFixed(2))
        : null;

    const baseDtlbMin = baselineArm.slots[0]?.pmu.dtlb_misses_min ?? null;
    const varDtlbMin = variantArm.slots[0]?.pmu.dtlb_misses_min ?? null;
    const itlbMissReductionPct =
      baseDtlbMin !== null && varDtlbMin !== null && baseDtlbMin > 0
        ? Number((((baseDtlbMin - varDtlbMin) / baseDtlbMin) * 100).toFixed(2))
        : null;

    let writtenRunDir: string | null = null;
    const artifacts: EvalReceiptArtifact[] = [];

    const reportJsonStr = `${JSON.stringify(benchReport, null, 2)}\n`;
    const tsvStr = formatRawSamplesTsv(benchReport, rawSampleRows);
    const mdStr = formatBenchReportMarkdown(benchReport, coldPrefillReceipts);
    const jsonlStr = benchRecordJsonlLines.length > 0 ? `${benchRecordJsonlLines.join("\n")}\n` : "";

    if (this.artifactOutputDir) {
      const candidateDir = path.join(this.artifactOutputDir, runId);
      if (isProtectedPath(candidateDir)) {
        return Result.err(
          DomainErrors.fileIo("mkdir", candidateDir, "EACCES", "Refusing write to protected path"),
        );
      }
      if (fs.existsSync(candidateDir) && !this.forceOverwrite) {
        return Result.err(
          DomainErrors.fileIo(
            "mkdir",
            candidateDir,
            "EEXIST",
            `Immutable bench run directory already exists: ${candidateDir}`,
          ),
        );
      }
      const mkdirRes = Result.tryCatch(
        () => fs.mkdirSync(candidateDir, { recursive: true }),
        (err) => {
          const sysErr = err as NodeJS.ErrnoException;
          return DomainErrors.fileIo(
            "mkdir",
            candidateDir,
            sysErr?.code ?? "EIO",
            err instanceof Error ? err.message : String(err),
          );
        },
      );
      if (mkdirRes.isErr()) {
        return Result.err(mkdirRes.error);
      }
      writtenRunDir = candidateDir;

      const writeArtifact = (
        fileName: string,
        content: string,
        role: EvalReceiptArtifactRole,
      ): Result<EvalReceiptArtifact, DomainError> => {
        const fullPath = path.join(candidateDir, fileName);
        return Result.tryCatch(
          () => {
            fs.writeFileSync(fullPath, content, "utf8");
            const buf = Buffer.from(content, "utf8");
            return Object.freeze({
              path: fullPath,
              sha256: crypto.createHash("sha256").update(buf).digest("hex"),
              role,
              bytes: buf.byteLength,
            });
          },
          (err) => {
            const sysErr = err as NodeJS.ErrnoException;
            return DomainErrors.fileIo(
              "write",
              fullPath,
              sysErr?.code ?? "EIO",
              err instanceof Error ? err.message : String(err),
            );
          },
        );
      };

      const artifactResults = Result.all([
        writeArtifact("bench-report.json", reportJsonStr, "bundle"),
        writeArtifact("raw-samples.tsv", tsvStr, "export"),
        writeArtifact("report.md", mdStr, "export"),
        writeArtifact("bench-records.jsonl", jsonlStr, "ledger"),
      ]);
      if (artifactResults.isErr()) {
        return Result.err(artifactResults.error);
      }
      artifacts.push(...artifactResults.value);
      if (baselineSha) {
        artifacts.push(
          Object.freeze({
            path: absBaselineBin,
            sha256: normalizeSha256Hex(baselineSha),
            role: "binary",
          }),
        );
      }
      if (variantSha) {
        artifacts.push(
          Object.freeze({
            path: absVariantBin,
            sha256: normalizeSha256Hex(variantSha),
            role: "binary",
          }),
        );
      }
    }

    const evalReceipt = buildEvalReceiptV1({
      receipt_id: `eval-${runId}`,
      created_at: nowIso,
      benchReport,
      gateResult,
      coldPrefillCacheReceipts: coldPrefillReceipts,
      artifacts,
    });

    if (writtenRunDir) {
      const receiptPath = path.join(writtenRunDir, "eval-receipt.json");
      const receiptWriteRes = Result.tryCatch(
        () =>
          fs.writeFileSync(
            receiptPath,
            `${JSON.stringify(evalReceipt, null, 2)}\n`,
            "utf8",
          ),
        (err) => {
          const sysErr = err as NodeJS.ErrnoException;
          return DomainErrors.fileIo(
            "write",
            receiptPath,
            sysErr?.code ?? "EIO",
            err instanceof Error ? err.message : String(err),
          );
        },
      );
      if (receiptWriteRes.isErr()) {
        return Result.err(receiptWriteRes.error);
      }
    }

    return Result.ok(
      Object.freeze({
        benchReport,
        evalReceipt,
        gateResult,
        coldPrefillCacheReceipts: Object.freeze(coldPrefillReceipts),
        benchRecordJsonlLines: Object.freeze(benchRecordJsonlLines),
        baselineBinarySha256: baselineSha,
        variantBinarySha256: variantSha,
        artifactDir: writtenRunDir,
        measuredDeltas: Object.freeze({
          branchMissReductionPct,
          l1iMissReductionPct,
          itlbMissReductionPct,
          prefillSpeedupPct: prefillComp ? prefillComp.pct_delta : null,
          decodeSpeedupPct: decodeComp ? decodeComp.pct_delta : null,
        }),
      }),
    );
  }
}
