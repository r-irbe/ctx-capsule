/**
 * M5.2b A/A Benchmarking, Paired-Subtraction Cache Receipts, Two-Stage FOOP Gate,
 * `G-06` PMU Policy, and `bench-report-v1` / `eval-receipt-v1` / `BENCH_RECORD=` Suite.
 */

import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import {
  type BenchArmReport,
  type BenchExecutionPolicy,
  type BenchProvenance,
  BenchLabAdapter,
  Branded,
  buildBenchReportV1,
  buildEvalReceiptV1,
  buildRotatedArmSchedule,
  ClangLldPtoOptimizationAdapter,
  cleanChildEnv,
  computeColdPrefillCacheReceipt,
  computeKaliberaJonesCi95,
  computeMannWhitneyU,
  computePairedTwinNetValues,
  computeSlotStats,
  createInitialControlState,
  CTX_CAPSULE_MCP_TOOLS,
  CtxCapsuleMcpServer,
  DomainErrors,
  evaluateAaPromotionGate,
  formatBenchRecordJsonlLine,
  formatRawSamplesTsv,
  nearestRankQuantile,
  normalizeLlamaUsageFields,
  parseCompletionUsageAndTimings,
  RAW_SAMPLES_COLUMNS,
  runCapsuleCli,
  SETTINGS_SCHEMA,
  transition,
} from "../src/index.ts";

const execFileAsync = promisify(execFile);

function makeArm(
  binarySha: string,
  slots: readonly {
    readonly slot_id: string;
    readonly higher_is_better: boolean;
    readonly raw_values: readonly number[];
    readonly twin_values?: readonly number[];
  }[],
): BenchArmReport {
  return {
    build: {
      source_sha256: "a".repeat(64),
      binary_sha256: binarySha,
      flags: "-O3 -march=znver3",
    },
    parity: { passed: true, oracle: "test_oracle", alloc_bytes: 0 },
    slots: slots.map((s) => {
      const twin = s.twin_values ?? [];
      const stats = computeSlotStats(s.raw_values, twin);
      const net =
        twin.length === s.raw_values.length && twin.length > 0
          ? s.raw_values.map((r, i) => Number((r - twin[i]).toFixed(4)))
          : s.raw_values;
      return {
        slot_id: s.slot_id,
        params: { n_prompt: 512 },
        samples: {
          primary_metric: s.higher_is_better ? "tok_per_s" : "latency_ns",
          higher_is_better: s.higher_is_better,
          raw_values: s.raw_values,
          twin_values: twin,
          net_values: net,
        },
        stats,
        pmu: {
          perf_available: false,
          multiplexed: false,
          instructions_min: null,
          cycles_min: null,
          ipc: null,
          branch_misses_min: null,
          llc_misses_min: null,
          dtlb_misses_min: null,
          page_faults_min: null,
        },
        disturbance: {
          minor_faults_max: 0,
          major_faults_max: 0,
          involuntary_ctx_max: 0,
          migrated_any: false,
          vm_hwm_kb: null,
          numa_local_hit_pct: null,
        },
      };
    }),
  };
}

const LIVE_PROVENANCE: BenchProvenance = {
  timestamp_utc: "2026-11-26T14:00:00Z",
  mode: "live",
  git_sha: "4157c8f",
  git_dirty: false,
  adapter: "ctx-capsule-bench-lab",
  toolchain: "clang21_lld_znver3",
  hardware_fingerprint: "x86_64|EPYC-7453|56c",
  kernel_release: "6.8.0",
};

const REGIME_B_POLICY: BenchExecutionPolicy = {
  reps: 5,
  regime: "stochastic_wall_r5",
  schedule: "interleaved-latin-rotated",
  paired_differential: false,
  aa_control_arm: "baseline_aa",
  cache_state: "warm",
  open_loop_interval_ns: null,
  per_slot_regression_limit_pct: -1.0,
};

describe("Pure A/A Benchmark Statistics, Latin-Square Schedule & Paired Receipts", () => {
  it("builds rotated Latin-square arm schedules (shift = (rep + slotIdx) % K)", () => {
    const sched = buildRotatedArmSchedule(["baseline", "baseline_aa", "variant_1"], 6, [
      "pp512",
      "tg128",
    ]);
    assert.equal(sched.length, 12);
    assert.deepEqual(sched[0].orderedArms, ["baseline", "baseline_aa", "variant_1"]);
    assert.deepEqual(sched[1].orderedArms, ["baseline_aa", "variant_1", "baseline"]);
    assert.deepEqual(sched[2].orderedArms, ["baseline_aa", "variant_1", "baseline"]);
    assert.deepEqual(sched[3].orderedArms, ["variant_1", "baseline", "baseline_aa"]);

    const firstPosCounts = new Map<string, number>();
    for (const entry of sched) {
      const first = entry.orderedArms[0];
      firstPosCounts.set(first, (firstPosCounts.get(first) ?? 0) + 1);
    }
    assert.equal(firstPosCounts.get("baseline"), 4);
    assert.equal(firstPosCounts.get("baseline_aa"), 4);
    assert.equal(firstPosCounts.get("variant_1"), 4);
  });

  it("computes nearest-rank quantiles, exact MWU (N<8) vs tie-corrected normal (N>=8), and polarity-normalized Cliff's delta / A12", () => {
    assert.equal(nearestRankQuantile([10, 20, 30, 40, 50], 0.25), 20);
    assert.equal(nearestRankQuantile([10, 20, 30, 40, 50], 0.5), 30);
    assert.equal(nearestRankQuantile([10, 20, 30, 40, 50], 0.75), 40);

    // N=5 strictly separated -> exact two-sided MWU p = 2 / C(10,5) = 0.0079
    const mwHigher = computeMannWhitneyU(
      [100, 101, 102, 103, 104],
      [120, 121, 122, 123, 124],
      true,
    );
    assert.equal(mwHigher.method, "exact_two_sided");
    assert.equal(mwHigher.p_value, 0.0079);
    assert.equal(mwHigher.cliffs_delta, 1);
    assert.equal(mwHigher.prob_superiority_a12, 1);

    // Lower is better: variant has smaller latency -> cliffs_delta > 0 and A12 > 0.5
    const mwLower = computeMannWhitneyU(
      [200, 202, 204, 206, 208],
      [150, 152, 154, 156, 158],
      false,
    );
    assert.equal(mwLower.method, "exact_two_sided");
    assert.equal(mwLower.p_value, 0.0079);
    assert.equal(mwLower.cliffs_delta, 1);
    assert.equal(mwLower.prob_superiority_a12, 1);

    // N=8 with ties -> normal_tie_corrected
    const mwNormal = computeMannWhitneyU(
      [10, 10, 11, 12, 12, 13, 14, 15],
      [20, 20, 21, 22, 23, 24, 25, 26],
      true,
    );
    assert.equal(mwNormal.method, "normal_tie_corrected");
    assert.equal(mwNormal.p_value < 0.005, true);
    assert.equal(mwNormal.cliffs_delta, 1);

    // Deterministic Kalibera-Jones CI
    const ci1 = computeKaliberaJonesCi95(
      [[100, 101, 102, 103, 104]],
      [[120, 121, 122, 123, 124]],
    );
    const ci2 = computeKaliberaJonesCi95(
      [[100, 101, 102, 103, 104]],
      [[120, 121, 122, 123, 124]],
    );
    assert.deepEqual(ci1, ci2);
    assert.notEqual(ci1, null);
    assert.equal(ci1![0] > 0, true);
  });

  it("normalizes cacheReadTokens across providers & computes ColdPrefillCacheReceipt SLA checks", () => {
    const u1 = normalizeLlamaUsageFields({ usage: { prompt_tokens: 1000, cacheReadTokens: 850 } });
    assert.equal(u1.cache_read_tokens, 850);
    assert.equal(u1.prompt_eval_tokens, 150);

    const u2 = normalizeLlamaUsageFields({
      usage: { input_tokens: 200, cache_read_input_tokens: 1800 },
    });
    assert.equal(u2.cache_read_tokens, 1800);
    assert.equal(u2.total_prompt_tokens, 2000);

    const u3 = normalizeLlamaUsageFields({
      usage: { prompt_tokens: 1024, prompt_cache_hit_tokens: 768 },
    });
    assert.equal(u3.cache_read_tokens, 768);

    const u4 = normalizeLlamaUsageFields({
      usage: { prompt_tokens: 2048, prompt_tokens_details: { cached_tokens: 1536 } },
    });
    assert.equal(u4.cache_read_tokens, 1536);

    const u5 = parseCompletionUsageAndTimings({
      timings: { cache_n: 4096, prompt_n: 128, prompt_ms: 420.5, prompt_per_second: 304.4 },
    });
    assert.equal(u5.cache_read_tokens, 4096);
    assert.equal(u5.prompt_eval_tokens, 128);
    assert.equal(u5.total_prompt_tokens, 4224);
    assert.equal(u5.prefill_ms, 420.5);

    const receiptPass = computeColdPrefillCacheReceipt(
      {
        arm: "variant_1",
        slot_id: "pp512",
        rep: 0,
        total_prompt_tokens: 4096,
        prompt_eval_tokens: 4096,
        cache_read_tokens: 0,
        prefill_ms: 3500,
        prefill_tok_per_s: 1170,
      },
      {
        arm: "variant_1",
        slot_id: "pp512",
        rep: 0,
        total_prompt_tokens: 4096,
        prompt_eval_tokens: 128,
        cache_read_tokens: 3968,
        prefill_ms: 110,
        prefill_tok_per_s: 1163,
      },
      10.0,
    );
    assert.equal(receiptPass.cold_minus_warm_prefill_ms, 3390);
    assert.equal(receiptPass.cold_minus_warm_prompt_eval_tokens, 3968);
    assert.equal(receiptPass.cache_read_gain_tokens, 3968);
    assert.equal(receiptPass.cache_hit_ratio > 0.96, true);
    assert.equal(receiptPass.within_cold_prefill_sla, true);

    const receiptFail = computeColdPrefillCacheReceipt(
      {
        arm: "variant_1",
        slot_id: "pp512",
        rep: 0,
        total_prompt_tokens: 4096,
        prompt_eval_tokens: 4096,
        cache_read_tokens: 0,
        prefill_ms: 12500,
        prefill_tok_per_s: 327,
      },
      {
        arm: "variant_1",
        slot_id: "pp512",
        rep: 0,
        total_prompt_tokens: 4096,
        prompt_eval_tokens: 128,
        cache_read_tokens: 3968,
        prefill_ms: 150,
        prefill_tok_per_s: 853,
      },
      10.0,
    );
    assert.equal(receiptFail.within_cold_prefill_sla, false);
  });

  it("enforces A/A floor, slot regression, INVALID_BASELINE, REJECTED_NON_LIVE_MODE, and paired twin subtraction", () => {
    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);

    // 1. Inside A/A noise floor -> INCONCLUSIVE_WITHIN_AA_FLOOR
    const baseArm = makeArm(baseSha, [{ slot_id: "pp512", higher_is_better: true, raw_values: [100, 102, 98, 101, 99] }]);
    const aaArm = makeArm(baseSha, [{ slot_id: "pp512", higher_is_better: true, raw_values: [103, 97, 101, 99, 104] }]);
    const noisyVar = makeArm(varSha, [{ slot_id: "pp512", higher_is_better: true, raw_values: [101, 103, 99, 102, 100] }]);

    const inconclusive = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: noisyVar,
    });
    assert.equal(inconclusive.verdict, "INCONCLUSIVE_WITHIN_AA_FLOOR");
    assert.equal(inconclusive.promoted, false);
    assert.equal(inconclusive.promotionBlocked, true);

    // 2. Per-slot regression despite aggregate gain -> FAIL_SLOT_REGRESSION
    const multiBase = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [1000, 1002, 1001, 1003, 1002] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [100, 100.2, 100.1, 100.3, 100.2] },
    ]);
    const multiAa = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [1001, 1001, 1002, 1002, 1001] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [100.1, 100.1, 100.2, 100.2, 100.1] },
    ]);
    const regressVar = makeArm(varSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [1200, 1202, 1201, 1203, 1202] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [95, 95.1, 95.2, 95.0, 95.1] },
    ]);
    const slotFail = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: multiBase,
      baselineAa: multiAa,
      variant: regressVar,
    });
    assert.equal(slotFail.verdict, "FAIL_SLOT_REGRESSION");
    assert.equal(slotFail.promoted, false);
    assert.equal(slotFail.variantComparison.worst_slot_regression_pct < -1.0, true);

    // 3. baseline_aa artifact mismatch -> INVALID_BASELINE
    const mismatchAa = makeArm("d".repeat(64), [
      { slot_id: "pp512", higher_is_better: true, raw_values: [100, 101, 102, 103, 104] },
    ]);
    const mismatchRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: mismatchAa,
      variant: noisyVar,
    });
    assert.equal(mismatchRes.verdict, "INVALID_BASELINE");
    assert.equal(mismatchRes.promoted, false);

    // 4. Zero/negative baseline -> INVALID_BASELINE
    const zeroBase = makeArm(baseSha, [{ slot_id: "pp512", higher_is_better: true, raw_values: [0, 0, 0, 0, 0] }]);
    const zeroRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: zeroBase,
      baselineAa: aaArm,
      variant: noisyVar,
    });
    assert.equal(zeroRes.verdict, "INVALID_BASELINE");

    // 5. Advisory / dry_run -> REJECTED_NON_LIVE_MODE (never "dry_run" in provenance.mode)
    const advisoryRes = evaluateAaPromotionGate({
      provenance: { ...LIVE_PROVENANCE, mode: "advisory" },
      executionPolicy: REGIME_B_POLICY,
      baseline: multiBase,
      baselineAa: multiAa,
      variant: makeArm(varSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [1150, 1152, 1151, 1153, 1152] },
        { slot_id: "tg128", higher_is_better: true, raw_values: [115, 115.2, 115.1, 115.3, 115.2] },
      ]),
      modeReason: "dry_run",
    });
    assert.equal(advisoryRes.verdict, "REJECTED_NON_LIVE_MODE");
    assert.equal(advisoryRes.promoted, false);
    assert.equal("mode_reason" in LIVE_PROVENANCE, false);

    // 6. Paired differential twin subtraction (`min_real - min_twin` gate + `paired_min_net` diagnostic)
    const paired = computePairedTwinNetValues([120, 125, 130, 122, 121], [20, 30, 21, 20, 20]);
    assert.equal(paired.min_real, 120);
    assert.equal(paired.min_twin, 20);
    assert.equal(paired.gate_net_min, 100);
    assert.equal(paired.paired_min_net, 95);
  });

  it("blocks promotion on parity.passed === false, multiplexed PMU, and supports Regime A PASS_DETERMINISTIC_DOMINANCE", () => {
    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);
    const baseArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2500, 2505, 2502, 2504, 2501] },
    ]);
    const aaArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2501, 2504, 2503, 2502, 2500] },
    ]);
    const fastVarArm = makeArm(varSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2900, 2905, 2902, 2904, 2901] },
    ]);

    // 1. Failed parity blocks promotion with FAIL_PARITY
    const parityFailRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: {
        ...fastVarArm,
        parity: { passed: false, oracle: "tvd_mismatch", alloc_bytes: 0 },
      },
    });
    assert.equal(parityFailRes.promoted, false);
    assert.equal(parityFailRes.promotionBlocked, true);
    assert.equal(parityFailRes.verdict, "FAIL_PARITY");
    assert.equal(parityFailRes.variantComparison.per_slot[0].verdict, "FAIL_PARITY");

    // 2. Multiplexed PMU (via flag OR time_running_ns < time_enabled_ns) blocks promotion with FAIL_MULTIPLEXED_PMU
    const muxVarArm: BenchArmReport = {
      ...fastVarArm,
      slots: [
        {
          ...fastVarArm.slots[0],
          pmu: {
            perf_available: true,
            multiplexed: false,
            instructions_min: 100000,
            cycles_min: 40000,
            ipc: 2.5,
            branch_misses_min: 10,
            llc_misses_min: 2,
            dtlb_misses_min: 1,
            page_faults_min: 0,
            time_enabled_ns: 20000,
            time_running_ns: 14000,
          },
        },
      ],
    };
    const muxFailRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: muxVarArm,
    });
    assert.equal(muxFailRes.promoted, false);
    assert.equal(muxFailRes.promotionBlocked, true);
    assert.equal(muxFailRes.verdict, "FAIL_MULTIPLEXED_PMU");
    assert.equal(muxFailRes.variantComparison.per_slot[0].verdict, "FAIL_MULTIPLEXED_PMU");

    // 3. Regime A (deterministic_pmu_r3, reps=3, paired_differential=true) -> PASS_DETERMINISTIC_DOMINANCE
    const regimeAPolicy: BenchExecutionPolicy = {
      reps: 3,
      regime: "deterministic_pmu_r3",
      schedule: "interleaved-latin-rotated",
      paired_differential: true,
      aa_control_arm: "baseline_aa",
      cache_state: "cold",
      open_loop_interval_ns: null,
      per_slot_regression_limit_pct: 0,
    };
    const regABase = makeArm(baseSha, [
      {
        slot_id: "n1024",
        higher_is_better: false,
        raw_values: [150000, 150002, 150001],
        twin_values: [50000, 50000, 50000],
      },
    ]);
    const regAAa = makeArm(baseSha, [
      {
        slot_id: "n1024",
        higher_is_better: false,
        raw_values: [150003, 150008, 150004],
        twin_values: [50000, 50000, 50000],
      },
    ]);
    const regAVar = makeArm(varSha, [
      {
        slot_id: "n1024",
        higher_is_better: false,
        raw_values: [110000, 110002, 110001],
        twin_values: [50000, 50000, 50000],
      },
    ]);
    const regARes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: regimeAPolicy,
      baseline: regABase,
      baselineAa: regAAa,
      variant: regAVar,
    });
    assert.equal(regARes.promoted, true);
    assert.equal(regARes.verdict, "PASS_DETERMINISTIC_DOMINANCE");
    assert.equal(regARes.variantComparison.mann_whitney_method, "exempt_regime_a");
    assert.equal(regARes.variantComparison.per_slot[0].verdict, "PASS_DETERMINISTIC_DOMINANCE");
  });

  it("emits schema-compliant bench-report-v1, eval-receipt-v1, and BENCH_RECORD= JSONL lines", () => {
    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);
    const baseArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2500, 2505, 2502, 2504, 2501] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [140, 140.4, 140.2, 140.5, 140.1] },
    ]);
    const aaArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2501, 2504, 2503, 2502, 2500] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [140.1, 140.3, 140.2, 140.4, 140.0] },
    ]);
    const varArm = makeArm(varSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2750, 2755, 2752, 2754, 2751] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [154, 154.4, 154.2, 154.5, 154.1] },
    ]);

    const gate = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: varArm,
    });
    assert.equal(gate.verdict, "PASS_SIGNIFICANT_IMPROVEMENT");
    assert.equal(gate.promoted, true);

    const report = buildBenchReportV1({
      run_id: "20261126T140000Z-test",
      provenance: LIVE_PROVENANCE,
      preflight: {
        cpu_pinned_to: [],
        governor: "performance",
        freq_pinned_khz: null,
        turbo_disabled: null,
        thp_mode: "never",
        smt_sibling_busy_pct: 0,
        cpu_temp_start_c: null,
        gpu_temp_start_c: null,
        perf_event_paranoid: 1,
        warnings: [],
      },
      execution_policy: REGIME_B_POLICY,
      baseline: baseArm,
      baseline_aa: aaArm,
      variant_1: varArm,
      gateResult: gate,
    });
    assert.equal(report.schema, "bench-report-v1");
    assert.equal(
      report.arms.baseline_aa.build.binary_sha256,
      report.arms.baseline.build.binary_sha256,
    );

    const evalReceipt = buildEvalReceiptV1({
      receipt_id: "eval-test-1",
      created_at: "2026-11-26T14:00:00Z",
      benchReport: report,
      gateResult: gate,
      coldPrefillCacheReceipts: [],
    });
    assert.equal(evalReceipt.schema, "eval-receipt-v1");
    assert.equal(evalReceipt.kind, "kernel-eval");
    assert.equal(evalReceipt.status, "passed");
    assert.equal(evalReceipt.passed, true);
    assert.equal(evalReceipt.gates.state, "proceed");
    assert.match(evalReceipt.gates.anchor_sha256, /^[0-9a-f]{64}$/);
    assert.equal(evalReceipt.subject.gate_checks.promoted, true);
    assert.equal(evalReceipt.artifacts.length >= 1, true);
    assert.equal(evalReceipt.artifacts[0].role, "bundle");
    assert.match(evalReceipt.artifacts[0].sha256, /^[0-9a-f]{64}$/);
    assert.equal("metrics" in evalReceipt, false);

    // Verify 24-column raw-samples.tsv matches bench-lab bundle.py
    const tsv = formatRawSamplesTsv(report);
    const tsvLines = tsv.trimEnd().split("\n");
    assert.equal(tsvLines.length, 31); // 1 header + 3 arms * 2 slots * 5 reps
    const headerCols = tsvLines[0].split("\t");
    assert.equal(headerCols.length, 24);
    assert.deepEqual(headerCols, [...RAW_SAMPLES_COLUMNS]);
    assert.equal(tsvLines[1].split("\t").length, 24);

    const line = formatBenchRecordJsonlLine({
      schema: "bench-record-v1",
      arm: "variant_1",
      slot_id: "pp512",
      rep: 0,
      mode: "twin_null",
      primary_metric: "prefill_ms",
      higher_is_better: false,
      raw_value: 45.2,
      pmu: {
        perf_available: false,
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
      },
      disturbance: {
        minor_faults: 0,
        major_faults: 0,
        voluntary_ctx: 0,
        involuntary_ctx: 0,
        migrated: false,
      },
    });
    assert.equal(line.startsWith("BENCH_RECORD="), true);
    const parsed = JSON.parse(line.slice("BENCH_RECORD=".length)) as {
      schema: string;
      mode: string;
    };
    assert.equal(parsed.schema, "bench-record-v1");
    assert.equal(parsed.mode, "twin_null");
  });
});

describe("Two-Stage FOOP Reducer Guard & SETTINGS_SCHEMA Honesty", () => {
  it("keeps SETTINGS_SCHEMA.length === 44 without stale hardcoded -34.8%/+9.4%/+7.8% claims", () => {
    assert.equal(SETTINGS_SCHEMA.length, 44);
    const serialized = JSON.stringify(SETTINGS_SCHEMA);
    assert.equal(serialized.includes("-34.8%"), false);
    assert.equal(serialized.includes("+9.4%"), false);
    assert.equal(serialized.includes("+7.8%"), false);
  });

  it("never pre-swaps instance or fabricates 1.094/1.078 multipliers in TriggerPtoTraceAndOptimize", () => {
    const initial = createInitialControlState();
    const initialMetrics = initial.metrics;
    const initialInst = initial.instances.find((i) => i.id === initial.activeInstanceId)!;

    const stageA = transition(initial, {
      _tag: "TriggerPtoTraceAndOptimize",
      mode: "irpgo_thinlto_split",
      executionMode: "live",
    });
    assert.equal(stageA.isOk(), true);
    if (!stageA.isOk()) return;

    const afterA = stageA.value.state;
    const afterInstA = afterA.instances.find((i) => i.id === afterA.activeInstanceId)!;
    assert.equal(afterInstA.engineFlavor, initialInst.engineFlavor);
    assert.equal(afterInstA.binaryPath, initialInst.binaryPath);
    assert.equal(afterA.settingsValues.engine_flavor, initial.settingsValues.engine_flavor);
    assert.equal(afterA.metrics.prefillSpeedTokPerSec, initialMetrics.prefillSpeedTokPerSec);
    assert.equal(afterA.metrics.decodeSpeedTokPerSec, initialMetrics.decodeSpeedTokPerSec);
    assert.equal(
      stageA.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
      false,
    );
    assert.equal(
      stageA.value.effects.some((e) => e._tag === "RunPtoOptimizationEffect"),
      true,
    );

    // Select llama-formal-8082 (engineFlavor: ik_llama_rust_ffi) and test Stage B gating
    const selectedRes = transition(afterA, {
      _tag: "SelectActiveInstance",
      instanceId: Branded.unsafeInstanceId("llama-formal-8082"),
    });
    assert.equal(selectedRes.isOk(), true);
    if (!selectedRes.isOk()) return;
    const rustFfiState = selectedRes.value.state;

    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);
    const baseArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2500, 2505, 2502, 2504, 2501] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [140, 140.4, 140.2, 140.5, 140.1] },
    ]);
    const aaArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2501, 2504, 2503, 2502, 2500] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [140.1, 140.3, 140.2, 140.4, 140.0] },
    ]);
    const varArm = makeArm(varSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [2750, 2755, 2752, 2754, 2751] },
      { slot_id: "tg128", higher_is_better: true, raw_values: [154, 154.4, 154.2, 154.5, 154.1] },
    ]);
    const passGate = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: varArm,
    });
    const passReport = buildBenchReportV1({
      run_id: "reducer-pass-test",
      provenance: LIVE_PROVENANCE,
      preflight: {
        cpu_pinned_to: [],
        governor: "performance",
        freq_pinned_khz: null,
        turbo_disabled: null,
        thp_mode: "never",
        smt_sibling_busy_pct: 0,
        cpu_temp_start_c: null,
        gpu_temp_start_c: null,
        perf_event_paranoid: 1,
        warnings: [],
      },
      execution_policy: REGIME_B_POLICY,
      baseline: baseArm,
      baseline_aa: aaArm,
      variant_1: varArm,
      gateResult: passGate,
    });

    // Blocked Stage B keeps ik_llama_rust_ffi unchanged
    const blockedB = transition(rustFfiState, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: {
        mode: "irpgo_thinlto_split",
        traceWorkload: "full_6stage_server_sweep",
        toolchain: "clang21_lld_znver3",
        targetLinkage: "static_plus_shared_libs",
        executionMode: "live",
        profrawCount: 2,
        profdataPath: Branded.unsafeFilePath(".pi/pto-profiles/merged.profdata"),
        optimizedBinaryPath: Branded.unsafeFilePath("build-pto/bin/llama-server"),
        sharedLibsPaths: [],
        branchMissReductionPct: null,
        l1iMissReductionPct: null,
        itlbMissReductionPct: null,
        prefillSpeedupPct: null,
        decodeSpeedupPct: null,
        cflagsProfile: "-O3",
        ldflagsProfile: "-fuse-ld=lld",
        promotionBlocked: true,
        promotionVerdict: "INCONCLUSIVE_WITHIN_AA_FLOOR",
        blockingReason: "within A/A floor",
        aaNoiseFloorPct: 1.5,
        benchReport: passReport,
        evalReceipt: null,
        coldPrefillCacheReceipts: [],
        benchRecordJsonlLines: [],
      },
    });
    assert.equal(blockedB.isOk(), true);
    if (blockedB.isOk()) {
      const inst = blockedB.value.state.instances.find((i) => i.id === "llama-formal-8082")!;
      assert.equal(inst.engineFlavor, "ik_llama_rust_ffi");
      assert.equal(
        blockedB.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        false,
      );
    }

    // Promoted Stage B swaps ik_llama_rust_ffi -> ik_llama_pto_lto with measured metrics
    const passEvalReceipt = buildEvalReceiptV1({
      receipt_id: "eval-reducer-pass-test",
      created_at: "2026-11-26T14:05:00Z",
      benchReport: passReport,
      gateResult: passGate,
      coldPrefillCacheReceipts: [],
    });
    const promotedB = transition(rustFfiState, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: {
        mode: "irpgo_thinlto_split",
        traceWorkload: "full_6stage_server_sweep",
        toolchain: "clang21_lld_znver3",
        targetLinkage: "static_plus_shared_libs",
        executionMode: "live",
        profrawCount: 2,
        profdataPath: Branded.unsafeFilePath(".pi/pto-profiles/merged.profdata"),
        optimizedBinaryPath: Branded.unsafeFilePath("build-pto/bin/llama-server"),
        sharedLibsPaths: [],
        branchMissReductionPct: null,
        l1iMissReductionPct: null,
        itlbMissReductionPct: null,
        prefillSpeedupPct: 10.0,
        decodeSpeedupPct: 10.0,
        cflagsProfile: "-O3",
        ldflagsProfile: "-fuse-ld=lld",
        promotionBlocked: false,
        promotionVerdict: "PASS_SIGNIFICANT_IMPROVEMENT",
        blockingReason: null,
        aaNoiseFloorPct: 0.14,
        benchReport: passReport,
        evalReceipt: passEvalReceipt,
        coldPrefillCacheReceipts: [],
        benchRecordJsonlLines: [],
      },
    });
    assert.equal(promotedB.isOk(), true);
    if (promotedB.isOk()) {
      const inst = promotedB.value.state.instances.find((i) => i.id === "llama-formal-8082")!;
      assert.equal(inst.engineFlavor, "ik_llama_pto_lto");
      assert.equal(promotedB.value.state.metrics.prefillSpeedTokPerSec, 2752);
      assert.equal(promotedB.value.state.metrics.decodeSpeedTokPerSec, 154.2);
      assert.equal(
        promotedB.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        true,
      );
    }
  });
});

describe("G-06 PMU Policy & End-to-End capsule_pto_tune Integration", () => {
  it("strips SAIR_API_KEY from child env and enforces G-06 --require-pmu vs auto-degrade", async () => {
    const cleaned = cleanChildEnv({
      PATH: "/usr/bin",
      SAIR_API_KEY: "secret-sair-key",
      OPENAI_API_KEY: "secret-openai",
      NORMAL_VAR: "ok",
    });
    assert.equal("SAIR_API_KEY" in cleaned, false);
    assert.equal("OPENAI_API_KEY" in cleaned, false);
    assert.equal(cleaned.NORMAL_VAR, "ok");

    const adapter = new BenchLabAdapter({
      artifactOutputDir: null,
      checkPmuFn: async () => ({
        perfAvailable: false,
        perfEventParanoid: 3,
        reason: "perf_event_paranoid=3 > 2",
      }),
      probeSlotFn: async ({ arm, slot }) => ({
        raw_value: arm === "variant_1" ? 1200 : 1000,
        cold_sample: {
          arm,
          slot_id: slot.slot_id,
          rep: 0,
          total_prompt_tokens: 512,
          prompt_eval_tokens: 512,
          cache_read_tokens: 0,
          prefill_ms: 400,
          prefill_tok_per_s: 1280,
        },
        warm_sample: {
          arm,
          slot_id: slot.slot_id,
          rep: 0,
          total_prompt_tokens: 512,
          prompt_eval_tokens: 16,
          cache_read_tokens: 496,
          prefill_ms: 20,
          prefill_tok_per_s: 800,
        },
      }),
    });

    // Hard-fail when requirePmu: true
    const hardFailRes = await adapter.runInterleavedAaBenchmark({
      executionMode: "live",
      toolchain: "clang21_lld_znver3",
      cflagsProfile: "-O3",
      baselineBinaryPath: "build/bin/llama-server",
      variantBinaryPath: "build-pto/bin/llama-server",
      requirePmu: true,
      reps: 5,
    });
    assert.equal(hardFailRes.isErr(), true);
    if (hardFailRes.isErr()) {
      assert.equal(hardFailRes.error._tag, "PtoOptimizationError");
    }

    // Auto-degrade cleanly when requirePmu: false
    const degradeRes = await adapter.runInterleavedAaBenchmark({
      executionMode: "live",
      toolchain: "clang21_lld_znver3",
      cflagsProfile: "-O3",
      baselineBinaryPath: "build/bin/llama-server",
      variantBinaryPath: "build-pto/bin/llama-server",
      requirePmu: false,
      reps: 5,
    });
    assert.equal(degradeRes.isOk(), true);
    if (degradeRes.isOk()) {
      assert.equal(degradeRes.value.benchReport.arms.baseline.slots[0].pmu.perf_available, false);
      assert.equal(degradeRes.value.benchReport.preflight.perf_event_paranoid, 3);
      assert.equal(degradeRes.value.benchReport.preflight.warnings.length >= 1, true);
    }
  });

  it("blocks noisy variant inside A/A floor, blocks cold-prefill SLA violation, and promotes clear live improvement via capsule_pto_tune", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-aa-int-"));
    try {
      // Case 1: Noisy variant inside A/A variance -> blocked
      const noisyRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: path.join(tmpRoot, "bench-noisy"),
        checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 1, reason: "dev" }),
        probeSlotFn: async ({ arm, slot, rep }) => {
          const basePp = [2500, 2560, 2480, 2540, 2510][rep];
          const aaPp = [2570, 2470, 2550, 2490, 2530][rep];
          const varPp = [2515, 2555, 2495, 2535, 2520][rep];
          const baseTg = [140, 143, 139, 142, 141][rep];
          const aaTg = [143.5, 138.5, 142.5, 139.5, 141.5][rep];
          const varTg = [140.5, 142.8, 139.8, 141.9, 141.2][rep];
          const isPp = slot.slot_id.includes("pp");
          const val =
            arm === "baseline"
              ? isPp
                ? basePp
                : baseTg
              : arm === "baseline_aa"
                ? isPp
                  ? aaPp
                  : aaTg
                : isPp
                  ? varPp
                  : varTg;
          return { raw_value: val };
        },
      });

      const serverNoisy = new CtxCapsuleMcpServer({
        workspaceRoot: tmpRoot,
        processMode: "dry_run",
        benchRunner: noisyRunner,
      });
      const beforeNoisyMetrics = serverNoisy.getState().metrics;
      const noisyRes = await serverNoisy.callTool("capsule_pto_tune", {
        mode: "irpgo_thinlto_split",
        executionMode: "live",
        reps: 5,
      });
      const noisyPayload = noisyRes.structured as {
        activeInstance: { engineFlavor: string; lastReplacedFromBinary: string | null };
        promotionDecision: { promoted: boolean; verdict: string };
      };
      assert.equal(noisyPayload.promotionDecision.promoted, false);
      assert.equal(noisyPayload.promotionDecision.verdict, "INCONCLUSIVE_WITHIN_AA_FLOOR");
      assert.equal(noisyPayload.activeInstance.lastReplacedFromBinary, null);
      assert.equal(
        serverNoisy.getState().metrics.prefillSpeedTokPerSec,
        beforeNoisyMetrics.prefillSpeedTokPerSec,
      );

      // Case 2: Clear throughput improvement BUT cold_prefill_ms > maxColdPrefillSeconds -> blocked
      const slaFailRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: path.join(tmpRoot, "bench-sla-fail"),
        checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 1, reason: "dev" }),
        probeSlotFn: async ({ arm, slot, rep }) => {
          const isPp = slot.slot_id.includes("pp");
          const val =
            arm === "variant_1"
              ? (isPp ? 2800 : 160) + rep
              : (isPp ? 2500 : 140) + (arm === "baseline_aa" ? 0.5 : 0) + rep;
          return {
            raw_value: val,
            cold_sample: {
              arm,
              slot_id: slot.slot_id,
              rep,
              total_prompt_tokens: 4096,
              prompt_eval_tokens: 4096,
              cache_read_tokens: 0,
              prefill_ms: 14000, // 14s > 10s SLA
              prefill_tok_per_s: 292,
            },
            warm_sample: {
              arm,
              slot_id: slot.slot_id,
              rep,
              total_prompt_tokens: 4096,
              prompt_eval_tokens: 64,
              cache_read_tokens: 4032,
              prefill_ms: 80,
              prefill_tok_per_s: 800,
            },
          };
        },
      });
      const serverSlaFail = new CtxCapsuleMcpServer({
        workspaceRoot: tmpRoot,
        processMode: "dry_run",
        benchRunner: slaFailRunner,
      });
      const beforeSlaMetrics = serverSlaFail.getState().metrics;
      const slaFailRes = await serverSlaFail.callTool("capsule_pto_tune", {
        mode: "irpgo_thinlto_split",
        executionMode: "live",
        reps: 5,
        maxColdPrefillSeconds: 10.0,
      });
      const slaFailPayload = slaFailRes.structured as {
        activeInstance: { engineFlavor: string; lastReplacedFromBinary: string | null };
        promotionDecision: { promoted: boolean; verdict: string; blockingReason: string };
      };
      assert.equal(slaFailPayload.promotionDecision.promoted, false);
      assert.match(slaFailPayload.promotionDecision.blockingReason, /Cold prefill SLA/i);
      assert.equal(slaFailPayload.activeInstance.lastReplacedFromBinary, null);
      assert.equal(
        serverSlaFail.getState().metrics.prefillSpeedTokPerSec,
        beforeSlaMetrics.prefillSpeedTokPerSec,
      );

      // Case 3: Clear live improvement + cold prefill within SLA -> promotes ik_llama_pto_lto & writes bundle
      const goodArtifactRoot = path.join(tmpRoot, "bench-good");
      const goodRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: goodArtifactRoot,
        checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 1, reason: "dev" }),
        probeSlotFn: async ({ arm, slot, rep }) => {
          const isPp = slot.slot_id.includes("pp");
          const base = isPp ? 2500 + rep : 140 + rep * 0.2;
          const aa = base + (rep % 2 === 0 ? 0.5 : -0.5);
          const variant = isPp ? 2800 + rep : 158 + rep * 0.2;
          return {
            raw_value: arm === "baseline" ? base : arm === "baseline_aa" ? aa : variant,
            cold_sample: {
              arm,
              slot_id: slot.slot_id,
              rep,
              total_prompt_tokens: 4096,
              prompt_eval_tokens: 4096,
              cache_read_tokens: 0,
              prefill_ms: 1800,
              prefill_tok_per_s: 2275,
            },
            warm_sample: {
              arm,
              slot_id: slot.slot_id,
              rep,
              total_prompt_tokens: 4096,
              prompt_eval_tokens: 64,
              cache_read_tokens: 4032,
              prefill_ms: 45,
              prefill_tok_per_s: 1422,
            },
          };
        },
      });
      const serverGood = new CtxCapsuleMcpServer({
        workspaceRoot: tmpRoot,
        processMode: "dry_run",
        benchRunner: goodRunner,
      });
      const goodRes = await serverGood.callTool("capsule_pto_tune", {
        mode: "irpgo_thinlto_split",
        executionMode: "live",
        reps: 5,
        maxColdPrefillSeconds: 10.0,
      });
      const goodPayload = goodRes.structured as {
        activeInstance: { engineFlavor: string; binaryPath: string };
        promotionDecision: { promoted: boolean; verdict: string };
        coldPrefillCacheReceipts: Array<{ within_cold_prefill_sla: boolean; cache_read_gain_tokens: number }>;
        benchReport: { schema: string; provenance: { mode: string } };
        evalReceipt: { schema: string; passed: boolean; status: string };
        benchRecords: string[];
      };

      assert.equal(goodPayload.promotionDecision.promoted, true);
      assert.equal(goodPayload.promotionDecision.verdict, "PASS_SIGNIFICANT_IMPROVEMENT");
      assert.equal(goodPayload.activeInstance.engineFlavor, "ik_llama_pto_lto");
      assert.equal(goodPayload.benchReport.schema, "bench-report-v1");
      assert.equal(goodPayload.benchReport.provenance.mode, "live");
      assert.equal(goodPayload.evalReceipt.schema, "eval-receipt-v1");
      assert.equal(goodPayload.evalReceipt.passed, true);
      assert.equal(goodPayload.evalReceipt.status, "passed");
      assert.equal(goodPayload.coldPrefillCacheReceipts.length, 30);
      assert.equal(goodPayload.benchRecords.length, 60);
      assert.equal(
        goodPayload.coldPrefillCacheReceipts.every((r) => r.within_cold_prefill_sla),
        true,
      );
      assert.equal(serverGood.getState().metrics.prefillSpeedTokPerSec, 2802);
      assert.equal(serverGood.getState().metrics.decodeSpeedTokPerSec, 158.4);

      // Verify immutable artifact bundle files exist on disk
      const runDirs = await fs.readdir(goodArtifactRoot);
      assert.equal(runDirs.length, 1);
      const runDir = path.join(goodArtifactRoot, runDirs[0]);
      for (const fname of [
        "bench-report.json",
        "eval-receipt.json",
        "raw-samples.tsv",
        "bench-records.jsonl",
        "report.md",
      ]) {
        const st = await fs.stat(path.join(runDir, fname));
        assert.equal(st.isFile(), true, `Missing artifact ${fname}`);
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("validates live-promoted and dry_run advisory/blocked artifacts against Draft-07 schemas, 24-col raw-samples.tsv, and bench-lab validators", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-schema-val-"));
    try {
      // 1. Live-promoted run (including paired_differential: false and PMU telemetry)
      const liveRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: path.join(tmpRoot, "live-bundle"),
        checkPmuFn: async () => ({ perfAvailable: true, perfEventParanoid: 1, reason: null }),
        probeSlotFn: async ({ arm, slot, rep }) => {
          const isPp = slot.slot_id.includes("pp");
          const base = isPp ? 2500 + rep : 140 + rep * 0.2;
          const aa = base + (rep % 2 === 0 ? 0.4 : -0.4);
          const variant = isPp ? 2820 + rep : 162 + rep * 0.2;
          return {
            raw_value: arm === "baseline" ? base : arm === "baseline_aa" ? aa : variant,
            wall_ns: 1250000 + rep * 1000,
            pmu: {
              perf_available: true,
              multiplexed: false,
              instructions: arm === "variant_1" ? 90000 : 120000,
              cycles: arm === "variant_1" ? 36000 : 50000,
              time_enabled_ns: 1000000,
              time_running_ns: 1000000,
              page_faults: 0,
              branch_misses: arm === "variant_1" ? 12 : 25,
              llc_load_misses: arm === "variant_1" ? 4 : 10,
              dtlb_load_misses: arm === "variant_1" ? 1 : 3,
              errno: 0,
            },
            cold_sample: {
              arm,
              slot_id: slot.slot_id,
              rep,
              total_prompt_tokens: 4096,
              prompt_eval_tokens: 4096,
              cache_read_tokens: 0,
              prefill_ms: 1500,
              prefill_tok_per_s: 2730,
            },
            warm_sample: {
              arm,
              slot_id: slot.slot_id,
              rep,
              total_prompt_tokens: 4096,
              prompt_eval_tokens: 64,
              cache_read_tokens: 4032,
              prefill_ms: 40,
              prefill_tok_per_s: 1600,
            },
          };
        },
      });

      const liveRes = await liveRunner.runInterleavedAaBenchmark({
        executionMode: "live",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3 -march=znver3",
        baselineBinaryPath: "build/bin/llama-server",
        variantBinaryPath: "build-pto/bin/llama-server",
        reps: 5,
        maxColdPrefillSeconds: 10.0,
      });
      assert.equal(liveRes.isOk(), true);
      if (!liveRes.isOk()) return;

      const liveOut = liveRes.value;
      assert.equal(liveOut.gateResult.promoted, true);
      assert.equal(liveOut.evalReceipt.passed, true);
      assert.equal(liveOut.evalReceipt.status, "passed");
      assert.equal(liveOut.evalReceipt.gates.state, "proceed");
      assert.ok(liveOut.artifactDir);

      // Verify 24-column raw-samples.tsv on disk
      const liveTsv = await fs.readFile(path.join(liveOut.artifactDir!, "raw-samples.tsv"), "utf8");
      const liveTsvLines = liveTsv.trimEnd().split("\n");
      assert.deepEqual(liveTsvLines[0].split("\t"), [...RAW_SAMPLES_COLUMNS]);
      assert.equal(liveTsvLines[0].split("\t").length, 24);
      assert.equal(liveTsvLines.length, 31);
      for (const row of liveTsvLines.slice(1)) {
        assert.equal(row.split("\t").length, 24);
      }

      // 2. Dry-run advisory/blocked run
      const dryRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 3, reason: "dev" }),
      });
      const dryRes = await dryRunner.runInterleavedAaBenchmark({
        executionMode: "dry_run",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3 -march=znver3",
        baselineBinaryPath: "build/bin/llama-server",
        variantBinaryPath: "build-pto/bin/llama-server",
        reps: 5,
      });
      assert.equal(dryRes.isOk(), true);
      if (!dryRes.isOk()) return;

      const dryOut = dryRes.value;
      assert.equal(dryOut.gateResult.promoted, false);
      assert.equal(dryOut.gateResult.verdict, "REJECTED_NON_LIVE_MODE");
      assert.equal(dryOut.benchReport.provenance.mode, "advisory");
      assert.deepEqual(dryOut.benchReport.comparisons_vs_baseline, {});
      assert.equal(dryOut.evalReceipt.passed, false);
      assert.equal(dryOut.evalReceipt.status, "rejected");
      assert.equal(dryOut.evalReceipt.gates.state, "sealed");

      const dryDir = path.join(tmpRoot, "dry-bundle");
      await fs.mkdir(dryDir, { recursive: true });
      const dryBenchPath = path.join(dryDir, "bench-report.json");
      const dryEvalPath = path.join(dryDir, "eval-receipt.json");
      await fs.writeFile(dryBenchPath, JSON.stringify(dryOut.benchReport, null, 2), "utf8");
      await fs.writeFile(dryEvalPath, JSON.stringify(dryOut.evalReceipt, null, 2), "utf8");

      // 3. Validate against M5.1a Draft-07 schemas + semantic validator + bench-lab Python validators
      const contractsDir = "/home/radu/code/worktrees/lifecycle-guard-contracts";
      const benchLabDir = "/home/radu/code/bench-lab";
      const hasContracts = await fs
        .stat(path.join(contractsDir, "schemas", "bench-report.v1.json"))
        .then(() => true)
        .catch(() => false);
      const hasBenchLab = await fs
        .stat(path.join(benchLabDir, "schemas", "bench-report-v1.schema.json"))
        .then(() => true)
        .catch(() => false);

      if (hasContracts && hasBenchLab) {
        const liveBenchPath = path.join(liveOut.artifactDir!, "bench-report.json");
        const liveEvalPath = path.join(liveOut.artifactDir!, "eval-receipt.json");
        const liveJsonlPath = path.join(liveOut.artifactDir!, "bench-records.jsonl");
        const liveTsvPath = path.join(liveOut.artifactDir!, "raw-samples.tsv");

        const pyScript = [
          "import json, sys",
          "from pathlib import Path",
          `sys.path.insert(0, ${JSON.stringify(benchLabDir)})`,
          `sys.path.insert(0, ${JSON.stringify(path.join(contractsDir, "test"))})`,
          "from jsonschema import Draft7Validator, FormatChecker",
          "from benchlab.schema import assert_valid_report, validate_bench_record",
          "from benchlab.bundle import RAW_SAMPLES_COLUMNS",
          "from test_schemas import EcmaDraft7Validator, FORMAT_CHECKER, validate_semantic",
          `br_v1 = json.loads(Path(${JSON.stringify(path.join(contractsDir, "schemas", "bench-report.v1.json"))}).read_text())`,
          `er_v1 = json.loads(Path(${JSON.stringify(path.join(contractsDir, "schemas", "eval-receipt.v1.json"))}).read_text())`,
          `bl_schema = json.loads(Path(${JSON.stringify(path.join(benchLabDir, "schemas", "bench-report-v1.schema.json"))}).read_text())`,
          "for label, br_p, er_p, req_live in [",
          `  ('live', ${JSON.stringify(liveBenchPath)}, ${JSON.stringify(liveEvalPath)}, True),`,
          `  ('dry_run', ${JSON.stringify(dryBenchPath)}, ${JSON.stringify(dryEvalPath)}, False),`,
          "]:",
          "  br = json.loads(Path(br_p).read_text())",
          "  er = json.loads(Path(er_p).read_text())",
          "  errs = list(EcmaDraft7Validator(br_v1, format_checker=FORMAT_CHECKER).iter_errors(br))",
          "  assert not errs, f'{label} bench-report.v1.json errors: {errs}'",
          "  errs_bl = list(Draft7Validator(bl_schema, format_checker=FormatChecker()).iter_errors(br))",
          "  assert not errs_bl, f'{label} bench-lab schema errors: {errs_bl}'",
          "  sem_errs = validate_semantic('bench-report.v1', br, require_live=req_live)",
          "  assert not sem_errs, f'{label} bench-report semantic errors: {sem_errs}'",
          "  assert_valid_report(br, require_live=req_live)",
          "  er_errs = list(EcmaDraft7Validator(er_v1, format_checker=FORMAT_CHECKER).iter_errors(er))",
          "  assert not er_errs, f'{label} eval-receipt.v1.json errors: {er_errs}'",
          "  er_sem = validate_semantic('eval-receipt.v1', er)",
          "  assert not er_sem, f'{label} eval-receipt semantic errors: {er_sem}'",
          `tsv_header = Path(${JSON.stringify(liveTsvPath)}).read_text().splitlines()[0].split('\\t')`,
          "assert tuple(tsv_header) == RAW_SAMPLES_COLUMNS, f'TSV mismatch: {tsv_header}'",
          `for line in Path(${JSON.stringify(liveJsonlPath)}).read_text().splitlines():`,
          "  if line.strip():",
          "    rec_errs = validate_bench_record(line)",
          "    assert not rec_errs, f'BENCH_RECORD error: {rec_errs}'",
          "print('ALL_VALIDATIONS_OK')",
        ].join("\n");

        const { stdout } = await execFileAsync("python3", ["-c", pyScript], {
          timeout: 15000,
        });
        assert.match(stdout, /ALL_VALIDATIONS_OK/);
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("Iteration 2 Regression Suite (Defects 1-6 & Polarity Alignment)", () => {
  it("Defect 1: prevents A/A floor round2/round4 rounding leak, enforces Regime A per-slot spread, and aligns mixed-polarity aggregates", () => {
    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);

    // 1a. Exact Challenger rounding leak repro:
    // baseline=[100,...], baselineAa=[105.006,...], variant=[105.0059,...]
    // round2(5.0059)=5.01 > 5.006, but unrounded 5.0059 <= 5.006 -> must NOT promote
    const leakRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: makeArm(baseSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [100, 100, 100, 100, 100] },
      ]),
      baselineAa: makeArm(baseSha, [
        {
          slot_id: "pp512",
          higher_is_better: true,
          raw_values: [105.006, 105.006, 105.006, 105.006, 105.006],
        },
      ]),
      variant: makeArm(varSha, [
        {
          slot_id: "pp512",
          higher_is_better: true,
          raw_values: [105.0059, 105.0059, 105.0059, 105.0059, 105.0059],
        },
      ]),
    });
    assert.equal(leakRes.variantComparison.exceeds_aa_floor, false);
    assert.equal(leakRes.variantComparison.per_slot[0].exceeds_aa_floor, false);
    assert.equal(leakRes.verdict, "INCONCLUSIVE_WITHIN_AA_FLOOR");
    assert.equal(leakRes.promoted, false);

    // 1b. Regime A (deterministic_pmu_r3): per-slot intra-arm spread > slotFloor blocks aggregate PASS_DETERMINISTIC_DOMINANCE
    const regimeAPolicy: BenchExecutionPolicy = {
      ...REGIME_B_POLICY,
      reps: 3,
      regime: "deterministic_pmu_r3",
      paired_differential: false,
    };
    // baseline has [90, 100, 110] -> median 100, spread = 20%; baselineAa has [101, 101, 101] -> diffs = [11, 1, -9] -> IQR = 10 -> floor = 15% < 20%
    const spreadFailRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: regimeAPolicy,
      baseline: makeArm(baseSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [90, 100, 110] },
      ]),
      baselineAa: makeArm(baseSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [101, 101, 101] },
      ]),
      variant: makeArm(varSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [130, 131, 132] },
      ]),
    });
    assert.equal(spreadFailRes.variantComparison.per_slot[0].verdict, "INCONCLUSIVE_WITHIN_AA_FLOOR");
    assert.equal(spreadFailRes.verdict, "INCONCLUSIVE_WITHIN_AA_FLOOR");
    assert.equal(spreadFailRes.promoted, false);

    // 1c. Uniform higher_is_better: false AND mixed-polarity slots align aggregate direction
    const lowerBetterRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: makeArm(baseSha, [
        { slot_id: "lat", higher_is_better: false, raw_values: [100, 100, 100, 100, 100] },
      ]),
      baselineAa: makeArm(baseSha, [
        { slot_id: "lat", higher_is_better: false, raw_values: [100.1, 100.1, 100.1, 100.1, 100.1] },
      ]),
      variant: makeArm(varSha, [
        { slot_id: "lat", higher_is_better: false, raw_values: [70, 70, 70, 70, 70] },
      ]),
    });
    assert.equal(lowerBetterRes.verdict, "PASS_SIGNIFICANT_IMPROVEMENT");
    assert.equal(lowerBetterRes.promoted, true);
    assert.equal(lowerBetterRes.variantComparison.aggregate_pct_delta, -30);

    // Mixed polarity: slot 0 higher_is_better=true (100->120, +20%), slot 1 higher_is_better=false (100->80, -20%)
    const mixedRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: makeArm(baseSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [100, 101, 99, 100, 102] },
        { slot_id: "lat_ms", higher_is_better: false, raw_values: [100, 101, 99, 100, 102] },
      ]),
      baselineAa: makeArm(baseSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [100.1, 100.9, 99.1, 100.1, 101.9] },
        { slot_id: "lat_ms", higher_is_better: false, raw_values: [100.1, 100.9, 99.1, 100.1, 101.9] },
      ]),
      variant: makeArm(varSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [120, 121, 119, 120, 122] },
        { slot_id: "lat_ms", higher_is_better: false, raw_values: [80, 81, 79, 80, 82] },
      ]),
    });
    assert.equal(mixedRes.variantComparison.aggregate_pct_delta > 20, true);
    assert.equal(mixedRes.variantComparison.ci95_diff_pct![0] > 0, true);
    assert.equal(mixedRes.verdict, "PASS_SIGNIFICANT_IMPROVEMENT");
    assert.equal(mixedRes.promoted, true);

    // 1d. Regime B per-slot verdict check: if slot 0 passes but slot 1 is INCONCLUSIVE_WITHIN_AA_FLOOR, aggregate must NOT promote
    const partialSlotRes = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: makeArm(baseSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [100, 100.2, 100.1, 100.3, 100.2] },
        { slot_id: "tg128", higher_is_better: true, raw_values: [100, 100.2, 100.1, 100.3, 100.2] },
      ]),
      baselineAa: makeArm(baseSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [100.1, 100.3, 100.2, 100.2, 100.1] },
        { slot_id: "tg128", higher_is_better: true, raw_values: [101.5, 101.6, 101.4, 101.7, 101.5] },
      ]),
      variant: makeArm(varSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [130, 130.2, 130.1, 130.3, 130.2] },
        { slot_id: "tg128", higher_is_better: true, raw_values: [100.5, 100.7, 100.6, 100.8, 100.7] },
      ]),
    });
    assert.equal(partialSlotRes.variantComparison.per_slot[0].verdict, "PASS_SIGNIFICANT_IMPROVEMENT");
    assert.equal(partialSlotRes.variantComparison.per_slot[1].verdict, "INCONCLUSIVE_WITHIN_AA_FLOOR");
    assert.equal(partialSlotRes.verdict, "INCONCLUSIVE_WITHIN_AA_FLOOR");
    assert.equal(partialSlotRes.promoted, false);
  });

  it("Defect 2: rejects reps < 5 under stochastic_wall_r5 across Adapter, PTO, MCP, and CLI while allowing deterministic_pmu_r3 reps=3", async () => {
    assert.equal(CTX_CAPSULE_MCP_TOOLS.length, 5);
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-regime-"));
    try {
      const runner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: true, perfEventParanoid: 1, reason: null }),
        probeSlotFn: async ({ arm, slot, rep }) => {
          const isPp = slot.slot_id.includes("pp");
          const base = isPp ? 2500 + (rep % 2) * 0.2 : 140 + (rep % 2) * 0.02;
          const aa = base + (rep === 1 ? 1.0 : -0.5);
          const variant = isPp ? 2900 + rep : 170 + rep * 0.1;
          return {
            raw_value: arm === "baseline" ? base : arm === "baseline_aa" ? aa : variant,
            pmu: {
              perf_available: true,
              multiplexed: false,
              instructions: 100000,
              cycles: 40000,
              time_enabled_ns: 1000000,
              time_running_ns: 1000000,
              page_faults: 0,
              branch_misses: 10,
              llc_load_misses: 5,
              dtlb_load_misses: 1,
              errno: 0,
            },
          };
        },
      });

      // 2a. BenchLabAdapter fails closed on default stochastic_wall_r5 with reps=3
      const benchErr = await runner.runInterleavedAaBenchmark({
        executionMode: "live",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3",
        baselineBinaryPath: "build/bin/llama-server",
        variantBinaryPath: "build-pto/bin/llama-server",
        reps: 3,
      });
      assert.equal(benchErr.isErr(), true);
      if (benchErr.isErr()) {
        assert.match(DomainErrors.format(benchErr.error), /stochastic_wall_r5 requires reps >= 5/);
      }

      // 2b. ClangLldPtoOptimizationAdapter fails closed on default stochastic_wall_r5 with reps=3
      const ptoAdapter = new ClangLldPtoOptimizationAdapter({
        mode: "live",
        workspaceRoot: tmpRoot,
        benchRunner: runner,
      });
      const ptoErr = await ptoAdapter.runPtoTraceAndOptimize({
        mode: "irpgo_thinlto_split",
        traceWorkload: "full_6stage_server_sweep",
        toolchain: "clang21_lld_znver3",
        targetLinkage: "static_plus_shared_libs",
        modelId: Branded.unsafeModelId("deepseek_v41_flash"),
        instanceId: Branded.unsafeInstanceId("llama-main-8080"),
        profileDir: Branded.unsafeFilePath(".pi/pto-profiles"),
        profdataPath: Branded.unsafeFilePath(".pi/pto-profiles/merged.profdata"),
        optimizedBinaryPath: Branded.unsafeFilePath("build-pto/bin/llama-server"),
        sharedLibsPaths: [],
        executionMode: "live",
        reps: 3,
      });
      assert.equal(ptoErr.isErr(), true);

      // 2c. MCP capsule_pto_tune returns isError: true on reps=3 without regime, and succeeds with regime="deterministic_pmu_r3"
      const mcp = new CtxCapsuleMcpServer({
        workspaceRoot: tmpRoot,
        processMode: "dry_run",
        benchRunner: runner,
      });
      const mcpInvalid = await mcp.callTool("capsule_pto_tune", {
        executionMode: "live",
        reps: 3,
      });
      assert.equal(mcpInvalid.isError, true);
      assert.match(mcpInvalid.content[0].text, /stochastic_wall_r5 requires reps >= 5/);

      const mcpRegimeA = await mcp.callTool("capsule_pto_tune", {
        executionMode: "live",
        regime: "deterministic_pmu_r3",
        reps: 3,
      });
      assert.notEqual(mcpRegimeA.isError, true);
      const regAPayload = mcpRegimeA.structured as {
        promotionDecision: { promoted: boolean; verdict: string };
        benchReport: { execution_policy: { regime: string; reps: number } };
      };
      assert.equal(regAPayload.benchReport.execution_policy.regime, "deterministic_pmu_r3");
      assert.equal(regAPayload.benchReport.execution_policy.reps, 3);
      assert.equal(regAPayload.promotionDecision.verdict, "PASS_DETERMINISTIC_DOMINANCE");
      assert.equal(regAPayload.promotionDecision.promoted, true);

      // 2d. CLI --regime validation
      const cliFailCode = await runCapsuleCli({
        argv: ["pto", "--live", "--reps", "3"],
        workspaceRoot: tmpRoot,
        benchRunner: runner,
        stdout: () => {},
      });
      assert.equal(cliFailCode, 1);

      const cliRegimeARunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: true, perfEventParanoid: 1, reason: null }),
        probeSlotFn: async ({ rep }) => ({
          raw_value: 2500 + (rep % 2) * 0.2,
          pmu: {
            perf_available: true,
            multiplexed: false,
            instructions: 100000,
            cycles: 40000,
            time_enabled_ns: 1000000,
            time_running_ns: 1000000,
            page_faults: 0,
            branch_misses: 10,
            llc_load_misses: 5,
            dtlb_load_misses: 1,
            errno: 0,
          },
        }),
      });
      const cliPassCode = await runCapsuleCli({
        argv: ["pto", "--live", "--regime", "deterministic_pmu_r3", "--reps", "3"],
        workspaceRoot: tmpRoot,
        benchRunner: cliRegimeARunner,
        stdout: () => {},
      });
      assert.equal(cliPassCode, 0);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("Defect 3: hardens ApplyPtoEvaluationResult against null benchReport, verdict mismatch, and missing/failed evalReceipt", () => {
    const initial = createInitialControlState();
    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);
    const baseArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [100, 101, 102, 103, 104] },
    ]);
    const aaArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [100.1, 101.1, 102.1, 103.1, 104.1] },
    ]);
    const varArm = makeArm(varSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [130, 131, 132, 133, 134] },
    ]);
    const passGate = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: varArm,
    });
    const passReport = buildBenchReportV1({
      run_id: "hardening-pass",
      provenance: LIVE_PROVENANCE,
      preflight: {
        cpu_pinned_to: [],
        governor: "performance",
        freq_pinned_khz: null,
        turbo_disabled: null,
        thp_mode: "never",
        smt_sibling_busy_pct: 0,
        cpu_temp_start_c: null,
        gpu_temp_start_c: null,
        perf_event_paranoid: 1,
        warnings: [],
      },
      execution_policy: REGIME_B_POLICY,
      baseline: baseArm,
      baseline_aa: aaArm,
      variant_1: varArm,
      gateResult: passGate,
    });
    const passEval = buildEvalReceiptV1({
      receipt_id: "eval-hardening-pass",
      created_at: "2026-11-26T14:05:00Z",
      benchReport: passReport,
      gateResult: passGate,
      coldPrefillCacheReceipts: [],
    });

    const noisyGate = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: makeArm(varSha, [
        { slot_id: "pp512", higher_is_better: true, raw_values: [100.2, 101.2, 102.2, 103.2, 104.2] },
      ]),
    });
    const noisyReport = buildBenchReportV1({
      run_id: "hardening-noisy",
      provenance: LIVE_PROVENANCE,
      preflight: passReport.preflight,
      execution_policy: REGIME_B_POLICY,
      baseline: baseArm,
      baseline_aa: aaArm,
      variant_1: varArm,
      gateResult: noisyGate,
    });

    const baseReceipt = {
      mode: "irpgo_thinlto_split" as const,
      traceWorkload: "full_6stage_server_sweep" as const,
      toolchain: "clang21_lld_znver3" as const,
      targetLinkage: "static_plus_shared_libs" as const,
      executionMode: "live" as const,
      profrawCount: 2,
      profdataPath: Branded.unsafeFilePath(".pi/pto-profiles/merged.profdata"),
      optimizedBinaryPath: Branded.unsafeFilePath("build-pto/bin/llama-server"),
      sharedLibsPaths: [],
      branchMissReductionPct: null,
      l1iMissReductionPct: null,
      itlbMissReductionPct: null,
      prefillSpeedupPct: 30,
      decodeSpeedupPct: null,
      cflagsProfile: "-O3",
      ldflagsProfile: "-fuse-ld=lld",
      promotionBlocked: false,
      promotionVerdict: "PASS_SIGNIFICANT_IMPROVEMENT" as const,
      blockingReason: null,
      aaNoiseFloorPct: 0.1,
      benchReport: passReport,
      evalReceipt: passEval,
      coldPrefillCacheReceipts: [],
      benchRecordJsonlLines: [],
    };

    // 3a. Null benchReport spoof must block
    const nullReportRes = transition(initial, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: { ...baseReceipt, benchReport: null },
    });
    assert.equal(nullReportRes.isOk(), true);
    if (nullReportRes.isOk()) {
      assert.equal(
        nullReportRes.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        false,
      );
      assert.match(nullReportRes.value.state.statusBanner, /PTO BLOCKED/);
    }

    // 3b. Spoofed promotionVerdict mismatch vs benchReport variant_1.verdict must block
    const mismatchRes = transition(initial, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: { ...baseReceipt, benchReport: noisyReport },
    });
    assert.equal(mismatchRes.isOk(), true);
    if (mismatchRes.isOk()) {
      assert.equal(
        mismatchRes.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        false,
      );
      assert.match(mismatchRes.value.state.statusBanner, /PTO BLOCKED/);
    }

    // 3c. Null or failed evalReceipt must block
    const nullEvalRes = transition(initial, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: { ...baseReceipt, evalReceipt: null },
    });
    assert.equal(nullEvalRes.isOk(), true);
    if (nullEvalRes.isOk()) {
      assert.equal(
        nullEvalRes.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        false,
      );
    }
    const failedEvalRes = transition(initial, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: {
        ...baseReceipt,
        evalReceipt: { ...passEval, passed: false, status: "rejected" },
      },
    });
    assert.equal(failedEvalRes.isOk(), true);
    if (failedEvalRes.isOk()) {
      assert.equal(
        failedEvalRes.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        false,
      );
    }
    const nonPassedStatusRes = transition(initial, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: {
        ...baseReceipt,
        evalReceipt: { ...passEval, passed: true, status: "accepted" },
      },
    });
    assert.equal(nonPassedStatusRes.isOk(), true);
    if (nonPassedStatusRes.isOk()) {
      assert.equal(
        nonPassedStatusRes.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        false,
      );
      assert.match(nonPassedStatusRes.value.state.statusBanner, /PTO BLOCKED/);
    }
  });

  it("Defects 4 & 5: runCapsuleCli returns exit code 1 on ADAPTER ERROR and emits each BENCH_RECORD= line exactly once", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-cli-err-"));
    try {
      // Defect 4: ADAPTER ERROR (live --require-pmu with PMU unavailable) -> exit code 1
      const noPmuRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({
          perfAvailable: false,
          perfEventParanoid: 4,
          reason: "perf_event_paranoid=4 > 2",
        }),
        probeSlotFn: async () => ({ raw_value: 100 }),
      });
      const errOut: string[] = [];
      const errCode = await runCapsuleCli({
        argv: ["pto", "--live", "--require-pmu"],
        workspaceRoot: tmpRoot,
        benchRunner: noPmuRunner,
        stdout: (line) => errOut.push(line),
      });
      assert.equal(errCode, 1);
      assert.equal(
        errOut.some((l) => l.includes("ADAPTER ERROR")),
        true,
      );

      // Defect 5: --bench-record emits each BENCH_RECORD= line exactly once on both `pto` and `--pto-optimize`
      const okRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 1, reason: "dev" }),
        probeSlotFn: async ({ arm, slot, rep }) => ({
          raw_value: 2500 + (rep % 2),
          warm_sample: {
            arm,
            slot_id: slot.slot_id,
            rep,
            total_prompt_tokens: 512,
            prompt_eval_tokens: 16,
            cache_read_tokens: 496,
            prefill_ms: 25 + rep,
            prefill_tok_per_s: 640,
          },
        }),
      });

      for (const cmdArgv of [
        ["pto", "--live", "--bench-record"],
        ["--pto-optimize", "--live", "--bench-record"],
      ]) {
        const linesOut: string[] = [];
        const code = await runCapsuleCli({
          argv: cmdArgv,
          workspaceRoot: tmpRoot,
          benchRunner: okRunner,
          stdout: (line) => linesOut.push(line),
        });
        assert.equal(code, 0);
        const benchLines = linesOut.filter((l) => l.startsWith("BENCH_RECORD="));
        // 3 arms * 2 slots * 5 reps * 2 (real + twin_null) = 60 unique lines
        assert.equal(benchLines.length, 60);
        assert.equal(new Set(benchLines).size, 60);
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("Defect 6: pairedDifferential: true requires explicit twin_value and keeps BENCH_RECORD= twin_null aligned with samples.twin_values", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-paired-"));
    try {
      // 6a. pairedDifferential: true with warm_sample but missing twin_value must fail closed
      const missingTwinRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: true, perfEventParanoid: 1, reason: null }),
        probeSlotFn: async ({ arm, slot, rep }) => ({
          raw_value: 200 + rep,
          warm_sample: {
            arm,
            slot_id: slot.slot_id,
            rep,
            total_prompt_tokens: 512,
            prompt_eval_tokens: 16,
            cache_read_tokens: 496,
            prefill_ms: 42,
            prefill_tok_per_s: 380,
          },
        }),
      });
      const missingTwinRes = await missingTwinRunner.runInterleavedAaBenchmark({
        executionMode: "live",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3",
        baselineBinaryPath: "build/bin/llama-server",
        variantBinaryPath: "build-pto/bin/llama-server",
        regime: "deterministic_pmu_r3",
        reps: 3,
        pairedDifferential: true,
      });
      assert.equal(missingTwinRes.isErr(), true);
      if (missingTwinRes.isErr()) {
        assert.match(
          DomainErrors.format(missingTwinRes.error),
          /pairedDifferential=true requires explicit finite twin_value/,
        );
      }

      // 6b. pairedDifferential: true with both explicit twin_value AND warm_sample keeps twin_null aligned with twin_values
      const alignedRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: true, perfEventParanoid: 1, reason: null }),
        probeSlotFn: async ({ arm, slot, rep }) => ({
          raw_value: arm === "variant_1" ? 180 + rep : 140 + rep,
          twin_value: 25 + rep,
          warm_sample: {
            arm,
            slot_id: slot.slot_id,
            rep,
            total_prompt_tokens: 512,
            prompt_eval_tokens: 16,
            cache_read_tokens: 496,
            prefill_ms: 999, // intentionally distinct from twin_value to catch fallback leaks
            prefill_tok_per_s: 380,
          },
        }),
      });
      const alignedRes = await alignedRunner.runInterleavedAaBenchmark({
        executionMode: "live",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3",
        baselineBinaryPath: "build/bin/llama-server",
        variantBinaryPath: "build-pto/bin/llama-server",
        regime: "deterministic_pmu_r3",
        reps: 3,
        pairedDifferential: true,
        slots: [
          {
            slot_id: "pp512",
            params: { n_prompt: 512 },
            primary_metric: "tok_per_s",
            higher_is_better: true,
          },
        ],
      });
      assert.equal(alignedRes.isOk(), true);
      if (!alignedRes.isOk()) return;

      const out = alignedRes.value;
      const twinRecords = out.benchRecordJsonlLines
        .map((l) => JSON.parse(l.slice("BENCH_RECORD=".length)) as {
          arm: "baseline" | "baseline_aa" | "variant_1";
          rep: number;
          mode: string;
          primary_metric: string;
          higher_is_better: boolean;
          raw_value: number;
        })
        .filter((r) => r.mode === "twin_null");
      assert.equal(twinRecords.length, 9);
      for (const rec of twinRecords) {
        const reportSlot = out.benchReport.arms[rec.arm].slots[0];
        assert.equal(rec.primary_metric, reportSlot.samples.primary_metric);
        assert.equal(rec.higher_is_better, reportSlot.samples.higher_is_better);
        assert.equal(rec.raw_value, reportSlot.samples.twin_values[rec.rep]);
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("Iteration 3 Remediation: Non-Finite Samples, evalReceipt Binding & CLI SLA Validation", () => {
  it("BenchLabAdapter fails closed on NaN/Infinity raw_value, wall_ns, and warm_sample fields without writing artifacts", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-nonfinite-"));
    try {
      for (const badProbe of [
        { label: "variant_Infinity", targetArm: "variant_1", raw_value: Number.POSITIVE_INFINITY },
        { label: "variant_NaN", targetArm: "variant_1", raw_value: Number.NaN },
        { label: "baseline_aa_NaN", targetArm: "baseline_aa", raw_value: Number.NaN },
        { label: "baseline_NegInf", targetArm: "baseline", raw_value: Number.NEGATIVE_INFINITY },
      ] as const) {
        const artifactDir = path.join(tmpRoot, badProbe.label);
        const runner = new BenchLabAdapter({
          workspaceRoot: tmpRoot,
          artifactOutputDir: artifactDir,
          checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 1, reason: "dev" }),
          probeSlotFn: async ({ arm, rep }) => ({
            raw_value:
              arm === badProbe.targetArm && rep === 0
                ? badProbe.raw_value
                : arm === "variant_1"
                  ? 130
                  : 100,
          }),
        });
        const res = await runner.runInterleavedAaBenchmark({
          executionMode: "live",
          toolchain: "clang21_lld_znver3",
          cflagsProfile: "-O3",
          baselineBinaryPath: "build/bin/llama-server",
          variantBinaryPath: "build-pto/bin/llama-server",
          regime: "stochastic_wall_r5",
          reps: 5,
        });
        assert.equal(res.isErr(), true, `${badProbe.label} should fail closed`);
        if (res.isErr()) {
          assert.match(DomainErrors.format(res.error), /Non-finite raw_value/);
        }
        const exists = await fs
          .access(artifactDir)
          .then(() => true)
          .catch(() => false);
        assert.equal(exists, false, `${badProbe.label} must not emit artifact directory`);
      }

      // Also reject non-finite wall_ns and warm_sample.prefill_ms
      const badWallRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 1, reason: "dev" }),
        probeSlotFn: async ({ rep }) => ({
          raw_value: 100,
          wall_ns: rep === 0 ? Number.NaN : 1000,
        }),
      });
      const wallRes = await badWallRunner.runInterleavedAaBenchmark({
        executionMode: "live",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3",
        baselineBinaryPath: "build/bin/llama-server",
        variantBinaryPath: "build-pto/bin/llama-server",
        regime: "stochastic_wall_r5",
        reps: 5,
      });
      assert.equal(wallRes.isErr(), true);
      if (wallRes.isErr()) {
        assert.match(DomainErrors.format(wallRes.error), /Non-finite wall_ns/);
      }

      const badWarmRunner = new BenchLabAdapter({
        workspaceRoot: tmpRoot,
        artifactOutputDir: null,
        checkPmuFn: async () => ({ perfAvailable: false, perfEventParanoid: 1, reason: "dev" }),
        probeSlotFn: async ({ arm, slot, rep }) => ({
          raw_value: 100,
          warm_sample: {
            arm,
            slot_id: slot.slot_id,
            rep,
            total_prompt_tokens: 512,
            prompt_eval_tokens: 16,
            cache_read_tokens: 496,
            prefill_ms: rep === 0 ? Number.POSITIVE_INFINITY : 25,
            prefill_tok_per_s: 640,
          },
        }),
      });
      const warmRes = await badWarmRunner.runInterleavedAaBenchmark({
        executionMode: "live",
        toolchain: "clang21_lld_znver3",
        cflagsProfile: "-O3",
        baselineBinaryPath: "build/bin/llama-server",
        variantBinaryPath: "build-pto/bin/llama-server",
        regime: "stochastic_wall_r5",
        reps: 5,
      });
      assert.equal(warmRes.isErr(), true);
      if (warmRes.isErr()) {
        assert.match(DomainErrors.format(warmRes.error), /Non-finite warm_sample\.prefill_ms/);
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("evaluateAaPromotionGate and computeKaliberaJonesCi95 reject NaN/Infinity across all arms with finite summary fields", () => {
    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);

    assert.equal(
      computeKaliberaJonesCi95([[Number.NaN, 100, 100, 100, 100]], [[130, 130, 130, 130, 130]]),
      null,
    );
    assert.equal(
      computeKaliberaJonesCi95([[100, 100, 100, 100, 100]], [[Number.POSITIVE_INFINITY, 130, 130, 130, 130]]),
      null,
    );
    assert.equal(nearestRankQuantile([Number.NaN, 10], 0), 0);
    assert.equal(nearestRankQuantile([Number.POSITIVE_INFINITY], 0.5), 0);

    const badStats = computeSlotStats([Number.NaN, 100, 100, 100, 100]);
    assert.equal(Number.isFinite(badStats.median), true);
    assert.equal(Number.isFinite(badStats.p99), true);
    assert.notEqual(badStats.ci95_median, null);
    assert.equal(Number.isFinite(badStats.ci95_median![0]), true);
    assert.equal(Number.isFinite(badStats.ci95_median![1]), true);

    const goodBase = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [100, 100, 100, 100, 100] },
    ]);
    const goodAa = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [100, 100, 100, 100, 100] },
    ]);
    const goodVar = makeArm(varSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [130, 130, 130, 130, 130] },
    ]);

    for (const [label, bArm, aaArm, vArm] of [
      [
        "nan_baseline",
        makeArm(baseSha, [{ slot_id: "pp512", higher_is_better: true, raw_values: [Number.NaN, 100, 100, 100, 100] }]),
        goodAa,
        goodVar,
      ],
      [
        "nan_baseline_aa",
        goodBase,
        makeArm(baseSha, [{ slot_id: "pp512", higher_is_better: true, raw_values: [Number.NaN, 100, 100, 100, 100] }]),
        goodVar,
      ],
      [
        "inf_variant",
        goodBase,
        goodAa,
        makeArm(varSha, [{ slot_id: "pp512", higher_is_better: true, raw_values: [Number.POSITIVE_INFINITY, 130, 130, 130, 130] }]),
      ],
    ] as const) {
      const res = evaluateAaPromotionGate({
        provenance: LIVE_PROVENANCE,
        executionPolicy: REGIME_B_POLICY,
        baseline: bArm,
        baselineAa: aaArm,
        variant: vArm,
      });
      assert.equal(res.promoted, false, `${label} must not promote`);
      assert.equal(res.promotionBlocked, true, `${label} must block`);
      assert.equal(res.verdict, "INVALID_BASELINE", `${label} must return INVALID_BASELINE`);
      assert.equal(Number.isFinite(res.aaNoiseFloorPct), true);
      assert.equal(Number.isFinite(res.baselineAaComparison.aa_noise_floor_pct), true);
      assert.equal(Number.isFinite(res.variantComparison.aggregate_pct_delta), true);
      assert.equal(Number.isFinite(res.variantComparison.worst_slot_regression_pct), true);
      for (const s of res.baselineAaComparison.per_slot) {
        assert.equal(Number.isFinite(s.aa_rel_delta_pct), true);
        assert.equal(Number.isFinite(s.aa_iqr_ratio_pct), true);
        assert.equal(Number.isFinite(s.aa_noise_floor_pct), true);
      }
    }
  });

  it("ApplyPtoEvaluationResult enforces evalReceipt subject.run_id, subject.verdict, and gates.state === 'proceed'", () => {
    const initial = createInitialControlState();
    const baseSha = "b".repeat(64);
    const varSha = "c".repeat(64);
    const baseArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [100, 101, 102, 103, 104] },
    ]);
    const aaArm = makeArm(baseSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [100.1, 101.1, 102.1, 103.1, 104.1] },
    ]);
    const varArm = makeArm(varSha, [
      { slot_id: "pp512", higher_is_better: true, raw_values: [130, 131, 132, 133, 134] },
    ]);
    const passGate = evaluateAaPromotionGate({
      provenance: LIVE_PROVENANCE,
      executionPolicy: REGIME_B_POLICY,
      baseline: baseArm,
      baselineAa: aaArm,
      variant: varArm,
    });
    const passReport = buildBenchReportV1({
      run_id: "binding-check-run-1",
      provenance: LIVE_PROVENANCE,
      preflight: {
        cpu_pinned_to: [],
        governor: "performance",
        freq_pinned_khz: null,
        turbo_disabled: null,
        thp_mode: "never",
        smt_sibling_busy_pct: 0,
        cpu_temp_start_c: null,
        gpu_temp_start_c: null,
        perf_event_paranoid: 1,
        warnings: [],
      },
      execution_policy: REGIME_B_POLICY,
      baseline: baseArm,
      baseline_aa: aaArm,
      variant_1: varArm,
      gateResult: passGate,
    });
    const passEval = buildEvalReceiptV1({
      receipt_id: "eval-binding-check-1",
      created_at: "2026-11-26T14:05:00Z",
      benchReport: passReport,
      gateResult: passGate,
      coldPrefillCacheReceipts: [],
    });

    const baseReceipt = {
      mode: "irpgo_thinlto_split" as const,
      traceWorkload: "full_6stage_server_sweep" as const,
      toolchain: "clang21_lld_znver3" as const,
      targetLinkage: "static_plus_shared_libs" as const,
      executionMode: "live" as const,
      profrawCount: 2,
      profdataPath: Branded.unsafeFilePath(".pi/pto-profiles/merged.profdata"),
      optimizedBinaryPath: Branded.unsafeFilePath("build-pto/bin/llama-server"),
      sharedLibsPaths: [],
      branchMissReductionPct: null,
      l1iMissReductionPct: null,
      itlbMissReductionPct: null,
      prefillSpeedupPct: 30,
      decodeSpeedupPct: null,
      cflagsProfile: "-O3",
      ldflagsProfile: "-fuse-ld=lld",
      promotionBlocked: false,
      promotionVerdict: "PASS_SIGNIFICANT_IMPROVEMENT" as const,
      blockingReason: null,
      aaNoiseFloorPct: 0.1,
      benchReport: passReport,
      evalReceipt: passEval,
      coldPrefillCacheReceipts: [],
      benchRecordJsonlLines: [],
    };

    const spoofedCases = [
      {
        name: "mismatched_run_id",
        evalReceipt: {
          ...passEval,
          subject: { ...passEval.subject, run_id: "different-run-id" },
        },
      },
      {
        name: "mismatched_verdict",
        evalReceipt: {
          ...passEval,
          subject: { ...passEval.subject, verdict: "INCONCLUSIVE_WITHIN_AA_FLOOR" as const },
        },
      },
      {
        name: "non_proceed_gate_state",
        evalReceipt: {
          ...passEval,
          gates: { ...passEval.gates, state: "sealed" as const },
        },
      },
    ];

    for (const c of spoofedCases) {
      const res = transition(initial, {
        _tag: "ApplyPtoEvaluationResult",
        receipt: { ...baseReceipt, evalReceipt: c.evalReceipt },
      });
      assert.equal(res.isOk(), true);
      if (res.isOk()) {
        assert.equal(
          res.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
          false,
          `${c.name} must block promotion`,
        );
        assert.match(res.value.state.statusBanner, /PTO BLOCKED/);
      }
    }

    // Legitimate bound evalReceipt still promotes
    const legitRes = transition(initial, {
      _tag: "ApplyPtoEvaluationResult",
      receipt: baseReceipt,
    });
    assert.equal(legitRes.isOk(), true);
    if (legitRes.isOk()) {
      assert.equal(
        legitRes.value.effects.some((e) => e._tag === "ReplaceLlamaInstanceInPlaceEffect"),
        true,
      );
    }
  });

  it("runCapsuleCli fails closed with exit code 1 on invalid or missing --max-cold-prefill-s", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-capsule-cli-sla-"));
    try {
      for (const argv of [
        ["pto", "--dry-run", "--max-cold-prefill-s", "-5"],
        ["pto", "--dry-run", "--max-cold-prefill-s", "0"],
        ["pto", "--dry-run", "--max-cold-prefill-s", "abc"],
        ["pto", "--dry-run", "--max-cold-prefill-s", "10abc"],
        ["pto", "--dry-run", "--max-cold-prefill-s", "Infinity"],
        ["pto", "--dry-run", "--max-cold-prefill-s"],
      ]) {
        const outLines: string[] = [];
        const code = await runCapsuleCli({
          argv,
          workspaceRoot: tmpRoot,
          stdout: (line) => outLines.push(line),
        });
        assert.equal(code, 1, `Expected exit code 1 for argv=${argv.join(" ")}`);
        assert.equal(
          outLines.some((l) => l.startsWith("ERROR:") && l.includes("--max-cold-prefill-s")),
          true,
          `Expected ERROR message for argv=${argv.join(" ")}`,
        );
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
