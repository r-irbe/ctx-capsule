/**
 * Pure Domain Module: Interleaved A/A Benchmarking, Paired-Subtraction Cache Receipts,
 * Non-Parametric Regime A/B Gates, and Canonical `bench-report-v1` / `eval-receipt-v1` Builders.
 *
 * Strictly zero I/O imports. Implements `BENCHMARK_TOOLKIT_DESIGN.md` (§3-§5), `T4`, `G-01`, `G-06`,
 * and `lifecycle-guard` Draft-07 contract alignment.
 */

export type ProvenanceMode = "live" | "advisory" | "simulated" | "failed";
export type BenchSampleMode = "real" | "twin_null";
export type BenchRegime = "deterministic_pmu_r3" | "stochastic_wall_r5";
export type BenchCacheState = "warm" | "cold" | "unmanaged";
export type MannWhitneyMethod =
  | "exact_two_sided"
  | "exact_permutation"
  | "normal_tie_corrected"
  | "exempt_regime_a"
  | null;

export type AaComparisonVerdict = "PASS_AA_ANCHOR" | "FAIL_AA_DRIFT" | "INVALID_BASELINE";

export type VariantComparisonVerdict =
  | "PASS_SIGNIFICANT_IMPROVEMENT"
  | "PASS_DETERMINISTIC_DOMINANCE"
  | "INCONCLUSIVE_WITHIN_AA_FLOOR"
  | "FAIL_SLOT_REGRESSION"
  | "FAIL_REGRESSION"
  | "FAIL_PARITY"
  | "FAIL_MULTIPLEXED_PMU"
  | "INVALID_BASELINE";

export type AaGateVerdict = VariantComparisonVerdict | "REJECTED_NON_LIVE_MODE";

export interface RotatedArmScheduleEntry {
  readonly rep: number;
  readonly slotIndex: number;
  readonly slotId: string;
  readonly orderedArms: readonly string[];
}

export interface RawLlamaUsagePayload {
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly input_tokens?: number;
    readonly cacheReadTokens?: number;
    readonly cache_read_input_tokens?: number;
    readonly prompt_cache_hit_tokens?: number;
    readonly prompt_tokens_details?: {
      readonly cached_tokens?: number;
    };
  };
  readonly timings?: {
    readonly cache_n?: number;
    readonly prompt_n?: number;
    readonly prompt_ms?: number;
    readonly prompt_per_second?: number;
    readonly predicted_n?: number;
    readonly predicted_ms?: number;
    readonly predicted_per_second?: number;
  };
  readonly cacheReadTokens?: number;
  readonly cache_read_input_tokens?: number;
  readonly prompt_cache_hit_tokens?: number;
  readonly prompt_tokens_details?: {
    readonly cached_tokens?: number;
  };
}

export interface NormalizedLlamaUsage {
  readonly total_prompt_tokens: number;
  readonly prompt_eval_tokens: number;
  readonly cache_read_tokens: number;
  readonly prefill_ms: number;
  readonly prefill_tok_per_s: number;
  readonly decode_tokens: number;
  readonly decode_ms: number;
  readonly decode_tok_per_s: number;
}

export interface ColdPrefillProbeSample {
  readonly arm: string;
  readonly slot_id: string;
  readonly rep: number;
  readonly total_prompt_tokens: number;
  readonly prompt_eval_tokens: number;
  readonly cache_read_tokens: number;
  readonly prefill_ms: number;
  readonly prefill_tok_per_s: number;
}

export interface ColdPrefillCacheReceipt {
  readonly arm: string;
  readonly slot_id: string;
  readonly rep: number;
  readonly max_cold_prefill_seconds: number;
  readonly cold_total_prompt_tokens: number;
  readonly cold_prompt_eval_tokens: number;
  readonly cold_cache_read_tokens: number;
  readonly cold_prefill_ms: number;
  readonly cold_prefill_tok_per_s: number;
  readonly warm_total_prompt_tokens: number;
  readonly warm_prompt_eval_tokens: number;
  readonly warm_cache_read_tokens: number;
  readonly warm_prefill_ms: number;
  readonly warm_prefill_tok_per_s: number;
  readonly cold_minus_warm_prefill_ms: number;
  readonly cold_minus_warm_prompt_eval_tokens: number;
  readonly cache_read_gain_tokens: number;
  readonly cache_hit_ratio: number;
  readonly within_cold_prefill_sla: boolean;
}

export interface BenchSampleBlock {
  readonly primary_metric: string;
  readonly higher_is_better: boolean;
  readonly raw_values: readonly number[];
  readonly twin_values: readonly number[];
  readonly net_values: readonly number[];
  readonly boundary_label?: "boundary" | "twinlit-subtracted" | "isolated-reduction" | "unpaired" | null;
  readonly intended_start_latencies?: readonly number[] | null;
  readonly real_sha256?: string | null;
  readonly twin_sha256?: string | null;
}

export interface BenchSlotStats {
  readonly min: number;
  readonly median: number;
  readonly iqr: number;
  readonly trimmed_mean_20: number;
  readonly p50: number;
  readonly p99: number;
  readonly hdr_p50?: number | null;
  readonly hdr_p90?: number | null;
  readonly hdr_p99: number | null;
  readonly hdr_p999?: number | null;
  readonly min_real: number | null;
  readonly min_twin: number | null;
  readonly paired_min_net: number | null;
  readonly ci95_median: readonly [number, number] | null;
}

export interface BenchPmuSummary {
  readonly perf_available: boolean;
  readonly multiplexed: boolean;
  readonly instructions_min: number | null;
  readonly cycles_min: number | null;
  readonly ipc: number | null;
  readonly branch_misses_min: number | null;
  readonly llc_misses_min: number | null;
  readonly dtlb_misses_min: number | null;
  readonly page_faults_min: number | null;
  readonly time_enabled_ns?: number | null;
  readonly time_running_ns?: number | null;
}

export interface BenchDisturbanceSummary {
  readonly minor_faults_max: number | null;
  readonly major_faults_max: number | null;
  readonly involuntary_ctx_max: number | null;
  readonly migrated_any: boolean | null;
  readonly vm_hwm_kb: number | null;
  readonly numa_local_hit_pct: number | null;
  readonly cpu_temp_c?: number | null;
  readonly gpu_temp_c?: number | null;
  readonly gpu_clock_mhz?: number | null;
  readonly power_throttle?: boolean | null;
}

export interface BenchSlotReport {
  readonly slot_id: string;
  readonly params: Readonly<Record<string, number | string | boolean>>;
  readonly samples: BenchSampleBlock;
  readonly stats: BenchSlotStats;
  readonly pmu: BenchPmuSummary;
  readonly disturbance: BenchDisturbanceSummary;
}

export interface BenchArmBuildInfo {
  readonly source_sha256: string;
  readonly binary_sha256: string;
  readonly flags: string;
  readonly compiler_version?: string | null;
  readonly artifact_hashes?: Readonly<Record<string, string>> | null;
  readonly control_kind?: "identical-artifact" | "cloned-symbol" | null;
}

export interface BenchArmParityInfo {
  readonly passed: boolean;
  readonly oracle: string;
  readonly alloc_bytes: number | null;
}

export interface BenchArmReport {
  readonly build: BenchArmBuildInfo;
  readonly parity: BenchArmParityInfo;
  readonly slots: readonly BenchSlotReport[];
}

export interface BenchProvenance {
  readonly timestamp_utc: string;
  readonly mode: ProvenanceMode;
  readonly git_sha: string;
  readonly git_dirty: boolean;
  readonly git_diff_sha256?: string | null;
  readonly adapter: string;
  readonly toolchain: string;
  readonly hardware_fingerprint: string;
  readonly kernel_release: string;
  readonly timer_binary?: string | null;
  readonly timer_sha256?: string | null;
}

export interface BenchPreflight {
  readonly cpu_pinned_to: readonly number[];
  readonly governor: string | null;
  readonly freq_pinned_khz: readonly number[] | null;
  readonly turbo_disabled: boolean | null;
  readonly thp_mode: string | null;
  readonly smt_sibling_busy_pct: number | null;
  readonly cpu_temp_start_c: number | null;
  readonly gpu_temp_start_c: number | null;
  readonly perf_event_paranoid: number | null;
  readonly warnings: readonly string[];
}

export interface BenchExecutionPolicy {
  readonly reps: number;
  readonly regime: BenchRegime;
  readonly schedule: string;
  readonly paired_differential: boolean;
  readonly aa_control_arm: string | null;
  readonly cache_state: BenchCacheState;
  readonly open_loop_interval_ns: number | null;
  readonly per_slot_regression_limit_pct: number;
}

export interface AaAnchorPerSlotComparison {
  readonly slot_id: string;
  readonly aa_rel_delta_pct: number;
  readonly aa_iqr_ratio_pct: number;
  readonly aa_noise_floor_pct: number;
}

export interface AaAnchorComparison {
  readonly higher_is_better: boolean;
  readonly aa_noise_floor_pct: number;
  readonly verdict: AaComparisonVerdict;
  readonly per_slot: readonly AaAnchorPerSlotComparison[];
}

export interface VariantPerSlotComparison {
  readonly slot_id: string;
  readonly pct_delta: number;
  readonly ci95_diff_pct: readonly [number, number] | null;
  readonly mann_whitney_p: number | null;
  readonly mann_whitney_method?: MannWhitneyMethod;
  readonly cliffs_delta: number;
  readonly prob_superiority_a12: number;
  readonly exceeds_aa_floor: boolean;
  readonly verdict: VariantComparisonVerdict;
}

export interface VariantComparison {
  readonly higher_is_better: boolean;
  readonly aggregate_pct_delta: number;
  readonly ci95_diff_pct: readonly [number, number] | null;
  readonly worst_slot_regression_pct: number;
  readonly mann_whitney_p: number | null;
  readonly mann_whitney_method: MannWhitneyMethod;
  readonly cliffs_delta: number;
  readonly prob_superiority_a12: number;
  readonly exceeds_aa_floor: boolean;
  readonly verdict: VariantComparisonVerdict;
  readonly per_slot: readonly VariantPerSlotComparison[];
}

export interface BenchReportV1 {
  readonly schema: "bench-report-v1";
  readonly run_id: string;
  readonly provenance: BenchProvenance;
  readonly preflight: BenchPreflight;
  readonly execution_policy: BenchExecutionPolicy;
  readonly arms: Readonly<Record<string, BenchArmReport>>;
  readonly comparisons_vs_baseline: {
    readonly baseline_aa?: AaAnchorComparison;
    readonly [armName: string]: AaAnchorComparison | VariantComparison | undefined;
  };
}

export interface BenchRecordV1 {
  readonly schema: "bench-record-v1";
  readonly arm: string;
  readonly slot_id: string;
  readonly rep: number;
  readonly mode: BenchSampleMode;
  readonly primary_metric: string;
  readonly higher_is_better: boolean;
  readonly raw_value: number;
  readonly wall_ns?: number | null;
  readonly binary_sha256?: string | null;
  readonly pmu: {
    readonly perf_available: boolean;
    readonly multiplexed: boolean;
    readonly instructions: number | null;
    readonly cycles: number | null;
    readonly time_enabled_ns: number | null;
    readonly time_running_ns: number | null;
    readonly page_faults: number | null;
    readonly branch_misses: number | null;
    readonly llc_load_misses: number | null;
    readonly dtlb_load_misses: number | null;
    readonly errno: number;
    readonly branches?: number | null;
  };
  readonly disturbance: {
    readonly minor_faults: number | null;
    readonly major_faults: number | null;
    readonly voluntary_ctx: number | null;
    readonly involuntary_ctx: number | null;
    readonly migrated: boolean | null;
    readonly cpu_id?: number | null;
    readonly vm_hwm_kb?: number | null;
    readonly cpu_temp_c?: number | null;
    readonly gpu_temp_c?: number | null;
  };
}

export type EvalReceiptKind =
  | "kernel-eval"
  | "proof-census"
  | "statement-comparison"
  | "review-manifest"
  | "export-manifest"
  | "gate-unseal";

export type EvalReceiptStatus =
  | "passed"
  | "accepted"
  | "verified"
  | "unsealed"
  | "failed"
  | "rejected"
  | "pending"
  | "sealed";

export type EvalReceiptArtifactRole =
  | "source"
  | "binary"
  | "olean"
  | "export"
  | "receipt"
  | "ledger"
  | "bundle"
  | "policy"
  | "manifest";

export type EvalReceiptGateState =
  | "pending"
  | "proceed"
  | "unsealed"
  | "sealed"
  | "answered"
  | "answered_not_recorded"
  | "unanswered";

export interface EvalReceiptArtifact {
  readonly path: string;
  readonly sha256: string;
  readonly role?: EvalReceiptArtifactRole;
  readonly bytes?: number;
}

export interface EvalReceiptGateChecks {
  readonly live_mode_passed: boolean;
  readonly baseline_valid: boolean;
  readonly parity_passed: boolean;
  readonly pmu_unmultiplexed: boolean;
  readonly aa_floor_passed: boolean;
  readonly statistical_significance_passed: boolean;
  readonly slot_regression_passed: boolean;
  readonly cold_prefill_sla_passed: boolean;
  readonly promoted: boolean;
}

export interface EvalReceiptV1 {
  readonly schema: "eval-receipt-v1";
  readonly receipt_id: string;
  readonly kind: EvalReceiptKind;
  readonly status: EvalReceiptStatus;
  readonly passed: boolean;
  readonly created_at: string;
  readonly reason: string | null;
  readonly provenance: {
    readonly git_sha: string;
    readonly git_dirty: boolean;
    readonly toolchain: string;
    readonly evaluation_mode?: string;
    readonly source_repo?: string;
  };
  readonly artifacts: readonly EvalReceiptArtifact[];
  readonly subject: {
    readonly run_id: string;
    readonly arm: string;
    readonly baseline_arm: string;
    readonly aa_control_arm: string | null;
    readonly verdict: AaGateVerdict;
    readonly aggregate_pct_delta: number | null;
    readonly aa_noise_floor_pct: number | null;
    readonly ci95_diff_pct: readonly [number, number] | null;
    readonly mann_whitney_p: number | null;
    readonly cliffs_delta: number | null;
    readonly prob_superiority_a12: number | null;
    readonly worst_slot_regression_pct: number | null;
    readonly paired_cold_prefill_receipts: readonly ColdPrefillCacheReceipt[];
    readonly gate_checks: EvalReceiptGateChecks;
  };
  readonly gates: {
    readonly state: EvalReceiptGateState;
    readonly anchor_sha256: string;
    readonly verifier_hashes: Readonly<Record<string, string>>;
  };
}

export interface AaPromotionGateResult {
  readonly promoted: boolean;
  readonly promotionBlocked: boolean;
  readonly verdict: AaGateVerdict;
  readonly blockingReason: string | null;
  readonly aaNoiseFloorPct: number;
  readonly baselineAaComparison: AaAnchorComparison;
  readonly variantComparison: VariantComparison;
  readonly coldPrefillSlaPassed: boolean;
  readonly parityPassed: boolean;
  readonly pmuUnmultiplexed: boolean;
}

export const RAW_SAMPLES_COLUMNS = Object.freeze([
  "arm",
  "slot_id",
  "rep",
  "mode",
  "primary_metric",
  "higher_is_better",
  "raw_val",
  "twin_val",
  "net_val",
  "min_real",
  "min_twin",
  "paired_min_net",
  "wall_ns",
  "instructions",
  "cycles",
  "branch_misses",
  "page_faults",
  "minor_faults",
  "major_faults",
  "ctx_involuntary",
  "cpu_id",
  "cpu_temp_c",
  "gpu_temp_c",
  "binary_sha256",
] as const);

export interface RawSampleTsvRow {
  readonly arm: string;
  readonly slot_id: string;
  readonly rep: number;
  readonly mode: string;
  readonly primary_metric: string;
  readonly higher_is_better: boolean;
  readonly raw_val: number;
  readonly twin_val: number | null;
  readonly net_val: number | null;
  readonly min_real: number | null;
  readonly min_twin: number | null;
  readonly paired_min_net: number | null;
  readonly wall_ns: number | null;
  readonly instructions: number | null;
  readonly cycles: number | null;
  readonly branch_misses: number | null;
  readonly page_faults: number | null;
  readonly minor_faults: number | null;
  readonly major_faults: number | null;
  readonly ctx_involuntary: number | null;
  readonly cpu_id: number | null;
  readonly cpu_temp_c: number | null;
  readonly gpu_temp_c: number | null;
  readonly binary_sha256: string;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Pure RFC 6234 SHA-256 hex digest (zero `node:crypto` import, safe for pure domain core).
 */
export function sha256HexUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = BigInt(bytes.length) * 8n;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(paddedLen - 8, bitLen, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, "0"))
    .join("");
}

export function normalizeSha256Hex(raw: string | null | undefined, fallbackSeed = ""): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (/^[0-9a-f]{64}$/.test(trimmed)) {
      return trimmed;
    }
  }
  return sha256HexUtf8(fallbackSeed);
}

export function normalizeGitSha(raw: string | null | undefined): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (/^[0-9a-f]{7,40}$/.test(trimmed)) {
      return trimmed;
    }
  }
  return "0000000";
}

function round4(n: number): number {
  return Number.isFinite(n) ? Number(n.toFixed(4)) : 0;
}

function round2(n: number): number {
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function erfcApprox(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? ans : 2 - ans;
}

/**
 * Rotated Latin-square arm schedule across `(rep, slot)` using `shift = (rep + slotIdx) % K`.
 */
export function buildRotatedArmSchedule(
  arms: readonly string[],
  reps: number,
  slotIds: readonly string[],
): readonly RotatedArmScheduleEntry[] {
  if (arms.length === 0 || reps <= 0 || slotIds.length === 0) {
    return Object.freeze([]);
  }
  const schedule: RotatedArmScheduleEntry[] = [];
  const k = arms.length;
  for (let rep = 0; rep < reps; rep++) {
    for (let slotIndex = 0; slotIndex < slotIds.length; slotIndex++) {
      const shift = (rep + slotIndex) % k;
      const orderedArms = arms.map((_, idx) => arms[(idx + shift) % k]);
      schedule.push(
        Object.freeze({
          rep,
          slotIndex,
          slotId: slotIds[slotIndex],
          orderedArms: Object.freeze(orderedArms),
        }),
      );
    }
  }
  return Object.freeze(schedule);
}

/**
 * Normalizes `cacheReadTokens` and prefill/decode timing fields across OpenAI, Anthropic,
 * DeepSeek, and `llama-server` (`timings.cache_n`, `timings.prompt_n`, `timings.prompt_ms`).
 */
export function normalizeLlamaUsageFields(payload: RawLlamaUsagePayload): NormalizedLlamaUsage {
  const usage = payload.usage;
  const timings = payload.timings;

  const firstFiniteNonNeg = (...candidates: readonly (number | undefined)[]): number | null => {
    for (const c of candidates) {
      if (typeof c === "number" && Number.isFinite(c) && c >= 0) {
        return c;
      }
    }
    return null;
  };

  const cacheReadTokens =
    firstFiniteNonNeg(
      usage?.cacheReadTokens,
      usage?.cache_read_input_tokens,
      usage?.prompt_cache_hit_tokens,
      usage?.prompt_tokens_details?.cached_tokens,
      payload.cacheReadTokens,
      payload.cache_read_input_tokens,
      payload.prompt_cache_hit_tokens,
      payload.prompt_tokens_details?.cached_tokens,
      timings?.cache_n,
    ) ?? 0;

  const explicitPromptTokens = firstFiniteNonNeg(usage?.prompt_tokens);
  const explicitInputTokens = firstFiniteNonNeg(usage?.input_tokens);
  const timingPromptN = firstFiniteNonNeg(timings?.prompt_n);

  const promptEvalTokens =
    timingPromptN ??
    (explicitPromptTokens !== null
      ? Math.max(0, explicitPromptTokens - cacheReadTokens)
      : explicitInputTokens ?? 0);

  const totalPromptTokens =
    explicitPromptTokens ??
    (explicitInputTokens !== null
      ? explicitInputTokens + cacheReadTokens
      : promptEvalTokens + cacheReadTokens);

  const prefillMs = firstFiniteNonNeg(timings?.prompt_ms) ?? 0;
  const timingPromptPerSec = firstFiniteNonNeg(timings?.prompt_per_second);
  const prefillTokPerS =
    timingPromptPerSec !== null && timingPromptPerSec > 0
      ? timingPromptPerSec
      : prefillMs > 0 && promptEvalTokens > 0
        ? (promptEvalTokens / prefillMs) * 1000
        : 0;

  const decodeTokens = firstFiniteNonNeg(timings?.predicted_n) ?? 0;
  const decodeMs = firstFiniteNonNeg(timings?.predicted_ms) ?? 0;
  const timingPredPerSec = firstFiniteNonNeg(timings?.predicted_per_second);
  const decodeTokPerS =
    timingPredPerSec !== null && timingPredPerSec > 0
      ? timingPredPerSec
      : decodeMs > 0 && decodeTokens > 0
        ? (decodeTokens / decodeMs) * 1000
        : 0;

  return Object.freeze({
    total_prompt_tokens: totalPromptTokens,
    prompt_eval_tokens: promptEvalTokens,
    cache_read_tokens: cacheReadTokens,
    prefill_ms: round4(prefillMs),
    prefill_tok_per_s: round2(prefillTokPerS),
    decode_tokens: decodeTokens,
    decode_ms: round4(decodeMs),
    decode_tok_per_s: round2(decodeTokPerS),
  });
}

/**
 * Computes paired-subtraction `ColdPrefillCacheReceipt` from a cold uncached probe (`mode: "real"`)
 * and a warm prefix-cached probe (`mode: "twin_null"`), enforcing `max_cold_prefill_seconds`.
 */
export function computeColdPrefillCacheReceipt(
  cold: ColdPrefillProbeSample,
  warm: ColdPrefillProbeSample,
  maxColdPrefillSeconds = 10.0,
): ColdPrefillCacheReceipt {
  const coldMinusWarmMs = cold.prefill_ms - warm.prefill_ms;
  const coldMinusWarmPromptEvalTokens = cold.prompt_eval_tokens - warm.prompt_eval_tokens;
  const cacheReadGainTokens = warm.cache_read_tokens - cold.cache_read_tokens;
  const cacheHitRatio = warm.cache_read_tokens / Math.max(1, warm.total_prompt_tokens);
  const withinSla = cold.prefill_ms / 1000 <= maxColdPrefillSeconds;

  return Object.freeze({
    arm: cold.arm,
    slot_id: cold.slot_id,
    rep: cold.rep,
    max_cold_prefill_seconds: maxColdPrefillSeconds,
    cold_total_prompt_tokens: cold.total_prompt_tokens,
    cold_prompt_eval_tokens: cold.prompt_eval_tokens,
    cold_cache_read_tokens: cold.cache_read_tokens,
    cold_prefill_ms: round4(cold.prefill_ms),
    cold_prefill_tok_per_s: round2(cold.prefill_tok_per_s),
    warm_total_prompt_tokens: warm.total_prompt_tokens,
    warm_prompt_eval_tokens: warm.prompt_eval_tokens,
    warm_cache_read_tokens: warm.cache_read_tokens,
    warm_prefill_ms: round4(warm.prefill_ms),
    warm_prefill_tok_per_s: round2(warm.prefill_tok_per_s),
    cold_minus_warm_prefill_ms: round4(coldMinusWarmMs),
    cold_minus_warm_prompt_eval_tokens: coldMinusWarmPromptEvalTokens,
    cache_read_gain_tokens: cacheReadGainTokens,
    cache_hit_ratio: round4(cacheHitRatio),
    within_cold_prefill_sla: withinSla,
  });
}

/**
 * Nearest-rank quantile `sorted[round((n - 1) * q)]` matching `BENCHMARK_TOOLKIT_DESIGN.md` §4.2.
 */
export function nearestRankQuantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0 || !Number.isFinite(q)) {
    return 0;
  }
  const clampedQ = Math.max(0, Math.min(1, q));
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.round((sorted.length - 1) * clampedQ)));
  const val = sorted[idx];
  return Number.isFinite(val) ? val : 0;
}

export function computePairedTwinNetValues(
  realValues: readonly number[],
  twinValues: readonly number[],
): {
  readonly net_values: readonly number[];
  readonly min_real: number | null;
  readonly min_twin: number | null;
  readonly gate_net_min: number | null;
  readonly paired_min_net: number | null;
} {
  if (
    realValues.length === 0 ||
    twinValues.length === 0 ||
    twinValues.length !== realValues.length ||
    realValues.some((v) => !Number.isFinite(v)) ||
    twinValues.some((v) => !Number.isFinite(v))
  ) {
    return Object.freeze({
      net_values: Object.freeze([...realValues]),
      min_real: null,
      min_twin: null,
      gate_net_min: null,
      paired_min_net: null,
    });
  }
  const net = realValues.map((r, i) => r - twinValues[i]);
  if (net.some((v) => !Number.isFinite(v))) {
    return Object.freeze({
      net_values: Object.freeze([...realValues]),
      min_real: null,
      min_twin: null,
      gate_net_min: null,
      paired_min_net: null,
    });
  }
  const minReal = Math.min(...realValues);
  const minTwin = Math.min(...twinValues);
  const gateNetMin = minReal - minTwin;
  const pairedMinNet = Math.min(...net);
  return Object.freeze({
    net_values: Object.freeze(net),
    min_real: minReal,
    min_twin: minTwin,
    gate_net_min: Number.isFinite(gateNetMin) ? gateNetMin : null,
    paired_min_net: Number.isFinite(pairedMinNet) ? pairedMinNet : null,
  });
}

export function computeSlotStats(
  rawValues: readonly number[],
  twinValues: readonly number[] = [],
  seed = 0x5a17beef,
): BenchSlotStats {
  const paired = computePairedTwinNetValues(rawValues, twinValues);
  const net = paired.net_values;
  if (
    net.length === 0 ||
    rawValues.some((v) => !Number.isFinite(v)) ||
    twinValues.some((v) => !Number.isFinite(v)) ||
    net.some((v) => !Number.isFinite(v))
  ) {
    return Object.freeze({
      min: 0,
      median: 0,
      iqr: 0,
      trimmed_mean_20: 0,
      p50: 0,
      p99: 0,
      hdr_p99: null,
      min_real: paired.min_real,
      min_twin: paired.min_twin,
      paired_min_net: paired.paired_min_net,
      ci95_median: [0, 0] as const,
    });
  }

  const sorted = [...net].sort((a, b) => a - b);
  const minVal = sorted[0];
  const p25 = nearestRankQuantile(sorted, 0.25);
  const p50 = nearestRankQuantile(sorted, 0.5);
  const p75 = nearestRankQuantile(sorted, 0.75);
  const p99 = nearestRankQuantile(sorted, 0.99);
  const iqr = round4(p75 - p25);

  const trimCount = Math.floor(sorted.length * 0.2);
  const trimmedSlice =
    sorted.length - 2 * trimCount > 0 ? sorted.slice(trimCount, sorted.length - trimCount) : sorted;
  const trimmedMean =
    trimmedSlice.reduce((acc, v) => acc + v, 0) / Math.max(1, trimmedSlice.length);

  // Informational single-arm 95% bootstrap CI on median
  const rng = createMulberry32(seed);
  const bootMedians: number[] = [];
  const n = net.length;
  const bootReps = 1000;
  for (let b = 0; b < bootReps; b++) {
    const sample: number[] = [];
    for (let i = 0; i < n; i++) {
      sample.push(net[Math.floor(rng() * n)]);
    }
    sample.sort((a, b2) => a - b2);
    bootMedians.push(nearestRankQuantile(sample, 0.5));
  }
  bootMedians.sort((a, b) => a - b);

  return Object.freeze({
    min: round4(minVal),
    median: round4(p50),
    iqr,
    trimmed_mean_20: round4(trimmedMean),
    p50: round4(p50),
    p99: round4(p99),
    hdr_p99: null,
    min_real: paired.min_real,
    min_twin: paired.min_twin,
    paired_min_net: paired.paired_min_net,
    ci95_median: [
      round4(nearestRankQuantile(bootMedians, 0.025)),
      round4(nearestRankQuantile(bootMedians, 0.975)),
    ] as const,
  });
}

export interface MannWhitneyResult {
  readonly p_value: number;
  readonly method: "exact_two_sided" | "normal_tie_corrected";
  readonly cliffs_delta: number;
  readonly prob_superiority_a12: number;
}

/**
 * Exact two-sided Mann-Whitney U permutation test for `max(n1, n2) < 8`,
 * tie-corrected normal approximation for `max(n1, n2) >= 8`.
 * Polarity-normalized: `cliffs_delta > 0` and `prob_superiority_a12 > 0.5`
 * ALWAYS indicate `variant` beats `baseline`.
 */
export function computeMannWhitneyU(
  baseline: readonly number[],
  variant: readonly number[],
  higherIsBetter: boolean,
): MannWhitneyResult {
  const n1 = baseline.length;
  const n2 = variant.length;
  if (
    n1 === 0 ||
    n2 === 0 ||
    baseline.some((v) => !Number.isFinite(v)) ||
    variant.some((v) => !Number.isFinite(v))
  ) {
    return Object.freeze({
      p_value: 1,
      method: "exact_two_sided",
      cliffs_delta: 0,
      prob_superiority_a12: 0.5,
    });
  }

  let uRaw = 0;
  for (const v of variant) {
    for (const b of baseline) {
      if (v > b) {
        uRaw += 1;
      } else if (v === b) {
        uRaw += 0.5;
      }
    }
  }

  const totalPairs = n1 * n2;
  const uDir = higherIsBetter ? uRaw : totalPairs - uRaw;
  const a12 = uDir / totalPairs;
  const cliffsDelta = 2 * a12 - 1;

  if (Math.max(n1, n2) < 8) {
    const pooled = [...baseline, ...variant];
    const totalN = pooled.length;
    const meanU = totalPairs / 2;
    const observedDeviation = Math.abs(uRaw - meanU);

    // Precompute pairwise indicator matrix for fast exact subset enumeration
    const winMatrix: number[][] = Array.from({ length: totalN }, () =>
      Array<number>(totalN).fill(0),
    );
    for (let i = 0; i < totalN; i++) {
      for (let j = 0; j < totalN; j++) {
        if (pooled[i] > pooled[j]) {
          winMatrix[i][j] = 1;
        } else if (pooled[i] === pooled[j]) {
          winMatrix[i][j] = 0.5;
        }
      }
    }

    let totalCombs = 0;
    let extremeCombs = 0;
    const isVar = new Uint8Array(totalN);

    const enumerate = (start: number, chosen: number): void => {
      if (chosen === n2) {
        let uPerm = 0;
        for (let i = 0; i < totalN; i++) {
          if (isVar[i] === 1) {
            for (let j = 0; j < totalN; j++) {
              if (isVar[j] === 0) {
                uPerm += winMatrix[i][j];
              }
            }
          }
        }
        totalCombs++;
        if (Math.abs(uPerm - meanU) >= observedDeviation - 1e-12) {
          extremeCombs++;
        }
        return;
      }
      const remainingNeeded = n2 - chosen;
      for (let idx = start; idx <= totalN - remainingNeeded; idx++) {
        isVar[idx] = 1;
        enumerate(idx + 1, chosen + 1);
        isVar[idx] = 0;
      }
    };

    enumerate(0, 0);
    const exactP = totalCombs > 0 ? Math.min(1, extremeCombs / totalCombs) : 1;

    return Object.freeze({
      p_value: round4(exactP),
      method: "exact_two_sided",
      cliffs_delta: round4(cliffsDelta),
      prob_superiority_a12: round4(a12),
    });
  }

  // Tie-corrected normal approximation for N >= 8
  const pooledSorted = [...baseline, ...variant].sort((a, b) => a - b);
  const totalN = pooledSorted.length;
  let tieCorrectionSum = 0;
  let i = 0;
  while (i < totalN) {
    let j = i + 1;
    while (j < totalN && pooledSorted[j] === pooledSorted[i]) {
      j++;
    }
    const t = j - i;
    if (t > 1) {
      tieCorrectionSum += t * t * t - t;
    }
    i = j;
  }

  const meanU = totalPairs / 2;
  const varianceU =
    totalN > 1
      ? (totalPairs / 12) * (totalN + 1 - tieCorrectionSum / (totalN * (totalN - 1)))
      : 0;

  let pVal = 1;
  if (varianceU > 0) {
    const sigmaU = Math.sqrt(varianceU);
    const z = Math.max(0, Math.abs(uDir - meanU) - 0.5) / sigmaU;
    pVal = Math.min(1, Math.max(0, erfcApprox(z / Math.SQRT2)));
  }

  return Object.freeze({
    p_value: round4(pVal),
    method: "normal_tie_corrected",
    cliffs_delta: round4(cliffsDelta),
    prob_superiority_a12: round4(a12),
  });
}

/**
 * Deterministic seeded Kalibera-Jones run-level ratio bootstrap CI (`ci95_diff_pct`).
 * Computes `100 * (geomean_s(mean(varBoot_s) / mean(baseBoot_s)) - 1)`.
 * When `slotSigns` is provided (`1` = aligned with aggregate `higher_is_better`, `-1` = inverted),
 * inverted slots contribute `-log(varMean / baseMean)` so mixed-polarity slots combine cleanly.
 */
export function computeKaliberaJonesCi95(
  baselineSlots: readonly (readonly number[])[],
  variantSlots: readonly (readonly number[])[],
  seed = 0x5a17beef,
  iterations = 2000,
  slotSigns?: readonly (1 | -1)[],
): readonly [number, number] | null {
  if (
    baselineSlots.length === 0 ||
    baselineSlots.length !== variantSlots.length ||
    iterations <= 0 ||
    baselineSlots.some((s) => s.length === 0 || s.some((v) => !Number.isFinite(v))) ||
    variantSlots.some((s) => s.length === 0 || s.some((v) => !Number.isFinite(v)))
  ) {
    return null;
  }

  const rng = createMulberry32(seed);
  const diffs: number[] = [];

  for (let b = 0; b < iterations; b++) {
    let logRatioSum = 0;
    let valid = true;
    for (let s = 0; s < baselineSlots.length; s++) {
      const baseArr = baselineSlots[s];
      const varArr = variantSlots[s];
      let baseSum = 0;
      let varSum = 0;
      for (let i = 0; i < baseArr.length; i++) {
        baseSum += baseArr[Math.floor(rng() * baseArr.length)];
      }
      for (let i = 0; i < varArr.length; i++) {
        varSum += varArr[Math.floor(rng() * varArr.length)];
      }
      const baseMean = baseSum / baseArr.length;
      const varMean = varSum / varArr.length;
      if (
        !Number.isFinite(baseMean) ||
        !Number.isFinite(varMean) ||
        baseMean <= 0 ||
        varMean <= 0
      ) {
        valid = false;
        break;
      }
      const sign = slotSigns?.[s] ?? 1;
      const term = sign * Math.log(varMean / baseMean);
      if (!Number.isFinite(term)) {
        valid = false;
        break;
      }
      logRatioSum += term;
    }
    if (!valid) {
      return null;
    }
    const ratio = Math.exp(logRatioSum / baselineSlots.length);
    const diffPct = (ratio - 1) * 100;
    if (!Number.isFinite(diffPct)) {
      return null;
    }
    diffs.push(diffPct);
  }

  if (diffs.length === 0) {
    return null;
  }
  diffs.sort((a, b) => a - b);
  const lo = round2(nearestRankQuantile(diffs, 0.025));
  const hi = round2(nearestRankQuantile(diffs, 0.975));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    return null;
  }
  return [lo, hi] as const;
}

function getSlotAnchor(slot: BenchSlotReport, pairedDifferential: boolean): number {
  if (pairedDifferential && slot.stats.min_real !== null && slot.stats.min_twin !== null) {
    return slot.stats.min_real - slot.stats.min_twin;
  }
  return slot.stats.median;
}

function getSlotSeries(slot: BenchSlotReport): readonly number[] {
  return slot.samples.net_values.length > 0 ? slot.samples.net_values : slot.samples.raw_values;
}

export interface EvaluateAaGateInput {
  readonly provenance: BenchProvenance;
  readonly executionPolicy: BenchExecutionPolicy;
  readonly baseline: BenchArmReport;
  readonly baselineAa: BenchArmReport;
  readonly variant: BenchArmReport;
  readonly coldPrefillCacheReceipts?: readonly ColdPrefillCacheReceipt[];
  readonly aaControlMode?: "identical-artifact" | "cloned-symbol";
  readonly bootstrapSeed?: number;
  readonly modeReason?: string;
}

export function isSlotPmuMultiplexed(pmu: BenchPmuSummary): boolean {
  if (pmu.multiplexed === true) {
    return true;
  }
  if (pmu.perf_available === true && typeof pmu.time_enabled_ns === "number") {
    if (pmu.time_enabled_ns === 0) {
      return true;
    }
    if (typeof pmu.time_running_ns === "number" && pmu.time_running_ns < pmu.time_enabled_ns) {
      return true;
    }
  }
  return false;
}

function makeInvalidPerSlotList(
  slots: readonly BenchSlotReport[],
  verdict: VariantComparisonVerdict = "INVALID_BASELINE",
): readonly VariantPerSlotComparison[] {
  return Object.freeze(
    slots.map((s) =>
      Object.freeze({
        slot_id: s.slot_id,
        pct_delta: 0,
        ci95_diff_pct: null,
        mann_whitney_p: null,
        mann_whitney_method: null,
        cliffs_delta: 0,
        prob_superiority_a12: 0.5,
        exceeds_aa_floor: false,
        verdict,
      }),
    ),
  );
}

/**
 * Evaluates the rotated A/A noise floor, Regime A/B statistical significance,
 * per-slot regression limit, parity, PMU multiplexing, live-mode provenance,
 * and cold-prefill SLA gates.
 */
export function evaluateAaPromotionGate(input: EvaluateAaGateInput): AaPromotionGateResult {
  const {
    provenance,
    executionPolicy,
    baseline,
    baselineAa,
    variant,
    coldPrefillCacheReceipts = [],
    aaControlMode = "identical-artifact",
    bootstrapSeed = 0x5a17beef,
    modeReason,
  } = input;

  const higherIsBetter = baseline.slots[0]?.samples.higher_is_better ?? true;
  const paired = executionPolicy.paired_differential;
  const slotLimit = executionPolicy.per_slot_regression_limit_pct ?? -1.0;

  const baselineParityFailed = baseline.parity.passed === false;
  const aaParityFailed = baselineAa.parity.passed === false;
  const variantParityFailed = variant.parity.passed === false;
  const parityPassed = !baselineParityFailed && !aaParityFailed && !variantParityFailed;

  const muxSlotIds = new Set<string>();
  const baselineOrAaMuxSlots = new Set<string>();
  for (const s of baseline.slots) {
    if (isSlotPmuMultiplexed(s.pmu)) {
      muxSlotIds.add(s.slot_id);
      baselineOrAaMuxSlots.add(s.slot_id);
    }
  }
  for (const s of baselineAa.slots) {
    if (isSlotPmuMultiplexed(s.pmu)) {
      muxSlotIds.add(s.slot_id);
      baselineOrAaMuxSlots.add(s.slot_id);
    }
  }
  for (const s of variant.slots) {
    if (isSlotPmuMultiplexed(s.pmu)) {
      muxSlotIds.add(s.slot_id);
    }
  }
  const pmuUnmultiplexed = muxSlotIds.size === 0;
  const coldPrefillSlaPassed = coldPrefillCacheReceipts.every((r) => r.within_cold_prefill_sla);

  // 0. Non-live provenance MUST reject immediately before sample-level checks (e.g. advisory/dry_run)
  if (provenance.mode !== "live") {
    const nonLiveReason = `provenance.mode is '${provenance.mode}'${modeReason ? ` (${modeReason})` : ""}; live mode required for promotion`;
    const nonLiveAa: AaAnchorComparison = Object.freeze({
      higher_is_better: higherIsBetter,
      aa_noise_floor_pct: 0,
      verdict: "INVALID_BASELINE",
      per_slot: Object.freeze(
        baseline.slots.map((s) =>
          Object.freeze({
            slot_id: s.slot_id,
            aa_rel_delta_pct: 0,
            aa_iqr_ratio_pct: 0,
            aa_noise_floor_pct: 0,
          }),
        ),
      ),
    });
    const nonLiveVar: VariantComparison = Object.freeze({
      higher_is_better: higherIsBetter,
      aggregate_pct_delta: 0,
      ci95_diff_pct: null,
      worst_slot_regression_pct: 0,
      mann_whitney_p: null,
      mann_whitney_method: null,
      cliffs_delta: 0,
      prob_superiority_a12: 0.5,
      exceeds_aa_floor: false,
      verdict: "INVALID_BASELINE",
      per_slot: makeInvalidPerSlotList(baseline.slots, "INVALID_BASELINE"),
    });
    return Object.freeze({
      promoted: false,
      promotionBlocked: true,
      verdict: "REJECTED_NON_LIVE_MODE",
      blockingReason: nonLiveReason,
      aaNoiseFloorPct: 0,
      baselineAaComparison: nonLiveAa,
      variantComparison: nonLiveVar,
      coldPrefillSlaPassed,
      parityPassed,
      pmuUnmultiplexed,
    });
  }

  // 1. Check baseline_aa identical-artifact assertion
  const artifactMismatch =
    aaControlMode === "identical-artifact" &&
    (!baseline.build.binary_sha256 ||
      !baselineAa.build.binary_sha256 ||
      baselineAa.build.binary_sha256 !== baseline.build.binary_sha256);

  // 2. Check baseline validity (median > 0, or min_real - min_twin > 0 in paired mode)
  const baseSlotIds = baseline.slots.map((s) => s.slot_id);
  const aaSlotIds = baselineAa.slots.map((s) => s.slot_id);
  const varSlotIds = variant.slots.map((s) => s.slot_id);
  const slotSetMismatch =
    new Set(baseSlotIds).size !== baseSlotIds.length ||
    baseSlotIds.some((id, idx) => aaSlotIds[idx] !== id || varSlotIds[idx] !== id);

  let invalidBaselineReason: string | null = null;
  if (
    baseline.slots.length === 0 ||
    baselineAa.slots.length !== baseline.slots.length ||
    variant.slots.length !== baseline.slots.length ||
    slotSetMismatch
  ) {
    invalidBaselineReason = "Arm slot counts and slot_ids must match and be non-empty";
  } else if (artifactMismatch) {
    invalidBaselineReason = `baseline_aa binary_sha256 (${String(baselineAa.build.binary_sha256)}) does not match baseline (${String(baseline.build.binary_sha256)})`;
  } else {
    for (let i = 0; i < baseline.slots.length; i++) {
      const s = baseline.slots[i];
      const aaSlot = baselineAa.slots[i];
      const varSlot = variant.slots[i];
      if (
        aaSlot.samples.higher_is_better !== s.samples.higher_is_better ||
        varSlot.samples.higher_is_better !== s.samples.higher_is_better
      ) {
        invalidBaselineReason = `Slot '${s.slot_id}' has mismatched higher_is_better polarity across arms`;
        break;
      }
      const armEntries = [
        ["baseline", s],
        ["baseline_aa", aaSlot],
        ["variant_1", varSlot],
      ] as const;
      for (const [armLabel, slotItem] of armEntries) {
        if (
          slotItem.samples.raw_values.length === 0 ||
          slotItem.samples.raw_values.some((v) => typeof v !== "number" || !Number.isFinite(v)) ||
          slotItem.samples.twin_values.some((v) => typeof v !== "number" || !Number.isFinite(v)) ||
          slotItem.samples.net_values.some((v) => typeof v !== "number" || !Number.isFinite(v))
        ) {
          invalidBaselineReason = `Arm '${armLabel}' slot '${s.slot_id}' contains empty or non-finite sample values`;
          break;
        }
        const slotAnchor = getSlotAnchor(slotItem, paired);
        if (!Number.isFinite(slotAnchor) || !Number.isFinite(slotItem.stats.median)) {
          invalidBaselineReason = `Arm '${armLabel}' slot '${s.slot_id}' has non-finite summary statistics`;
          break;
        }
      }
      if (invalidBaselineReason !== null) {
        break;
      }
      const anchor = getSlotAnchor(s, paired);
      if (!Number.isFinite(anchor) || anchor <= 0) {
        invalidBaselineReason = `Baseline slot '${s.slot_id}' has non-positive anchor (${anchor})`;
        break;
      }
    }
  }

  // Compute A/A anchor per slot safely (keep unrounded floors for gate comparisons)
  const aaPerSlot: AaAnchorPerSlotComparison[] = [];
  const rawAaSlotFloors: number[] = [];
  for (let i = 0; i < baseline.slots.length; i++) {
    const baseSlot = baseline.slots[i];
    const aaSlot = baselineAa.slots[i];
    if (!aaSlot) continue;
    const baseAnchor = getSlotAnchor(baseSlot, paired);
    const aaAnchor = getSlotAnchor(aaSlot, paired);
    const baseSeries = getSlotSeries(baseSlot);
    const aaSeries = getSlotSeries(aaSlot);
    if (
      !Number.isFinite(baseAnchor) ||
      !Number.isFinite(aaAnchor) ||
      baseAnchor <= 0 ||
      baseSeries.length === 0 ||
      aaSeries.length === 0 ||
      baseSeries.some((v) => typeof v !== "number" || !Number.isFinite(v)) ||
      aaSeries.some((v) => typeof v !== "number" || !Number.isFinite(v))
    ) {
      rawAaSlotFloors.push(0);
      aaPerSlot.push(
        Object.freeze({
          slot_id: baseSlot.slot_id,
          aa_rel_delta_pct: 0,
          aa_iqr_ratio_pct: 0,
          aa_noise_floor_pct: 0,
        }),
      );
      continue;
    }
    const relDeltaPct = (100 * Math.abs(aaAnchor - baseAnchor)) / baseAnchor;
    const diffs = aaSeries.map((v, idx) => v - baseSeries[idx % baseSeries.length]);
    if (diffs.some((d) => !Number.isFinite(d))) {
      rawAaSlotFloors.push(0);
      aaPerSlot.push(
        Object.freeze({
          slot_id: baseSlot.slot_id,
          aa_rel_delta_pct: 0,
          aa_iqr_ratio_pct: 0,
          aa_noise_floor_pct: 0,
        }),
      );
      continue;
    }
    const sortedDiffs = [...diffs].sort((a, b) => a - b);
    const iqrDiff =
      nearestRankQuantile(sortedDiffs, 0.75) - nearestRankQuantile(sortedDiffs, 0.25);
    const iqrRatioPct = (100 * 1.5 * iqrDiff) / baseAnchor;
    const floorPct = Math.max(relDeltaPct, iqrRatioPct);
    if (!Number.isFinite(relDeltaPct) || !Number.isFinite(iqrRatioPct) || !Number.isFinite(floorPct)) {
      rawAaSlotFloors.push(0);
      aaPerSlot.push(
        Object.freeze({
          slot_id: baseSlot.slot_id,
          aa_rel_delta_pct: 0,
          aa_iqr_ratio_pct: 0,
          aa_noise_floor_pct: 0,
        }),
      );
      continue;
    }
    rawAaSlotFloors.push(floorPct);
    aaPerSlot.push(
      Object.freeze({
        slot_id: baseSlot.slot_id,
        aa_rel_delta_pct: round4(relDeltaPct),
        aa_iqr_ratio_pct: round4(iqrRatioPct),
        aa_noise_floor_pct: round4(floorPct),
      }),
    );
  }

  const rawMaxAaFloor = rawAaSlotFloors.length > 0 ? Math.max(...rawAaSlotFloors) : 0;
  const rawAaNoiseFloorPct = Number.isFinite(rawMaxAaFloor) ? rawMaxAaFloor : 0;
  const aaNoiseFloorPct = round4(rawAaNoiseFloorPct);

  if (invalidBaselineReason !== null) {
    const invalidAa: AaAnchorComparison = Object.freeze({
      higher_is_better: higherIsBetter,
      aa_noise_floor_pct: aaNoiseFloorPct,
      verdict: "INVALID_BASELINE",
      per_slot: Object.freeze(aaPerSlot),
    });
    const invalidVar: VariantComparison = Object.freeze({
      higher_is_better: higherIsBetter,
      aggregate_pct_delta: 0,
      ci95_diff_pct: null,
      worst_slot_regression_pct: 0,
      mann_whitney_p: null,
      mann_whitney_method: null,
      cliffs_delta: 0,
      prob_superiority_a12: 0.5,
      exceeds_aa_floor: false,
      verdict: "INVALID_BASELINE",
      per_slot: makeInvalidPerSlotList(baseline.slots, "INVALID_BASELINE"),
    });
    return Object.freeze({
      promoted: false,
      promotionBlocked: true,
      verdict: "INVALID_BASELINE",
      blockingReason: invalidBaselineReason,
      aaNoiseFloorPct,
      baselineAaComparison: invalidAa,
      variantComparison: invalidVar,
      coldPrefillSlaPassed: false,
      parityPassed,
      pmuUnmultiplexed,
    });
  }

  // Note: PASS_AA_ANCHOR cannot be emitted if baseline or baseline_aa failed parity or has multiplexed PMU
  const aaAnchorVerdict: AaComparisonVerdict =
    baselineParityFailed || aaParityFailed || baselineOrAaMuxSlots.size > 0
      ? "INVALID_BASELINE"
      : "PASS_AA_ANCHOR";

  const baselineAaComparison: AaAnchorComparison = Object.freeze({
    higher_is_better: higherIsBetter,
    aa_noise_floor_pct: aaNoiseFloorPct,
    verdict: aaAnchorVerdict,
    per_slot: Object.freeze(aaPerSlot),
  });

  // Compute per-slot comparisons
  const isRegimeA = executionPolicy.regime === "deterministic_pmu_r3";
  const perSlotComparisons: VariantPerSlotComparison[] = [];
  const favorableDeltas: number[] = [];
  const alignedSlotRatios: number[] = [];
  const slotSigns: (1 | -1)[] = [];
  const baseSeriesAll: (readonly number[])[] = [];
  const varSeriesAll: (readonly number[])[] = [];

  for (let i = 0; i < baseline.slots.length; i++) {
    const baseSlot = baseline.slots[i];
    const varSlot = variant.slots[i];
    const slotHigher = baseSlot.samples.higher_is_better;
    const baseAnchor = getSlotAnchor(baseSlot, paired);
    const varAnchor = getSlotAnchor(varSlot, paired);
    const baseSeries = getSlotSeries(baseSlot);
    const varSeries = getSlotSeries(varSlot);

    baseSeriesAll.push(baseSeries);
    varSeriesAll.push(varSeries);

    const ratio = varAnchor / baseAnchor;
    const sign: 1 | -1 = slotHigher === higherIsBetter ? 1 : -1;
    slotSigns.push(sign);
    alignedSlotRatios.push(sign === 1 ? ratio : 1 / Math.max(1e-12, ratio));
    const rawPctDelta = (ratio - 1) * 100;
    const rawFavorablePctDelta = slotHigher ? rawPctDelta : -rawPctDelta;
    favorableDeltas.push(rawFavorablePctDelta);

    const rawSlotFloor = rawAaSlotFloors[i] ?? rawAaNoiseFloorPct;
    const exceedsFloor =
      rawFavorablePctDelta > 0 && Math.abs(rawPctDelta) > rawSlotFloor;

    const mw = computeMannWhitneyU(baseSeries, varSeries, slotHigher);
    const ci = executionPolicy.reps >= 5
      ? computeKaliberaJonesCi95([baseSeries], [varSeries], bootstrapSeed + i + 1)
      : null;

    const ciExcludesZeroFavorable =
      ci !== null && (slotHigher ? ci[0] > 0 : ci[1] < 0);

    let slotVerdict: VariantComparisonVerdict;
    if (!parityPassed) {
      slotVerdict = "FAIL_PARITY";
    } else if (muxSlotIds.has(baseSlot.slot_id)) {
      slotVerdict = "FAIL_MULTIPLEXED_PMU";
    } else if (rawFavorablePctDelta < slotLimit) {
      slotVerdict = "FAIL_SLOT_REGRESSION";
    } else if (isRegimeA) {
      const sortedBase = [...baseSeries].sort((a, b) => a - b);
      const baseSpreadPct =
        baseAnchor > 0 ? (100 * (sortedBase[sortedBase.length - 1] - sortedBase[0])) / baseAnchor : 0;
      const regimeAPass =
        executionPolicy.reps >= 3 &&
        baseSpreadPct <= rawSlotFloor &&
        exceedsFloor &&
        mw.cliffs_delta === 1;
      slotVerdict = regimeAPass ? "PASS_DETERMINISTIC_DOMINANCE" : "INCONCLUSIVE_WITHIN_AA_FLOOR";
    } else {
      const regimeBPass =
        executionPolicy.reps >= 5 &&
        exceedsFloor &&
        mw.p_value < 0.05 &&
        ciExcludesZeroFavorable &&
        mw.cliffs_delta > 0;
      slotVerdict = regimeBPass ? "PASS_SIGNIFICANT_IMPROVEMENT" : "INCONCLUSIVE_WITHIN_AA_FLOOR";
    }

    perSlotComparisons.push(
      Object.freeze({
        slot_id: baseSlot.slot_id,
        pct_delta: round2(rawPctDelta),
        ci95_diff_pct: ci,
        mann_whitney_p: isRegimeA ? null : mw.p_value,
        mann_whitney_method: isRegimeA ? "exempt_regime_a" : mw.method,
        cliffs_delta: mw.cliffs_delta,
        prob_superiority_a12: mw.prob_superiority_a12,
        exceeds_aa_floor: exceedsFloor,
        verdict: slotVerdict,
      }),
    );
  }

  // Aggregate geometric mean ratio across slots (polarity-aligned to higherIsBetter; unrounded for floor checks)
  const geoRatio = Math.exp(
    alignedSlotRatios.reduce((acc, r) => acc + Math.log(Math.max(1e-12, r)), 0) /
      alignedSlotRatios.length,
  );
  const rawAggregatePctDelta = (geoRatio - 1) * 100;
  const aggregatePctDelta = round2(rawAggregatePctDelta);
  const rawFavorableAggregateDelta = higherIsBetter
    ? rawAggregatePctDelta
    : -rawAggregatePctDelta;
  const rawWorstSlotRegressionPct = Math.min(...favorableDeltas);
  const worstSlotRegressionPct = round2(rawWorstSlotRegressionPct);
  const exceedsAggregateFloor =
    rawFavorableAggregateDelta > 0 && Math.abs(rawAggregatePctDelta) > rawAaNoiseFloorPct;

  // Aggregate run-level scores for Mann-Whitney & Kalibera-Jones CI
  let aggMw: MannWhitneyResult;
  let aggCi: readonly [number, number] | null;
  if (baseline.slots.length === 1) {
    aggMw = computeMannWhitneyU(baseSeriesAll[0], varSeriesAll[0], higherIsBetter);
    aggCi =
      executionPolicy.reps >= 5
        ? computeKaliberaJonesCi95(baseSeriesAll, varSeriesAll, bootstrapSeed, 2000, slotSigns)
        : null;
  } else {
    const repCount = Math.min(
      ...baseSeriesAll.map((s) => s.length),
      ...varSeriesAll.map((s) => s.length),
    );
    const baseRunScores: number[] = [];
    const varRunScores: number[] = [];
    for (let r = 0; r < repCount; r++) {
      let bLog = 0;
      let vLog = 0;
      for (let s = 0; s < baseline.slots.length; s++) {
        const bAnchor = getSlotAnchor(baseline.slots[s], paired);
        const sign = slotSigns[s] ?? 1;
        bLog += sign * Math.log(Math.max(1e-12, baseSeriesAll[s][r] / bAnchor));
        vLog += sign * Math.log(Math.max(1e-12, varSeriesAll[s][r] / bAnchor));
      }
      baseRunScores.push(Math.exp(bLog / baseline.slots.length));
      varRunScores.push(Math.exp(vLog / baseline.slots.length));
    }
    aggMw = computeMannWhitneyU(baseRunScores, varRunScores, higherIsBetter);
    aggCi =
      executionPolicy.reps >= 5
        ? computeKaliberaJonesCi95(baseSeriesAll, varSeriesAll, bootstrapSeed, 2000, slotSigns)
        : null;
  }

  const aggCiExcludesZeroFavorable =
    aggCi !== null && (higherIsBetter ? aggCi[0] > 0 : aggCi[1] < 0);

  let finalVerdict: VariantComparisonVerdict;
  let blockingReason: string | null = null;

  if (!parityPassed) {
    finalVerdict = "FAIL_PARITY";
    const failedArms = [
      ...(baselineParityFailed ? ["baseline"] : []),
      ...(aaParityFailed ? ["baseline_aa"] : []),
      ...(variantParityFailed ? ["variant_1"] : []),
    ];
    blockingReason = `Parity oracle failed on arm(s): ${failedArms.join(", ")}`;
  } else if (!pmuUnmultiplexed) {
    finalVerdict = "FAIL_MULTIPLEXED_PMU";
    blockingReason = `PMU counters multiplexed on slot(s): ${[...muxSlotIds].join(", ")}`;
  } else if (rawWorstSlotRegressionPct < slotLimit) {
    finalVerdict = "FAIL_SLOT_REGRESSION";
    blockingReason = `worst_slot_regression_pct (${worstSlotRegressionPct}%) fell below limit (${slotLimit}%)`;
  } else if (!coldPrefillSlaPassed) {
    finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
    blockingReason = "Cold prefill SLA exceeded max_cold_prefill_seconds";
  } else if (isRegimeA) {
    const allSlotsDeterministicPass = perSlotComparisons.every(
      (s) => s.verdict === "PASS_DETERMINISTIC_DOMINANCE",
    );
    if (executionPolicy.reps < 3) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      blockingReason = `Regime A requires reps >= 3 (got ${executionPolicy.reps})`;
    } else if (!exceedsAggregateFloor || aggMw.cliffs_delta !== 1 || !allSlotsDeterministicPass) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      blockingReason = !allSlotsDeterministicPass
        ? `Regime A per-slot deterministic dominance or intra-arm spread <= A/A floor (${aaNoiseFloorPct}%) failed`
        : `Regime A directional dominance or A/A floor (${aaNoiseFloorPct}%) not cleared`;
    } else {
      finalVerdict = "PASS_DETERMINISTIC_DOMINANCE";
    }
  } else {
    const allSlotsSignificantPass = perSlotComparisons.every(
      (s) => s.verdict === "PASS_SIGNIFICANT_IMPROVEMENT",
    );
    if (executionPolicy.reps < 5) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      blockingReason = `Regime B requires reps >= 5 (got ${executionPolicy.reps})`;
    } else if (!exceedsAggregateFloor) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      blockingReason = `Aggregate delta (${aggregatePctDelta}%) does not exceed A/A noise floor (${aaNoiseFloorPct}%) in favorable direction`;
    } else if (aggMw.p_value >= 0.05) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      blockingReason = `Mann-Whitney p=${aggMw.p_value} >= 0.05`;
    } else if (!aggCiExcludesZeroFavorable) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      blockingReason = `Kalibera-Jones 95% CI ${JSON.stringify(aggCi)} does not exclude 0.0 in favorable direction`;
    } else if (aggMw.cliffs_delta <= 0) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      blockingReason = `Cliff's delta (${aggMw.cliffs_delta}) is non-positive`;
    } else if (!allSlotsSignificantPass) {
      finalVerdict = "INCONCLUSIVE_WITHIN_AA_FLOOR";
      const nonPassing = perSlotComparisons
        .filter((s) => s.verdict !== "PASS_SIGNIFICANT_IMPROVEMENT")
        .map((s) => `${s.slot_id}=${s.verdict}`)
        .join(", ");
      blockingReason = `Per-slot Regime B significance or A/A floor gate failed: ${nonPassing}`;
    } else {
      finalVerdict = "PASS_SIGNIFICANT_IMPROVEMENT";
    }
  }

  const variantComparison: VariantComparison = Object.freeze({
    higher_is_better: higherIsBetter,
    aggregate_pct_delta: aggregatePctDelta,
    ci95_diff_pct: aggCi,
    worst_slot_regression_pct: worstSlotRegressionPct,
    mann_whitney_p: isRegimeA ? null : aggMw.p_value,
    mann_whitney_method: isRegimeA ? "exempt_regime_a" : aggMw.method,
    cliffs_delta: aggMw.cliffs_delta,
    prob_superiority_a12: aggMw.prob_superiority_a12,
    exceeds_aa_floor: exceedsAggregateFloor,
    verdict: finalVerdict,
    per_slot: Object.freeze(perSlotComparisons),
  });

  const promoted =
    provenance.mode === "live" &&
    parityPassed &&
    pmuUnmultiplexed &&
    coldPrefillSlaPassed &&
    (finalVerdict === "PASS_SIGNIFICANT_IMPROVEMENT" ||
      finalVerdict === "PASS_DETERMINISTIC_DOMINANCE");

  return Object.freeze({
    promoted,
    promotionBlocked: !promoted,
    verdict: finalVerdict,
    blockingReason,
    aaNoiseFloorPct,
    baselineAaComparison,
    variantComparison,
    coldPrefillSlaPassed,
    parityPassed,
    pmuUnmultiplexed,
  });
}

export interface BuildBenchReportInput {
  readonly run_id: string;
  readonly provenance: BenchProvenance;
  readonly preflight: BenchPreflight;
  readonly execution_policy: BenchExecutionPolicy;
  readonly baseline: BenchArmReport;
  readonly baseline_aa: BenchArmReport;
  readonly variant_1: BenchArmReport;
  readonly gateResult: AaPromotionGateResult;
}

/**
 * Emits canonical `bench-report-v1` JSON strictly matching `bench-report.v1.json`
 * and `benchlab/schema.py`. Non-live reports omit `comparisons_vs_baseline` (`{}`).
 */
export function buildBenchReportV1(input: BuildBenchReportInput): BenchReportV1 {
  const includeComparisons =
    input.provenance.mode === "live" && input.baseline.slots.length > 0;
  return Object.freeze({
    schema: "bench-report-v1",
    run_id: input.run_id,
    provenance: input.provenance,
    preflight: input.preflight,
    execution_policy: input.execution_policy,
    arms: Object.freeze({
      baseline: input.baseline,
      baseline_aa: input.baseline_aa,
      variant_1: input.variant_1,
    }),
    comparisons_vs_baseline: includeComparisons
      ? Object.freeze({
          baseline_aa: input.gateResult.baselineAaComparison,
          variant_1: input.gateResult.variantComparison,
        })
      : Object.freeze({}),
  });
}

export interface BuildEvalReceiptInput {
  readonly receipt_id: string;
  readonly created_at: string;
  readonly benchReport: BenchReportV1;
  readonly gateResult: AaPromotionGateResult;
  readonly coldPrefillCacheReceipts: readonly ColdPrefillCacheReceipt[];
  readonly artifacts?: readonly EvalReceiptArtifact[];
  readonly evaluationMode?: string;
}

const VALID_ARTIFACT_ROLES: ReadonlySet<EvalReceiptArtifactRole> = new Set([
  "source",
  "binary",
  "olean",
  "export",
  "receipt",
  "ledger",
  "bundle",
  "policy",
  "manifest",
]);

function normalizeArtifactRole(role: string | undefined): EvalReceiptArtifactRole | undefined {
  if (!role) return undefined;
  return VALID_ARTIFACT_ROLES.has(role as EvalReceiptArtifactRole)
    ? (role as EvalReceiptArtifactRole)
    : "export";
}

/**
 * Isolated `eval-receipt-v1` builder anchored on the unified `lifecycle-guard` envelope:
 * required `{ schema, receipt_id, kind, status, passed, created_at, provenance, artifacts }`,
 * optional `{ reason, subject, gates }`, zero arbitrary top-level keys, and 64-hex `sha256`.
 */
export function buildEvalReceiptV1(input: BuildEvalReceiptInput): EvalReceiptV1 {
  const { receipt_id, created_at, benchReport, gateResult, coldPrefillCacheReceipts } = input;
  const prov = benchReport.provenance;
  const passed =
    prov.mode === "live" &&
    gateResult.promoted &&
    gateResult.parityPassed &&
    gateResult.pmuUnmultiplexed &&
    gateResult.coldPrefillSlaPassed &&
    (gateResult.verdict === "PASS_SIGNIFICANT_IMPROVEMENT" ||
      gateResult.verdict === "PASS_DETERMINISTIC_DOMINANCE");

  const status: EvalReceiptStatus =
    prov.mode === "failed" ? "failed" : passed ? "passed" : "rejected";

  const reportJson = JSON.stringify(benchReport);
  const reportSha256 = sha256HexUtf8(reportJson);
  const defaultArtifacts: readonly EvalReceiptArtifact[] = [
    Object.freeze({
      path: "bench-report.json",
      sha256: reportSha256,
      role: "bundle",
      bytes: reportJson.length,
    }),
  ];

  const sanitizedArtifacts = (input.artifacts && input.artifacts.length > 0
    ? input.artifacts
    : defaultArtifacts
  ).map((art) => {
    const normalizedRole = normalizeArtifactRole(art.role);
    return Object.freeze({
      path: art.path,
      sha256: normalizeSha256Hex(art.sha256, `${benchReport.run_id}:${art.path}`),
      ...(normalizedRole ? { role: normalizedRole } : {}),
      ...(typeof art.bytes === "number" ? { bytes: art.bytes } : {}),
    });
  });

  const vc = gateResult.variantComparison;
  const bundleArtifact = sanitizedArtifacts.find((a) => a.role === "bundle");
  const anchorSha256 = bundleArtifact?.sha256 ?? reportSha256;

  return Object.freeze({
    schema: "eval-receipt-v1",
    receipt_id,
    kind: "kernel-eval",
    status,
    passed,
    created_at,
    reason: gateResult.blockingReason,
    provenance: Object.freeze({
      git_sha: normalizeGitSha(prov.git_sha),
      git_dirty: prov.git_dirty,
      toolchain: prov.toolchain,
      evaluation_mode: input.evaluationMode ?? prov.mode,
      source_repo: "@r-irbe/ctx-capsule",
    }),
    artifacts: Object.freeze(sanitizedArtifacts),
    subject: Object.freeze({
      run_id: benchReport.run_id,
      arm: "variant_1",
      baseline_arm: "baseline",
      aa_control_arm: benchReport.execution_policy.aa_control_arm,
      verdict: gateResult.verdict,
      aggregate_pct_delta: vc.aggregate_pct_delta,
      aa_noise_floor_pct: gateResult.aaNoiseFloorPct,
      ci95_diff_pct: vc.ci95_diff_pct,
      mann_whitney_p: vc.mann_whitney_p,
      cliffs_delta: vc.cliffs_delta,
      prob_superiority_a12: vc.prob_superiority_a12,
      worst_slot_regression_pct: vc.worst_slot_regression_pct,
      paired_cold_prefill_receipts: Object.freeze([...coldPrefillCacheReceipts]),
      gate_checks: Object.freeze({
        live_mode_passed: prov.mode === "live",
        baseline_valid: gateResult.verdict !== "INVALID_BASELINE",
        parity_passed: gateResult.parityPassed,
        pmu_unmultiplexed: gateResult.pmuUnmultiplexed,
        aa_floor_passed: vc.exceeds_aa_floor,
        statistical_significance_passed:
          gateResult.verdict === "PASS_SIGNIFICANT_IMPROVEMENT" ||
          gateResult.verdict === "PASS_DETERMINISTIC_DOMINANCE",
        slot_regression_passed: gateResult.verdict !== "FAIL_SLOT_REGRESSION",
        cold_prefill_sla_passed: gateResult.coldPrefillSlaPassed,
        promoted: gateResult.promoted,
      }),
    }),
    gates: Object.freeze({
      state: passed ? "proceed" : "sealed",
      anchor_sha256: anchorSha256,
      verifier_hashes: Object.freeze({
        bench_report: anchorSha256,
      }),
    }),
  });
}

export function formatBenchRecordJsonlLine(record: BenchRecordV1): string {
  return `BENCH_RECORD=${JSON.stringify(record)}`;
}

function fmtTsvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "true" : "false";
  return String(v);
}

export function formatRawSamplesTsv(
  benchReport: BenchReportV1,
  rawRows?: readonly RawSampleTsvRow[],
): string {
  const header = RAW_SAMPLES_COLUMNS.join("\t");
  const rows: string[] = [header];

  if (rawRows && rawRows.length > 0) {
    for (const r of rawRows) {
      rows.push(
        [
          r.arm,
          r.slot_id,
          String(r.rep),
          r.mode,
          r.primary_metric,
          r.higher_is_better ? "true" : "false",
          fmtTsvCell(r.raw_val),
          fmtTsvCell(r.twin_val),
          fmtTsvCell(r.net_val),
          fmtTsvCell(r.min_real),
          fmtTsvCell(r.min_twin),
          fmtTsvCell(r.paired_min_net),
          fmtTsvCell(r.wall_ns),
          fmtTsvCell(r.instructions),
          fmtTsvCell(r.cycles),
          fmtTsvCell(r.branch_misses),
          fmtTsvCell(r.page_faults),
          fmtTsvCell(r.minor_faults),
          fmtTsvCell(r.major_faults),
          fmtTsvCell(r.ctx_involuntary),
          fmtTsvCell(r.cpu_id),
          fmtTsvCell(r.cpu_temp_c),
          fmtTsvCell(r.gpu_temp_c),
          r.binary_sha256,
        ].join("\t"),
      );
    }
    return `${rows.join("\n")}\n`;
  }

  for (const [armName, arm] of Object.entries(benchReport.arms)) {
    for (const slot of arm.slots) {
      for (let rep = 0; rep < slot.samples.raw_values.length; rep++) {
        const rawVal = slot.samples.raw_values[rep];
        const twinVal = rep < slot.samples.twin_values.length ? slot.samples.twin_values[rep] : null;
        const netVal = rep < slot.samples.net_values.length ? slot.samples.net_values[rep] : rawVal;
        rows.push(
          [
            armName,
            slot.slot_id,
            String(rep),
            benchReport.provenance.mode,
            slot.samples.primary_metric,
            slot.samples.higher_is_better ? "true" : "false",
            fmtTsvCell(rawVal),
            fmtTsvCell(twinVal),
            fmtTsvCell(netVal),
            fmtTsvCell(slot.stats.min_real),
            fmtTsvCell(slot.stats.min_twin),
            fmtTsvCell(slot.stats.paired_min_net),
            "", // wall_ns (per-rep when rawRows supplied)
            fmtTsvCell(slot.pmu.instructions_min),
            fmtTsvCell(slot.pmu.cycles_min),
            fmtTsvCell(slot.pmu.branch_misses_min),
            fmtTsvCell(slot.pmu.page_faults_min),
            fmtTsvCell(slot.disturbance.minor_faults_max),
            fmtTsvCell(slot.disturbance.major_faults_max),
            fmtTsvCell(slot.disturbance.involuntary_ctx_max),
            "", // cpu_id (per-rep when rawRows supplied)
            fmtTsvCell(slot.disturbance.cpu_temp_c ?? benchReport.preflight.cpu_temp_start_c),
            fmtTsvCell(slot.disturbance.gpu_temp_c ?? benchReport.preflight.gpu_temp_start_c),
            arm.build.binary_sha256,
          ].join("\t"),
        );
      }
    }
  }
  return `${rows.join("\n")}\n`;
}

export function formatBenchReportMarkdown(
  benchReport: BenchReportV1,
  coldPrefillReceipts: readonly ColdPrefillCacheReceipt[] = [],
): string {
  const aa = benchReport.comparisons_vs_baseline.baseline_aa;
  const v1 = benchReport.comparisons_vs_baseline.variant_1 as VariantComparison | undefined;
  const prov = benchReport.provenance;
  const pre = benchReport.preflight;

  const lines: string[] = [
    `# Benchmark Report: ${benchReport.run_id}`,
    "",
    "## 1. Provenance & Preflight Environment",
    `- **Schema**: \`${benchReport.schema}\``,
    `- **Mode**: \`${prov.mode}\``,
    `- **Git**: \`${prov.git_sha}\` (dirty=${prov.git_dirty})`,
    `- **Adapter / Toolchain**: \`${prov.adapter}\` / \`${prov.toolchain}\``,
    `- **Hardware / Kernel**: \`${prov.hardware_fingerprint}\` / \`${prov.kernel_release}\``,
    `- **Preflight**: governor=\`${pre.governor ?? "n/a"}\`, perf_event_paranoid=${pre.perf_event_paranoid ?? "null"}, warnings=${pre.warnings.length}`,
    "",
    "## 2. Aggregate & A/A Noise-Floor Verdict",
  ];

  if (!aa || !v1) {
    lines.push("_No comparisons against baseline recorded (non-live or advisory mode)._", "");
  } else {
    lines.push(
      "| Comparison | Delta (%) | 95% CI (%) | A/A Floor (%) | MWU p | Cliff's delta | A12 | Verdict |",
      "|---|---:|---:|---:|---:|---:|---:|---|",
      `| \`baseline_aa\` | — | — | ${aa.aa_noise_floor_pct.toFixed(2)} | — | — | — | \`${aa.verdict}\` |`,
      `| \`variant_1\` | ${v1.aggregate_pct_delta.toFixed(2)} | ${v1.ci95_diff_pct ? `[${v1.ci95_diff_pct[0]}, ${v1.ci95_diff_pct[1]}]` : "null"} | ${aa.aa_noise_floor_pct.toFixed(2)} | ${v1.mann_whitney_p ?? "null"} | ${v1.cliffs_delta} | ${v1.prob_superiority_a12} | \`${v1.verdict}\` |`,
      "",
    );
  }

  lines.push("## 3. Per-Slot Breakdown");
  if (!v1) {
    lines.push("_No per-slot comparisons recorded._", "");
  } else {
    lines.push(
      `- **worst_slot_regression_pct**: ${v1.worst_slot_regression_pct.toFixed(2)}% (limit: ${benchReport.execution_policy.per_slot_regression_limit_pct}%)`,
      "",
      "| Slot | Delta (%) | 95% CI (%) | MWU p | Exceeds A/A Floor | Verdict |",
      "|---|---:|---:|---:|---|---|",
      ...v1.per_slot.map(
        (s) =>
          `| \`${s.slot_id}\` | ${s.pct_delta.toFixed(2)} | ${s.ci95_diff_pct ? `[${s.ci95_diff_pct[0]}, ${s.ci95_diff_pct[1]}]` : "null"} | ${s.mann_whitney_p ?? "null"} | ${s.exceeds_aa_floor} | \`${s.verdict}\` |`,
      ),
      "",
    );
  }

  lines.push(
    "## 4. PMU, Systems Disturbance & Cold-Prefill Cache Receipts",
    ...Object.entries(benchReport.arms).flatMap(([armName, arm]) =>
      arm.slots.map(
        (slot) =>
          `- \`${armName}/${slot.slot_id}\`: perf_available=${slot.pmu.perf_available}, multiplexed=${slot.pmu.multiplexed}, minor_faults_max=${slot.disturbance.minor_faults_max}, major_faults_max=${slot.disturbance.major_faults_max}, involuntary_ctx_max=${slot.disturbance.involuntary_ctx_max}`,
      ),
    ),
    ...coldPrefillReceipts.map(
      (r) =>
        `- Cold/Warm \`${r.arm}/${r.slot_id}#${r.rep}\`: cold=${r.cold_prefill_ms}ms, warm=${r.warm_prefill_ms}ms, cold-warm=${r.cold_minus_warm_prefill_ms}ms, cache_read_gain=${r.cache_read_gain_tokens}, hit_ratio=${r.cache_hit_ratio}, within_sla=${r.within_cold_prefill_sla} (max=${r.max_cold_prefill_seconds}s)`,
    ),
    "",
  );
  return lines.join("\n");
}
